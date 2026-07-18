from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.main as main_module
from app.main import app


client = TestClient(app)


@pytest.fixture(autouse=True)
def reset_persistent_state():
    response = client.post("/api/dev/reset-local-state", json={"confirm": "RESET_LOCAL_STATE"})
    assert response.status_code == 200


def legacy_import_data() -> dict[str, str]:
    return {
        "title": "Legacy manual relay notes",
        "source_url": "https://open.example.edu/legacy-notes",
        "source_name": "Open Course Notes",
        "authorization_note": "User completed manual relay and confirmed authorized access.",
    }


def test_legacy_manual_relay_confirmation_returns_task_and_advances_to_acquiring():
    created = client.post(
        "/api/tasks",
        json={
            "title": "Legacy relay task",
            "task_type": "known_path",
            "source_url": "https://open.example.edu/legacy-relay.pdf",
        },
    )
    assert created.status_code == 200
    task_id = created.json()["task_id"]

    confirmed = client.post(f"/api/tasks/{task_id}/relay/confirm")

    assert confirmed.status_code == 200
    assert confirmed.json()["task_id"] == task_id
    assert confirmed.json()["status"] == "acquiring"
    assert "confirmation" not in confirmed.json()


def test_legacy_local_import_remains_uncorrelated_and_receipt_free(tmp_path, monkeypatch):
    archive_root = tmp_path / "archive"
    monkeypatch.setenv("RESOURCE_OS_ARCHIVE_DIR", str(archive_root))

    imported = client.post(
        "/api/resources/import-local",
        data=legacy_import_data(),
        files={"file": ("legacy-notes.txt", b"legacy import body", "text/plain")},
    )

    assert imported.status_code == 201
    payload = imported.json()
    assert payload["correlation_status"] == "partial"
    assert payload["operation_receipt"] is None
    assert payload["resource"]["task_id"] is None
    assert payload["resource"]["candidate_id"] is None
    assert len(list(archive_root.rglob("*-legacy-notes.txt"))) == 1


def test_partial_v2_import_context_is_rejected_instead_of_becoming_legacy(tmp_path, monkeypatch):
    archive_root = tmp_path / "archive"
    monkeypatch.setenv("RESOURCE_OS_ARCHIVE_DIR", str(archive_root))
    data = legacy_import_data() | {"task_id": "task_only"}

    response = client.post(
        "/api/resources/import-local",
        data=data,
        files={"file": ("partial-context.txt", b"must not import", "text/plain")},
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "LOCAL_IMPORT_CORRELATION_INCOMPLETE"
    assert not [path for path in archive_root.rglob("*") if path.is_file()]


def test_legacy_manifest_exports_support_default_and_selected_resource_requests(tmp_path, monkeypatch):
    export_root = tmp_path / "exports"
    monkeypatch.setenv("RESOURCE_OS_MANIFEST_EXPORT_DIR", str(export_root))

    default_export = client.post("/api/manifest/exports")
    selected_export = client.post("/api/manifest/exports", json={"resource_ids": ["res_os_002"]})

    assert default_export.status_code == 200
    assert default_export.json()["operation_receipt"] is None
    assert selected_export.status_code == 200
    assert [resource["resource_id"] for resource in selected_export.json()["resources"]] == ["res_os_002"]
    assert len(list(export_root.glob("resource-manifest-*.json"))) == 2


def test_v2_errors_keep_safe_envelope_and_legacy_detail_and_map_oversize_to_413(tmp_path, monkeypatch):
    export_root = tmp_path / "exports"
    archive_root = tmp_path / "archive"
    monkeypatch.setenv("RESOURCE_OS_MANIFEST_EXPORT_DIR", str(export_root))
    monkeypatch.setenv("RESOURCE_OS_ARCHIVE_DIR", str(archive_root))
    monkeypatch.setattr(main_module, "MAX_LOCAL_IMPORT_BYTES", 4)

    missing_preview = client.post(
        "/api/manifest/exports",
        json={"resource_ids": ["res_os_002"]},
        headers={"Idempotency-Key": "v2-compatibility-error-key"},
    )
    oversized = client.post(
        "/api/resources/import-local",
        data=legacy_import_data(),
        files={"file": ("oversized.txt", b"12345", "text/plain")},
    )

    assert missing_preview.status_code == 409
    assert missing_preview.json()["detail"] == missing_preview.json()["error"]["message"]
    assert oversized.status_code == 413
    assert oversized.json()["detail"] == oversized.json()["error"]["message"]
    assert not list((archive_root / ".incoming").glob("*.part"))
