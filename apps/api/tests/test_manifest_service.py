from __future__ import annotations

import json
from datetime import datetime, timezone

import pytest

from app.demo_data import ARCHIVE_RECORDS, AUDIT_EVENTS, RESOURCES, VALIDATION_ONLY_RESOURCES
from app.manifest import build_manifest
from app.services.errors import ServiceBlocked
from app.services.operations import OperationService
from app.schemas import AuditEvent, ManifestExportRequest


def make_operation_service(*, fail_first_update: bool = False) -> OperationService:
    receipts_by_key = {}
    receipts_by_id = {}
    updates_remaining = 1 if fail_first_update else 0

    def find_by_key(operation_type: str, idempotency_key: str):
        return receipts_by_key.get((operation_type, idempotency_key))

    def get_by_id(operation_id: str):
        return receipts_by_id.get(operation_id)

    def save(receipt, *, idempotency_key: str, request_hash: str):
        receipts_by_key[(receipt.operation_type, idempotency_key)] = (receipt, request_hash)
        receipts_by_id[receipt.operation_id] = receipt
        return receipt, True

    def update(receipt):
        nonlocal updates_remaining
        if updates_remaining:
            updates_remaining -= 1
            raise RuntimeError("operation receipt update failed")
        receipts_by_id[receipt.operation_id] = receipt
        for key, (_, request_hash) in receipts_by_key.items():
            if key[0] == receipt.operation_type:
                receipts_by_key[key] = (receipt, request_hash)
        return receipt

    return OperationService(
        find_by_key=find_by_key,
        get_by_id=get_by_id,
        save=save,
        update=update,
        identifier=lambda: "op_manifest_service",
        now=lambda: datetime.now(timezone.utc),
    )


def manifest_export_request(preview):
    return ManifestExportRequest(
        resource_ids=preview.validation.resource_ids,
        preview_id=preview.preview_id,
        selection_digest=preview.selection_digest,
    )


def test_manifest_service_persists_blocked_validation_before_auditing_blocked_export(tmp_path):
    from app.services.manifest import ManifestService

    saved_validations = []
    audit_entries = []
    service = ManifestService(
        list_resources=lambda: RESOURCES,
        list_validation_fixtures=lambda: VALIDATION_ONLY_RESOURCES,
        list_archives=lambda: ARCHIVE_RECORDS,
        list_audit_events=lambda: AUDIT_EVENTS,
        archive_file_issues=lambda _record: [],
        save_validation=saved_validations.append,
        operations=make_operation_service(),
        record_audit=lambda **entry: audit_entries.append(entry),
        build_manifest=build_manifest,
        export_root=tmp_path,
        validation_id_factory=lambda: "validation_service_blocked",
    )

    preview = service.preview(["res_invalid_sha_001"])
    with pytest.raises(ServiceBlocked) as raised:
        service.export(manifest_export_request(preview), idempotency_key="blocked-manifest-key")

    assert raised.value.code == "MANIFEST_VALIDATION_BLOCKED"
    assert saved_validations[0].validation_id == "validation_service_blocked"
    assert saved_validations[0].status == "blocked"
    assert audit_entries == [
        {
            "action": "manifest_export_blocked",
            "task_or_resource": "manifest",
            "result": "blocked",
            "detail": "Manifest export blocked by validation validation_service_blocked.",
        }
    ]
    assert list(tmp_path.glob("*.json")) == []


