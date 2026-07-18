from __future__ import annotations

from collections.abc import Callable

from ..schemas import (
    AuditEvent,
    Candidate,
    CandidateDecision,
    CandidateDecisionBatchRequest,
    CandidateDecisionPreview,
    OperationReceipt,
    OperationTargetResult,
)
from .errors import ServiceConflict
from .operations import OperationService


DecisionAndAuditSaver = Callable[[str, CandidateDecision], AuditEvent]


class CandidateDecisionService:
    """Owns preview-first candidate decision batches with per-target durable audit pairs."""

    def __init__(
        self,
        *,
        list_candidates: Callable[[], list[Candidate]],
        apply_decision_with_audit: DecisionAndAuditSaver,
        operations: OperationService,
    ) -> None:
        self._list_candidates = list_candidates
        self._apply_decision_with_audit = apply_decision_with_audit
        self._operations = operations

    def preview(self, request: CandidateDecisionBatchRequest) -> CandidateDecisionPreview:
        candidates = {candidate.candidate_id: candidate for candidate in self._list_candidates()}
        eligible_ids: list[str] = []
        blocked: list[OperationTargetResult] = []
        stale: list[OperationTargetResult] = []
        route_buckets: dict[str, list[str]] = {}
        for candidate_id in request.candidate_ids:
            candidate = candidates.get(candidate_id)
            if candidate is None:
                blocked.append(
                    OperationTargetResult(
                        target_id=candidate_id,
                        code="CANDIDATE_NOT_FOUND",
                        message="Candidate was not found in the current workbench.",
                    )
                )
                continue
            if candidate.updated_at != request.expected_updated_at[candidate_id]:
                stale.append(
                    OperationTargetResult(
                        target_id=candidate_id,
                        code="CANDIDATE_VERSION_STALE",
                        message="Candidate changed after this review. Refresh the candidate list before deciding.",
                    )
                )
                continue
            if candidate.authorization_status == "blocked" and request.decision == CandidateDecision.confirmed:
                blocked.append(
                    OperationTargetResult(
                        target_id=candidate_id,
                        code="CANDIDATE_AUTHORIZATION_BLOCKED",
                        message="Candidate acquisition is blocked by its authorization status.",
                    )
                )
                continue
            eligible_ids.append(candidate_id)
            route = candidate.routing.route if request.decision == CandidateDecision.confirmed and candidate.routing else "decision_only"
            route_buckets.setdefault(route, []).append(candidate_id)
        return CandidateDecisionPreview(
            eligible_ids=eligible_ids,
            blocked=blocked,
            stale=stale,
            route_buckets=route_buckets,
        )

    def commit(self, request: CandidateDecisionBatchRequest, *, idempotency_key: str) -> OperationReceipt:
        receipt, created = self._operations.begin_with_state(
            operation_type="candidate_decision_batch",
            idempotency_key=idempotency_key,
            normalized_request=request.model_dump(mode="json"),
            target_ids=request.candidate_ids,
        )
        if not created:
            if receipt.status == "committing":
                raise ServiceConflict(
                    "CANDIDATE_DECISION_OPERATION_IN_PROGRESS",
                    "candidate decision batch is still being reconciled",
                    retryable=True,
                    operation_id=receipt.operation_id,
                )
            return receipt

        preview = self.preview(request)
        committed_ids: list[str] = []
        failed: list[OperationTargetResult] = []
        audit_refs: list[str] = []
        for candidate_id in preview.eligible_ids:
            try:
                event = self._apply_decision_with_audit(candidate_id, request.decision)
                audit_refs.append(event.event_id)
                committed_ids.append(candidate_id)
            except Exception:
                failed.append(
                    OperationTargetResult(
                        target_id=candidate_id,
                        code="CANDIDATE_DECISION_WRITE_FAILED",
                        message="Candidate decision could not be saved.",
                    )
                )
        skipped_by_id = {result.target_id: result for result in [*preview.stale, *preview.blocked]}
        skipped = [skipped_by_id[candidate_id] for candidate_id in request.candidate_ids if candidate_id in skipped_by_id]
        return self._operations.complete(
            receipt,
            committed_ids=committed_ids,
            skipped=skipped,
            failed=failed,
            audit_refs=audit_refs,
        )
