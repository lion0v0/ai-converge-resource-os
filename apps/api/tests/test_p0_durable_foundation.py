from __future__ import annotations

from datetime import datetime, timezone
from importlib import reload

from fastapi.testclient import TestClient
import pytest

import app.main as main_module
from app.schemas import AuditEvent, Run, RunEvent, RunStatus, RunStep, StepStatus, TaskStatus


def reset_dev_state(client: TestClient) -> None:
    response = client.post("/api/dev/reset-local-state", json={"confirm": "RESET_LOCAL_STATE"})
    assert response.status_code == 200


def test_run_storage_persists_saved_run_after_app_reload():
    from app import storage

    run = Run(
        run_id="run_persist_test_001",
        task_id="task_408_os_001",
        status=RunStatus.partial_failure,
        current_step="archive_verify",
        retry_count=2,
        started_at=datetime(2026, 7, 9, 1, 0, tzinfo=timezone.utc),
        finished_at=None,
        updated_at=datetime(2026, 7, 9, 1, 5, tzinfo=timezone.utc),
    )

    storage.save_run(run)

    reloaded = reload(main_module)
    fresh_client = TestClient(reloaded.app)
    response = fresh_client.get("/api/runs/run_persist_test_001")

    assert response.status_code == 200
    assert response.json()["status"] == "partial_failure"
    assert response.json()["retry_count"] == 2


def test_planned_search_state_persists_after_app_reload(monkeypatch):
    monkeypatch.delenv("RESOURCE_OS_SEARXNG_URL", raising=False)
    client = TestClient(main_module.app)
    reset_dev_state(client)
    created = client.post(
        "/api/tasks",
        json={
            "title": '去微信公众号“牛南山”搜索“王道教材”',
            "task_type": "keyword",
        },
    )
    assert created.status_code == 200
    task_id = created.json()["task_id"]
    discovered = client.post(f"/api/tasks/{task_id}/discover")
    assert discovered.status_code == 200
    run_id = discovered.json()["run"]["run_id"]

    reloaded = reload(main_module)
    fresh_client = TestClient(reloaded.app)
    persisted_task = next(item for item in fresh_client.get("/api/tasks").json() if item["task_id"] == task_id)
    persisted_run = fresh_client.get(f"/api/runs/{run_id}").json()
    persisted_steps = fresh_client.get(f"/api/runs/{run_id}/steps").json()

    assert persisted_task["search_intent"]["platforms"] == ["wechat"]
    assert persisted_task["search_intent"]["account_or_source"] == "牛南山"
    assert persisted_run["search_plan"]["intent"] == persisted_task["search_intent"]
    assert [step["route_status"] for step in persisted_run["search_plan"]["steps"]] == [
        "empty",
        "unconfigured",
        "manual_required",
    ]
    assert [step["source_id"] for step in persisted_steps] == [
        "local_catalog",
        "wechat_web_index",
        "wechat_manual_relay",
    ]


