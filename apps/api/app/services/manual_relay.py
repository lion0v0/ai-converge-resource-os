from __future__ import annotations

from collections.abc import Callable
from datetime import datetime

from ..schemas import (
    AuditEvent,
    Candidate,
    ManualRelayConfirmation,
    ManualRelayConfirmationResult,
    ManualRelayConfirmRequest,
    OperationReceipt,
    OperationTargetResult,
    Run,
    Task,
    TaskStatus,
)
from .errors import ServiceConflict, ServiceNotFound, ServicePersistenceError
from .operations import OperationService


SaveTaskWithAudit = Callable[[Task, AuditEvent, OperationReceipt], Task]


class ManualRelayService:
    """Records a user-completed relay without claiming that an execution has started."""

    def __init__(
        self,
        *,
        get_task: Callable[[str], Task | None],
        get_candidate: Callable[[str], Candidate | None],
        get_run: Callable[[str], Run | None],
        save_task_with_audit: SaveTaskWithAudit,
        operations: OperationService,
        identifier: Callable[[str], str],
        now: Callable[[], datetime],
    ) -> None:
        self._get_task = get_task
        self._get_candidate = get_candidate
        self._get_run = get_run
        self._save_task_with_audit = save_task_with_audit
        self._operations = operations
        self._identifier = identifier
        self._now = now

    def confirm(
        self,
        *,
        task_id: str,
        request: ManualRelayConfirmRequest,
        idempotency_key: str,
    ) -> ManualRelayConfirmationResult:
        task = self._get_task(task_id)
        if task is None:
            raise ServiceNotFound("TASK_NOT_FOUND", "task not found")
        if task.status != TaskStatus.waiting_human:
            raise ServiceConflict("MANUAL_RELAY_NOT_WAITING", "task is not waiting for manual relay")
        candidate = self._get_candidate(request.candidate_id)
        if candidate is None or candidate.task_id != task_id:
            raise ServiceConflict("MANUAL_RELAY_CANDIDATE_TASK_MISMATCH", "manual relay candidate does not belong to the task")
        if candidate.acquisition_method != "manual_relay":
            raise ServiceConflict("MANUAL_RELAY_ROUTE_MISMATCH", "manual relay confirmation requires a manual relay candidate")
        if request.run_id is not None:
            run = self._get_run(request.run_id)
            if run is None or run.task_id != task_id:
                raise ServiceConflict("MANUAL_RELAY_RUN_TASK_MISMATCH", "manual relay run does not belong to the task")

        receipt, created = self._operations.begin_with_state(
            operation_type="manual_relay_confirmation",
            idempotency_key=idempotency_key,
            normalized_request={
                "task_id": task_id,
                "candidate_id": request.candidate_id,
                "run_id": request.run_id or "",
            },
            target_ids=[task_id, request.candidate_id],
        )
        existing = task.manual_relay_confirmation
        if not created:
            if existing is not None and existing.confirmation_id not in receipt.committed_ids and receipt.status == "committing":
                receipt = self._operations.complete(
                    receipt,
                    committed_ids=[existing.confirmation_id],
                    skipped=[],
                    failed=[],
                    audit_refs=[],
                )
            if existing is None or existing.confirmation_id not in receipt.committed_ids:
                raise ServiceConflict(
                    "MANUAL_RELAY_CONFIRMATION_INCOMPLETE",
                    "manual relay confirmation is still being reconciled",
                    retryable=True,
                    operation_id=receipt.operation_id,
                )
            return ManualRelayConfirmationResult(task=task, confirmation=existing, operation_receipt=receipt)

        if existing is not None:
            if existing.candidate_id != request.candidate_id or existing.run_id != request.run_id:
                raise ServiceConflict(
                    "MANUAL_RELAY_ALREADY_CONFIRMED",
                    "manual relay was already confirmed for a different candidate or run",
                )
            receipt = self._operations.complete(
                receipt,
                committed_ids=[existing.confirmation_id],
                skipped=[],
                failed=[],
                audit_refs=[],
            )
            return ManualRelayConfirmationResult(task=task, confirmation=existing, operation_receipt=receipt)

        now = self._now()
        confirmation = ManualRelayConfirmation(
            confirmation_id=self._identifier("relay"),
            task_id=task_id,
            candidate_id=request.candidate_id,
            run_id=request.run_id,
            confirmed_at=now,
        )
        updated_task = task.model_copy(
            update={
                "manual_relay_confirmation": confirmation,
                "current_stage": "Manual relay confirmed; import the local file.",
                "updated_at": now,
            }
        )
        audit_event = AuditEvent(
            event_id=self._identifier("audit"),
            timestamp=now,
            actor="user",
            action="manual_relay_confirmed",
            task_or_resource=task_id,
            result="ok",
            duration_ms=0,
            redacted=True,
            detail="Manual relay was confirmed; no download or execution was started.",
        )
        completed_receipt = self._operations.completed_payload(
            receipt,
            committed_ids=[confirmation.confirmation_id],
            skipped=[],
            failed=[],
            audit_refs=[audit_event.event_id],
        )
        try:
            saved_task = self._save_task_with_audit(updated_task, audit_event, completed_receipt)
        except Exception as error:
            try:
                self._operations.complete(
                    receipt,
                    committed_ids=[],
                    skipped=[],
                    failed=[
                        OperationTargetResult(
                            target_id=task_id,
                            code="MANUAL_RELAY_CONFIRMATION_WRITE_FAILED",
                            message="Manual relay confirmation could not be recorded.",
                        )
                    ],
                    audit_refs=[],
                )
            except Exception:
                pass
            raise ServicePersistenceError(
                "MANUAL_RELAY_CONFIRMATION_WRITE_FAILED",
                "manual relay confirmation could not be recorded",
                retryable=True,
                operation_id=receipt.operation_id,
            ) from error
        return ManualRelayConfirmationResult(task=saved_task, confirmation=confirmation, operation_receipt=completed_receipt)
