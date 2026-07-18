from __future__ import annotations

import hashlib
from collections.abc import Callable
from datetime import datetime, timezone
from typing import Literal
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from uuid import uuid4

from ..schemas import (
    AuditEvent,
    Candidate,
    RiskLevel,
    Run,
    RunEvent,
    RunStatus,
    RunStep,
    SearchPlanStep,
    SearchPlatform,
    SearchRelaySourceRequest,
    SearchRelaySourceResult,
    Task,
    TaskStatus,
    StepStatus,
)
from .errors import ServiceConflict, ServiceNotFound


HOST_PLATFORMS: dict[str, SearchPlatform] = {
    "mp.weixin.qq.com": "wechat",
    "bilibili.com": "bilibili",
    "www.bilibili.com": "bilibili",
    "m.bilibili.com": "bilibili",
    "zhihu.com": "zhihu",
    "www.zhihu.com": "zhihu",
    "zhuanlan.zhihu.com": "zhihu",
    "csdn.net": "csdn",
    "www.csdn.net": "csdn",
    "blog.csdn.net": "csdn",
    "gitee.com": "gitee",
    "www.gitee.com": "gitee",
    "pan.baidu.com": "baidu_netdisk",
    "pan.quark.cn": "quark_netdisk",
}
RESTRICTED_CONTENT_PLATFORMS: set[SearchPlatform] = {
    "bilibili",
    "wechat",
    "zhihu",
    "csdn",
}
NETDISK_PLATFORMS: set[SearchPlatform] = {"baidu_netdisk", "quark_netdisk"}

PersistAttachment = Callable[[Candidate, Task, Run, RunStep, RunEvent, AuditEvent], object]
ManualRelayKind = Literal["platform_search", "restricted_content", "netdisk_share"]
CandidateResourceType = Literal["pdf", "web", "video", "repo", "note", "book"]


