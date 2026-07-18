from __future__ import annotations

import hashlib
import re
from collections import Counter
from collections.abc import Awaitable, Callable
from datetime import datetime, timezone
from uuid import uuid4

from ..discovery import (
    DiscoveryCandidate,
    DiscoveryResult,
    PlannedDiscoveryResult,
)
from ..schemas import (
    AuditEvent,
    Candidate,
    DiscoveryAdapterOutcome,
    Resource,
    RiskLevel,
    Run,
    RunEvent,
    RunStatus,
    RunStep,
    SearchPlan,
    SearchPlanStep,
    StepStatus,
    Task,
    TaskDiscoveryResult,
    TaskStatus,
)
from .errors import ServiceConflict, ServiceNotFound


ADAPTER_DISPLAY_NAMES = {
    "github_public": "GitHub",
    "arxiv_public": "arXiv",
    "rss_public": "RSS",
    "searxng_public": "Web search",
    "discovery": "Public discovery",
}
SENSITIVE_QUERY_VALUE = re.compile(
    r"(?i)\b(?:password|passwd|pwd|token|cookie|session|secret|credential|api[ _-]?key|"
    r"authorization|otp|2fa|captcha)\b\s*(?:=|:)\s*\S+|\bbearer\s+\S+"
)
PUBLIC_URL = re.compile(r"(?i)\b(?:https?://|www\.)\S+")

PersistPlannedCompletion = Callable[
    [list[Candidate], list[RunStep], list[RunEvent], Run, Task, AuditEvent],
    object,
]


