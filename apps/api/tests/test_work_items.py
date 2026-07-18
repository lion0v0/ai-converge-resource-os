from fastapi.testclient import TestClient

from app.main import app


client = TestClient(app)


def _create_known_path_task(title: str) -> dict[str, object]:
    response = client.post(
        "/api/tasks",
        json={
            "title": title,
            "task_type": "known_path",
            "source_url": "https://open.example.edu/course-notes",
        },
    )
    assert response.status_code == 200
    return response.json()


def test_work_item_uses_explicit_task_candidate_links_without_marking_expected_future_resource_as_missing():
    task = _create_known_path_task("Work item manual relay")

    response = client.get(f"/api/work-items/{task['task_id']}")

    assert response.status_code == 200
    payload = response.json()
    assert payload["task"]["task_id"] == task["task_id"]
    assert payload["candidate_ids"] == [f"cand_{task['task_id']}_001"]
    assert payload["resource_ids"] == []
    assert payload["correlation_status"] == "complete"
    assert payload["missing_links"] == []
    assert payload["next_action"] == "confirm_manual_relay"


def test_work_item_page_is_bounded_and_uses_an_opaque_cursor():
    _create_known_path_task("Work item page first")
    _create_known_path_task("Work item page second")

    first = client.get("/api/work-items", params={"limit": 1})

    assert first.status_code == 200
    first_payload = first.json()
    assert len(first_payload["items"]) == 1
    assert isinstance(first_payload["next_cursor"], str)
    assert first_payload["next_cursor"]

    second = client.get("/api/work-items", params={"limit": 1, "cursor": first_payload["next_cursor"]})

    assert second.status_code == 200
    second_payload = second.json()
    assert len(second_payload["items"]) == 1
    assert second_payload["items"][0]["task"]["task_id"] != first_payload["items"][0]["task"]["task_id"]


def test_missing_work_item_returns_not_found():
    response = client.get("/api/work-items/task_missing")

    assert response.status_code == 404


def test_workbench_summary_exposes_manual_relay_as_a_recovery_item():
    task = _create_known_path_task("Work item summary manual relay")

    response = client.get("/api/workbench/summary")

    assert response.status_code == 200
    payload = response.json()
    recovery = next(item for item in payload["recovery_queue"] if item["task"]["task_id"] == task["task_id"])
    assert recovery["next_action"] == "confirm_manual_relay"
    assert recovery["blockers"][0]["code"] == "MANUAL_RELAY_REQUIRED"
    assert payload["counts"]["recovery"] >= 1


def test_confirmed_manual_relay_advances_the_work_item_to_local_file_import():
    task = _create_known_path_task("Work item confirmed manual relay")
    candidate = next(item for item in client.get("/api/candidates").json() if item["task_id"] == task["task_id"])
    confirmed = client.post(
        f"/api/tasks/{task['task_id']}/relay/confirm",
        json={"candidate_id": candidate["candidate_id"]},
        headers={"Idempotency-Key": "work-item-relay-confirm-key"},
    )
    assert confirmed.status_code == 200

    response = client.get(f"/api/work-items/{task['task_id']}")

    assert response.status_code == 200
    payload = response.json()
    assert payload["next_action"] == "import_local_file"
    assert payload["blockers"][0]["code"] == "LOCAL_FILE_IMPORT_REQUIRED"