def test_search_relay_atomic_persistence_rolls_back_candidate_when_task_write_fails(monkeypatch):
    from app import storage
    from app.demo_data import CANDIDATES

    client = TestClient(main_module.app)
    reset_dev_state(client)
    now = datetime(2026, 7, 15, tzinfo=timezone.utc)
    task = main_module.task_lookup("task_408_os_001").model_copy(
        update={"status": TaskStatus.reviewing, "updated_at": now}
    )
    candidate = CANDIDATES[0].model_copy(
        update={
            "candidate_id": "cand_atomic_relay_rollback",
            "task_id": task.task_id,
            "discovery_run_id": "run_atomic_relay_rollback",
        }
    )
    run = Run(
        run_id="run_atomic_relay_rollback",
        task_id=task.task_id,
        status=RunStatus.succeeded,
        current_step="search_relay_source_attached",
        retry_count=0,
        started_at=now,
        finished_at=now,
        updated_at=now,
        run_type="discovery",
    )
    step = RunStep(
        step_id="step_atomic_relay_rollback",
        run_id=run.run_id,
        order_index=10,
        name="search_wechat_manual_relay",
        status=StepStatus.succeeded,
        started_at=now,
        finished_at=now,
        duration_ms=0,
        source_id="wechat_manual_relay",
        target_platform="wechat",
        connector_kind="manual_relay",
        execution_mode="manual",
        route_status="found",
    )
    run_event = RunEvent(
        event_id="event_atomic_relay_rollback",
        run_id=run.run_id,
        timestamp=now,
        level="info",
        source="search.wechat_manual_relay",
        action="search_relay_source_attached",
        message="A public source was attached to the manual search route.",
        correlation_id=run.run_id,
    )
    audit = AuditEvent(
        event_id="audit_atomic_relay_rollback",
        timestamp=now,
        actor="user",
        action="search_relay_source_attached",
        task_or_resource=task.task_id,
        result="ok",
        duration_ms=0,
        redacted=True,
        detail="A public source was attached to the planned manual search route.",
    )

    def fail_task_write(*_args):
        raise RuntimeError("fail")

    monkeypatch.setattr(storage, "_save_task_override", fail_task_write)
    with pytest.raises(RuntimeError, match="fail"):
        storage.persist_search_relay_attachment(
            candidate,
            task,
            run,
            step,
            run_event,
            audit,
        )

    assert candidate.candidate_id not in {item.candidate_id for item in storage.list_discovered_candidates()}
    assert task.task_id not in storage.get_task_overrides()
    assert audit.event_id not in {item.event_id for item in storage.list_audit_events()}
    assert storage.get_run_by_id(run.run_id) is None
    assert storage.list_run_steps(run.run_id) == []
    assert storage.list_run_events(run.run_id) == []


def test_planned_discovery_atomic_persistence_rolls_back_all_terminal_records(monkeypatch):
    from app import storage
    from app.demo_data import CANDIDATES

    client = TestClient(main_module.app)
    reset_dev_state(client)
    now = datetime(2026, 7, 15, tzinfo=timezone.utc)
    task = main_module.task_lookup("task_408_os_001").model_copy(
        update={"status": TaskStatus.reviewing, "updated_at": now}
    )
    running = Run(
        run_id="run_atomic_discovery_rollback",
        task_id=task.task_id,
        status=RunStatus.running,
        current_step="executing_search_plan",
        retry_count=0,
        started_at=now,
        updated_at=now,
        run_type="discovery",
    )
    storage.save_run(running)
    completed = running.model_copy(
        update={
            "status": RunStatus.succeeded,
            "current_step": "discovery_complete",
            "finished_at": now,
        }
    )
    candidate = CANDIDATES[0].model_copy(
        update={
            "candidate_id": "cand_atomic_discovery_rollback",
            "task_id": task.task_id,
            "discovery_run_id": running.run_id,
        }
    )
    step = RunStep(
        step_id="step_atomic_discovery_rollback",
        run_id=running.run_id,
        order_index=10,
        name="search_test",
        status=StepStatus.succeeded,
        route_status="found",
        source_id="test_source",
    )
    event = RunEvent(
        event_id="event_atomic_discovery_rollback",
        run_id=running.run_id,
        timestamp=now,
        level="info",
        source="search.test_source",
        action="search_step_found",
        message="Search plan step reached a redacted terminal state.",
        correlation_id=running.run_id,
        metadata={"source_id": "test_source"},
    )
    audit = AuditEvent(
        event_id="audit_atomic_discovery_rollback",
        timestamp=now,
        actor="system",
        action="planned_candidate_discovery_completed",
        task_or_resource=task.task_id,
        result="ok",
        duration_ms=0,
        redacted=True,
        detail="Planned resource discovery completed with redacted per-source outcomes.",
    )

    def fail_task_write(*_args):
        raise RuntimeError("fail")

    monkeypatch.setattr(storage, "_save_task_override", fail_task_write)
    with pytest.raises(RuntimeError, match="fail"):
        storage.persist_planned_discovery_completion(
            [candidate],
            [step],
            [event],
            completed,
            task,
            audit,
        )

    assert candidate.candidate_id not in {item.candidate_id for item in storage.list_discovered_candidates()}
    assert storage.get_run_by_id(running.run_id).status == RunStatus.running
    assert storage.list_run_steps(running.run_id) == []
    assert storage.list_run_events(running.run_id) == []
    assert task.task_id not in storage.get_task_overrides()
    assert audit.event_id not in {item.event_id for item in storage.list_audit_events()}