class DiscoveryService:
    """Coordinates bounded public discovery without taking client-supplied URLs."""

    def __init__(
        self,
        *,
        get_task: Callable[[str], Task | None],
        discover_public: Callable[[str], Awaitable[DiscoveryResult]],
        replace_candidates: Callable[[str, list[Candidate]], None],
        transition_task: Callable[[Task, TaskStatus], Task],
        candidates_for_task: Callable[[str], list[Candidate]],
        record_audit: Callable[..., object],
        save_run: Callable[[Run], Run] | None = None,
        save_run_step: Callable[[RunStep], RunStep] | None = None,
        append_run_event: Callable[[RunEvent], RunEvent] | None = None,
        active_adapter_ids: Callable[[], list[str]] | None = None,
        build_plan: Callable[[Task, str, datetime], SearchPlan] | None = None,
        execute_plan: Callable[
            [SearchPlan, list[Resource], Callable[[SearchPlanStep, str, datetime], Awaitable[None] | None]],
            Awaitable[PlannedDiscoveryResult],
        ] | None = None,
        list_resources: Callable[[], list[Resource]] | None = None,
        persist_planned_completion: PersistPlannedCompletion | None = None,
        get_run: Callable[[str], Run | None] | None = None,
        identifier: Callable[[str], str] | None = None,
        now: Callable[[], datetime] | None = None,
    ) -> None:
        self._get_task = get_task
        self._discover_public = discover_public
        self._replace_candidates = replace_candidates
        self._transition_task = transition_task
        self._candidates_for_task = candidates_for_task
        self._record_audit = record_audit
        self._save_run = save_run or (lambda run: run)
        self._save_run_step = save_run_step or (lambda step: step)
        self._append_run_event = append_run_event or (lambda event: event)
        self._active_adapter_ids = active_adapter_ids or (lambda: ["github_public", "arxiv_public"])
        planned_dependencies = (
            build_plan,
            execute_plan,
            list_resources,
            persist_planned_completion,
        )
        if any(dependency is not None for dependency in planned_dependencies) and not all(
            dependency is not None for dependency in planned_dependencies
        ):
            raise ValueError(
                "planned discovery requires build_plan, execute_plan, "
                "list_resources, and persist_planned_completion"
            )
        self._build_plan = build_plan
        self._execute_plan = execute_plan
        self._list_resources = list_resources
        self._persist_planned_completion = persist_planned_completion
        self._get_run = get_run
        self._identifier = identifier or (lambda prefix: f"{prefix}_{uuid4().hex[:12]}")
        self._now = now or (lambda: datetime.now(timezone.utc))

    async def retry_source(self, run_id: str, source_id: str) -> TaskDiscoveryResult:
        if self._get_run is None or self._build_plan is None:
            raise ServiceConflict("SOURCE_RETRY_UNAVAILABLE", "source retry is unavailable")
        original_run = self._get_run(run_id)
        if original_run is None:
            raise ServiceNotFound("RUN_NOT_FOUND", "run not found")
        if original_run.run_type != "discovery" or original_run.search_plan is None:
            raise ServiceConflict(
                "SOURCE_RETRY_UNSUPPORTED_RUN",
                "source retry requires a planned discovery run",
            )
        original_step = next(
            (step for step in original_run.search_plan.steps if step.source_id == source_id),
            None,
        )
        if original_step is None:
            raise ServiceNotFound("SOURCE_STEP_NOT_FOUND", "discovery source step not found")
        if original_step.execution_mode != "automatic" or original_step.route_status not in {
            "failed",
            "unconfigured",
        }:
            raise ServiceConflict(
                "SOURCE_STEP_NOT_RETRYABLE",
                "discovery source step is not retryable",
            )

        task = self._get_task(original_run.task_id)
        if task is None:
            raise ServiceNotFound("TASK_NOT_FOUND", "task not found")
        if task.status not in {
            TaskStatus.searching,
            TaskStatus.reviewing,
            TaskStatus.waiting_human,
            TaskStatus.partial_failure,
            TaskStatus.failed,
        }:
            raise ServiceConflict(
                "SOURCE_RETRY_TASK_CLOSED",
                "task is no longer open for source retry",
            )

        created_at = self._now()
        plan_id = self._identifier("plan_search_retry")
        fresh_plan = self._build_plan(task, plan_id, created_at)
        retry_step = next(
            (step for step in fresh_plan.steps if step.source_id == source_id),
            None,
        )
        if retry_step is None:
            retry_step = original_step.model_copy(
                update={
                    "step_id": self._identifier("search_step_retry"),
                    "route_status": (
                        "planned" if original_step.availability == "ready" else "unconfigured"
                    ),
                    "candidate_count": 0,
                    "safe_error_code": None,
                    "safe_error_summary": None,
                }
            )
        fallback_steps = [
            step
            for step in fresh_plan.steps
            if step.execution_mode == "manual"
            and step.target_platform == retry_step.target_platform
            and step.activation == "on_empty_or_unavailable"
        ]
        retry_plan = fresh_plan.model_copy(
            update={
                "steps": [retry_step, *fallback_steps],
                "warnings": list(dict.fromkeys(fresh_plan.warnings)),
            }
        )
        return await self._discover_planned(
            task,
            plan=retry_plan,
            retry_of_run_id=original_run.run_id,
            retry_source_id=source_id,
            retry_count=original_run.retry_count + 1,
        )

    async def discover(self, task_id: str) -> TaskDiscoveryResult:
        task = self._get_task(task_id)
        if task is None:
            raise ServiceNotFound("TASK_NOT_FOUND", "task not found")
        if task.task_type != "keyword":
            raise ServiceConflict("PUBLIC_DISCOVERY_UNSUPPORTED_TASK", "only keyword tasks support public discovery")
        if task.status not in {
            TaskStatus.searching,
            TaskStatus.reviewing,
            TaskStatus.waiting_human,
            TaskStatus.partial_failure,
        }:
            raise ServiceConflict("TASK_NOT_READY_FOR_DISCOVERY", "task is not ready for public discovery")

        if (
            self._build_plan is not None
            and self._execute_plan is not None
            and self._list_resources is not None
            and self._persist_planned_completion is not None
        ):
            return await self._discover_planned(task)

        if task.status != TaskStatus.searching:
            task = self._transition_task(task, TaskStatus.searching)

        active_adapter_ids = self._active_adapter_ids()
        general_web_configured = "searxng_public" in active_adapter_ids
        started_at = self._now()
        run = self._save_run(
            Run(
                run_id=self._identifier("run_discovery"),
                task_id=task.task_id,
                status=RunStatus.running,
                current_step="discovering_public_candidates",
                retry_count=0,
                started_at=started_at,
                updated_at=started_at,
                run_type="discovery",
                result_count=0,
                general_web_configured=general_web_configured,
            )
        )
        self._append_run_event(
            self._run_event(
                run=run,
                timestamp=started_at,
                level="info",
                source="discovery",
                action="discovery_started",
                message="Public candidate discovery started.",
                metadata={"task_id": task.task_id, "adapter_ids": active_adapter_ids},
            )
        )

        try:
            result = await self._discover_public(task.title)
        except Exception:
            result = DiscoveryResult(
                failures=[f"{adapter_id}: unavailable" for adapter_id in active_adapter_ids]
            )

        finished_at = self._now()
        outcomes = build_adapter_outcomes(
            query=task.title,
            result=result,
            active_adapter_ids=active_adapter_ids,
            started_at=started_at,
            finished_at=finished_at,
        )
        safe_failures = [
            f"{outcome.display_name}: {outcome.error_summary}"
            for outcome in outcomes
            if outcome.status == "failed" and outcome.error_summary
        ]
        normalized = [normalize_discovery_candidate(task, run.run_id, item) for item in result.candidates]
        self._replace_candidates(task.task_id, normalized)
        self._persist_adapter_records(run, outcomes)

        failed_count = sum(outcome.status == "failed" for outcome in outcomes)
        if failed_count == 0:
            run_status = RunStatus.succeeded
            current_step = "discovery_complete"
            completion_action = "discovery_completed"
            completion_level = "info"
            task_status = TaskStatus.reviewing
        elif failed_count < len(outcomes):
            run_status = RunStatus.partial_failure
            current_step = "discovery_partial_failure"
            completion_action = "discovery_partial_failure"
            completion_level = "warning"
            task_status = TaskStatus.partial_failure
        else:
            run_status = RunStatus.failed
            current_step = "discovery_failed"
            completion_action = "discovery_failed"
            completion_level = "error"
            task_status = TaskStatus.failed

        completed_run = self._save_run(
            run.model_copy(
                update={
                    "status": run_status,
                    "current_step": current_step,
                    "finished_at": finished_at,
                    "updated_at": finished_at,
                    "adapter_outcomes": outcomes,
                    "result_count": len(normalized),
                    "error_summary": f"{failed_count} adapter(s) failed." if failed_count else None,
                }
            )
        )
        self._append_run_event(
            self._run_event(
                run=completed_run,
                timestamp=finished_at,
                level=completion_level,
                source="discovery",
                action=completion_action,
                message=(
                    "Public candidate discovery completed with adapter failures."
                    if failed_count
                    else "Public candidate discovery completed."
                ),
                metadata={"candidate_count": len(normalized), "failed_adapter_count": failed_count},
            )
        )

        task = self._transition_task(task, task_status)
        self._record_audit(
            actor="system",
            action="public_candidate_discovery_completed",
            task_or_resource=task.task_id,
            result="failed" if run_status == RunStatus.failed else "warning" if result.failures else "ok",
            detail="Public candidate discovery completed with metadata-only and direct-public results where allowed.",
        )
        return TaskDiscoveryResult(
            task=task,
            run=completed_run,
            candidates=[
                candidate
                for candidate in self._candidates_for_task(task.task_id)
                if candidate.discovery_run_id == completed_run.run_id
            ],
            adapter_outcomes=outcomes,
            general_web_configured=general_web_configured,
            partial_failure=bool(safe_failures),
            failures=safe_failures,
        )

    async def _discover_planned(
        self,
        task: Task,
        *,
        plan: SearchPlan | None = None,
        retry_of_run_id: str | None = None,
        retry_source_id: str | None = None,
        retry_count: int = 0,
    ) -> TaskDiscoveryResult:
        if task.status != TaskStatus.searching:
            task = self._transition_task(task, TaskStatus.searching)

        started_at = self._now()
        plan = plan or self._build_plan(
            task,
            self._identifier("plan_search"),
            started_at,
        )
        general_web_configured = any(
            step.connector_kind == "web_index" and step.availability == "ready"
            for step in plan.steps
        )
        run = self._save_run(
            Run(
                run_id=self._identifier("run_discovery"),
                task_id=task.task_id,
                status=RunStatus.running,
                current_step="executing_search_plan",
                retry_count=retry_count,
                started_at=started_at,
                updated_at=started_at,
                run_type="discovery",
                result_count=0,
                general_web_configured=general_web_configured,
                search_plan=plan,
                local_result_count=0,
                retry_of_run_id=retry_of_run_id,
                retry_source_id=retry_source_id,
            )
        )
        step_record_ids = {
            step.step_id: self._identifier("step_discovery")
            for step in plan.steps
        }
        step_order = {step.step_id: index * 10 for index, step in enumerate(plan.steps, start=1)}
        step_started_at: dict[str, datetime] = {}
        step_records: dict[str, RunStep] = {}
        terminal_steps: set[str] = set()

        def build_record(step: SearchPlanStep, *, phase: str, timestamp: datetime) -> RunStep:
            if phase == "running":
                step_started_at[step.step_id] = timestamp
                status, retryable = StepStatus.running, False
                finished_at = None
            else:
                status, retryable = _run_step_status(step.route_status)
                finished_at = timestamp
            started = step_started_at.get(step.step_id)
            duration_ms = (
                max(0, int((finished_at - started).total_seconds() * 1000))
                if started is not None and finished_at is not None
                else None
            )
            return RunStep(
                step_id=step_record_ids[step.step_id],
                run_id=run.run_id,
                order_index=step_order[step.step_id],
                name=f"search_{step.source_id}",
                status=status,
                started_at=started,
                finished_at=finished_at,
                duration_ms=duration_ms,
                error_code=step.safe_error_code,
                redacted_message=step.safe_error_summary,
                retryable=retryable,
                adapter_id=step.source_id,
                candidate_count=step.candidate_count,
                query=safe_discovery_query(step.query_summary),
                source_id=step.source_id,
                target_platform=step.target_platform,
                connector_kind=step.connector_kind,
                execution_mode=step.execution_mode,
                activation=step.activation,
                availability=step.availability,
                route_status=step.route_status,
                next_action=step.next_action,
                action_url=step.action_url,
            )

        for step in plan.steps:
            initial = build_record(step, phase="planned", timestamp=started_at).model_copy(
                update={"finished_at": None, "duration_ms": None}
            )
            step_records[step.step_id] = self._save_run_step(initial)

        async def observe_step(step: SearchPlanStep, phase: str, timestamp: datetime) -> None:
            if phase == "terminal" and step.step_id in terminal_steps:
                return
            record = build_record(step, phase=phase, timestamp=timestamp)
            step_records[step.step_id] = self._save_run_step(record)
            if phase == "terminal":
                terminal_steps.add(step.step_id)
            self._append_run_event(
                self._run_event(
                    run=run,
                    timestamp=timestamp,
                    level="error" if step.route_status == "failed" else "warning" if step.route_status in {
                        "unconfigured",
                        "manual_required",
                        "platform_blocked",
                    } else "info",
                    source=f"search.{step.source_id}",
                    action=f"search_step_{step.route_status}",
                    message=(
                        "Search plan step started."
                        if phase == "running"
                        else "Search plan step reached a redacted terminal state."
                    ),
                    metadata={
                        "source_id": step.source_id,
                        "route_status": step.route_status,
                        "candidate_count": step.candidate_count,
                    },
                )
            )
        self._append_run_event(
            self._run_event(
                run=run,
                timestamp=started_at,
                level="info",
                source="discovery",
                action="search_plan_started",
                message="Planned resource discovery started.",
                metadata={
                    "task_id": task.task_id,
                    "plan_id": plan.plan_id,
                    "source_ids": [step.source_id for step in plan.steps],
                    "retry_of_run_id": retry_of_run_id,
                    "retry_source_id": retry_source_id,
                },
            )
        )

        try:
            result = await self._execute_plan(plan, self._list_resources(), observe_step)
        except Exception:
            result = _failed_planned_result(plan)

        finished_at = self._now()
        finalized_plan = plan.model_copy(update={"steps": result.step_outcomes})
        outcomes = build_planned_adapter_outcomes(
            result.step_outcomes,
            started_at=started_at,
            finished_at=finished_at,
        )
        normalized = [
            normalize_discovery_candidate(task, run.run_id, candidate)
            for candidate in result.candidates
        ]
        for outcome in result.step_outcomes:
            await observe_step(outcome, "terminal", finished_at)
        persisted_steps = [step_records[step.step_id] for step in plan.steps]
        persisted_events: list[RunEvent] = []

        failed_steps = [
            step
            for step in result.step_outcomes
            if step.route_status in {"failed", "platform_blocked"}
        ]
        manual_required_steps = [
            step for step in result.step_outcomes if step.route_status == "manual_required"
        ]
        has_reviewable_candidates = bool(normalized) or bool(
            self._candidates_for_task(task.task_id)
        )
        if has_reviewable_candidates:
            task_status = TaskStatus.partial_failure if failed_steps else TaskStatus.reviewing
        elif manual_required_steps:
            task_status = TaskStatus.waiting_human
        elif failed_steps:
            task_status = TaskStatus.failed
        else:
            task_status = TaskStatus.reviewing

        run_status = {
            TaskStatus.reviewing: RunStatus.succeeded,
            TaskStatus.waiting_human: RunStatus.waiting_human,
            TaskStatus.partial_failure: RunStatus.partial_failure,
            TaskStatus.failed: RunStatus.failed,
        }[task_status]
        current_step = {
            RunStatus.succeeded: "discovery_complete",
            RunStatus.waiting_human: "manual_search_relay_required",
            RunStatus.partial_failure: "discovery_partial_failure",
            RunStatus.failed: "discovery_failed",
        }[run_status]
        safe_failures = [
            f"{step.display_name}: {step.safe_error_summary}"
            for step in failed_steps
            if step.safe_error_summary
        ]
        completed_run = run.model_copy(
            update={
                "status": run_status,
                "current_step": current_step,
                "finished_at": finished_at,
                "updated_at": finished_at,
                "adapter_outcomes": outcomes,
                "result_count": len(normalized),
                "error_summary": f"{len(failed_steps)} source(s) failed." if failed_steps else None,
                "search_plan": finalized_plan,
                "local_result_count": len(result.local_matches),
            }
        )
        completion_level = "error" if run_status == RunStatus.failed else "warning" if run_status in {
            RunStatus.waiting_human,
            RunStatus.partial_failure,
        } else "info"
        persisted_events.append(
            self._run_event(
                run=completed_run,
                timestamp=finished_at,
                level=completion_level,
                source="discovery",
                action=current_step,
                message="Planned resource discovery reached its next actionable state.",
                metadata={
                    "candidate_count": len(normalized),
                    "local_result_count": len(result.local_matches),
                    "manual_required_count": len(manual_required_steps),
                    "failed_source_count": len(failed_steps),
                },
            )
        )

        completed_task = task.model_copy(
            update={
                "status": task_status,
                "current_stage": _task_stage_for_status(task_status),
                "updated_at": finished_at,
            }
        )
        audit_event = AuditEvent(
            event_id=self._identifier("audit_discovery"),
            timestamp=finished_at,
            actor="system",
            action="planned_candidate_discovery_completed",
            task_or_resource=completed_task.task_id,
            result=(
                "failed"
                if run_status == RunStatus.failed
                else "warning"
                if run_status in {RunStatus.waiting_human, RunStatus.partial_failure}
                else "ok"
            ),
            duration_ms=max(
                0,
                int((finished_at - started_at).total_seconds() * 1000),
            ),
            redacted=True,
            detail="Planned resource discovery completed with redacted per-source outcomes.",
        )
        self._persist_planned_completion(
            normalized,
            persisted_steps,
            persisted_events,
            completed_run,
            completed_task,
            audit_event,
        )
        return TaskDiscoveryResult(
            task=completed_task,
            run=completed_run,
            candidates=[
                candidate
                for candidate in self._candidates_for_task(completed_task.task_id)
                if candidate.discovery_run_id == completed_run.run_id
            ],
            adapter_outcomes=outcomes,
            general_web_configured=general_web_configured,
            partial_failure=run_status == RunStatus.partial_failure,
            failures=safe_failures,
            search_plan=finalized_plan,
            local_matches=result.local_matches,
        )

    def _build_plan_records(
        self,
        run: Run,
        steps: list[SearchPlanStep],
        started_at: datetime,
        finished_at: datetime,
    ) -> tuple[list[RunStep], list[RunEvent]]:
        duration_ms = max(0, int((finished_at - started_at).total_seconds() * 1000))
        persisted_steps: list[RunStep] = []
        persisted_events: list[RunEvent] = []
        for index, step in enumerate(steps, start=1):
            status, retryable = _run_step_status(step.route_status)
            persisted_steps.append(
                RunStep(
                    step_id=self._identifier("step_discovery"),
                    run_id=run.run_id,
                    order_index=index * 10,
                    name=f"search_{step.source_id}",
                    status=status,
                    started_at=started_at if step.execution_mode == "automatic" else None,
                    finished_at=finished_at if step.execution_mode == "automatic" else None,
                    duration_ms=duration_ms if step.execution_mode == "automatic" else None,
                    error_code=step.safe_error_code,
                    redacted_message=step.safe_error_summary,
                    retryable=retryable,
                    adapter_id=step.source_id,
                    candidate_count=step.candidate_count,
                    query=safe_discovery_query(step.query_summary),
                    source_id=step.source_id,
                    target_platform=step.target_platform,
                    connector_kind=step.connector_kind,
                    execution_mode=step.execution_mode,
                    activation=step.activation,
                    availability=step.availability,
                    route_status=step.route_status,
                    next_action=step.next_action,
                    action_url=step.action_url,
                )
            )
            persisted_events.append(
                self._run_event(
                    run=run,
                    timestamp=finished_at,
                    level="error" if step.route_status == "failed" else "warning" if step.route_status in {
                        "unconfigured",
                        "manual_required",
                        "platform_blocked",
                    } else "info",
                    source=f"search.{step.source_id}",
                    action=f"search_step_{step.route_status}",
                    message="Search plan step reached a redacted terminal state.",
                    metadata={
                        "source_id": step.source_id,
                        "route_status": step.route_status,
                        "candidate_count": step.candidate_count,
                    },
                )
            )
        return persisted_steps, persisted_events

    def _persist_adapter_records(self, run: Run, outcomes: list[DiscoveryAdapterOutcome]) -> None:
        duration_ms = max(0, int((outcomes[0].finished_at - run.started_at).total_seconds() * 1000)) if outcomes else 0
        for index, outcome in enumerate(outcomes, start=1):
            failed = outcome.status == "failed"
            self._save_run_step(
                RunStep(
                    step_id=self._identifier("step_discovery"),
                    run_id=run.run_id,
                    order_index=index * 10,
                    name=f"discover_{outcome.adapter_id}",
                    status=StepStatus.retryable_failed if failed else StepStatus.succeeded,
                    started_at=outcome.started_at,
                    finished_at=outcome.finished_at,
                    duration_ms=duration_ms,
                    error_code="ADAPTER_UNAVAILABLE" if failed else None,
                    redacted_message="Adapter unavailable." if failed else None,
                    retryable=failed,
                    adapter_id=outcome.adapter_id,
                    candidate_count=outcome.candidate_count,
                    query=outcome.query,
                )
            )
            self._append_run_event(
                self._run_event(
                    run=run,
                    timestamp=outcome.finished_at,
                    level="warning" if failed else "info",
                    source=f"adapter.{outcome.adapter_id}",
                    action="adapter_discovery_failed" if failed else "adapter_discovery_completed",
                    message="Public discovery adapter failed safely." if failed else "Public discovery adapter completed.",
                    metadata={
                        "adapter_id": outcome.adapter_id,
                        "status": outcome.status,
                        "candidate_count": outcome.candidate_count,
                    },
                )
            )

    def _run_event(
        self,
        *,
        run: Run,
        timestamp: datetime,
        level: str,
        source: str,
        action: str,
        message: str,
        metadata: dict[str, object],
    ) -> RunEvent:
        return RunEvent(
            event_id=self._identifier("evt_discovery"),
            run_id=run.run_id,
            timestamp=timestamp,
            level=level,
            source=source,
            action=action,
            message=message,
            redacted=True,
            correlation_id=run.run_id,
            metadata=metadata,
        )


