from __future__ import annotations

from collections.abc import Callable
from datetime import datetime

from ..schemas import (
    AuditEvent,
    Candidate,
    CandidateAdvanceRequest,
    CandidateAdvanceResult,
    CandidateDecision,
    OperationReceipt,
    OperationTargetResult,
    Run,
    RunEvent,
    RunStatus,
    Task,
    TaskStatus,
)
from .errors import ServiceBlocked, ServiceConflict, ServiceNotFound, ServicePersistenceError
from .operations import OperationService


WorkflowSaver = Callable[
    [str, CandidateDecision, Task, Run, RunEvent, AuditEvent, OperationReceipt],
    None,
]


class CandidateWorkflowService:
    """Advances one reviewed candidate into its server-owned acquisition route."""

    def __init__(
        self,
        *,
        get_task: Callable[[str], Task | None],
        get_candidate: Callable[[str], Candidate | None],
        get_run: Callable[[str], Run | None],
        persist: WorkflowSaver,
        operations: OperationService,
        identifier: Callable[[str], str],
        now: Callable[[], datetime],
    ) -> None:
        self._get_task = get_task
        self._get_candidate = get_candidate
        self._get_run = get_run
        self._persist = persist
        self._operations = operations
        self._identifier = identifier
        self._now = now

    def advance(
        self,
        *,
        task_id: str,
        candidate_id: str,
        request: CandidateAdvanceRequest,
        idempotency_key: str,
    ) -> CandidateAdvanceResult:
        task = self._get_task(task_id)
        if task is None:
            raise ServiceNotFound("TASK_NOT_FOUND", "task not found")
        candidate = self._get_candidate(candidate_id)
        if candidate is None:
            raise ServiceNotFound("CANDIDATE_NOT_FOUND", "candidate not found")
        if candidate.task_id != task_id:
            raise ServiceConflict(
                "CANDIDATE_TASK_MISMATCH",
                "candidate does not belong to the requested task",
            )

        receipt, created = self._operations.begin_with_state(
            operation_type="candidate_advance",
            idempotency_key=idempotency_key,
            normalized_request={
                "task_id": task_id,
                "candidate_id": candidate_id,
                "expected_updated_at": request.expected_updated_at.isoformat(),
            },
            target_ids=[task_id, candidate_id],
        )
        if not created:
            return self._replay(task_id, candidate_id, receipt)

        if candidate.updated_at != request.expected_updated_at:
            self._complete_failure(receipt, candidate_id, "CANDIDATE_VERSION_STALE", "candidate changed after review")
            raise ServiceConflict(
                "CANDIDATE_VERSION_STALE",
                "candidate changed after review; refresh before continuing",
                operation_id=receipt.operation_id,
            )
        if candidate.authorization_status == "blocked" or candidate.risk_level == "blocker":
            self._complete_failure(receipt, candidate_id, "CANDIDATE_ROUTE_BLOCKED", "candidate route is blocked")
            raise ServiceBlocked(
                "CANDIDATE_ROUTE_BLOCKED",
                "candidate cannot enter acquisition while authorization or risk is blocked",
                operation_id=receipt.operation_id,
            )

        route = candidate.routing.route if candidate.routing is not None else None
        if route in {"risk_review", "dedupe_review"}:
            self._complete_failure(receipt, candidate_id, "CANDIDATE_REVIEW_REQUIRED", "candidate requires another review")
            raise ServiceConflict(
                "CANDIDATE_REVIEW_REQUIRED",
                "candidate requires risk or duplicate review before acquisition",
                operation_id=receipt.operation_id,
            )
        manual = route == "manual_relay" or candidate.acquisition_method == "manual_relay"
        if not manual and route != "direct_acquire":
            self._complete_failure(receipt, candidate_id, "CANDIDATE_ROUTE_UNAVAILABLE", "candidate has no executable route")
            raise ServiceConflict(
                "CANDIDATE_ROUTE_UNAVAILABLE",
                "candidate has no executable acquisition route",
                operation_id=receipt.operation_id,
            )

        allowed_statuses = {
            TaskStatus.reviewing,
            TaskStatus.partial_failure,
            TaskStatus.waiting_human,
            TaskStatus.confirmed,
        }
        if task.status not in allowed_statuses:
            self._complete_failure(receipt, task_id, "TASK_NOT_READY_FOR_CANDIDATE_ADVANCE", "task is not ready")
            raise ServiceConflict(
                "TASK_NOT_READY_FOR_CANDIDATE_ADVANCE",
                "task is not ready to advance a candidate",
                operation_id=receipt.operation_id,
            )

        now = self._now()
        run_status = RunStatus.waiting_human if manual else RunStatus.queued
        current_step = "manual_relay_required" if manual else "public_acquisition_ready"
        next_action = "confirm_manual_relay" if manual else "start_public_acquisition"
        updated_task = task.model_copy(
            update={
                "status": TaskStatus.waiting_human if manual else TaskStatus.confirmed,
                "current_stage": "waiting_manual_relay" if manual else "candidate_confirmed",
                "updated_at": now,
            }
        )
        run = Run(
            run_id=self._identifier("run_acquisition"),
            task_id=task_id,
            status=run_status,
            current_step=current_step,
            retry_count=0,
            started_at=now,
            updated_at=now,
            run_type="acquisition",
        )
        run_event = RunEvent(
            event_id=self._identifier("run_event"),
            run_id=run.run_id,
            timestamp=now,
            level="warning" if manual else "info",
            source="candidate_workflow",
            action="candidate_advanced",
            message=(
                "Candidate confirmed; manual relay is required before local import."
                if manual
                else "Candidate confirmed; public acquisition is ready to start."
            ),
            correlation_id=task_id,
            metadata={"candidate_id": candidate_id, "route": "manual_relay" if manual else "direct_acquire"},
        )
        audit = AuditEvent(
            event_id=self._identifier("audit"),
            timestamp=now,
            actor="user",
            action="candidate_advanced_to_acquisition",
            task_or_resource=task_id,
            result="warning" if manual else "ok",
            duration_ms=0,
            redacted=True,
            detail="Candidate was confirmed and advanced to its server-selected acquisition route.",
        )
        completed = self._operations.completed_payload(
            receipt,
            committed_ids=[task_id, candidate_id, run.run_id],
            skipped=[],
            failed=[],
            audit_refs=[audit.event_id],
        )
        try:
            self._persist(
                candidate_id,
                CandidateDecision.confirmed,
                updated_task,
                run,
                run_event,
                audit,
                completed,
            )
        except Exception as error:
            self._complete_failure(
                receipt,
                candidate_id,
                "CANDIDATE_ADVANCE_PERSISTENCE_FAILED",
                "candidate workflow could not be saved",
            )
            raise ServicePersistenceError(
                "CANDIDATE_ADVANCE_PERSISTENCE_FAILED",
                "candidate workflow could not be saved",
                retryable=True,
                operation_id=receipt.operation_id,
            ) from error

        return CandidateAdvanceResult(
            task=updated_task,
            candidate=candidate.model_copy(update={"decision": CandidateDecision.confirmed, "updated_at": now}),
            run=run,
            operation_receipt=completed,
            next_action=next_action,
        )

    def _replay(self, task_id: str, candidate_id: str, receipt: OperationReceipt) -> CandidateAdvanceResult:
        if receipt.status != "committed":
            raise ServiceConflict(
                "CANDIDATE_ADVANCE_INCOMPLETE",
                "candidate workflow is still being reconciled",
                retryable=receipt.status == "committing",
                operation_id=receipt.operation_id,
            )
        task = self._get_task(task_id)
        candidate = self._get_candidate(candidate_id)
        run = next(
            (loaded for identifier in receipt.committed_ids if (loaded := self._get_run(identifier)) is not None),
            None,
        )
        if task is None or candidate is None or run is None:
            raise ServiceConflict(
                "CANDIDATE_ADVANCE_RECEIPT_INCOMPLETE",
                "candidate workflow receipt cannot be reconciled with durable records",
                operation_id=receipt.operation_id,
            )
        return CandidateAdvanceResult(
            task=task,
            candidate=candidate,
            run=run,
            operation_receipt=receipt,
            next_action="confirm_manual_relay" if run.status == RunStatus.waiting_human else "start_public_acquisition",
        )

    def _complete_failure(
        self,
        receipt: OperationReceipt,
        target_id: str,
        code: str,
        message: str,
    ) -> None:
        self._operations.complete(
            receipt,
            committed_ids=[],
            skipped=[],
            failed=[OperationTargetResult(target_id=target_id, code=code, message=message)],
            audit_refs=[],
        )
