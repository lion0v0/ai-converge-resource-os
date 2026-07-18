from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from uuid import uuid4

from ..schemas import ArchiveHealth, ArchiveRecord, ArchiveVerifyIssue, ArchiveVerifyResult, AuditEvent, Resource, Run, RunEvent, RunStatus, RunStep, Task, TaskStatus
from .errors import ServiceConflict, ServiceNotFound, ServicePersistenceError

ArchiveIssueChecker = Callable[[ArchiveRecord], list[ArchiveVerifyIssue]]
ArchiveHealthSaver = Callable[[ArchiveHealth], ArchiveHealth]
AuditRecorder = Callable[..., AuditEvent | None]


class ExecutionService:
    """Owns read, retry, and archive-verification rules for execution records."""

    def __init__(
        self,
        *,
        list_runs: Callable[[], list[Run]],
        get_run: Callable[[str], Run | None],
        list_steps: Callable[[str], list[RunStep]],
        list_events: Callable[[str], list[RunEvent]],
        save_run: Callable[[Run], Run],
        get_archive: Callable[[str], ArchiveRecord | None],
        archive_file_issues: ArchiveIssueChecker,
        save_archive_health: ArchiveHealthSaver,
        record_audit: AuditRecorder,
        now: Callable[[], datetime],
        get_task: Callable[[str], Task | None] | None = None,
        commit_cancel: Callable[[Run, Task, AuditEvent], Run] | None = None,
        get_resource: Callable[[str], Resource | None] | None = None,
        commit_archive_verification: Callable[[ArchiveHealth, AuditEvent, Task | None, Run | None], ArchiveHealth] | None = None,
    ) -> None:
        self._list_runs = list_runs
        self._get_run = get_run
        self._list_steps = list_steps
        self._list_events = list_events
        self._save_run = save_run
        self._get_archive = get_archive
        self._archive_file_issues = archive_file_issues
        self._save_archive_health = save_archive_health
        self._record_audit = record_audit
        self._now = now
        self._get_task = get_task
        self._commit_cancel = commit_cancel
        self._get_resource = get_resource
        self._commit_archive_verification = commit_archive_verification

    def list_runs(self) -> list[Run]:
        return self._list_runs()

    def get_run(self, run_id: str) -> Run:
        run = self._get_run(run_id)
        if run is None:
            raise ServiceNotFound("RUN_NOT_FOUND", "run not found")
        return run

    def list_steps(self, run_id: str) -> list[RunStep]:
        self.get_run(run_id)
        return self._list_steps(run_id)

    def list_events(self, run_id: str) -> list[RunEvent]:
        self.get_run(run_id)
        return self._list_events(run_id)

    def retry(self, run_id: str) -> Run:
        run = self.get_run(run_id)
        if run.run_type == "discovery":
            raise ServiceConflict(
                "DISCOVERY_RUN_RERUN_REQUIRED",
                "discovery runs must rerun through task discovery",
            )
        if run.status not in {RunStatus.failed, RunStatus.partial_failure}:
            raise ServiceConflict("RUN_NOT_RETRYABLE", "run is not retryable")

        updated = run.model_copy(
            update={
                "status": RunStatus.queued,
                "current_step": "queued_for_retry",
                "retry_count": run.retry_count + 1,
                "finished_at": None,
                "updated_at": self._now(),
            }
        )
        saved = self._save_run(updated)
        self._record_audit(
            actor="user",
            action="run_retry_requested",
            task_or_resource=run_id,
            result="ok",
            detail="Retry queued for a failed or partially failed acquisition run.",
        )
        return saved

    def cancel(self, run_id: str) -> Run:
        run = self.get_run(run_id)
        if run.status not in {RunStatus.queued, RunStatus.waiting_human}:
            raise ServiceConflict("RUN_NOT_CANCELLABLE", "run is not cancellable")
        if self._get_task is None or self._commit_cancel is None:
            raise ServicePersistenceError(
                "CANCEL_PERSISTENCE_FAILED",
                "run cancellation could not be saved",
                retryable=True,
            )
        task = self._get_task(run.task_id)
        if task is None:
            raise ServiceConflict("RUN_TASK_NOT_FOUND", "run task is unavailable")
        cancellable_task_statuses = {
            TaskStatus.draft,
            TaskStatus.searching,
            TaskStatus.reviewing,
            TaskStatus.confirmed,
            TaskStatus.acquiring,
            TaskStatus.waiting_human,
            TaskStatus.verifying,
            TaskStatus.partial_failure,
            TaskStatus.failed,
        }
        if task.status not in cancellable_task_statuses:
            raise ServiceConflict("RUN_TASK_NOT_CANCELLABLE", "run task is not cancellable")

        cancelled_at = self._now()
        updated = run.model_copy(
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
            event_id=f"audit_{uuid4().hex[:12]}",
            timestamp=cancelled_at,
            actor="user",
            action="run_cancelled",
            task_or_resource=run_id,
            result="ok",
            duration_ms=0,
            redacted=True,
            detail="Pending or waiting acquisition run cancelled by the user.",
        )
        try:
            return self._commit_cancel(updated, cancelled_task, audit)
        except Exception as error:
            raise ServicePersistenceError(
                "CANCEL_PERSISTENCE_FAILED",
                "run cancellation could not be saved",
                retryable=True,
            ) from error

    def get_archive(self, archive_id: str) -> ArchiveRecord:
        archive = self._get_archive(archive_id)
        if archive is None:
            raise ServiceNotFound("ARCHIVE_RECORD_NOT_FOUND", "archive record not found")
        return archive

    def verify_archive(self, archive_id: str) -> ArchiveVerifyResult:
        record = self.get_archive(archive_id)
        issues = list(self._archive_file_issues(record))
        if record.integrity_status != "valid":
            issues.append(
                ArchiveVerifyIssue(
                    code="integrity_status",
                    message=f"Archive integrity status is {record.integrity_status}.",
                    severity="blocked" if record.integrity_status == "blocked" else "warning",
                )
            )
        if record.scan_status not in {"clean", "pending"}:
            issues.append(
                ArchiveVerifyIssue(
                    code="scan_status",
                    message=f"Archive scan status is {record.scan_status}.",
                    severity="blocked" if record.scan_status == "blocked" else "warning",
                )
            )
        status = "blocked" if any(issue.severity == "blocked" for issue in issues) else "warning" if issues else "valid"
        health = ArchiveHealth(
            archive_id=record.archive_id,
            resource_id=record.resource_id,
            status=status,
            checked_at=self._now(),
            issues=issues,
        )
        now = self._now()
        resource = self._get_resource(record.resource_id) if self._get_resource is not None else None
        task = self._get_task(resource.task_id) if self._get_task is not None and resource and resource.task_id else None
        updated_task = None
        if task is not None and task.status == TaskStatus.verifying and status != "blocked":
            updated_task = task.model_copy(
                update={
                    "status": TaskStatus.export_ready,
                    "current_stage": "manifest_ready",
                    "updated_at": now,
                }
            )
        run = self._get_run(resource.run_id) if resource is not None and resource.run_id else None
        updated_run = None
        if run is not None and run.run_type == "acquisition" and status != "blocked":
            updated_run = run.model_copy(
                update={
                    "status": RunStatus.succeeded,
                    "current_step": "archive_verified",
                    "finished_at": now,
                    "updated_at": now,
                }
            )
        audit = AuditEvent(
            event_id=f"audit_{uuid4().hex[:12]}",
            timestamp=now,
            actor="system",
            action="archive_record_verified",
            task_or_resource=archive_id,
            result="ok" if status == "valid" else status,
            duration_ms=0,
            redacted=True,
            detail=f"Archive verification completed with status {status}.",
        )
        try:
            if self._commit_archive_verification is not None:
                saved_health = self._commit_archive_verification(health, audit, updated_task, updated_run)
            else:
                saved_health = self._save_archive_health(health)
                self._record_audit(
                    actor=audit.actor,
                    action=audit.action,
                    task_or_resource=audit.task_or_resource,
                    result=audit.result,
                    detail=audit.detail,
                )
        except Exception as error:
            raise ServicePersistenceError(
                "ARCHIVE_HEALTH_PERSISTENCE_FAILED",
                "archive verification result could not be saved",
                retryable=True,
            ) from error
        result = ArchiveVerifyResult(
            archive_id=archive_id,
            status=status,
            issues=issues,
            health=saved_health,
        )
        return result