def test_run_task_cancel_rolls_back_when_audit_persistence_fails(monkeypatch):
    from app import storage
    from app.main import app, task_lookup

    reset_dev_state(TestClient(app))

    run = storage.get_run_by_id("run_waiting_001")
    task = task_lookup(run.task_id)
    cancelled_at = datetime(2026, 7, 11, tzinfo=timezone.utc)
    cancelled_run = run.model_copy(
        update={
            "status": RunStatus.cancelled,
            "current_step": "cancelled_by_user",
            "finished_at": cancelled_at,
            "updated_at": cancelled_at,
        }
    )
    cancelled_task = task.model_copy(
        update={
            "status": TaskStatus.cancelled,
            "current_stage": "cancelled",
            "updated_at": cancelled_at,
        }
    )
    audit = AuditEvent(
        event_id="audit_cancel_rollback",
        timestamp=cancelled_at,
        actor="user",
        action="run_cancelled",
        task_or_resource=run.run_id,
        result="ok",
        duration_ms=0,
        redacted=True,
        detail="Pending or waiting acquisition run cancelled by the user.",
    )
    audit_ids_before = {event.event_id for event in storage.list_audit_events()}

    monkeypatch.setattr(AuditEvent, "model_dump_json", lambda self: (_ for _ in ()).throw(OSError("audit unavailable")))

    with pytest.raises(OSError, match="audit unavailable"):
        storage.cancel_run_and_task_with_audit(cancelled_run, cancelled_task, audit)

    assert storage.get_run_by_id(run.run_id).status == RunStatus.waiting_human
    assert storage.get_task_overrides().get(task.task_id) is None
    audit_ids_after = {event.event_id for event in storage.list_audit_events()}
    assert audit_ids_after == audit_ids_before
    assert audit.event_id not in audit_ids_after


def test_adapter_health_check_updates_persisted_checked_at():
    client = TestClient(main_module.app)
    first = client.post("/api/source-adapters/github/health-check")
    assert first.status_code == 200
    first_checked_at = first.json()["checked_at"]

    reloaded = reload(main_module)
    fresh_client = TestClient(reloaded.app)
    adapters = fresh_client.get("/api/source-adapters")

    assert adapters.status_code == 200
    github = next(item for item in adapters.json() if item["adapter_id"] == "github")
    assert github["health"]["checked_at"] == first_checked_at


def test_manifest_validation_history_persists_validation_jobs():
    client = TestClient(main_module.app)
    validation = client.post("/api/manifest/validate", json={"resource_ids": ["res_os_001"]})
    assert validation.status_code == 200
    validation_id = validation.json()["validation_id"]

    history = client.get("/api/manifest/validations")
    assert history.status_code == 200
    assert validation_id in [item["validation_id"] for item in history.json()]

    reloaded = reload(main_module)
    fresh_client = TestClient(reloaded.app)
    history_after_reload = fresh_client.get("/api/manifest/validations")

    assert history_after_reload.status_code == 200
    assert validation_id in [item["validation_id"] for item in history_after_reload.json()]


def test_manifest_validation_blocks_resources_without_a_durable_archive_record():
    from app import storage

    client = TestClient(main_module.app)
    reset_dev_state(client)
    with storage._connect() as connection:
        connection.execute("DELETE FROM archive_records WHERE resource_id = ?", ("res_os_001",))

    validation = client.post("/api/manifest/validate", json={"resource_ids": ["res_os_001"]})

    assert validation.status_code == 200
    payload = validation.json()
    assert payload["status"] == "blocked"
    assert {issue["code"] for issue in payload["errors"]} == {"archive_record_missing"}