def _task_stage_for_status(status: TaskStatus) -> str:
    return {
        TaskStatus.reviewing: "reviewing_candidates",
        TaskStatus.waiting_human: "waiting_manual_relay",
        TaskStatus.partial_failure: "partial_failure",
        TaskStatus.failed: "failed",
    }[status]


def _failed_planned_result(plan: SearchPlan) -> PlannedDiscoveryResult:
    steps: list[SearchPlanStep] = []
    for step in plan.steps:
        if step.execution_mode == "manual":
            steps.append(
                step.model_copy(
                    update={
                        "route_status": "manual_required",
                        "candidate_count": 0,
                    }
                )
            )
        elif step.availability == "unconfigured":
            steps.append(step)
        else:
            steps.append(
                step.model_copy(
                    update={
                        "availability": "degraded",
                        "route_status": "failed",
                        "candidate_count": 0,
                        "safe_error_code": "DISCOVERY_EXECUTION_FAILED",
                        "safe_error_summary": "搜索执行暂时不可用。",
                        "next_action": step.fallback or "稍后重试",
                    }
                )
            )
    return PlannedDiscoveryResult(
        step_outcomes=steps,
        failures=["planned discovery: unavailable"],
    )


def _run_step_status(route_status: str) -> tuple[StepStatus, bool]:
    if route_status in {"found", "empty"}:
        return StepStatus.succeeded, False
    if route_status == "manual_required":
        return StepStatus.waiting_human, False
    if route_status in {"unconfigured", "skipped"}:
        return StepStatus.skipped, False
    if route_status == "platform_blocked":
        return StepStatus.failed, False
    if route_status == "failed":
        return StepStatus.retryable_failed, True
    if route_status == "running":
        return StepStatus.running, False
    if route_status == "cancelled":
        return StepStatus.cancelled, False
    return StepStatus.pending, False