def test_manifest_service_exports_validated_managed_json_and_redacted_audit(tmp_path):
    from app.services.manifest import ManifestService

    saved_validations = []
    audit_entries = []
    service = ManifestService(
        list_resources=lambda: RESOURCES,
        list_validation_fixtures=lambda: [],
        list_archives=lambda: ARCHIVE_RECORDS,
        list_audit_events=lambda: AUDIT_EVENTS,
        archive_file_issues=lambda _record: [],
        save_validation=saved_validations.append,
        operations=make_operation_service(),
        record_audit=lambda **entry: audit_entries.append(entry),
        build_manifest=build_manifest,
        export_root=tmp_path,
        validation_id_factory=lambda: "validation_service_exported",
    )

    preview = service.preview(["res_os_002"])
    manifest = service.export(manifest_export_request(preview), idempotency_key="exported-manifest-key")

    assert saved_validations[0].status in {"valid", "warning"}
    assert manifest.export_path == f"exports/resource-manifest-{preview.preview_id}.json"
    exported = json.loads((tmp_path / f"resource-manifest-{preview.preview_id}.json").read_text(encoding="utf-8"))
    assert exported["resources"][0]["resource_id"] == "res_os_002"
    assert exported["no_secrets"] is True
    assert audit_entries[-1] == {
        "action": "manifest_exported",
        "task_or_resource": "manifest",
        "result": "ok",
        "detail": "Manifest export completed after validation validation_service_exported.",
        "event_id": "audit_manifest_export_op_manifest_service",
    }


def test_manifest_service_reuses_one_audit_event_during_an_inflight_replay(tmp_path):
    from app.services.manifest import ManifestService

    recorded_events: dict[str, AuditEvent] = {}
    replayed = False
    service: ManifestService

    def record_audit(**entry):
        nonlocal replayed
        event_id = entry.get("event_id", f"random-{len(recorded_events)}")
        event = recorded_events.get(event_id)
        if event is None:
            event = AuditEvent(
                event_id=event_id,
                timestamp=datetime.now(timezone.utc),
                actor="system",
                action=entry["action"],
                task_or_resource=entry["task_or_resource"],
                result=entry["result"],
                duration_ms=0,
                detail=entry["detail"],
            )
            recorded_events[event_id] = event
        if entry["action"] == "manifest_exported" and not replayed:
            replayed = True
            replay = service.export(manifest_export_request(preview), idempotency_key="inflight-replay-key")
            assert replay.operation_receipt is not None
        return event

    service = ManifestService(
        list_resources=lambda: RESOURCES,
        list_validation_fixtures=lambda: [],
        list_archives=lambda: ARCHIVE_RECORDS,
        list_audit_events=lambda: AUDIT_EVENTS,
        archive_file_issues=lambda _record: [],
        save_validation=lambda _validation: _validation,
        operations=make_operation_service(),
        record_audit=record_audit,
        build_manifest=build_manifest,
        export_root=tmp_path,
        validation_id_factory=lambda: "validation_inflight_replay",
    )
    preview = service.preview(["res_os_002"])

    service.export(manifest_export_request(preview), idempotency_key="inflight-replay-key")

    assert replayed is True
    assert list(recorded_events) == ["audit_manifest_export_op_manifest_service"]


def test_manifest_service_recovers_a_blocked_export_when_its_first_receipt_update_failed(tmp_path):
    from app.services.manifest import ManifestService

    saved_validations = []
    audit_entries = []
    service = ManifestService(
        list_resources=lambda: RESOURCES,
        list_validation_fixtures=lambda: VALIDATION_ONLY_RESOURCES,
        list_archives=lambda: ARCHIVE_RECORDS,
        list_audit_events=lambda: AUDIT_EVENTS,
        archive_file_issues=lambda _record: [],
        save_validation=saved_validations.append,
        operations=make_operation_service(fail_first_update=True),
        record_audit=lambda **entry: audit_entries.append(entry),
        build_manifest=build_manifest,
        export_root=tmp_path,
        validation_id_factory=lambda: "validation_recover_blocked",
    )
    preview = service.preview(["res_invalid_sha_001"])

    with pytest.raises(RuntimeError, match="operation receipt update failed"):
        service.export(manifest_export_request(preview), idempotency_key="blocked-recovery-key")

    with pytest.raises(ServiceBlocked) as raised:
        service.export(manifest_export_request(preview), idempotency_key="blocked-recovery-key")

    assert raised.value.code == "MANIFEST_VALIDATION_BLOCKED"
    assert [validation.validation_id for validation in saved_validations] == ["validation_recover_blocked"]
    assert [entry["action"] for entry in audit_entries] == ["manifest_export_blocked"]
