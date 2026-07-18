import sqlite3
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.main import app, operation_service
from app.schemas import Candidate, CandidateDecision, RiskLevel
from app import storage as storage_module
from app.storage import get_candidate_decisions, replace_discovered_candidates


client = TestClient(app)


@pytest.fixture(autouse=True)
def reset_persistent_state():
    response = client.post("/api/dev/reset-local-state", json={"confirm": "RESET_LOCAL_STATE"})
    assert response.status_code == 200


def _candidate_pair() -> tuple[str, str]:
    created = client.post("/api/tasks", json={"title": "Batch decision task", "task_type": "keyword"})
    assert created.status_code == 200
    task_id = created.json()["task_id"]
    direct_id = f"cand_{task_id}_direct"
    blocked_id = f"cand_{task_id}_blocked"
    now = datetime.now(timezone.utc)
    replace_discovered_candidates(
        task_id,
        [
            Candidate(
                candidate_id=direct_id,
                task_id=task_id,
                title="Public direct candidate",
                source_name="arXiv",
                source_url="https://export.arxiv.org/pdf/2607.00001v1",
                resource_type="pdf",
                trust_score=92,
                authorization_status="authorized",
                duplicate_risk=RiskLevel.info,
                risk_level=RiskLevel.safe,
                acquisition_method="direct",
                updated_at=now,
            ),
            Candidate(
                candidate_id=blocked_id,
                task_id=task_id,
                title="Blocked candidate",
                source_name="Restricted source",
                source_url="https://public.example.edu/restricted-note",
                resource_type="web",
                trust_score=64,
                authorization_status="blocked",
                duplicate_risk=RiskLevel.warning,
                risk_level=RiskLevel.warning,
                acquisition_method="manual_relay",
                updated_at=now,
            ),
        ],
    )
    return direct_id, blocked_id


def _candidate_versions(*candidate_ids: str) -> dict[str, str]:
    candidates = {
        item["candidate_id"]: item
        for item in client.get("/api/candidates").json()
    }
    return {candidate_id: candidates[candidate_id]["updated_at"] for candidate_id in candidate_ids}


