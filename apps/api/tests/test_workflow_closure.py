from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app


client = TestClient(app)


def _wechat_relay_candidate() -> tuple[dict[str, object], dict[str, object], dict[str, object]]:
    task = client.post(
        "/api/tasks",
        json={
            "title": '去微信公众号“牛南山”搜索“王道教材”',
            "task_type": "keyword",
        },
    ).json()
    discovery = client.post(f'/api/tasks/{task["task_id"]}/discover').json()
    attached = client.post(
        f'/api/tasks/{task["task_id"]}/relay/source',
        json={"source_url": "https://mp.weixin.qq.com/s/public-workflow-article"},
    )
    assert attached.status_code == 201
    return task, discovery["run"], attached.json()["candidate"]


def test_candidate_advance_closes_manual_relay_transition_and_replays_by_receipt(monkeypatch):
    monkeypatch.delenv("RESOURCE_OS_SEARXNG_URL", raising=False)
    task, discovery_run, candidate = _wechat_relay_candidate()
    request = {"expected_updated_at": candidate["updated_at"]}
    headers = {"Idempotency-Key": f'advance-{candidate["candidate_id"]}'}

    first = client.post(
        f'/api/tasks/{task["task_id"]}/candidates/{candidate["candidate_id"]}/advance',
        json=request,
        headers=headers,
    )
    replay = client.post(
        f'/api/tasks/{task["task_id"]}/candidates/{candidate["candidate_id"]}/advance',
        json=request,
        headers=headers,
    )

    assert first.status_code == 200
    payload = first.json()
    assert payload["task"]["status"] == "waiting_human"
    assert payload["candidate"]["decision"] == "confirmed"
    assert payload["run"]["task_id"] == task["task_id"]
    assert payload["run"]["run_type"] == "acquisition"
    assert payload["run"]["status"] == "waiting_human"
    assert payload["next_action"] == "confirm_manual_relay"
    assert payload["operation_receipt"]["status"] == "committed"
    assert replay.status_code == 200
    assert replay.json()["run"]["run_id"] == payload["run"]["run_id"]
    assert replay.json()["operation_receipt"]["operation_id"] == payload["operation_receipt"]["operation_id"]

    confirmed = client.post(
        f'/api/tasks/{task["task_id"]}/relay/confirm',
        json={
            "candidate_id": candidate["candidate_id"],
            "run_id": payload["run"]["run_id"],
        },
        headers={"Idempotency-Key": f'confirm-{candidate["candidate_id"]}'},
    )
    assert confirmed.status_code == 200
    assert confirmed.json()["confirmation"]["run_id"] == payload["run"]["run_id"]
    assert payload["run"]["run_id"] != discovery_run["run_id"]


def test_archive_verification_advances_correlated_task_to_manifest_ready(tmp_path, monkeypatch):
    monkeypatch.setenv("RESOURCE_OS_ARCHIVE_DIR", str(tmp_path / "archive"))
    monkeypatch.setenv("RESOURCE_OS_MANIFEST_EXPORT_DIR", str(tmp_path / "exports"))
    created = client.post(
        "/api/tasks",
        json={
            "title": "Authorized manual course notes",
            "task_type": "known_path",
            "source_url": "https://open.example.edu/manual-course-notes",
        },
    ).json()
    candidate = next(
        item for item in client.get("/api/candidates").json()
        if item["task_id"] == created["task_id"]
    )
    advanced = client.post(
        f'/api/tasks/{created["task_id"]}/candidates/{candidate["candidate_id"]}/advance',
        json={"expected_updated_at": candidate["updated_at"]},
        headers={"Idempotency-Key": f'advance-{candidate["candidate_id"]}'},
    ).json()
    confirmation = client.post(
        f'/api/tasks/{created["task_id"]}/relay/confirm',
        json={
            "candidate_id": candidate["candidate_id"],
            "run_id": advanced["run"]["run_id"],
        },
        headers={"Idempotency-Key": f'confirm-{candidate["candidate_id"]}'},
    ).json()["confirmation"]

    imported = client.post(
        "/api/resources/import-local",
        data={
            "title": candidate["title"],
            "source_url": candidate["source_url"],
            "source_name": candidate["source_name"],
            "authorization_note": "User completed the authorized manual relay.",
            "task_id": created["task_id"],
            "candidate_id": candidate["candidate_id"],
            "run_id": advanced["run"]["run_id"],
            "relay_confirmation_id": confirmation["confirmation_id"],
        },
        files={"file": ("course-notes.txt", b"verified learning resource", "text/plain")},
        headers={"Idempotency-Key": f'import-{candidate["candidate_id"]}'},
    )
    assert imported.status_code == 201
    imported_payload = imported.json()
    assert imported_payload["resource"]["run_id"] == advanced["run"]["run_id"]

    verified = client.post(
        f'/api/archive-records/{imported_payload["archive_record"]["archive_id"]}/verify'
    )

    assert verified.status_code == 200
    assert verified.json()["status"] == "valid"
    persisted_task = next(
        item for item in client.get("/api/tasks").json()
        if item["task_id"] == created["task_id"]
    )
    assert persisted_task["status"] == "export_ready"
    work_item = client.get(f'/api/work-items/{created["task_id"]}').json()
    assert work_item["next_action"] == "preview_manifest"

    resource_id = imported_payload["resource"]["resource_id"]
    preview = client.post(
        "/api/manifest/preview",
        json={"resource_ids": [resource_id]},
    )
    assert preview.status_code == 200
    export_request = {
        "resource_ids": [resource_id],
        "preview_id": preview.json()["preview_id"],
        "selection_digest": preview.json()["selection_digest"],
    }
    headers = {"Idempotency-Key": f"export-{resource_id}"}
    exported = client.post("/api/manifest/exports", json=export_request, headers=headers)
    replayed = client.post("/api/manifest/exports", json=export_request, headers=headers)

    assert exported.status_code == 200
    assert replayed.status_code == 200
    assert replayed.json()["operation_receipt"] == exported.json()["operation_receipt"]
    persisted_resource = next(
        item for item in client.get("/api/resources").json()
        if item["resource_id"] == resource_id
    )
    persisted_task = next(
        item for item in client.get("/api/tasks").json()
        if item["task_id"] == created["task_id"]
    )
    assert persisted_resource["exported"] is True
    assert persisted_task["status"] == "exported"
    assert len(list((tmp_path / "exports").glob("resource-manifest-*.json"))) == 1