def build_planned_adapter_outcomes(
    steps: list[SearchPlanStep],
    *,
    started_at: datetime,
    finished_at: datetime,
) -> list[DiscoveryAdapterOutcome]:
    outcomes: list[DiscoveryAdapterOutcome] = []
    for step in steps:
        if step.route_status == "found":
            legacy_status = "succeeded"
        elif step.route_status in {"failed", "platform_blocked"}:
            legacy_status = "failed"
        else:
            legacy_status = "empty"
        outcomes.append(
            DiscoveryAdapterOutcome(
                adapter_id=step.source_id,
                display_name=step.display_name,
                status=legacy_status,
                candidate_count=step.candidate_count,
                started_at=started_at,
                finished_at=finished_at,
                query=safe_discovery_query(step.query_summary),
                error_summary=step.safe_error_summary if legacy_status == "failed" else None,
                route_status=step.route_status,
                availability=step.availability,
                execution_mode=step.execution_mode,
                next_action=step.next_action,
            )
        )
    return outcomes


def normalize_discovery_candidate(task: Task, run_id: str, item: DiscoveryCandidate) -> Candidate:
    native_digest = hashlib.sha256(item.native_id.encode("utf-8")).hexdigest()[:12]
    run_digest = hashlib.sha256(run_id.encode("utf-8")).hexdigest()[:8]
    return Candidate(
        candidate_id=f"cand_{task.task_id}_{item.adapter_id}_{native_digest}_{run_digest}",
        task_id=task.task_id,
        discovery_run_id=run_id,
        title=item.title,
        source_name=item.source_name,
        source_url=item.source_url,
        resource_type=item.resource_type,
        trust_score=item.trust_score,
        authorization_status="authorized" if item.acquisition_method == "direct" else "unknown",
        duplicate_risk=RiskLevel.info,
        risk_level=RiskLevel.safe if item.acquisition_method == "direct" else RiskLevel.info,
        acquisition_method=item.acquisition_method,
        snippet=item.snippet,
        provider_attribution=item.provider_attribution,
        target_platform=item.target_platform,
        result_origin=item.result_origin,
        account_evidence=item.account_evidence,
        route_reason=item.route_reason,
        manual_relay_kind=item.manual_relay_kind,
        updated_at=item.updated_at,
    )


