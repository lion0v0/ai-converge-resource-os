from __future__ import annotations

from collections.abc import Awaitable, Callable
from datetime import datetime
from pathlib import Path

from ..public_acquisition import PublicAcquisitionError, PublicAcquisitionResult
from ..schemas import ArchiveRecord, AuditEvent, Candidate, PublicDownloadResult, Resource, RiskLevel, Run, RunStatus, Task, TaskStatus
from .errors import ServiceBlocked, ServiceConflict, ServiceNotFound, ServicePersistenceError

Downloader = Callable[[str, Path], Awaitable[PublicAcquisitionResult]]
TaskTransition = Callable[[Task, TaskStatus, str | None], Task]


class AcquisitionService:
    """Coordinates a confirmed public candidate through download, archive, and durable cataloging."""

    def __init__(
        self,
        *,
        get_candidate: Callable[[str], Candidate | None],
        get_task: Callable[[str], Task | None],
        transition_task: TaskTransition,
        save_run: Callable[[Run], Run],
        download: Downloader,
        persist_resource: Callable[[Resource, ArchiveRecord, AuditEvent], object],
        record_audit: Callable[..., object],
        archive_root: Path,
        resource_type_for_filename: Callable[[str], str],
        identifier: Callable[[str], str],
        now: Callable[[], datetime],
        list_runs: Callable[[], list[Run]] | None = None,
    ) -> None:
        self._get_candidate = get_candidate
        self._get_task = get_task
        self._transition_task = transition_task
        self._save_run = save_run
        self._download = download
        self._persist_resource = persist_resource
        self._record_audit = record_audit
        self._archive_root = archive_root
        self._resource_type_for_filename = resource_type_for_filename
        self._identifier = identifier
        self._now = now
        self._list_runs = list_runs

    async def acquire(self, candidate_id: str) -> PublicDownloadResult:
        candidate = self._get_candidate(candidate_id)
        if candidate is None:
            raise ServiceNotFound("CANDIDATE_NOT_FOUND", "candidate not found")
        if not self._is_eligible(candidate):
            raise ServiceConflict("CANDIDATE_NOT_ELIGIBLE", "candidate is not eligible for public acquisition")

        task = self._get_task(candidate.task_id)
        if task is None:
            raise ServiceNotFound("TASK_NOT_FOUND", "task not found")
        task = self._advance_task(task)
        started_at = self._now()
        queued_run = max(
            (
                item for item in (self._list_runs() if self._list_runs is not None else [])
                if item.task_id == task.task_id
                and item.run_type == "acquisition"
                and item.status == RunStatus.queued
                and item.current_step == "public_acquisition_ready"
            ),
            key=lambda item: (item.updated_at, item.run_id),
            default=None,
        )
        run = queued_run.model_copy(
            update={
                "status": RunStatus.running,
                "current_step": "downloading_public_resource",
                "updated_at": started_at,
            }
        ) if queued_run is not None else Run(
            run_id=self._identifier("run"),
            task_id=task.task_id,
            status=RunStatus.running,
            current_step="downloading_public_resource",
            retry_count=0,
            started_at=started_at,
            updated_at=started_at,
            run_type="acquisition",
        )
        self._save_run(run)

        resource_id = self._identifier("res_public")
        final_path: Path | None = None
        try:
            acquired = await self._download(candidate.source_url, self._archive_root / ".incoming")
            relative_path = Path(started_at.strftime("%Y/%m/%d")) / f"{resource_id}-{Path(acquired.filename).name}"
            final_path = self._archive_root / relative_path
            final_path.parent.mkdir(parents=True, exist_ok=True)
            acquired.file_path.replace(final_path)
            resource, archive_record, audit_event = self._build_records(
                candidate=candidate,
                resource_id=resource_id,
                relative_path=relative_path,
                acquired=acquired,
                acquired_at=started_at,
                run_id=run.run_id,
            )
            self._persist_resource(resource, archive_record, audit_event)
        except (PublicAcquisitionError, OSError) as error:
            self._mark_failed(
                run=run,
                task=task,
                candidate=candidate,
                final_path=final_path,
                result="blocked",
                detail="Public acquisition was blocked or failed before a resource was archived.",
            )
            raise ServiceBlocked(
                "PUBLIC_ACQUISITION_BLOCKED",
                "public acquisition was blocked or failed",
            ) from error
        except Exception as error:
            self._mark_failed(
                run=run,
                task=task,
                candidate=candidate,
                final_path=final_path,
                result="failed",
                detail="Public acquisition persistence failed; promoted file was removed.",
            )
            raise ServicePersistenceError(
                "PUBLIC_ACQUISITION_PERSISTENCE_FAILED",
                "public acquisition persistence failed",
                retryable=True,
            ) from error

        verified = self._transition_task(task, TaskStatus.verifying, None)
        archived = self._transition_task(verified, TaskStatus.archived, None)
        self._transition_task(archived, TaskStatus.export_ready, None)
        finished_at = self._now()
        succeeded_run = self._save_run(
            run.model_copy(
                update={
                    "status": RunStatus.succeeded,
                    "current_step": "archive_complete",
                    "finished_at": finished_at,
                    "updated_at": finished_at,
                }
            )
        )
        return PublicDownloadResult(run=succeeded_run, resource=resource, archive_record=archive_record)

    def _is_eligible(self, candidate: Candidate) -> bool:
        return bool(
            candidate.decision.value == "confirmed"
            and candidate.acquisition_method == "direct"
            and candidate.authorization_status == "authorized"
            and candidate.routing
            and candidate.routing.route == "direct_acquire"
        )

    def _advance_task(self, task: Task) -> Task:
        if task.status == TaskStatus.searching:
            task = self._transition_task(task, TaskStatus.reviewing, None)
        if task.status == TaskStatus.reviewing:
            task = self._transition_task(task, TaskStatus.confirmed, None)
        if task.status == TaskStatus.confirmed:
            task = self._transition_task(task, TaskStatus.acquiring, "downloading_public_resource")
        if task.status != TaskStatus.acquiring:
            raise ServiceConflict("TASK_NOT_READY_FOR_ACQUISITION", "task is not ready for public acquisition")
        return task

    def _build_records(
        self,
        *,
        candidate: Candidate,
        resource_id: str,
        relative_path: Path,
        acquired: PublicAcquisitionResult,
        acquired_at: datetime,
        run_id: str,
    ) -> tuple[Resource, ArchiveRecord, AuditEvent]:
        audit_ref = self._identifier("audit")
        resource = Resource(
            resource_id=resource_id,
            task_id=candidate.task_id,
            candidate_id=candidate.candidate_id,
            run_id=run_id,
            title=candidate.title,
            resource_type=self._resource_type_for_filename(acquired.filename),
            local_path=(Path("archive") / relative_path).as_posix(),
            sha256=acquired.sha256,
            source_url=acquired.final_url,
            source_name=candidate.source_name,
            authorization_note="Public no-login HTTP resource acquired by the local adapter.",
            audit_ref=audit_ref,
            provenance=[
                {
                    "label": "public_http_acquisition",
                    "detail": "Fetched without credentials after destination and redirect checks.",
                    "timestamp": acquired_at,
                },
                {
                    "label": "sha256_verified",
                    "detail": "Checksum calculated during streamed archive write.",
                    "timestamp": acquired_at,
                },
            ],
            dedupe={"group_id": None, "similarity": 0.0, "action": "keep"},
            metadata={"filename": acquired.filename, "mime_type": acquired.mime_type, "bytes": acquired.file_size},
            acquired_at=acquired_at,
            risk_level=RiskLevel.info,
        )
        archive_record = ArchiveRecord(
            archive_id=f"arch_{resource_id}",
            resource_id=resource_id,
            local_path=resource.local_path,
            file_size=acquired.file_size,
            sha256=acquired.sha256,
            mime_type=acquired.mime_type,
            acquisition_method="direct",
            integrity_status="valid",
            scan_status="pending",
            acquired_at=acquired_at,
        )
        audit_event = AuditEvent(
            event_id=audit_ref,
            timestamp=acquired_at,
            actor="system",
            action="public_resource_acquired",
            task_or_resource=resource_id,
            result="ok",
            duration_ms=0,
            redacted=True,
            detail="Public no-login HTTP resource archived with a checksum.",
        )
        return resource, archive_record, audit_event

    def _mark_failed(
        self,
        *,
        run: Run,
        task: Task,
        candidate: Candidate,
        final_path: Path | None,
        result: str,
        detail: str,
    ) -> None:
        if final_path is not None:
            final_path.unlink(missing_ok=True)
        failed_at = self._now()
        self._save_run(
            run.model_copy(
                update={
                    "status": RunStatus.failed,
                    "current_step": "public_acquisition_failed",
                    "finished_at": failed_at,
                    "updated_at": failed_at,
                }
            )
        )
        if task.status == TaskStatus.acquiring:
            self._transition_task(task, TaskStatus.partial_failure, None)
        self._record_audit(
            actor="system",
            action="public_resource_acquisition_failed",
            task_or_resource=candidate.candidate_id,
            result=result,
            detail=detail,
        )
