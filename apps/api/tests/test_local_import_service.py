import hashlib
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.main as main_module
from app.main import app, operation_service


client = TestClient(app)


@pytest.fixture(autouse=True)
def reset_persistent_state():
    response = client.post("/api/dev/reset-local-state", json={"confirm": "RESET_LOCAL_STATE"})
    assert response.status_code == 200


def _manual_relay_context() -> tuple[dict[str, object], dict[str, object], dict[str, object]]:
    task_response = client.post(
        "/api/tasks",
        json={
            "title": "Correlated manual relay task",
            "task_type": "known_path",
            "source_url": "https://open.example.edu/relay-notes",
        },
    )
    assert task_response.status_code == 200
    task = task_response.json()
    candidate = next(item for item in client.get("/api/candidates").json() if item["task_id"] == task["task_id"])
    confirmed = client.post(
        f"/api/tasks/{task['task_id']}/relay/confirm",
        json={"candidate_id": candidate["candidate_id"]},
        headers={"Idempotency-Key": f"confirm-{task['task_id']}"},
    )
    assert confirmed.status_code == 200
    return task, candidate, confirmed.json()["confirmation"]


def _unconfirmed_manual_relay_context() -> tuple[dict[str, object], dict[str, object]]:
    task_response = client.post(
        "/api/tasks",
        json={
            "title": "Unconfirmed manual relay task",
            "task_type": "known_path",
            "source_url": "https://open.example.edu/manual-relay",
        },
    )
    assert task_response.status_code == 200
    task = task_response.json()
    candidate = next(item for item in client.get("/api/candidates").json() if item["task_id"] == task["task_id"])
    return task, candidate


def _import_payload(
    task: dict[str, object],
    candidate: dict[str, object],
    confirmation: dict[str, object],
) -> dict[str, str]:
    return {
        "title": str(candidate["title"]),
        "source_url": str(candidate["source_url"]),
        "source_name": str(candidate["source_name"]),
        "authorization_note": "User completed the manual relay and selected this local file.",
        "task_id": str(task["task_id"]),
        "candidate_id": str(candidate["candidate_id"]),
        "relay_confirmation_id": str(confirmation["confirmation_id"]),
    }


def test_correlated_manual_import_persists_explicit_context_and_replays_by_receipt(tmp_path, monkeypatch):
    monkeypatch.setenv("RESOURCE_OS_ARCHIVE_DIR", str(tmp_path / "archive"))
    task, candidate, confirmation = _manual_relay_context()
    data = _import_payload(task, candidate, confirmation)
    headers = {"Idempotency-Key": "correlated-import-key"}

    first = client.post(
        "/api/resources/import-local",
        data=data,
        files={"file": ("relay-notes.txt", b"manual relay content", "text/plain")},
        headers=headers,
    )

    assert first.status_code == 201
    payload = first.json()
    assert payload["correlation_status"] == "complete"
    assert payload["resource"]["task_id"] == task["task_id"]
    assert payload["resource"]["candidate_id"] == candidate["candidate_id"]
    assert payload["operation_receipt"]["operation_type"] == "local_import"
    assert payload["operation_receipt"]["committed_ids"] == [payload["resource"]["resource_id"]]
    assert len(list((tmp_path / "archive").rglob("*-relay-notes.txt"))) == 1

    replay = client.post(
        "/api/resources/import-local",
        data=data,
        files={"file": ("relay-notes.txt", b"manual relay content", "text/plain")},
        headers=headers,
    )

    assert replay.status_code == 201
    assert replay.json()["resource"]["resource_id"] == payload["resource"]["resource_id"]
    assert replay.json()["operation_receipt"]["operation_id"] == payload["operation_receipt"]["operation_id"]
    assert len(list((tmp_path / "archive").rglob("*-relay-notes.txt"))) == 1


def test_manual_import_advances_task_and_work_item_to_archive_verification(tmp_path, monkeypatch):
    monkeypatch.setenv("RESOURCE_OS_ARCHIVE_DIR", str(tmp_path / "archive"))
    task, candidate, confirmation = _manual_relay_context()
    data = _import_payload(task, candidate, confirmation)

    response = client.post(
        "/api/resources/import-local",
        data=data,
        files={"file": ("relay-notes.txt", b"manual relay content", "text/plain")},
        headers={"Idempotency-Key": "advance-import-key"},
    )

    assert response.status_code == 201
    persisted_task = next(item for item in client.get("/api/tasks").json() if item["task_id"] == task["task_id"])
    assert persisted_task["status"] == "verifying"
    assert persisted_task["current_stage"] == "Local file imported; archive verification pending."
    work_item = client.get(f"/api/work-items/{task['task_id']}")
    assert work_item.status_code == 200
    assert work_item.json()["next_action"] == "verify_archive"
    assert work_item.json()["blockers"] == []