def build_adapter_outcomes(
    *,
    query: str,
    result: DiscoveryResult,
    active_adapter_ids: list[str],
    started_at: datetime,
    finished_at: datetime,
) -> list[DiscoveryAdapterOutcome]:
    candidate_counts = Counter(candidate.adapter_id for candidate in result.candidates)
    provided_outcomes = {outcome.adapter_id: outcome for outcome in result.adapter_outcomes}
    ordered_adapter_ids = list(dict.fromkeys([*active_adapter_ids, *provided_outcomes, *candidate_counts]))
    failed_adapter_ids = {
        adapter_id
        for failure in result.failures
        if (adapter_id := failure_adapter_id(failure, ordered_adapter_ids)) is not None
    }
    for adapter_id in failed_adapter_ids:
        if adapter_id not in ordered_adapter_ids:
            ordered_adapter_ids.append(adapter_id)
    safe_query = safe_discovery_query(query)
    return [
        provided_outcomes[adapter_id].model_copy(
            update={
                "query": safe_query,
                "error_summary": "Adapter unavailable."
                if provided_outcomes[adapter_id].status == "failed"
                else None,
            }
        )
        if adapter_id in provided_outcomes
        else DiscoveryAdapterOutcome(
            adapter_id=adapter_id,
            display_name=ADAPTER_DISPLAY_NAMES.get(adapter_id, adapter_id.replace("_", " ").title()),
            status=(
                "failed"
                if adapter_id in failed_adapter_ids
                else "succeeded"
                if candidate_counts[adapter_id]
                else "empty"
            ),
            candidate_count=candidate_counts[adapter_id],
            started_at=started_at,
            finished_at=finished_at,
            query=safe_query,
            error_summary="Adapter unavailable." if adapter_id in failed_adapter_ids else None,
        )
        for adapter_id in ordered_adapter_ids
    ]


def failure_adapter_id(failure: str, known_adapter_ids: list[str]) -> str | None:
    normalized = failure.strip().casefold()
    for adapter_id in known_adapter_ids:
        lowered = adapter_id.casefold()
        if normalized == lowered or normalized.startswith(f"{lowered}:") or normalized.startswith(f"{lowered} "):
            return adapter_id
    return "discovery" if normalized else None


def safe_discovery_query(query: str) -> str:
    normalized = " ".join(query.split())
    if not normalized:
        return "[empty]"
    if PUBLIC_URL.search(normalized) or SENSITIVE_QUERY_VALUE.search(normalized):
        return "[redacted]"
    return normalized[:200]