def test_candidate_decision_appends_persisted_audit_event():
    client = TestClient(main_module.app)
    before = client.get("/api/audit-events")
    assert before.status_code == 200
    before_ids = {item["event_id"] for item in before.json()}

    decision = client.patch("/api/candidates/cand_linux_repo_002/decision", json={"decision": "confirmed"})
    assert decision.status_code == 200

    after = client.get("/api/audit-events")
    assert after.status_code == 200
    new_events = [item for item in after.json() if item["event_id"] not in before_ids]

    assert new_events
    assert new_events[0]["actor"] == "user"
    assert new_events[0]["redacted"] is True
    assert "cand_linux_repo_002" in new_events[0]["task_or_resource"]


def test_dev_reset_reseeds_operational_tables_and_removes_transient_durable_rows():
    from app import storage

    client = TestClient(main_module.app)
    reset_dev_state(client)
    run = Run(
        run_id="run_reset_transient_001",
        task_id="task_408_os_001",
        status=RunStatus.partial_failure,
        current_step="archive_verify",
        retry_count=1,
        started_at=datetime(2026, 7, 9, 2, 0, tzinfo=timezone.utc),
        finished_at=None,
        updated_at=datetime(2026, 7, 9, 2, 3, tzinfo=timezone.utc),
    )
    storage.save_run(run)
    validation = client.post("/api/manifest/validate", json={"resource_ids": ["res_os_001"]})
    assert validation.status_code == 200
    validation_id = validation.json()["validation_id"]
    decision = client.patch("/api/candidates/cand_linux_repo_002/decision", json={"decision": "confirmed"})
    assert decision.status_code == 200

    reset = client.post("/api/dev/reset-local-state", json={"confirm": "RESET_LOCAL_STATE"})

    assert reset.status_code == 200
    payload = reset.json()
    assert payload["cleared"]["runs"] >= 1
    assert payload["cleared"]["manifest_validations"] >= 1
    assert payload["cleared"]["audit_events"] >= 1
    missing_run = client.get("/api/runs/run_reset_transient_001")
    assert missing_run.status_code == 404
    seeded_run = client.get("/api/runs/run_successful_001")
    assert seeded_run.status_code == 200
    validation_history = client.get("/api/manifest/validations")
    assert validation_history.status_code == 200
    assert validation_id not in [item["validation_id"] for item in validation_history.json()]
    audit_events = client.get("/api/audit-events")
    assert audit_events.status_code == 200
    assert all(item["action"] != "candidate_decision_updated" for item in audit_events.json())


def test_manual_relay_confirmation_appends_redacted_audit_event():
    client = TestClient(main_module.app)
    reset_dev_state(client)
    created = client.post(
        "/api/tasks",
        json={
            "title": "manual relay audit source",
            "task_type": "known_path",
            "source_url": "https://open.example.edu/manual-relay-audit.pdf",
        },
    )
    assert created.status_code == 200
    task_id = created.json()["task_id"]
    candidate = next(item for item in client.get("/api/candidates").json() if item["task_id"] == task_id)
    before = client.get("/api/audit-events")
    assert before.status_code == 200
    before_ids = {item["event_id"] for item in before.json()}

    confirmed = client.post(
        f"/api/tasks/{task_id}/relay/confirm",
        json={"candidate_id": candidate["candidate_id"]},
        headers={"Idempotency-Key": "durable-manual-relay-confirm-key"},
    )

    assert confirmed.status_code == 200
    after = client.get("/api/audit-events")
    assert after.status_code == 200
    new_events = [item for item in after.json() if item["event_id"] not in before_ids]
    assert any(
        item["action"] == "manual_relay_confirmed"
        and item["task_or_resource"] == task_id
        and item["actor"] == "user"
        and item["redacted"] is True
        for item in new_events
    )