class SearchRelayService:
    """Attaches a public user-found source to a planned manual search route."""

    def __init__(
        self,
        *,
        get_task: Callable[[str], Task | None],
        list_runs: Callable[[], list[Run]],
        list_candidates: Callable[[str], list[Candidate]],
        list_steps: Callable[[str], list[RunStep]],
        persist_attachment: PersistAttachment,
        identifier: Callable[[str], str] | None = None,
        now: Callable[[], datetime] | None = None,
    ) -> None:
        self._get_task = get_task
        self._list_runs = list_runs
        self._list_candidates = list_candidates
        self._list_steps = list_steps
        self._persist_attachment = persist_attachment
        self._identifier = identifier or (
            lambda prefix: f"{prefix}_{uuid4().hex[:12]}"
        )
        self._now = now or (lambda: datetime.now(timezone.utc))

    def attach_source(
        self,
        task_id: str,
        request: SearchRelaySourceRequest,
    ) -> SearchRelaySourceResult:
        task = self._get_task(task_id)
        if task is None:
            raise ServiceNotFound("TASK_NOT_FOUND", "task not found")
        if task.task_type != "keyword":
            raise ServiceConflict(
                "SEARCH_RELAY_UNSUPPORTED_TASK",
                "only keyword tasks support search relay",
            )
        if task.status not in {
            TaskStatus.waiting_human,
            TaskStatus.reviewing,
            TaskStatus.partial_failure,
        }:
            raise ServiceConflict(
                "SEARCH_RELAY_NOT_WAITING",
                "task has no active search relay",
            )

        run = self._latest_discovery_run(task.task_id)
        if run is None or run.search_plan is None:
            raise ServiceConflict(
                "SEARCH_RELAY_PLAN_UNAVAILABLE",
                "search relay requires a planned discovery run",
            )
        if run.search_plan.task_id not in {None, task.task_id}:
            raise ServiceConflict(
                "SEARCH_RELAY_PLAN_UNAVAILABLE",
                "search relay requires a planned discovery run",
            )

        source_url = self._canonical_source_url(request.source_url)
        platform = self._platform_for_url(source_url)
        if platform is None:
            raise ServiceConflict(
                "SEARCH_RELAY_SOURCE_DOMAIN_MISMATCH",
                "source URL does not match a planned manual search route",
            )
        existing = next(
            (
                candidate
                for candidate in self._list_candidates(task.task_id)
                if candidate.discovery_run_id == run.run_id
                and candidate.target_platform == platform
                and self._canonical_source_url(candidate.source_url) == source_url
            ),
            None,
        )
        if existing is not None:
            return SearchRelaySourceResult(task=task, candidate=existing)

        step = next(
            (
                planned_step
                for planned_step in run.search_plan.steps
                if planned_step.route_status == "manual_required"
                and planned_step.target_platform == platform
            ),
            None,
        )
        if step is None:
            raise ServiceConflict(
                "SEARCH_RELAY_SOURCE_DOMAIN_MISMATCH",
                "source URL does not match a planned manual search route",
            )

        timestamp = self._now()
        candidate = self._candidate(
            task,
            run,
            step,
            source_url,
            timestamp,
        )
        updated_task = task.model_copy(
            update={
                "status": TaskStatus.reviewing,
                "current_stage": "reviewing_candidates",
                "updated_at": timestamp,
            }
        )
        audit_event = AuditEvent(
            event_id=self._identifier("audit_search_relay"),
            timestamp=timestamp,
            actor="user",
            action="search_relay_source_attached",
            task_or_resource=task.task_id,
            result="ok",
            duration_ms=0,
            redacted=True,
            detail="A public source was attached to the planned manual search route.",
        )
        updated_plan_step = step.model_copy(
            update={
                "route_status": "found",
                "candidate_count": max(1, step.candidate_count),
                "next_action": "Review the attached candidate.",
            }
        )
        updated_plan = run.search_plan.model_copy(
            update={
                "steps": [
                    updated_plan_step if planned.step_id == step.step_id else planned
                    for planned in run.search_plan.steps
                ]
            }
        )
        has_failed_sources = any(
            planned.route_status in {"failed", "platform_blocked"}
            for planned in updated_plan.steps
        )
        updated_run = run.model_copy(
            update={
                "status": RunStatus.partial_failure if has_failed_sources else RunStatus.succeeded,
                "current_step": "search_relay_source_attached",
                "finished_at": timestamp,
                "updated_at": timestamp,
                "result_count": (run.result_count or 0) + 1,
                "search_plan": updated_plan,
            }
        )
        persisted_step = self._updated_run_step(run, updated_plan_step, timestamp)
        run_event = RunEvent(
            event_id=self._identifier("event_search_relay"),
            run_id=run.run_id,
            timestamp=timestamp,
            level="info",
            source=f"search.{step.source_id}",
            action="search_relay_source_attached",
            message="A public source was attached to the manual search route.",
            redacted=True,
            correlation_id=run.run_id,
            metadata={
                "source_id": step.source_id,
                "candidate_id": candidate.candidate_id,
                "target_platform": step.target_platform,
            },
        )
        self._persist_attachment(
            candidate,
            updated_task,
            updated_run,
            persisted_step,
            run_event,
            audit_event,
        )
        return SearchRelaySourceResult(task=updated_task, candidate=candidate)

    def _updated_run_step(
        self,
        run: Run,
        step: SearchPlanStep,
        timestamp: datetime,
    ) -> RunStep:
        existing = next(
            (item for item in self._list_steps(run.run_id) if item.source_id == step.source_id),
            None,
        )
        started_at = (
            existing.started_at
            if existing is not None and existing.started_at is not None
            else run.started_at
        )
        duration_ms = max(0, int((timestamp - started_at).total_seconds() * 1000))
        return RunStep(
            step_id=existing.step_id if existing is not None else self._identifier("step_search_relay"),
            run_id=run.run_id,
            order_index=existing.order_index if existing is not None else 10,
            name=existing.name if existing is not None else f"search_{step.source_id}",
            status=StepStatus.succeeded,
            started_at=started_at,
            finished_at=timestamp,
            duration_ms=duration_ms,
            retryable=False,
            adapter_id=step.source_id,
            candidate_count=max(1, step.candidate_count),
            query=step.query_summary,
            source_id=step.source_id,
            target_platform=step.target_platform,
            connector_kind=step.connector_kind,
            execution_mode=step.execution_mode,
            activation=step.activation,
            availability=step.availability,
            route_status="found",
            next_action="Review the attached candidate.",
            action_url=step.action_url,
        )

    def _latest_discovery_run(self, task_id: str) -> Run | None:
        matching = [
            run
            for run in self._list_runs()
            if run.run_type == "discovery" and run.task_id == task_id
        ]
        return max(
            matching,
            key=lambda run: (run.started_at, run.updated_at, run.run_id),
            default=None,
        )

    @staticmethod
    def _platform_for_url(source_url: str) -> SearchPlatform | None:
        hostname = urlsplit(source_url).hostname
        if hostname is None:
            return None
        return HOST_PLATFORMS.get(hostname.rstrip(".").lower())

    def _candidate(
        self,
        task: Task,
        run: Run,
        step: SearchPlanStep,
        source_url: str,
        timestamp: datetime,
    ) -> Candidate:
        return Candidate(
            candidate_id=self._candidate_id(task.task_id, run.run_id, source_url),
            task_id=task.task_id,
            discovery_run_id=run.run_id,
            title=f"{step.display_name} source",
            source_name=step.display_name,
            source_url=source_url,
            resource_type=self._resource_type(step.target_platform),
            trust_score=50,
            authorization_status="unknown",
            duplicate_risk=RiskLevel.info,
            risk_level=RiskLevel.info,
            acquisition_method="manual_relay",
            target_platform=step.target_platform,
            result_origin="manual_relay",
            route_reason=step.reason,
            manual_relay_kind=self._manual_relay_kind(step.target_platform),
            updated_at=timestamp,
        )

    @staticmethod
    def _canonical_source_url(source_url: str) -> str:
        parsed = urlsplit(source_url)
        hostname = (parsed.hostname or "").rstrip(".").lower()
        port = parsed.port
        include_port = port is not None and not (
            parsed.scheme.lower() == "https" and port == 443
        ) and not (parsed.scheme.lower() == "http" and port == 80)
        netloc = f"{hostname}:{port}" if include_port else hostname
        path = parsed.path or "/"
        if path != "/":
            path = path.rstrip("/")
        query = urlencode(sorted(parse_qsl(parsed.query, keep_blank_values=True)), doseq=True)
        return urlunsplit((parsed.scheme.lower(), netloc, path, query, ""))

    @staticmethod
    def _candidate_id(task_id: str, run_id: str, source_url: str) -> str:
        digest = hashlib.sha256(
            f"{task_id}\n{run_id}\n{source_url}".encode("utf-8")
        ).hexdigest()[:20]
        return f"cand_search_relay_{digest}"

    @staticmethod
    def _manual_relay_kind(platform: SearchPlatform) -> ManualRelayKind:
        if platform in NETDISK_PLATFORMS:
            return "netdisk_share"
        if platform in RESTRICTED_CONTENT_PLATFORMS:
            return "restricted_content"
        return "platform_search"

    @staticmethod
    def _resource_type(platform: SearchPlatform) -> CandidateResourceType:
        if platform == "bilibili":
            return "video"
        if platform == "gitee":
            return "repo"
        return "web"
