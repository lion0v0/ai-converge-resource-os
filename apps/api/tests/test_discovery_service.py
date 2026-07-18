from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timezone

import pytest

from app.discovery import DiscoveryCandidate, DiscoveryResult
from app.schemas import RunStatus, StepStatus, Task, TaskStatus
from app.services.errors import ServiceConflict


def make_keyword_task(*, task_type: str = "keyword") -> Task:
    now = datetime(2026, 7, 10, tzinfo=timezone.utc)
    return Task(
        task_id="task_discovery_service",
        title="Operating systems course notes",
        task_type=task_type,
        status=TaskStatus.searching,
        current_stage="searching_candidates",
        risk_level="info",
        created_at=now,
        updated_at=now,
    )


@pytest.mark.anyio
async def test_discovery_service_persists_run_before_adapters_and_completes_partial_failure_with_safe_events():
    from app.services.discovery import DiscoveryService

    task = make_keyword_task()
    started_at = datetime(2026, 7, 10, 8, 0, tzinfo=timezone.utc)
    finished_at = datetime(2026, 7, 10, 8, 0, 2, tzinfo=timezone.utc)
    clock = iter([started_at, finished_at])
    identifier_counts: defaultdict[str, int] = defaultdict(int)
    saved_runs = []
    saved_steps = []
    run_events = []
    audits = []
    transitions = []
    candidates = []
    source_candidate = DiscoveryCandidate(
        adapter_id="github_public",
        native_id="course-org/os-notes",
        title="OS course notes",
        source_name="GitHub",
        source_url="https://github.com/course-org/os-notes",
        resource_type="repo",
        trust_score=88,
        acquisition_method="direct",
        updated_at=task.updated_at,
    )

    def transition(current: Task, target: TaskStatus) -> Task:
        transitions.append(target)
        return current.model_copy(update={"status": target})

    def replace(task_id: str, items):
        assert task_id == task.task_id
        candidates.extend(items)

    def save_run(run):
        saved_runs.append(run)
        return run

    def identifier(prefix: str) -> str:
        identifier_counts[prefix] += 1
        return f"{prefix}_test_{identifier_counts[prefix]}"

    async def discover_public(_query: str) -> DiscoveryResult:
        assert saved_runs
        assert saved_runs[-1].status == RunStatus.running
        assert saved_runs[-1].finished_at is None
        return DiscoveryResult(
            candidates=[source_candidate],
            failures=["rss_public: token=do-not-store https://private.example/session"],
        )

    service = DiscoveryService(
        get_task=lambda task_id: task if task_id == task.task_id else None,
        discover_public=discover_public,
        replace_candidates=replace,
        transition_task=transition,
        candidates_for_task=lambda task_id: [item for item in candidates if item.task_id == task_id],
        record_audit=lambda **entry: audits.append(entry),
        save_run=save_run,
        save_run_step=lambda step: saved_steps.append(step) or step,
        append_run_event=lambda event: run_events.append(event) or event,
        active_adapter_ids=lambda: ["github_public", "rss_public"],
        identifier=identifier,
        now=lambda: next(clock),
    )

    result = await service.discover(task.task_id)

    assert [run.status for run in saved_runs] == [RunStatus.running, RunStatus.partial_failure]
    assert result.run == saved_runs[-1]
    assert result.run.run_type == "discovery"
    assert result.run.result_count == 1
    assert result.run.finished_at == finished_at
    assert [candidate.title for candidate in candidates] == ["OS course notes"]
    assert candidates[0].discovery_run_id == result.run.run_id
    assert transitions == [TaskStatus.partial_failure]
    assert result.task.status == TaskStatus.partial_failure
    assert result.partial_failure is True
    assert result.failures == ["RSS: Adapter unavailable."]
    assert "do-not-store" not in result.model_dump_json().lower()
    assert "private.example" not in result.model_dump_json().lower()
    assert [(outcome.adapter_id, outcome.status, outcome.candidate_count) for outcome in result.adapter_outcomes] == [
        ("github_public", "succeeded", 1),
        ("rss_public", "failed", 0),
    ]
    assert [step.status for step in saved_steps] == [StepStatus.succeeded, StepStatus.retryable_failed]
    assert {event.action for event in run_events} == {
        "discovery_started",
        "adapter_discovery_completed",
        "adapter_discovery_failed",
        "discovery_partial_failure",
    }
    stored_run_data = "\n".join(
        [run.model_dump_json() for run in saved_runs]
        + [step.model_dump_json() for step in saved_steps]
        + [event.model_dump_json() for event in run_events]
    ).lower()
    assert "do-not-store" not in stored_run_data
    assert "token=" not in stored_run_data
    assert "private.example" not in stored_run_data
    assert audits == [
        {
            "actor": "system",
            "action": "public_candidate_discovery_completed",
            "task_or_resource": task.task_id,
            "result": "warning",
            "detail": "Public candidate discovery completed with metadata-only and direct-public results where allowed.",
        }
    ]