def test_source_adapter_health_check_appends_redacted_audit_event():
    client = TestClient(main_module.app)
    reset_dev_state(client)
    before = client.get("/api/audit-events")
    assert before.status_code == 200
    before_ids = {item["event_id"] for item in before.json()}

    checked = client.post("/api/source-adapters/github/health-check")

    assert checked.status_code == 200
    after = client.get("/api/audit-events")
    assert after.status_code == 200
    new_events = [item for item in after.json() if item["event_id"] not in before_ids]
    assert any(
        item["action"] == "adapter_health_checked"
        and item["task_or_resource"] == "github"
        and item["actor"] == "system"
        and item["redacted"] is True
        for item in new_events
    )


def test_task_status_transition_endpoint_guards_invalid_jump_and_persists_valid_step():
    client = TestClient(main_module.app)
    reset_dev_state(client)
    created = client.post(
        "/api/tasks",
        json={"title": "guarded transition source", "task_type": "keyword"},
    )
    assert created.status_code == 200
    task_id = created.json()["task_id"]

    invalid = client.patch(f"/api/tasks/{task_id}/status", json={"status": "exported"})
    assert invalid.status_code == 409

    valid = client.patch(f"/api/tasks/{task_id}/status", json={"status": "reviewing"})
    assert valid.status_code == 200
    assert valid.json()["status"] == "reviewing"
    dashboard = client.get("/api/dashboard")
    assert dashboard.status_code == 200
    task = next(item for item in dashboard.json()["tasks"] if item["task_id"] == task_id)
    assert task["status"] == "reviewing"


def test_create_task_appends_redacted_audit_event():
    client = TestClient(main_module.app)
    reset_dev_state(client)
    before = client.get("/api/audit-events")
    assert before.status_code == 200
    before_ids = {item["event_id"] for item in before.json()}

    created = client.post(
        "/api/tasks",
        json={"title": "audit task creation", "task_type": "keyword"},
    )

    assert created.status_code == 200
    task_id = created.json()["task_id"]
    after = client.get("/api/audit-events")
    assert after.status_code == 200
    new_events = [item for item in after.json() if item["event_id"] not in before_ids]
    assert any(
        item["action"] == "task_created"
        and item["task_or_resource"] == task_id
        and item["actor"] == "user"
        and item["redacted"] is True
        for item in new_events
    )


def test_run_retry_appends_redacted_audit_event():
    from app import storage

    client = TestClient(main_module.app)
    reset_dev_state(client)
    retryable = Run(
        run_id="run_retry_audit_001",
        task_id="task_408_os_001",
        status=RunStatus.failed,
        current_step="download",
        retry_count=0,
        started_at=datetime(2026, 7, 9, 3, 0, tzinfo=timezone.utc),
        finished_at=datetime(2026, 7, 9, 3, 1, tzinfo=timezone.utc),
        updated_at=datetime(2026, 7, 9, 3, 1, tzinfo=timezone.utc),
    )
    storage.save_run(retryable)
    before = client.get("/api/audit-events")
    assert before.status_code == 200
    before_ids = {item["event_id"] for item in before.json()}

    retried = client.post("/api/runs/run_retry_audit_001/retry")

    assert retried.status_code == 200
    after = client.get("/api/audit-events")
    assert after.status_code == 200
    new_events = [item for item in after.json() if item["event_id"] not in before_ids]
    assert any(
        item["action"] == "run_retry_requested"
        and item["task_or_resource"] == "run_retry_audit_001"
        and item["actor"] == "user"
        and item["redacted"] is True
        for item in new_events
    )


