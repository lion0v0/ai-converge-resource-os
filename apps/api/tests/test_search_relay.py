from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from app.schemas import (
    Run,
    RunStatus,
    SearchIntent,
    SearchPlan,
    SearchPlanStep,
    SearchRelaySourceRequest,
    Task,
    TaskStatus,
)
from app.services.errors import ServiceConflict


NOW = datetime(2026, 7, 15, 12, 0, tzinfo=timezone.utc)


def make_task(
    *,
    task_id: str = "task_search_relay",
    task_type: str = "keyword",
    status: TaskStatus = TaskStatus.waiting_human,
) -> Task:
    return Task(
        task_id=task_id,
        title="Find operating systems course material",
        task_type=task_type,
        source_url=(
            "https://public.example.edu/known-source"
            if task_type != "keyword"
            else None
        ),
        status=status,
        current_stage="waiting_manual_relay",
        risk_level="info",
        created_at=NOW - timedelta(minutes=5),
        updated_at=NOW - timedelta(minutes=1),
    )


def make_plan(
    task: Task,
    *,
    platform: str = "wechat",
    route_status: str = "manual_required",
) -> SearchPlan:
    return SearchPlan(
        plan_id=f"plan_{platform}",
        task_id=task.task_id,
        intent=SearchIntent(
            mode="platform_specific",
            platforms=[platform],
            keywords=["operating systems"],
            resource_types=["any"],
            include_local=False,
            access_expectation="manual_relay_allowed",
            parse_confidence=100,
        ),
        steps=[
            SearchPlanStep(
                step_id=f"step_{platform}_manual",
                source_id=f"{platform}_manual_relay",
                display_name=f"{platform} manual relay",
                target_platform=platform,
                connector_kind="manual_relay",
                execution_mode="manual",
                activation="on_empty_or_unavailable",
                query_summary="operating systems",
                reason=f"Use the planned {platform} manual route.",
                availability="ready",
                route_status=route_status,
                next_action=f"Open {platform} public search",
            )
        ],
        created_at=NOW - timedelta(minutes=4),
    )


def make_run(
    task: Task,
    *,
    run_id: str = "run_search_relay",
    plan: SearchPlan | None = None,
    started_at: datetime | None = None,
) -> Run:
    timestamp = started_at or NOW - timedelta(minutes=3)
    return Run(
        run_id=run_id,
        task_id=task.task_id,
        status=RunStatus.waiting_human,
        current_step="waiting_manual_search_relay",
        retry_count=0,
        started_at=timestamp,
        updated_at=timestamp,
        run_type="discovery",
        search_plan=plan,
    )


def make_service(
    task: Task,
    runs: list[Run],
    writes: list[tuple],
    *,
    candidates=None,
    steps=None,
):
    from app.services.search_relay import SearchRelayService

    candidates = [] if candidates is None else candidates
    steps = [] if steps is None else steps

    def persist_attachment(candidate, updated_task, updated_run, updated_step, run_event, audit_event) -> None:
        candidates.append(candidate)
        writes.append(
            (
                "persist",
                candidate,
                updated_task,
                updated_run,
                updated_step,
                run_event,
                audit_event,
            )
        )

    return SearchRelayService(
        get_task=lambda task_id: task if task_id == task.task_id else None,
        list_runs=lambda: runs,
        list_candidates=lambda task_id: [
            candidate for candidate in candidates if candidate.task_id == task_id
        ],
        list_steps=lambda run_id: [step for step in steps if step.run_id == run_id],
        persist_attachment=persist_attachment,
        identifier=lambda prefix: f"{prefix}_test",
        now=lambda: NOW,
    )


@pytest.mark.parametrize(
    ("task_type", "status", "expected_code"),
    [
        ("known_path", TaskStatus.waiting_human, "SEARCH_RELAY_UNSUPPORTED_TASK"),
        ("keyword", TaskStatus.searching, "SEARCH_RELAY_NOT_WAITING"),
    ],
)
def test_search_relay_rejects_unsupported_task_or_state_without_writes(
    task_type: str,
    status: TaskStatus,
    expected_code: str,
):
    task = make_task(task_type=task_type, status=status)
    writes: list[tuple] = []
    service = make_service(task, [make_run(task, plan=make_plan(task))], writes)

    with pytest.raises(ServiceConflict) as raised:
        service.attach_source(
            task.task_id,
            SearchRelaySourceRequest(
                source_url="https://mp.weixin.qq.com/s/public-article"
            ),
        )

    assert raised.value.code == expected_code
    assert writes == []


