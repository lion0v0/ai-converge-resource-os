from __future__ import annotations

from datetime import datetime, timezone

import pytest

from app.demo_data import ARCHIVE_RECORDS
from app.schemas import ArchiveVerifyIssue, RiskLevel, Run, RunStatus, Task, TaskStatus
from app.services.errors import ServiceConflict, ServicePersistenceError


def test_execution_service_queues_retry_only_after_persisting_the_updated_run():
    from app.services.execution import ExecutionService

    run = Run(
        run_id="run_execution_service_retry",
        task_id="task_408_os_001",
        status=RunStatus.failed,
        current_step="download",
        retry_count=2,
        started_at=datetime(2026, 7, 10, tzinfo=timezone.utc),
        finished_at=datetime(2026, 7, 10, 0, 1, tzinfo=timezone.utc),
        updated_at=datetime(2026, 7, 10, 0, 1, tzinfo=timezone.utc),
    )
    operations = []
    service = ExecutionService(
        list_runs=lambda: [run],
        get_run=lambda run_id: run if run_id == run.run_id else None,
        list_steps=lambda _run_id: [],
        list_events=lambda _run_id: [],
        save_run=lambda updated: operations.append(("save", updated)) or updated,
        get_archive=lambda _archive_id: None,
        archive_file_issues=lambda _record: [],
        save_archive_health=lambda health: health,
        record_audit=lambda **entry: operations.append(("audit", entry)),
        now=lambda: datetime(2026, 7, 10, 0, 2, tzinfo=timezone.utc),
    )

    updated = service.retry(run.run_id)

    assert updated.status == RunStatus.queued
    assert updated.current_step == "queued_for_retry"
    assert updated.retry_count == 3
    assert operations[0][0] == "save"
    assert operations[1] == (
        "audit",
        {
            "actor": "user",
            "action": "run_retry_requested",
            "task_or_resource": run.run_id,
            "result": "ok",
            "detail": "Retry queued for a failed or partially failed acquisition run.",
        },
    )

    non_retryable = run.model_copy(update={"status": RunStatus.succeeded})
    blocked = ExecutionService(
        list_runs=lambda: [non_retryable],
        get_run=lambda _run_id: non_retryable,
        list_steps=lambda _run_id: [],
        list_events=lambda _run_id: [],
        save_run=lambda updated: updated,
        get_archive=lambda _archive_id: None,
        archive_file_issues=lambda _record: [],
        save_archive_health=lambda health: health,
        record_audit=lambda **_entry: None,
        now=lambda: datetime(2026, 7, 10, 0, 2, tzinfo=timezone.utc),
    )
    with pytest.raises(ServiceConflict, match="run is not retryable"):
        blocked.retry(non_retryable.run_id)


def test_execution_service_requires_discovery_reruns_to_create_a_new_run():
    from app.services.execution import ExecutionService

    run = Run(
        run_id="run_discovery_retry",
        task_id="task_discovery_retry",
        status=RunStatus.partial_failure,
        current_step="discovery_partial_failure",
        retry_count=0,
        started_at=datetime(2026, 7, 10, tzinfo=timezone.utc),
        finished_at=datetime(2026, 7, 10, 0, 1, tzinfo=timezone.utc),
        updated_at=datetime(2026, 7, 10, 0, 1, tzinfo=timezone.utc),
        run_type="discovery",
    )
    writes = []
    service = ExecutionService(
        list_runs=lambda: [run],
        get_run=lambda _run_id: run,
        list_steps=lambda _run_id: [],
        list_events=lambda _run_id: [],
        save_run=lambda updated: writes.append(updated) or updated,
        get_archive=lambda _archive_id: None,
        archive_file_issues=lambda _record: [],
        save_archive_health=lambda health: health,
        record_audit=lambda **_entry: None,
        now=lambda: datetime(2026, 7, 10, 0, 2, tzinfo=timezone.utc),
    )

    with pytest.raises(ServiceConflict, match="rerun through task discovery"):
        service.retry(run.run_id)
    assert writes == []


