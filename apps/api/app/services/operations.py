from __future__ import annotations

import hashlib
import json
from collections.abc import Callable
from datetime import datetime

from ..schemas import OperationReceipt, OperationTargetResult
from .errors import ServiceConflict, ServiceNotFound


ReceiptLookup = Callable[[str, str], tuple[OperationReceipt, str] | None]
ReceiptLoader = Callable[[str], OperationReceipt | None]
ReceiptSaver = Callable[..., tuple[OperationReceipt, bool]]
ReceiptUpdater = Callable[[OperationReceipt], OperationReceipt]


class OperationService:
    """Provides idempotent, redacted receipts for side-effecting local operations."""

    def __init__(
        self,
        *,
        find_by_key: ReceiptLookup,
        get_by_id: ReceiptLoader,
        save: ReceiptSaver,
        update: ReceiptUpdater,
        identifier: Callable[[], str],
        now: Callable[[], datetime],
    ) -> None:
        self._find_by_key = find_by_key
        self._get_by_id = get_by_id
        self._save = save
        self._update = update
        self._identifier = identifier
        self._now = now

    def begin(
        self,
        *,
        operation_type: str,
        idempotency_key: str,
        normalized_request: dict[str, object],
        target_ids: list[str],
    ) -> OperationReceipt:
        receipt, _ = self.begin_with_state(
            operation_type=operation_type,
            idempotency_key=idempotency_key,
            normalized_request=normalized_request,
            target_ids=target_ids,
        )
        return receipt

    def begin_with_state(
        self,
        *,
        operation_type: str,
        idempotency_key: str,
        normalized_request: dict[str, object],
        target_ids: list[str],
    ) -> tuple[OperationReceipt, bool]:
        request_hash = _request_hash(normalized_request)
        existing = self._find_by_key(operation_type, idempotency_key)
        if existing is not None:
            receipt, stored_hash = existing
            if stored_hash != request_hash:
                raise ServiceConflict(
                    "IDEMPOTENCY_KEY_REUSED",
                    "idempotency key was reused with a different request",
                )
            return receipt, False

        created_at = self._now()
        receipt = OperationReceipt(
            operation_id=self._identifier(),
            operation_type=operation_type,
            status="committing",
            target_ids=target_ids,
            created_at=created_at,
        )
        saved_receipt, created = self._save(receipt, idempotency_key=idempotency_key, request_hash=request_hash)
        if created:
            return saved_receipt, True
        raced = self._find_by_key(operation_type, idempotency_key)
        if raced is None:
            raise RuntimeError("operation receipt disappeared after insert-or-load")
        existing_receipt, stored_hash = raced
        if stored_hash != request_hash:
            raise ServiceConflict(
                "IDEMPOTENCY_KEY_REUSED",
                "idempotency key was reused with a different request",
            )
        return existing_receipt, False

    def complete(
        self,
        receipt: OperationReceipt,
        *,
        committed_ids: list[str],
        skipped: list[OperationTargetResult],
        failed: list[OperationTargetResult],
        audit_refs: list[str],
    ) -> OperationReceipt:
        return self._update(
            self.completed_payload(
                receipt,
                committed_ids=committed_ids,
                skipped=skipped,
                failed=failed,
                audit_refs=audit_refs,
            )
        )

    def completed_payload(
        self,
        receipt: OperationReceipt,
        *,
        committed_ids: list[str],
        skipped: list[OperationTargetResult],
        failed: list[OperationTargetResult],
        audit_refs: list[str],
    ) -> OperationReceipt:
        if receipt.status != "committing":
            return receipt
        status = "failed" if failed and not committed_ids else "partially_committed" if failed or skipped else "committed"
        return receipt.model_copy(
            update={
                "status": status,
                "committed_ids": committed_ids,
                "skipped": skipped,
                "failed": failed,
                "audit_refs": audit_refs,
                "finished_at": self._now(),
            }
        )

    def find_by_key(self, *, operation_type: str, idempotency_key: str) -> OperationReceipt | None:
        existing = self._find_by_key(operation_type, idempotency_key)
        return existing[0] if existing is not None else None

    def get(self, operation_id: str) -> OperationReceipt:
        receipt = self._get_by_id(operation_id)
        if receipt is None:
            raise ServiceNotFound("OPERATION_NOT_FOUND", "operation receipt not found")
        return receipt


def _request_hash(payload: dict[str, object]) -> str:
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()
