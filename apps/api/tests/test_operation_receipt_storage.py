from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.schemas import AuditEvent, OperationReceipt
from app.storage import append_audit_event, list_audit_events, save_operation_receipt


client = TestClient(app)


@pytest.fixture(autouse=True)
def reset_persistent_state():
    response = client.post("/api/dev/reset-local-state", json={"confirm": "RESET_LOCAL_STATE"})
    assert response.status_code == 200


def test_operation_receipt_save_loads_the_existing_key_inside_one_write_transaction():
    first = OperationReceipt(
        operation_id="op_first",
        operation_type="manifest_export",
        status="committing",
        target_ids=["res_os_002"],
        created_at=datetime.now(timezone.utc),
    )
    second = first.model_copy(update={"operation_id": "op_second"})

    saved_first, first_created = save_operation_receipt(
        first,
        idempotency_key="same-operation-key",
        request_hash="same-request-hash",
    )
    saved_second, second_created = save_operation_receipt(
        second,
        idempotency_key="same-operation-key",
        request_hash="same-request-hash",
    )

    assert first_created is True
    assert second_created is False
    assert saved_first.operation_id == "op_first"
    assert saved_second.operation_id == "op_first"


def test_append_audit_event_replays_the_existing_event_id():
    event = AuditEvent(
        event_id="audit_manifest_export_op_test",
        timestamp=datetime.now(timezone.utc),
        actor="system",
        action="manifest_exported",
        task_or_resource="manifest",
        result="ok",
        duration_ms=0,
        detail="Manifest export completed.",
    )

    first = append_audit_event(event)
    replay = append_audit_event(event.model_copy(update={"action": "manifest_export_reconciled"}))

    assert replay == first
    assert [item for item in list_audit_events() if item.event_id == event.event_id] == [first]