@pytest.mark.anyio
async def test_discovery_service_records_empty_success_without_marking_task_or_run_failed():
    from app.services.discovery import DiscoveryService

    task = make_keyword_task()
    saved_runs = []
    transitions = []
    now = datetime(2026, 7, 10, 9, 0, tzinfo=timezone.utc)

    def transition(current: Task, target: TaskStatus) -> Task:
        transitions.append(target)
        return current.model_copy(update={"status": target})

    service = DiscoveryService(
        get_task=lambda _task_id: task,
        discover_public=lambda _query: _empty_discovery_result(),
        replace_candidates=lambda _task_id, _items: None,
        transition_task=transition,
        candidates_for_task=lambda _task_id: [],
        record_audit=lambda **_entry: None,
        save_run=lambda run: saved_runs.append(run) or run,
        save_run_step=lambda step: step,
        append_run_event=lambda event: event,
        active_adapter_ids=lambda: ["github_public", "arxiv_public", "searxng_public"],
        identifier=lambda prefix: f"{prefix}_empty",
        now=lambda: now,
    )

    result = await service.discover(task.task_id)

    assert result.run.status == RunStatus.succeeded
    assert result.run.result_count == 0
    assert result.run.general_web_configured is True
    assert result.general_web_configured is True
    assert result.partial_failure is False
    assert transitions == [TaskStatus.reviewing]
    assert {outcome.status for outcome in result.adapter_outcomes} == {"empty"}


async def _empty_discovery_result() -> DiscoveryResult:
    return DiscoveryResult()


@pytest.mark.anyio
async def test_discovery_service_rejects_non_keyword_tasks_without_calling_adapters():
    from app.services.discovery import DiscoveryService

    task = make_keyword_task(task_type="known_path")
    calls = []
    service = DiscoveryService(
        get_task=lambda _task_id: task,
        discover_public=lambda _query: calls.append("discovery"),
        replace_candidates=lambda _task_id, _items: None,
        transition_task=lambda current, _target: current,
        candidates_for_task=lambda _task_id: [],
        record_audit=lambda **_entry: None,
    )

    with pytest.raises(ServiceConflict, match="only keyword tasks"):
        await service.discover(task.task_id)
    assert calls == []