@pytest.mark.parametrize("runs", [[], None])
def test_search_relay_requires_latest_owned_discovery_run_with_plan_without_writes(
    runs: list[Run] | None,
):
    task = make_task()
    other_task = make_task(task_id="task_other")
    available_runs = (
        [make_run(task, plan=None)]
        if runs is None
        else [
            make_run(
                other_task,
                run_id="run_other_task",
                plan=make_plan(other_task),
            )
        ]
    )
    writes: list[tuple] = []
    service = make_service(task, available_runs, writes)

    with pytest.raises(ServiceConflict) as raised:
        service.attach_source(
            task.task_id,
            SearchRelaySourceRequest(
                source_url="https://mp.weixin.qq.com/s/public-article"
            ),
        )

    assert raised.value.code == "SEARCH_RELAY_PLAN_UNAVAILABLE"
    assert writes == []


@pytest.mark.parametrize(
    "source_url",
    [
        "https://github.com/example/not-wechat",
        "https://www.bilibili.com/video/BV1-not-wechat",
        "https://mp.weixin.qq.com.evil.example/s/lookalike",
        "https://evil.mp.weixin.qq.com/s/unlisted-subdomain",
    ],
)
def test_search_relay_rejects_unplanned_or_unlisted_hosts_without_writes(
    source_url: str,
):
    task = make_task()
    writes: list[tuple] = []
    service = make_service(task, [make_run(task, plan=make_plan(task))], writes)

    with pytest.raises(ServiceConflict) as raised:
        service.attach_source(
            task.task_id,
            SearchRelaySourceRequest(source_url=source_url),
        )

    assert raised.value.code == "SEARCH_RELAY_SOURCE_DOMAIN_MISMATCH"
    assert writes == []


@pytest.mark.parametrize(
    ("platform", "source_url", "relay_kind", "resource_type"),
    [
        ("wechat", "https://mp.weixin.qq.com/s/article", "restricted_content", "web"),
        ("bilibili", "https://bilibili.com/video/BV1", "restricted_content", "video"),
        ("bilibili", "https://www.bilibili.com/video/BV2", "restricted_content", "video"),
        ("bilibili", "https://m.bilibili.com/video/BV3", "restricted_content", "video"),
        ("zhihu", "https://zhihu.com/question/1", "restricted_content", "web"),
        ("zhihu", "https://www.zhihu.com/question/2", "restricted_content", "web"),
        ("zhihu", "https://zhuanlan.zhihu.com/p/3", "restricted_content", "web"),
        ("csdn", "https://csdn.net/article/1", "restricted_content", "web"),
        ("csdn", "https://www.csdn.net/article/2", "restricted_content", "web"),
        ("csdn", "https://blog.csdn.net/example/article/3", "restricted_content", "web"),
        ("gitee", "https://gitee.com/example/repo", "platform_search", "repo"),
        ("gitee", "https://www.gitee.com/example/repo", "platform_search", "repo"),
        ("baidu_netdisk", "https://pan.baidu.com/s/public", "netdisk_share", "web"),
        ("quark_netdisk", "https://pan.quark.cn/s/public", "netdisk_share", "web"),
    ],
)
def test_search_relay_accepts_only_explicit_planned_platform_hosts(
    platform: str,
    source_url: str,
    relay_kind: str,
    resource_type: str,
):
    task = make_task()
    plan = make_plan(task, platform=platform)
    writes: list[tuple] = []
    service = make_service(task, [make_run(task, plan=plan)], writes)

    result = service.attach_source(
        task.task_id,
        SearchRelaySourceRequest(source_url=source_url),
    )

    assert result.candidate.target_platform == platform
    assert result.candidate.manual_relay_kind == relay_kind
    assert result.candidate.resource_type == resource_type