def test_manual_import_rejects_a_new_idempotency_key_after_task_advances(tmp_path, monkeypatch):
    archive_root = tmp_path / "archive"
    monkeypatch.setenv("RESOURCE_OS_ARCHIVE_DIR", str(archive_root))
    task, candidate, confirmation = _manual_relay_context()
    data = _import_payload(task, candidate, confirmation)

    first = client.post(
        "/api/resources/import-local",
        data=data,
        files={"file": ("relay-notes.txt", b"manual relay content", "text/plain")},
        headers={"Idempotency-Key": "first-advance-import-key"},
    )
    second = client.post(
        "/api/resources/import-local",
        data=data,
        files={"file": ("second-relay-notes.txt", b"must not be archived", "text/plain")},
        headers={"Idempotency-Key": "second-advance-import-key"},
    )

    assert first.status_code == 201
    assert second.status_code == 409
    assert second.json()["error"]["code"] == "MANUAL_IMPORT_TASK_NOT_WAITING"
    assert len(list(archive_root.rglob("*-relay-notes.txt"))) == 1
    assert not list(archive_root.rglob("*-second-relay-notes.txt"))


def test_correlated_manual_import_rejects_candidate_from_another_task_before_writing(tmp_path, monkeypatch):
    archive_root = tmp_path / "archive"
    monkeypatch.setenv("RESOURCE_OS_ARCHIVE_DIR", str(archive_root))
    task, _, _ = _manual_relay_context()
    _, foreign_candidate, foreign_confirmation = _manual_relay_context()

    response = client.post(
        "/api/resources/import-local",
        data=_import_payload(task, foreign_candidate, foreign_confirmation),
        files={"file": ("foreign.txt", b"must not be archived", "text/plain")},
        headers={"Idempotency-Key": "mismatched-import-key"},
    )

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "MANUAL_IMPORT_CANDIDATE_TASK_MISMATCH"
    assert not [path for path in archive_root.rglob("*") if path.is_file()]


