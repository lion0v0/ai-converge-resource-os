from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app


client = TestClient(app)


@pytest.fixture(autouse=True)
def reset_persistent_state():
    response = client.post("/api/dev/reset-local-state", json={"confirm": "RESET_LOCAL_STATE"})
    assert response.status_code == 200


def _preview(resource_ids: list[str]) -> dict[str, object]:
    response = client.post("/api/manifest/preview", json={"resource_ids": resource_ids})
    assert response.status_code == 200
    return response.json()


def _export_request(preview: dict[str, object]) -> dict[str, object]:
    validation = preview["validation"]
    assert isinstance(validation, dict)
    resource_ids = validation["resource_ids"]
    assert isinstance(resource_ids, list)
    return {
        "resource_ids": resource_ids,
        "preview_id": preview["preview_id"],
        "selection_digest": preview["selection_digest"],
    }


def test_manifest_preview_is_write_free_and_returns_a_stable_binding(tmp_path, monkeypatch):
    export_root = tmp_path / "exports"
    monkeypatch.setenv("RESOURCE_OS_MANIFEST_EXPORT_DIR", str(export_root))
    before_history = client.get("/api/manifest/validations").json()
    before_audit = client.get("/api/audit-events").json()

    first = _preview(["res_os_002"])
    second = _preview(["res_os_002"])

    assert first["preview_id"].startswith("manifest_preview_")
    assert len(first["selection_digest"]) == 64
    assert first["preview_id"] == second["preview_id"]
    assert first["selection_digest"] == second["selection_digest"]
    assert client.get("/api/manifest/validations").json() == before_history
    assert client.get("/api/audit-events").json() == before_audit
    assert list(export_root.glob("*.json")) == []


def test_manifest_export_requires_a_matching_preview_and_replays_by_receipt(tmp_path, monkeypatch):
    export_root = tmp_path / "exports"
    monkeypatch.setenv("RESOURCE_OS_MANIFEST_EXPORT_DIR", str(export_root))
    preview = _preview(["res_os_002"])
    payload = _export_request(preview)
    headers = {"Idempotency-Key": "manifest-export-replay-key"}

    first = client.post("/api/manifest/exports", json=payload, headers=headers)
    replay = client.post("/api/manifest/exports", json=payload, headers=headers)

    assert first.status_code == 200
    first_payload = first.json()
    assert first_payload["preview_id"] == preview["preview_id"]
    assert first_payload["selection_digest"] == preview["selection_digest"]
    assert first_payload["operation_receipt"]["operation_type"] == "manifest_export"
    assert first_payload["operation_receipt"]["status"] == "committed"
    assert replay.status_code == 200
    assert replay.json()["operation_receipt"]["operation_id"] == first_payload["operation_receipt"]["operation_id"]
    exported_files = list(export_root.glob("resource-manifest-*.json"))
    assert len(exported_files) == 1
    assert exported_files[0].read_text(encoding="utf-8").count("operation_receipt") == 0


def test_manifest_export_rejects_missing_or_stale_preview_without_writing(tmp_path, monkeypatch):
    export_root = tmp_path / "exports"
    monkeypatch.setenv("RESOURCE_OS_MANIFEST_EXPORT_DIR", str(export_root))
    missing = client.post(
        "/api/manifest/exports",
        json={"resource_ids": ["res_os_002"]},
        headers={"Idempotency-Key": "manifest-export-missing-preview-key"},
    )
    preview = _preview(["res_os_002"])
    stale_payload = _export_request(preview)
    stale_payload["resource_ids"] = ["res_os_003"]
    stale = client.post(
        "/api/manifest/exports",
        json=stale_payload,
        headers={"Idempotency-Key": "manifest-export-stale-preview-key"},
    )

    assert missing.status_code == 409
    assert missing.json()["error"]["code"] == "MANIFEST_PREVIEW_REQUIRED"
    assert stale.status_code == 409
    assert stale.json()["error"]["code"] == "MANIFEST_PREVIEW_STALE"
    assert list(export_root.glob("*.json")) == []


def test_manifest_preview_and_correlated_export_context_errors_use_typed_envelopes():
    missing_context = client.post(
        "/api/manifest/exports",
        json={
            "resource_ids": ["res_os_002"],
            "preview_id": "manifest_preview_placeholder",
            "selection_digest": "0" * 64,
        },
    )
    unknown_resource = client.post("/api/manifest/preview", json={"resource_ids": ["res_missing"]})

    assert missing_context.status_code == 422
    assert missing_context.json()["error"]["code"] == "MANIFEST_EXPORT_CONTEXT_REQUIRED"
    assert unknown_resource.status_code == 404
    assert unknown_resource.json()["error"]["code"] == "MANIFEST_RESOURCE_NOT_FOUND"


def test_committed_manifest_export_replays_after_the_current_selection_changes(tmp_path, monkeypatch):
    export_root = tmp_path / "exports"
    monkeypatch.setenv("RESOURCE_OS_MANIFEST_EXPORT_DIR", str(export_root))
    preview = _preview(["res_os_002"])
    payload = _export_request(preview)
    headers = {"Idempotency-Key": "manifest-export-stable-replay-key"}

    first = client.post("/api/manifest/exports", json=payload, headers=headers)
    assert first.status_code == 200
    first_payload = first.json()

    dashboard = client.get("/api/dashboard")
    assert dashboard.status_code == 200
    resource = next(item for item in dashboard.json()["resources"] if item["resource_id"] == "res_os_002")
    updated = client.patch(
        "/api/resources/res_os_002/metadata",
        json={
            "metadata": {**resource["metadata"], "replay_marker": "state-changed-after-export"},
            "expected_version": resource["metadata_version"],
        },
    )
    assert updated.status_code == 200

    replay = client.post("/api/manifest/exports", json=payload, headers=headers)

    assert replay.status_code == 200
    replay_payload = replay.json()
    assert replay_payload["operation_receipt"]["operation_id"] == first_payload["operation_receipt"]["operation_id"]
    assert replay_payload["resources"] == first_payload["resources"]
    assert len(list(export_root.glob("resource-manifest-*.json"))) == 1


def test_blocked_manifest_export_replays_without_duplicate_validation_or_audit(tmp_path, monkeypatch):
    export_root = tmp_path / "exports"
    monkeypatch.setenv("RESOURCE_OS_MANIFEST_EXPORT_DIR", str(export_root))
    preview = _preview(["res_os_003"])
    assert preview["validation"]["status"] == "blocked"
    payload = _export_request(preview)
    headers = {"Idempotency-Key": "manifest-export-blocked-replay-key"}

    first = client.post("/api/manifest/exports", json=payload, headers=headers)
    after_first_history = client.get("/api/manifest/validations").json()
    after_first_audit = client.get("/api/audit-events").json()
    replay = client.post("/api/manifest/exports", json=payload, headers=headers)

    assert first.status_code == 409
    assert first.json()["error"]["code"] == "MANIFEST_VALIDATION_BLOCKED"
    assert replay.status_code == 409
    assert replay.json()["error"]["code"] == "MANIFEST_VALIDATION_BLOCKED"
    assert replay.json()["error"]["operation_id"] == first.json()["error"]["operation_id"]
    assert client.get("/api/manifest/validations").json() == after_first_history
    assert client.get("/api/audit-events").json() == after_first_audit
    assert list(export_root.glob("*.json")) == []