def test_search_relay_uses_latest_task_run_and_persists_one_atomic_attachment():
    task = make_task()
    older = make_run(
        task,
        run_id="run_older",
        plan=make_plan(task, platform="wechat"),
        started_at=NOW - timedelta(minutes=4),
    )
    latest = make_run(
        task,
        run_id="run_latest",
        plan=make_plan(task, platform="bilibili"),
        started_at=NOW - timedelta(minutes=2),
    )
    other_task = make_task(task_id="task_other")
    newer_other_task = make_run(
        other_task,
        run_id="run_newer_other_task",
        plan=make_plan(other_task, platform="wechat"),
        started_at=NOW - timedelta(minutes=1),
    )
    source_url = "https://www.bilibili.com/video/BV1-public?ref=private-marker"
    writes: list[tuple] = []
    service = make_service(task, [older, newer_other_task, latest], writes)

    result = service.attach_source(
        task.task_id,
        SearchRelaySourceRequest(source_url=source_url),
    )

    assert [entry[0] for entry in writes] == ["persist"]
    (
        _,
        persisted_candidate,
        persisted_task,
        persisted_run,
        persisted_step,
        persisted_event,
        persisted_audit,
    ) = writes[0]
    assert persisted_candidate == result.candidate
    candidate = result.candidate
    assert candidate.candidate_id.startswith("cand_search_relay_")
    assert candidate.task_id == task.task_id
    assert candidate.discovery_run_id == latest.run_id
    assert candidate.source_url == source_url
    assert candidate.target_platform == "bilibili"
    assert candidate.route_reason == latest.search_plan.steps[0].reason
    assert candidate.acquisition_method == "manual_relay"
    assert candidate.result_origin == "manual_relay"
    assert candidate.manual_relay_kind == "restricted_content"
    assert candidate.authorization_status == "unknown"
    assert candidate.duplicate_risk == "info"
    assert candidate.risk_level == "info"
    assert candidate.updated_at == NOW
    assert persisted_task == result.task
    assert result.task.status == TaskStatus.reviewing
    assert persisted_run.status == RunStatus.succeeded
    assert persisted_run.search_plan.steps[0].route_status == "found"
    assert persisted_step.route_status == "found"
    assert persisted_step.status == "succeeded"
    assert persisted_event.action == "search_relay_source_attached"
    assert persisted_event.metadata["candidate_id"] == candidate.candidate_id

    assert persisted_audit.actor == "user"
    assert persisted_audit.action == "search_relay_source_attached"
    assert persisted_audit.task_or_resource == task.task_id
    assert persisted_audit.result == "ok"
    assert persisted_audit.redacted is True
    assert persisted_audit.detail == "A public source was attached to the planned manual search route."
    serialized_audit = persisted_audit.model_dump_json().lower()
    assert source_url.lower() not in serialized_audit
    assert "bilibili.com" not in serialized_audit
    assert "private-marker" not in serialized_audit


@pytest.mark.parametrize("status", [TaskStatus.reviewing, TaskStatus.partial_failure])
def test_search_relay_accepts_open_review_states_when_manual_step_remains(status):
    task = make_task(status=status)
    writes: list[tuple] = []
    service = make_service(task, [make_run(task, plan=make_plan(task))], writes)

    result = service.attach_source(
        task.task_id,
        SearchRelaySourceRequest(source_url="https://mp.weixin.qq.com/s/recovered"),
    )

    assert result.task.status == TaskStatus.reviewing
    assert len(writes) == 1


def test_search_relay_normalizes_url_and_replays_without_duplicate_side_effects():
    task = make_task()
    writes: list[tuple] = []
    candidates = []
    service = make_service(
        task,
        [make_run(task, plan=make_plan(task))],
        writes,
        candidates=candidates,
    )

    first = service.attach_source(
        task.task_id,
        SearchRelaySourceRequest(
            source_url="HTTPS://MP.WEIXIN.QQ.COM:443/s/recovered/?b=2&a=1#section"
        ),
    )
    second = service.attach_source(
        task.task_id,
        SearchRelaySourceRequest(
            source_url="https://mp.weixin.qq.com/s/recovered?a=1&b=2"
        ),
    )

    assert first.candidate == second.candidate
    assert first.candidate.source_url == "https://mp.weixin.qq.com/s/recovered?a=1&b=2"
    assert len(writes) == 1