def test_execution_service_cancels_only_pending_or_waiting_runs_after_persisting_the_update():
    from app.services.execution import ExecutionService

    run = Run(
        run_id="run_execution_service_cancel",
        task_id="task_408_os_001",
        status=RunStatus.waiting_human,
        current_step="manual_relay",
        retry_count=0,
        started_at=datetime(2026, 7, 10, tzinfo=timezone.utc),
        finished_at=None,
        updated_at=datetime(2026, 7, 10, tzinfo=timezone.utc),
    )
    operations = []
    cancelled_at = datetime(2026, 7, 10, 0, 2, tzinfo=timezone.utc)
    task = Task(
        task_id=run.task_id,
        title="Manual relay task",
        task_type="known_path",
        status=TaskStatus.waiting_human,
        current_stage="waiting_manual_relay",
        risk_level=RiskLevel.safe,
        created_at=datetime(2026, 7, 10, tzinfo=timezone.utc),
        updated_at=datetime(2026, 7, 10, tzinfo=timezone.utc),
    )
    service = ExecutionService(
        list_runs=lambda: [run],
        get_run=lambda run_id: run if run_id == run.run_id else None,
        list_steps=lambda _run_id: [],
        list_events=lambda _run_id: [],
        save_run=lambda updated: operations.append(("save", updated)) or updated,
        get_archive=lambda _archive_id: None,
        archive_file_issues=lambda _record: [],
        save_archive_health=lambda health: health,
        record_audit=lambda **entry: operations.append(("audit", entry)),
        now=lambda: cancelled_at,
        get_task=lambda task_id: task if task_id == task.task_id else None,
        commit_cancel=lambda updated_run, updated_task, audit: operations.append(
            ("commit", updated_run, updated_task, audit)
        )
        or updated_run,
    )

    updated = service.cancel(run.run_id)

    assert updated.status == RunStatus.cancelled
    assert updated.current_step == "cancelled_by_user"
    assert updated.finished_at == cancelled_at
    assert updated.updated_at == cancelled_at
    assert len(operations) == 1
    _, committed_run, committed_task, audit = operations[0]
    assert committed_run == updated
    assert committed_task.status == TaskStatus.cancelled
    assert committed_task.current_stage == "cancelled"
    assert audit.action == "run_cancelled"
    assert audit.task_or_resource == run.run_id
    assert audit.redacted is True
    assert audit.detail == "Pending or waiting acquisition run cancelled by the user."

    running = run.model_copy(update={"status": RunStatus.running})
    blocked = ExecutionService(
        list_runs=lambda: [running],
        get_run=lambda _run_id: running,
        list_steps=lambda _run_id: [],
        list_events=lambda _run_id: [],
        save_run=lambda updated: updated,
        get_archive=lambda _archive_id: None,
        archive_file_issues=lambda _record: [],
        save_archive_health=lambda health: health,
        record_audit=lambda **_entry: None,
        now=lambda: cancelled_at,
    )
    with pytest.raises(ServiceConflict, match="run is not cancellable"):
        blocked.cancel(running.run_id)

    terminal = run.model_copy(update={"status": RunStatus.succeeded})
    blocked_terminal = ExecutionService(
        list_runs=lambda: [terminal],
        get_run=lambda _run_id: terminal,
        list_steps=lambda _run_id: [],
        list_events=lambda _run_id: [],
        save_run=lambda updated: updated,
        get_archive=lambda _archive_id: None,
        archive_file_issues=lambda _record: [],
        save_archive_health=lambda health: health,
        record_audit=lambda **_entry: None,
        now=lambda: cancelled_at,
    )
    with pytest.raises(ServiceConflict, match="run is not cancellable"):
        blocked_terminal.cancel(terminal.run_id)


def test_execution_service_verifies_archive_and_records_the_result_status():
    from app.services.execution import ExecutionService

    record = ARCHIVE_RECORDS[0]
    audits = []
    service = ExecutionService(
        list_runs=lambda: [],
        get_run=lambda _run_id: None,
        list_steps=lambda _run_id: [],
        list_events=lambda _run_id: [],
        save_run=lambda run: run,
        get_archive=lambda archive_id: record if archive_id == record.archive_id else None,
        archive_file_issues=lambda _record: [
            ArchiveVerifyIssue(code="sha256_mismatch", message="Checksum changed.", severity="blocked")
        ],
        save_archive_health=lambda health: health,
        record_audit=lambda **entry: audits.append(entry),
        now=lambda: datetime(2026, 7, 10, tzinfo=timezone.utc),
    )

    result = service.verify_archive(record.archive_id)

    assert result.status == "blocked"
    assert [issue.code for issue in result.issues] == ["sha256_mismatch", "integrity_status"]
    assert audits == [
        {
            "actor": "system",
            "action": "archive_record_verified",
            "task_or_resource": record.archive_id,
            "result": "blocked",
            "detail": "Archive verification completed with status blocked.",
        }
    ]


def test_execution_service_persists_archive_health_before_appending_audit():
    from app.services.execution import ExecutionService

    record = ARCHIVE_RECORDS[1]
    operations = []
    service = ExecutionService(
        list_runs=lambda: [],
        get_run=lambda _run_id: None,
        list_steps=lambda _run_id: [],
        list_events=lambda _run_id: [],
        save_run=lambda run: run,
        get_archive=lambda archive_id: record if archive_id == record.archive_id else None,
        archive_file_issues=lambda _record: [],
        save_archive_health=lambda health: operations.append(("health", health)) or health,
        record_audit=lambda **entry: operations.append(("audit", entry)),
        now=lambda: datetime(2026, 7, 10, tzinfo=timezone.utc),
    )

    result = service.verify_archive(record.archive_id)

    assert result.status == "valid"
    assert operations[0][0] == "health"
    assert operations[0][1].archive_id == record.archive_id
    assert operations[0][1].resource_id == record.resource_id
    assert operations[0][1].status == "valid"
    assert operations[1][0] == "audit"


def test_execution_service_does_not_append_audit_when_health_persistence_fails():
    from app.services.execution import ExecutionService

    record = ARCHIVE_RECORDS[1]
    audits = []

    def fail_to_save_health(_health):
        raise OSError("archive health storage unavailable")

    service = ExecutionService(
        list_runs=lambda: [],
        get_run=lambda _run_id: None,
        list_steps=lambda _run_id: [],
        list_events=lambda _run_id: [],
        save_run=lambda run: run,
        get_archive=lambda archive_id: record if archive_id == record.archive_id else None,
        archive_file_issues=lambda _record: [],
        save_archive_health=fail_to_save_health,
        record_audit=lambda **entry: audits.append(entry),
        now=lambda: datetime(2026, 7, 10, tzinfo=timezone.utc),
    )

    with pytest.raises(ServicePersistenceError, match="could not be saved"):
        service.verify_archive(record.archive_id)

    assert audits == []