def test_candidate_batch_preview_classifies_eligible_and_blocked_targets_without_writing():
    direct_id, blocked_id = _candidate_pair()
    before = {item["event_id"] for item in client.get("/api/audit-events").json()}

    response = client.post(
        "/api/candidate-decisions/preview",
        json={
            "candidate_ids": [direct_id, blocked_id],
            "decision": "confirmed",
            "expected_updated_at": _candidate_versions(direct_id, blocked_id),
        },
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["eligible_ids"] == [direct_id]
    assert payload["stale"] == []
    assert payload["route_buckets"]["direct_acquire"] == [direct_id]
    assert payload["blocked"] == [
        {
            "target_id": blocked_id,
            "code": "CANDIDATE_AUTHORIZATION_BLOCKED",
            "message": "Candidate acquisition is blocked by its authorization status.",
        }
    ]
    assert {item["event_id"] for item in client.get("/api/audit-events").json()} == before


def test_candidate_batch_requires_a_version_snapshot_for_every_target():
    direct_id, _ = _candidate_pair()

    response = client.post(
        "/api/candidate-decisions/preview",
        json={"candidate_ids": [direct_id], "decision": "confirmed"},
    )

    assert response.status_code == 422


def test_candidate_batch_commit_is_idempotent_and_returns_a_durable_receipt():
    direct_id, blocked_id = _candidate_pair()
    request = {
        "candidate_ids": [direct_id, blocked_id],
        "decision": "confirmed",
        "expected_updated_at": _candidate_versions(direct_id, blocked_id),
    }
    headers = {"Idempotency-Key": "candidate-batch-test-key"}

    first = client.post("/api/candidate-decisions", json=request, headers=headers)

    assert first.status_code == 200
    receipt = first.json()
    assert receipt["status"] == "partially_committed"
    assert receipt["committed_ids"] == [direct_id]
    assert receipt["skipped"][0]["target_id"] == blocked_id
    assert receipt["skipped"][0]["code"] == "CANDIDATE_AUTHORIZATION_BLOCKED"
    changed = next(item for item in client.get("/api/candidates").json() if item["candidate_id"] == direct_id)
    assert changed["decision"] == "confirmed"

    replay = client.post("/api/candidate-decisions", json=request, headers=headers)
    lookup = client.get(f"/api/operations/{receipt['operation_id']}")

    assert replay.status_code == 200
    assert replay.json()["operation_id"] == receipt["operation_id"]
    assert lookup.status_code == 200
    assert lookup.json() == receipt

    changed_body = client.post(
        "/api/candidate-decisions",
        json={
            "candidate_ids": [direct_id],
            "decision": "rejected",
            "expected_updated_at": _candidate_versions(direct_id),
        },
        headers=headers,
    )

    assert changed_body.status_code == 409
    changed_payload = changed_body.json()
    assert changed_payload["error"] == {
        "code": "IDEMPOTENCY_KEY_REUSED",
        "message": "idempotency key was reused with a different request",
        "retryable": False,
    }
    assert changed_payload["detail"] == changed_payload["error"]["message"]


def test_candidate_batch_does_not_take_over_another_pending_operation():
    direct_id, _ = _candidate_pair()
    request = {
        "candidate_ids": [direct_id],
        "decision": "confirmed",
        "expected_updated_at": _candidate_versions(direct_id),
    }
    receipt = operation_service().begin(
        operation_type="candidate_decision_batch",
        idempotency_key="candidate-pending-operation-key",
        normalized_request=request,
        target_ids=[direct_id],
    )
    before_events = {item["event_id"] for item in client.get("/api/audit-events").json()}

    response = client.post(
        "/api/candidate-decisions",
        json=request,
        headers={"Idempotency-Key": "candidate-pending-operation-key"},
    )

    assert response.status_code == 409
    payload = response.json()
    assert payload["error"] == {
        "code": "CANDIDATE_DECISION_OPERATION_IN_PROGRESS",
        "message": "candidate decision batch is still being reconciled",
        "retryable": True,
        "operation_id": receipt.operation_id,
    }
    assert payload["detail"] == payload["error"]["message"]
    candidate = next(item for item in client.get("/api/candidates").json() if item["candidate_id"] == direct_id)
    assert candidate["decision"] == "pending"
    assert {item["event_id"] for item in client.get("/api/audit-events").json()} == before_events


def test_candidate_batch_preview_and_commit_skip_stale_candidates_without_writing():
    direct_id, blocked_id = _candidate_pair()
    snapshot = _candidate_versions(direct_id, blocked_id)
    candidates = [Candidate.model_validate(item) for item in client.get("/api/candidates").json()]
    future = datetime.now(timezone.utc) + timedelta(minutes=1)
    replace_discovered_candidates(
        candidates[0].task_id,
        [
            candidate.model_copy(update={"updated_at": future}) if candidate.candidate_id == direct_id else candidate
            for candidate in candidates
        ],
    )
    before_events = {item["event_id"] for item in client.get("/api/audit-events").json()}
    request = {
        "candidate_ids": [direct_id, blocked_id],
        "decision": "confirmed",
        "expected_updated_at": snapshot,
    }

    preview = client.post("/api/candidate-decisions/preview", json=request)
    commit = client.post(
        "/api/candidate-decisions",
        json=request,
        headers={"Idempotency-Key": "candidate-stale-test-key"},
    )

    expected_stale = [
        {
            "target_id": direct_id,
            "code": "CANDIDATE_VERSION_STALE",
            "message": "Candidate changed after this review. Refresh the candidate list before deciding.",
        }
    ]
    assert preview.status_code == 200
    assert preview.json()["eligible_ids"] == []
    assert preview.json()["stale"] == expected_stale
    assert commit.status_code == 200
    assert commit.json()["committed_ids"] == []
    assert commit.json()["skipped"] == expected_stale + [
        {
            "target_id": blocked_id,
            "code": "CANDIDATE_AUTHORIZATION_BLOCKED",
            "message": "Candidate acquisition is blocked by its authorization status.",
        }
    ]
    assert get_candidate_decisions() == {}
    assert {item["event_id"] for item in client.get("/api/audit-events").json()} == before_events


def test_candidate_batch_rejects_a_second_decision_with_the_old_snapshot():
    direct_id, _ = _candidate_pair()
    snapshot = _candidate_versions(direct_id)
    first = client.post(
        "/api/candidate-decisions",
        json={
            "candidate_ids": [direct_id],
            "decision": "confirmed",
            "expected_updated_at": snapshot,
        },
        headers={"Idempotency-Key": "candidate-first-decision-key"},
    )
    before_events = {item["event_id"] for item in client.get("/api/audit-events").json()}

    second = client.post(
        "/api/candidate-decisions",
        json={
            "candidate_ids": [direct_id],
            "decision": "rejected",
            "expected_updated_at": snapshot,
        },
        headers={"Idempotency-Key": "candidate-second-decision-key"},
    )

    assert first.status_code == 200
    assert second.status_code == 200
    assert second.json()["committed_ids"] == []
    assert second.json()["skipped"][0]["code"] == "CANDIDATE_VERSION_STALE"
    assert next(item for item in client.get("/api/candidates").json() if item["candidate_id"] == direct_id)["decision"] == "confirmed"
    assert {item["event_id"] for item in client.get("/api/audit-events").json()} == before_events


@pytest.mark.parametrize("decision", ["rejected", "later"])
def test_candidate_batch_allows_non_acquisition_decisions_for_blocked_candidates(decision: str):
    _, blocked_id = _candidate_pair()
    request = {
        "candidate_ids": [blocked_id],
        "decision": decision,
        "expected_updated_at": _candidate_versions(blocked_id),
    }

    preview = client.post("/api/candidate-decisions/preview", json=request)
    commit = client.post(
        "/api/candidate-decisions",
        json=request,
        headers={"Idempotency-Key": f"candidate-{decision}-test-key"},
    )

    assert preview.status_code == 200
    assert preview.json() == {
        "eligible_ids": [blocked_id],
        "blocked": [],
        "stale": [],
        "route_buckets": {"decision_only": [blocked_id]},
    }
    assert commit.status_code == 200
    assert commit.json()["committed_ids"] == [blocked_id]
    assert next(item for item in client.get("/api/candidates").json() if item["candidate_id"] == blocked_id)["decision"] == decision


def test_candidate_decision_storage_rolls_back_when_audit_insert_fails(monkeypatch):
    def fail_audit_insert(*args, **kwargs):
        raise sqlite3.OperationalError("audit insert failed")

    monkeypatch.setattr(storage_module, "_append_audit_event_in_transaction", fail_audit_insert)

    with pytest.raises(sqlite3.OperationalError, match="audit insert failed"):
        storage_module.set_candidate_decision_with_audit("candidate_atomic_test", CandidateDecision.confirmed)

    assert get_candidate_decisions() == {}