def test_archive_verify_appends_redacted_audit_event():
    client = TestClient(main_module.app)
    reset_dev_state(client)
    before = client.get("/api/audit-events")
    assert before.status_code == 200
    before_ids = {item["event_id"] for item in before.json()}

    verified = client.post("/api/archive-records/arch_res_os_001/verify")

    assert verified.status_code == 200
    after = client.get("/api/audit-events")
    assert after.status_code == 200
    new_events = [item for item in after.json() if item["event_id"] not in before_ids]
    assert any(
        item["action"] == "archive_record_verified"
        and item["task_or_resource"] == "arch_res_os_001"
        and item["actor"] == "system"
        and item["redacted"] is True
        for item in new_events
    )


def test_account_metadata_create_appends_redacted_audit_event():
    client = TestClient(main_module.app)
    reset_dev_state(client)
    before = client.get("/api/audit-events")
    assert before.status_code == 200
    before_ids = {item["event_id"] for item in before.json()}

    created = client.post(
        "/api/account-metadata",
        json={
            "site": "Zotero",
            "account_label": "research-library",
            "sensitive_flow": "manual relay",
            "notes": "metadata only",
        },
    )

    assert created.status_code == 200
    after = client.get("/api/audit-events")
    assert after.status_code == 200
    new_events = [item for item in after.json() if item["event_id"] not in before_ids]
    assert any(
        item["action"] == "account_metadata_upserted"
        and item["task_or_resource"] == "Zotero:research-library"
        and item["actor"] == "user"
        and item["redacted"] is True
        for item in new_events
    )


def test_manifest_validate_appends_redacted_audit_event():
    client = TestClient(main_module.app)
    reset_dev_state(client)
    before = client.get("/api/audit-events")
    assert before.status_code == 200
    before_ids = {item["event_id"] for item in before.json()}

    validation = client.post("/api/manifest/validate", json={"resource_ids": ["res_os_001"]})

    assert validation.status_code == 200
    validation_id = validation.json()["validation_id"]
    after = client.get("/api/audit-events")
    assert after.status_code == 200
    new_events = [item for item in after.json() if item["event_id"] not in before_ids]
    assert any(
        item["action"] == "manifest_validated"
        and item["task_or_resource"] == validation_id
        and item["actor"] == "system"
        and item["result"] == validation.json()["status"]
        and item["redacted"] is True
        for item in new_events
    )


def test_manifest_export_appends_success_and_blocked_audit_events():
    client = TestClient(main_module.app)
    reset_dev_state(client)
    before = client.get("/api/audit-events")
    assert before.status_code == 200
    before_ids = {item["event_id"] for item in before.json()}

    export_preview = client.post("/api/manifest/preview", json={"resource_ids": ["res_os_002"]})
    blocked_preview = client.post("/api/manifest/preview", json={"resource_ids": ["res_invalid_sha_001"]})
    assert export_preview.status_code == 200
    assert blocked_preview.status_code == 200
    exported = client.post(
        "/api/manifest/exports",
        json={
            "resource_ids": export_preview.json()["validation"]["resource_ids"],
            "preview_id": export_preview.json()["preview_id"],
            "selection_digest": export_preview.json()["selection_digest"],
        },
        headers={"Idempotency-Key": "p0-manifest-export-key"},
    )
    blocked = client.post(
        "/api/manifest/exports",
        json={
            "resource_ids": blocked_preview.json()["validation"]["resource_ids"],
            "preview_id": blocked_preview.json()["preview_id"],
            "selection_digest": blocked_preview.json()["selection_digest"],
        },
        headers={"Idempotency-Key": "p0-manifest-blocked-key"},
    )

    assert exported.status_code == 200
    assert blocked.status_code == 409
    after = client.get("/api/audit-events")
    assert after.status_code == 200
    new_events = [item for item in after.json() if item["event_id"] not in before_ids]
    assert any(
        item["action"] == "manifest_exported"
        and item["task_or_resource"] == "manifest"
        and item["actor"] == "system"
        and item["result"] == "ok"
        for item in new_events
    )
    assert any(
        item["action"] == "manifest_export_blocked"
        and item["task_or_resource"] == "manifest"
        and item["actor"] == "system"
        and item["result"] == "blocked"
        and item["redacted"] is True
        for item in new_events
    )
