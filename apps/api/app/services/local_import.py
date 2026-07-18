from __future__ import annotations

import hashlib
import mimetypes
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Protocol

from ..schemas import ArchiveRecord, AuditEvent, Candidate, LocalResourceImportResult, OperationReceipt, OperationTargetResult, Resource, Run, Task, TaskStatus
from .errors import ServiceBlocked, ServiceConflict, ServicePersistenceError
from .operations import OperationService


class LocalUpload(Protocol):
    filename: str | None
    content_type: str | None

    async def read(self, size: int = -1) -> bytes: ...

    async def close(self) -> None: ...


PersistLocalImport = Callable[[Resource, ArchiveRecord, AuditEvent, Task | None, AuditEvent | None, OperationReceipt | None], Resource]
IdentifierFactory = Callable[[str], str]


class LocalImportService:
    """Owns safe local-file import after a user completes manual relay externally."""

    def __init__(
        self,
        *,
        get_task: Callable[[str], Task | None],
        get_candidate: Callable[[str], Candidate | None],
        get_run: Callable[[str], Run | None],
        get_resource: Callable[[str], Resource | None],
        list_archives: Callable[[], list[ArchiveRecord]],
        persist_resource: PersistLocalImport,
        operations: OperationService,
        archive_root: Path,
        max_bytes: int,
        resource_type_for_filename: Callable[[str], str],
        identifier: IdentifierFactory,
        now: Callable[[], datetime],
    ) -> None:
        self._get_task = get_task
        self._get_candidate = get_candidate
        self._get_run = get_run
        self._get_resource = get_resource
        self._list_archives = list_archives
        self._persist_resource = persist_resource
        self._operations = operations
        self._archive_root = archive_root
        self._max_bytes = max_bytes
        self._resource_type_for_filename = resource_type_for_filename
        self._identifier = identifier
        self._now = now

    async def import_file(
        self,
        *,
        upload: LocalUpload,
        title: str,
        source_url: str,
        source_name: str,
        authorization_note: str,
        task_id: str | None,
        candidate_id: str | None,
        run_id: str | None,
        relay_confirmation_id: str | None,
        idempotency_key: str | None,
    ) -> LocalResourceImportResult:
        task: Task | None = None
        correlation_status = "partial"
        has_v2_context = any(
            value is not None
            for value in (task_id, candidate_id, run_id, relay_confirmation_id, idempotency_key)
        )
        if has_v2_context:
            if not task_id or not candidate_id or not relay_confirmation_id or not idempotency_key:
                raise ServiceBlocked(
                    "LOCAL_IMPORT_CORRELATION_INCOMPLETE",
                    "correlated local import requires task, candidate, relay confirmation, and idempotency key",
                )
            task = self._validate_context(
                task_id=task_id,
                candidate_id=candidate_id,
                run_id=run_id,
                relay_confirmation_id=relay_confirmation_id,
                idempotency_key=idempotency_key,
            )
            correlation_status = "complete"
        try:
            Resource.model_validate(
                {
                    "resource_id": "preflight",
                    "task_id": task_id,
                    "candidate_id": candidate_id,
                    "run_id": run_id,
                    "title": title.strip(),
                    "resource_type": "file",
                    "local_path": "archive/preflight",
                    "sha256": "0" * 64,
                    "source_url": source_url,
                    "source_name": source_name.strip(),
                    "authorization_note": authorization_note,
                    "audit_ref": "preflight",
                    "provenance": [],
                    "dedupe": {"group_id": None, "similarity": 0.0, "action": "keep"},
                    "metadata": {},
                    "acquired_at": self._now(),
                }
            )
        except ValueError as error:
            raise ServiceBlocked("LOCAL_IMPORT_INVALID_METADATA", "local import metadata is invalid") from error
        safe_filename = Path(upload.filename or "manual-import.bin").name
        if not safe_filename or safe_filename in {".", ".."}:
            raise ServiceBlocked("LOCAL_IMPORT_INVALID_FILENAME", "uploaded file name is invalid")

        now = self._now()
        resource_id = self._identifier("res_import")
        incoming_root = self._archive_root / ".incoming"
        incoming_root.mkdir(parents=True, exist_ok=True)
        temporary_path = incoming_root / f"{resource_id}.part"
        digest = hashlib.sha256()
        size = 0
        try:
            with temporary_path.open("wb") as target:
                while chunk := await upload.read(64 * 1024):
                    size += len(chunk)
                    if size > self._max_bytes:
                        raise ServiceBlocked("LOCAL_IMPORT_TOO_LARGE", "local import exceeds the configured size limit")
                    digest.update(chunk)
                    target.write(chunk)
        except ServiceBlocked:
            temporary_path.unlink(missing_ok=True)
            raise
        except OSError as error:
            temporary_path.unlink(missing_ok=True)
            raise ServicePersistenceError("LOCAL_IMPORT_WRITE_FAILED", "local archive write failed", retryable=True) from error
        finally:
            await upload.close()

        sha256 = digest.hexdigest()
        receipt: OperationReceipt | None = None
        if task is not None:
            try:
                receipt, created = self._begin_or_replay(
                    idempotency_key=idempotency_key,
                    title=title,
                    source_url=source_url,
                    source_name=source_name,
                    task_id=task_id,
                    candidate_id=candidate_id,
                    run_id=run_id,
                    relay_confirmation_id=relay_confirmation_id,
                    sha256=sha256,
                    size=size,
                    resource_id=resource_id,
                )
            except Exception:
                temporary_path.unlink(missing_ok=True)
                raise
            if not created:
                temporary_path.unlink(missing_ok=True)
                if receipt.status == "committing":
                    raise ServiceConflict(
                        "LOCAL_IMPORT_OPERATION_IN_PROGRESS",
                        "local import is still being reconciled",
                        retryable=True,
                        operation_id=receipt.operation_id,
                    )
                return self._replay_result(receipt, correlation_status)

        relative_path = Path(now.strftime("%Y/%m/%d")) / f"{resource_id}-{safe_filename}"
        final_path = self._archive_root / relative_path
        final_path.parent.mkdir(parents=True, exist_ok=True)
        try:
            temporary_path.replace(final_path)
        except OSError as error:
            temporary_path.unlink(missing_ok=True)
            if receipt is not None:
                self._fail_receipt(receipt, resource_id, "LOCAL_IMPORT_PROMOTION_FAILED", "Local archive could not be promoted.")
            raise ServicePersistenceError("LOCAL_IMPORT_PROMOTION_FAILED", "local archive write failed", retryable=True) from error

        audit_ref = self._identifier("audit")
        resource = Resource(
            resource_id=resource_id,
            task_id=task_id,
            candidate_id=candidate_id,
            run_id=run_id,
            title=title.strip(),
            resource_type=self._resource_type_for_filename(safe_filename),
            local_path=(Path("archive") / relative_path).as_posix(),
            sha256=sha256,
            source_url=source_url,
            source_name=source_name.strip(),
            authorization_note=authorization_note.strip(),
            audit_ref=audit_ref,
            provenance=[
                {"label": "manual_relay_import", "detail": "User-provided local file after manual relay.", "timestamp": now},
                {"label": "sha256_verified", "detail": "Checksum calculated during local archive write.", "timestamp": now},
            ],
            dedupe={"group_id": None, "similarity": 0.0, "action": "keep"},
            metadata={
                "filename": safe_filename,
                "mime_type": upload.content_type or mimetypes.guess_type(safe_filename)[0] or "application/octet-stream",
                "bytes": size,
            },
            acquired_at=now,
            risk_level="info",
        )
        archive_record = ArchiveRecord(
            archive_id=f"arch_{resource_id}",
            resource_id=resource_id,
            local_path=resource.local_path,
            file_size=size,
            sha256=sha256,
            mime_type=str(resource.metadata["mime_type"]),
            acquisition_method="manual_relay",
            integrity_status="valid",
            scan_status="pending",
            acquired_at=now,
        )
        audit_event = AuditEvent(
            event_id=audit_ref,
            timestamp=now,
            actor="user",
            action="manual_relay_file_imported",
            task_or_resource=resource_id,
            result="ok",
            duration_ms=0,
            redacted=True,
            detail="Manual relay file imported, archived, and checksum recorded.",
        )
        if task is None:
            try:
                self._persist_resource(resource, archive_record, audit_event, None, None, None)
            except Exception as error:
                final_path.unlink(missing_ok=True)
                raise ServicePersistenceError("LOCAL_IMPORT_PERSISTENCE_FAILED", "local import persistence failed", retryable=True) from error
            return LocalResourceImportResult(
                resource=resource,
                archive_record=archive_record,
                correlation_status=correlation_status,
                operation_receipt=None,
                next_action="verify_archive",
            )

        updated_task = task.model_copy(
            update={
                "status": TaskStatus.verifying,
                "current_stage": "Local file imported; archive verification pending.",
                "updated_at": now,
            }
        )
        task_audit_event = AuditEvent(
            event_id=self._identifier("audit"),
            timestamp=now,
            actor="system",
            action="manual_relay_import_ready_for_verification",
            task_or_resource=task_id,
            result="ok",
            duration_ms=0,
            redacted=True,
            detail="Manual relay import is durable; archive verification is now required.",
        )
        completed_receipt = self._operations.completed_payload(
            receipt,
            committed_ids=[resource_id],
            skipped=[],
            failed=[],
            audit_refs=[audit_ref, task_audit_event.event_id],
        )
        try:
            self._persist_resource(
                resource,
                archive_record,
                audit_event,
                updated_task,
                task_audit_event,
                completed_receipt,
            )
        except Exception as error:
            final_path.unlink(missing_ok=True)
            self._fail_receipt(receipt, resource_id, "LOCAL_IMPORT_PERSISTENCE_FAILED", "Local import persistence failed after file cleanup.")
            raise ServicePersistenceError("LOCAL_IMPORT_PERSISTENCE_FAILED", "local import persistence failed", retryable=True) from error

        return LocalResourceImportResult(
            resource=resource,
            archive_record=archive_record,
            correlation_status=correlation_status,
            operation_receipt=completed_receipt,
            next_action="verify_archive",
        )

    def _validate_context(
        self,
        *,
        task_id: str,
        candidate_id: str,
        run_id: str | None,
        relay_confirmation_id: str,
        idempotency_key: str,
    ) -> Task:
        task = self._get_task(task_id)
        candidate = self._get_candidate(candidate_id)
        if task is None or candidate is None or candidate.task_id != task.task_id:
            raise ServiceConflict("MANUAL_IMPORT_CANDIDATE_TASK_MISMATCH", "manual import candidate does not belong to the task")
        if candidate.acquisition_method != "manual_relay":
            raise ServiceConflict("MANUAL_IMPORT_ROUTE_MISMATCH", "manual import requires a manual relay candidate")
        confirmation = task.manual_relay_confirmation
        if confirmation is None:
            raise ServiceConflict("MANUAL_IMPORT_RELAY_NOT_CONFIRMED", "manual import requires a confirmed manual relay")
        if confirmation.confirmation_id != relay_confirmation_id:
            raise ServiceConflict("MANUAL_IMPORT_RELAY_CONFIRMATION_MISMATCH", "manual import relay confirmation does not match the task")
        if confirmation.candidate_id != candidate_id or confirmation.run_id != run_id:
            raise ServiceConflict("MANUAL_IMPORT_RELAY_CONTEXT_MISMATCH", "manual import does not match the confirmed relay context")
        existing_receipt = self._operations.find_by_key(
            operation_type="local_import",
            idempotency_key=idempotency_key,
        )
        if task.status != TaskStatus.waiting_human and existing_receipt is None:
            raise ServiceConflict(
                "MANUAL_IMPORT_TASK_NOT_WAITING",
                "manual import is only available while the task is waiting for manual relay",
            )
        if run_id is not None:
            run = self._get_run(run_id)
            if run is None or run.task_id != task.task_id:
                raise ServiceConflict("MANUAL_IMPORT_RUN_TASK_MISMATCH", "manual import run does not belong to the task")
        return task

    def _begin_or_replay(
        self,
        *,
        idempotency_key: str,
        title: str,
        source_url: str,
        source_name: str,
        task_id: str,
        candidate_id: str,
        run_id: str | None,
        relay_confirmation_id: str,
        sha256: str,
        size: int,
        resource_id: str,
    ) -> tuple[OperationReceipt, bool]:
        return self._operations.begin_with_state(
            operation_type="local_import",
            idempotency_key=idempotency_key,
            normalized_request={
                "title": title.strip(),
                "source_url": source_url,
                "source_name": source_name.strip(),
                "task_id": task_id,
                "candidate_id": candidate_id,
                "run_id": run_id or "",
                "relay_confirmation_id": relay_confirmation_id,
                "sha256": sha256,
                "size": size,
            },
            target_ids=[resource_id],
        )

    def _replay_result(self, receipt: OperationReceipt, correlation_status: str) -> LocalResourceImportResult:
        resource_id = receipt.committed_ids[0] if receipt.committed_ids else None
        resource = self._get_resource(resource_id) if resource_id else None
        archive = next((item for item in self._list_archives() if resource and item.resource_id == resource.resource_id), None)
        if resource is None or archive is None:
            raise ServiceConflict("LOCAL_IMPORT_RECEIPT_INCOMPLETE", "local import receipt cannot be reconciled with durable records")
        return LocalResourceImportResult(
            resource=resource,
            archive_record=archive,
            correlation_status=correlation_status,
            operation_receipt=receipt,
            next_action="verify_archive",
        )

    def _fail_receipt(
        self,
        receipt: OperationReceipt,
        resource_id: str,
        code: str,
        message: str,
    ) -> None:
        try:
            self._operations.complete(
                receipt,
                committed_ids=[],
                skipped=[],
                failed=[OperationTargetResult(target_id=resource_id, code=code, message=message)],
                audit_refs=[],
            )
        except Exception:
            return