def test_manual_import_rejects_partial_correlated_context_without_writing(tmp_path, monkeypatch):
    archive_root = tmp_path / "archive"
    monkeypatch.setenv("RESOURCE_OS_ARCHIVE_DIR", str(archive_root))

    response = client.post(
        "/api/resources/import-local",
        data={
            "title": "Uncorrelated local import",
            "source_url": "https://open.example.edu/notes",
            "source_name": "Open Course Notes",
            "authorization_note": "User manually confirmed authorized access.",
            "task_id": "task_only",
        },
        files={"file": ("notes.txt", b"old compatible import", "text/plain")},
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "LOCAL_IMPORT_CORRELATION_INCOMPLETE"
    assert not [path for path in archive_root.rglob("*") if path.is_file()]


def test_manual_import_removes_partial_file_when_the_upload_exceeds_the_limit(tmp_path, monkeypatch):
    archive_root = tmp_path / "archive"
    monkeypatch.setenv("RESOURCE_OS_ARCHIVE_DIR", str(archive_root))
    monkeypatch.setattr(main_module, "MAX_LOCAL_IMPORT_BYTES", 4)
    task, candidate, confirmation = _manual_relay_context()

    response = client.post(
        "/api/resources/import-local",
        data=_import_payload(task, candidate, confirmation),
        files={"file": ("too-large.txt", b"12345", "text/plain")},
        headers={"Idempotency-Key": "oversize-import-key"},
    )

    assert response.status_code == 413
    assert response.json()["error"]["code"] == "LOCAL_IMPORT_TOO_LARGE"
    assert response.json()["detail"] == response.json()["error"]["message"]
    assert not list((archive_root / ".incoming").glob("*.part"))
    assert not [path for path in archive_root.rglob("*") if path.is_file()]


def test_manual_import_commits_its_receipt_with_resource_persistence(tmp_path, monkeypatch):
    archive_root = tmp_path / "archive"
    monkeypatch.setenv("RESOURCE_OS_ARCHIVE_DIR", str(archive_root))
    task, candidate, confirmation = _manual_relay_context()

    def fail_separate_receipt_update(_receipt):
        raise RuntimeError("separate receipt update must not be called")

    monkeypatch.setattr(main_module, "update_operation_receipt", fail_separate_receipt_update)
    non_raising_client = TestClient(app, raise_server_exceptions=False)
    response = non_raising_client.post(
        "/api/resources/import-local",
        data=_import_payload(task, candidate, confirmation),
        files={"file": ("atomic-receipt.txt", b"manual relay content", "text/plain")},
        headers={"Idempotency-Key": "atomic-import-receipt-key"},
    )

    assert response.status_code == 201
    payload = response.json()
    assert payload["operation_receipt"]["status"] == "committed"
    assert payload["resource"]["resource_id"] == payload["operation_receipt"]["committed_ids"][0]
    assert len(list(archive_root.rglob("*-atomic-receipt.txt"))) == 1


def test_manual_relay_confirmation_is_correlated_idempotent_and_does_not_start_execution():
    task, candidate = _unconfirmed_manual_relay_context()
    request = {"candidate_id": candidate["candidate_id"]}
    headers = {"Idempotency-Key": "manual-relay-confirm-key"}

    first = client.post(f"/api/tasks/{task['task_id']}/relay/confirm", json=request, headers=headers)
    replay = client.post(f"/api/tasks/{task['task_id']}/relay/confirm", json=request, headers=headers)

    assert first.status_code == 200
    payload = first.json()
    assert payload["task"]["status"] == "waiting_human"
    assert payload["confirmation"] == {
        "confirmation_id": payload["confirmation"]["confirmation_id"],
        "task_id": task["task_id"],
        "candidate_id": candidate["candidate_id"],
        "run_id": None,
        "confirmed_at": payload["confirmation"]["confirmed_at"],
        "execution_started": False,
        "next_action": "import_local_file",
    }
    assert payload["operation_receipt"]["operation_type"] == "manual_relay_confirmation"
    assert replay.status_code == 200
    assert replay.json()["confirmation"]["confirmation_id"] == payload["confirmation"]["confirmation_id"]
    assert replay.json()["operation_receipt"]["operation_id"] == payload["operation_receipt"]["operation_id"]


def test_manual_relay_confirmation_commits_its_receipt_with_task_persistence(monkeypatch):
    task, candidate = _unconfirmed_manual_relay_context()

    def fail_separate_receipt_update(_receipt):
        raise RuntimeError("separate receipt update must not be called")

    monkeypatch.setattr(main_module, "update_operation_receipt", fail_separate_receipt_update)
    non_raising_client = TestClient(app, raise_server_exceptions=False)
    response = non_raising_client.post(
        f"/api/tasks/{task['task_id']}/relay/confirm",
        json={"candidate_id": candidate["candidate_id"]},
        headers={"Idempotency-Key": "atomic-relay-confirmation-key"},
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["task"]["manual_relay_confirmation"]["confirmation_id"] == payload["confirmation"]["confirmation_id"]
    assert payload["operation_receipt"]["status"] == "committed"


def test_manual_import_requires_a_matching_relay_confirmation_before_writing(tmp_path, monkeypatch):
    archive_root = tmp_path / "archive"
    monkeypatch.setenv("RESOURCE_OS_ARCHIVE_DIR", str(archive_root))
    task, candidate = _unconfirmed_manual_relay_context()
    payload = {
        **_import_payload(task, candidate, {"confirmation_id": "relay_missing"}),
        "relay_confirmation_id": "relay_missing",
    }

    response = client.post(
        "/api/resources/import-local",
        data=payload,
        files={"file": ("relay-notes.txt", b"manual relay content", "text/plain")},
        headers={"Idempotency-Key": "unconfirmed-import-key"},
    )

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "MANUAL_IMPORT_RELAY_NOT_CONFIRMED"
    assert not list(archive_root.rglob("*"))


def test_manual_import_does_not_duplicate_a_still_committing_operation(tmp_path, monkeypatch):
    archive_root = tmp_path / "archive"
    monkeypatch.setenv("RESOURCE_OS_ARCHIVE_DIR", str(archive_root))
    task, candidate, confirmation = _manual_relay_context()
    content = b"manual relay content"
    data = _import_payload(task, candidate, confirmation)
    key = "stuck-import-key"
    receipt = operation_service().begin(
        operation_type="local_import",
        idempotency_key=key,
        normalized_request={
            "title": data["title"],
            "source_url": data["source_url"],
            "source_name": data["source_name"],
            "task_id": data["task_id"],
            "candidate_id": data["candidate_id"],
            "run_id": "",
            "relay_confirmation_id": data["relay_confirmation_id"],
            "sha256": hashlib.sha256(content).hexdigest(),
            "size": len(content),
        },
        target_ids=["res_stuck"],
    )

    response = client.post(
        "/api/resources/import-local",
        data=data,
        files={"file": ("relay-notes.txt", content, "text/plain")},
        headers={"Idempotency-Key": key},
    )

    assert response.status_code == 409
    payload = response.json()
    assert payload["error"] == {
        "code": "LOCAL_IMPORT_OPERATION_IN_PROGRESS",
        "message": "local import is still being reconciled",
        "retryable": True,
        "operation_id": receipt.operation_id,
    }
    assert payload["detail"] == payload["error"]["message"]
    assert not [path for path in archive_root.rglob("*") if path.is_file()]