@pytest.mark.anyio
async def test_discovery_service_persists_plan_before_execution_and_waits_for_manual_fallback():
    from app.discovery import execute_search_plan
    from app.services.discovery import DiscoveryService
    from app.services.search_intent import parse_search_intent
    from app.services.search_planner import build_search_plan

    intent = parse_search_intent('去微信公众号“牛南山”搜索“王道教材”')
    task = make_keyword_task().model_copy(
        update={
            "title": '去微信公众号“牛南山”搜索“王道教材”',
            "search_intent": intent,
        }
    )
    started_at = datetime(2026, 7, 15, 10, 0, tzinfo=timezone.utc)
    finished_at = datetime(2026, 7, 15, 10, 0, 1, tzinfo=timezone.utc)
    clock = iter([started_at, finished_at])
    identifier_counts: defaultdict[str, int] = defaultdict(int)
    saved_runs = []
    saved_steps = []
    run_events = []
    completed_writes = []
    transitions = []

    def identifier(prefix: str) -> str:
        identifier_counts[prefix] += 1
        return f"{prefix}_planned_{identifier_counts[prefix]}"

    def build_plan(current_task: Task, plan_id: str, created_at: datetime):
        assert current_task.search_intent == intent
        return build_search_plan(
            intent,
            configured_adapter_ids=[],
            plan_id=plan_id,
            created_at=created_at,
            task_id=current_task.task_id,
        )

    async def execute_plan(plan, resources, step_observer):
        assert saved_runs[-1].status == RunStatus.running
        assert saved_runs[-1].search_plan == plan
        assert {step.source_id for step in saved_steps} == {
            "local_catalog",
            "wechat_web_index",
            "wechat_manual_relay",
        }
        return await execute_search_plan(
            plan,
            resources=resources,
            environment={},
            step_observer=step_observer,
        )

    def transition(current: Task, target: TaskStatus) -> Task:
        transitions.append(target)
        return current.model_copy(update={"status": target})

    def persist_completion(candidates, steps, events, completed_run, completed_task, audit_event):
        completed_writes.append(
            (candidates, steps, events, completed_run, completed_task, audit_event)
        )

    service = DiscoveryService(
        get_task=lambda _task_id: task,
        discover_public=lambda _query: _empty_discovery_result(),
        replace_candidates=lambda _task_id, _items: None,
        transition_task=transition,
        candidates_for_task=lambda _task_id: [],
        record_audit=lambda **_entry: None,
        save_run=lambda run: saved_runs.append(run) or run,
        save_run_step=lambda step: saved_steps.append(step) or step,
        append_run_event=lambda event: run_events.append(event) or event,
        active_adapter_ids=lambda: [],
        identifier=identifier,
        now=lambda: next(clock),
        build_plan=build_plan,
        execute_plan=execute_plan,
        list_resources=lambda: [],
        persist_planned_completion=persist_completion,
    )

    result = await service.discover(task.task_id)

    assert [run.status for run in saved_runs] == [RunStatus.running]
    assert len(completed_writes) == 1
    persisted_candidates, persisted_steps, persisted_events, persisted_run, persisted_task, persisted_audit = (
        completed_writes[0]
    )
    assert persisted_candidates == []
    assert persisted_run.status == RunStatus.waiting_human
    assert persisted_task.status == TaskStatus.waiting_human
    assert persisted_audit.action == "planned_candidate_discovery_completed"
    assert persisted_audit.redacted is True
    assert result.task.status == TaskStatus.waiting_human
    assert transitions == []
    assert result.candidates == []
    assert result.local_matches == []
    assert result.search_plan == result.run.search_plan
    assert result.run.local_result_count == 0
    assert len(saved_steps) >= 6
    assert [step.source_id for step in persisted_steps] == [
        "local_catalog",
        "wechat_web_index",
        "wechat_manual_relay",
    ]
    assert [step.route_status for step in persisted_steps] == [
        "empty",
        "unconfigured",
        "manual_required",
    ]
    assert [step.status for step in persisted_steps] == [
        StepStatus.succeeded,
        StepStatus.skipped,
        StepStatus.waiting_human,
    ]
    assert [step.route_status for step in result.search_plan.steps] == [
        "empty",
        "unconfigured",
        "manual_required",
    ]
    assert {event.action for event in run_events} >= {
        "search_step_empty",
        "search_step_unconfigured",
        "search_step_manual_required",
    }
    assert {event.action for event in persisted_events} >= {
        "manual_search_relay_required",
    }
