from fastapi.testclient import TestClient
from datetime import datetime, timezone
import json
from pathlib import Path
import pytest
from urllib.parse import urlsplit

from app.main import app


client = TestClient(app)


def reset_dev_state():
    response = client.post("/api/dev/reset-local-state", json={"confirm": "RESET_LOCAL_STATE"})
    assert response.status_code == 200


def reset_local_state():
    reset_dev_state()


def test_search_plan_preview_is_side_effect_free_and_routes_wechat_only():
    before = client.get("/api/tasks").json()

    response = client.post(
        "/api/discovery/plan",
        json={
            "query": '去微信公众号“牛南山”搜索“王道教材”',
            "include_local": True,
        },
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["intent"]["platforms"] == ["wechat"]
    assert payload["intent"]["account_or_source"] == "牛南山"
    assert payload["intent"]["keywords"] == ["王道教材"]
    assert [step["source_id"] for step in payload["plan"]["steps"]] == [
        "local_catalog",
        "wechat_web_index",
        "wechat_manual_relay",
    ]
    assert client.get("/api/tasks").json() == before


def test_keyword_task_rejects_sensitive_search_title_without_writing():
    before = client.get("/api/tasks").json()

    response = client.post(
        "/api/tasks",
        json={
            "title": "微信公众号 token=do-not-store 王道教材",
            "task_type": "keyword",
        },
    )

    assert response.status_code == 422
    assert client.get("/api/tasks").json() == before


def test_keyword_task_persists_structured_intent_and_unconfigured_wechat_waits_for_user(monkeypatch):
    monkeypatch.delenv("RESOURCE_OS_SEARXNG_URL", raising=False)
    created = client.post(
        "/api/tasks",
        json={
            "title": '去微信公众号“牛南山”搜索“王道教材”',
            "task_type": "keyword",
        },
    )

    assert created.status_code == 200
    task = created.json()
    assert task["search_intent"]["platforms"] == ["wechat"]
    assert task["search_intent"]["account_or_source"] == "牛南山"

    response = client.post(f'/api/tasks/{task["task_id"]}/discover')

    assert response.status_code == 200
    payload = response.json()
    assert payload["task"]["status"] == "waiting_human"
    assert payload["search_plan"] == payload["run"]["search_plan"]
    statuses = {step["source_id"]: step["route_status"] for step in payload["search_plan"]["steps"]}
    assert statuses["wechat_web_index"] == "unconfigured"
    assert statuses["wechat_manual_relay"] == "manual_required"
    assert payload["candidates"] == []
    assert payload["partial_failure"] is False

    run_steps = client.get(f'/api/runs/{payload["run"]["run_id"]}/steps').json()
    assert [step["source_id"] for step in run_steps] == [
        "local_catalog",
        "wechat_web_index",
        "wechat_manual_relay",
    ]
    dashboard = client.get("/api/dashboard").json()
    assert dashboard["focused_discovery"]["search_plan"] == payload["search_plan"]
    connectors = dashboard["discovery_scope"]["connectors"]
    wechat = next(item for item in connectors if item["target_platform"] == "wechat")
    assert wechat["availability"] == "unconfigured"


def test_search_relay_attaches_public_url_to_original_task_and_rejects_wrong_or_secret_urls(monkeypatch):
    monkeypatch.delenv("RESOURCE_OS_SEARXNG_URL", raising=False)
    created = client.post(
        "/api/tasks",
        json={
            "title": '去微信公众号“牛南山”搜索“王道教材”',
            "task_type": "keyword",
        },
    ).json()
    discovered = client.post(f'/api/tasks/{created["task_id"]}/discover').json()
    before_candidates = client.get(
        "/api/candidates",
        params={"task": created["task_id"], "scope": "all"},
    ).json()

    wrong_domain = client.post(
        f'/api/tasks/{created["task_id"]}/relay/source',
        json={"source_url": "https://github.com/example/not-wechat"},
    )
    secret_url = client.post(
        f'/api/tasks/{created["task_id"]}/relay/source',
        json={"source_url": "https://mp.weixin.qq.com/s/article?pwd=do-not-store"},
    )

    assert wrong_domain.status_code == 422
    assert secret_url.status_code == 422
    assert client.get(
        "/api/candidates",
        params={"task": created["task_id"], "scope": "all"},
    ).json() == before_candidates

    attached = client.post(
        f'/api/tasks/{created["task_id"]}/relay/source',
        json={"source_url": "https://mp.weixin.qq.com/s/public-article"},
    )
    replayed = client.post(
        f'/api/tasks/{created["task_id"]}/relay/source',
        json={"source_url": "https://mp.weixin.qq.com/s/public-article#section"},
    )

    assert attached.status_code == 201
    assert replayed.status_code == 201
    payload = attached.json()
    assert replayed.json()["candidate"]["candidate_id"] == payload["candidate"]["candidate_id"]
    assert payload["task"]["status"] == "reviewing"
    assert payload["candidate"]["task_id"] == created["task_id"]
    assert payload["candidate"]["discovery_run_id"] == discovered["run"]["run_id"]
    assert payload["candidate"]["target_platform"] == "wechat"
    assert payload["candidate"]["acquisition_method"] == "manual_relay"
    assert payload["candidate"]["manual_relay_kind"] == "restricted_content"
    persisted = client.get(
        "/api/candidates",
        params={"task": created["task_id"], "scope": "all"},
    ).json()
    persisted_candidate = next(
        item for item in persisted if item["candidate_id"] == payload["candidate"]["candidate_id"]
    )
    assert sum(
        item["candidate_id"] == payload["candidate"]["candidate_id"]
        for item in persisted
    ) == 1
    assert persisted_candidate["task_id"] == created["task_id"]
    assert persisted_candidate["discovery_run_id"] == discovered["run"]["run_id"]
    audit = client.get("/api/audit-events").json()
    attached_audit = next(item for item in audit if item["action"] == "search_relay_source_attached")
    assert "mp.weixin.qq.com" not in attached_audit["detail"]


def create_confirmed_manual_relay_context(title: str, source_url: str) -> tuple[dict, dict, dict]:
    created = client.post(
        "/api/tasks",
        json={"title": title, "task_type": "known_path", "source_url": source_url},
    )
    assert created.status_code == 200
    task = created.json()
    candidate = next(item for item in client.get("/api/candidates").json() if item["task_id"] == task["task_id"])
    confirmed = client.post(
        f"/api/tasks/{task['task_id']}/relay/confirm",
        json={"candidate_id": candidate["candidate_id"]},
        headers={"Idempotency-Key": f"confirm-import-{task['task_id']}"},
    )
    assert confirmed.status_code == 200
    return task, candidate, confirmed.json()["confirmation"]


def manual_import_context_data(task: dict, candidate: dict, confirmation: dict, authorization_note: str) -> dict[str, str]:
    return {
        "title": str(candidate["title"]),
        "source_url": str(candidate["source_url"]),
        "source_name": str(candidate["source_name"]),
        "authorization_note": authorization_note,
        "task_id": str(task["task_id"]),
        "candidate_id": str(candidate["candidate_id"]),
        "relay_confirmation_id": str(confirmation["confirmation_id"]),
    }


def export_manifest_with_preview(resource_ids: list[str] | None = None, *, idempotency_key: str = "test-manifest-export-key"):
    preview = client.post(
        "/api/manifest/preview",
        json={"resource_ids": resource_ids} if resource_ids is not None else {},
    )
    assert preview.status_code == 200
    preview_payload = preview.json()
    return client.post(
        "/api/manifest/exports",
        json={
            "resource_ids": preview_payload["validation"]["resource_ids"],
            "preview_id": preview_payload["preview_id"],
            "selection_digest": preview_payload["selection_digest"],
        },
        headers={"Idempotency-Key": idempotency_key},
    )


@pytest.fixture(autouse=True)
def reset_persistent_state():
    reset_dev_state()


def assert_safe_http_url(value: str):
    parsed = urlsplit(value)
    assert parsed.scheme in {"http", "https"}
    assert parsed.netloc
    assert parsed.username is None
    assert parsed.password is None


def test_health():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_dashboard_shape():
    response = client.get("/api/dashboard")
    assert response.status_code == 200
    payload = response.json()
    assert payload["tasks"]
    assert payload["candidates"]
    assert payload["resources"]
    assert payload["audit_events"]
    assert payload["focused_discovery"] is None


def test_dashboard_exposes_honest_discovery_provider_scope(monkeypatch):
    monkeypatch.delenv("RESOURCE_OS_SEARXNG_URL", raising=False)
    monkeypatch.delenv("RESOURCE_OS_PUBLIC_RSS_FEEDS", raising=False)
    without_web = client.get("/api/dashboard")
    assert without_web.status_code == 200
    scope = without_web.json()["discovery_scope"]
    assert scope["adapters"] == [
        {"adapter_id": "github_public", "display_name": "GitHub"},
        {"adapter_id": "arxiv_public", "display_name": "arXiv"},
    ]
    assert scope["general_web_configured"] is False
    assert next(
        connector for connector in scope["connectors"] if connector["target_platform"] == "wechat"
    )["availability"] == "unconfigured"
    assert next(
        connector for connector in scope["connectors"] if connector["target_platform"] == "github"
    )["availability"] == "ready"

    monkeypatch.setenv("RESOURCE_OS_SEARXNG_URL", "https://search.example.test")
    with_web = client.get("/api/dashboard")
    assert with_web.status_code == 200
    assert with_web.json()["discovery_scope"]["general_web_configured"] is True
    assert with_web.json()["discovery_scope"]["adapters"][-1] == {
        "adapter_id": "searxng_public",
        "display_name": "网页搜索",
    }


def test_routing_rules_are_persisted_and_dashboard_candidates_are_explained():
    rules = client.get("/api/routing-rules")
    dashboard = client.get("/api/dashboard")

    assert rules.status_code == 200
    assert [rule["rule_id"] for rule in rules.json()] == [
        "route_authorization_attention",
        "route_risk_review",
        "route_dedupe_review",
        "route_direct_acquire",
    ]
    assert dashboard.status_code == 200
    candidate = next(item for item in dashboard.json()["candidates"] if item["candidate_id"] == "cand_os_pdf_001")
    assert candidate["routing"] == {
        "route": "manual_relay",
        "rule_id": "route_authorization_attention",
        "reason_code": "authorization_attention",
        "explanation": "授权范围仍需用户确认，敏感登录或验证步骤必须人工接力。",
    }


def test_dashboard_and_resource_endpoints_read_the_durable_catalog():
    resources = client.get("/api/resources")
    dashboard = client.get("/api/dashboard")
    groups = client.get("/api/dedupe-groups")
    default_manifest = export_manifest_with_preview()

    assert resources.status_code == 200
    assert dashboard.status_code == 200
    assert groups.status_code == 200
    assert default_manifest.status_code == 200
    assert dashboard.json()["resources"] == resources.json()
    assert dashboard.json()["dedupe_groups"] == groups.json()
    assert groups.json()
    resource_ids = {resource["resource_id"] for resource in resources.json()}
    assert "res_invalid_sha_001" not in resource_ids
    assert all(
        member["resource_id"] != "res_invalid_sha_001"
        for group in groups.json()
        for member in group["members"]
    )
    assert "res_invalid_sha_001" not in {
        resource["resource_id"] for resource in default_manifest.json()["resources"]
    }


def test_resource_and_dedupe_group_detail_endpoints_read_persisted_records():
    resource = client.get("/api/resources/res_ds_009")
    group = client.get("/api/dedupe-groups/dup_ds_001")

    assert resource.status_code == 200
    assert resource.json()["resource_id"] == "res_ds_009"
    assert group.status_code == 200
    assert group.json()["group_id"] == "dup_ds_001"
    assert group.json()["review_status"] == "pending"
    assert client.get("/api/resources/missing").status_code == 404
    assert client.get("/api/dedupe-groups/missing").status_code == 404


def test_resource_metadata_endpoints_are_version_guarded_and_audited():
    before_events = {event["event_id"] for event in client.get("/api/audit-events").json()}
    resource = client.get("/api/resources/res_os_001").json()

    history = client.get("/api/resources/res_os_001/metadata-revisions")
    assert history.status_code == 200
    assert [item["version"] for item in history.json()] == [1]

    updated = client.patch(
        "/api/resources/res_os_001/metadata",
        json={
            "metadata": {**resource["metadata"], "topic": "operating systems"},
            "expected_version": resource["metadata_version"],
        },
    )
    assert updated.status_code == 200
    assert updated.json()["metadata_version"] == 2
    assert updated.json()["metadata"]["topic"] == "operating systems"

    stale = client.patch(
        "/api/resources/res_os_001/metadata",
        json={"metadata": resource["metadata"], "expected_version": resource["metadata_version"]},
    )
    assert stale.status_code == 409

    restored = client.post(
        "/api/resources/res_os_001/metadata-revisions/metadata_revision_res_os_001_v1/restore",
        json={"expected_version": 2},
    )
    assert restored.status_code == 200
    assert restored.json()["metadata_version"] == 3
    assert restored.json()["metadata"] == resource["metadata"]

    new_events = [
        event for event in client.get("/api/audit-events").json()
        if event["event_id"] not in before_events
    ]
    assert [event["action"] for event in new_events] == [
        "resource_metadata_updated",
        "resource_metadata_restored",
    ]
    assert all(event["redacted"] is True for event in new_events)
    assert all("operating systems" not in event["detail"] for event in new_events)


def test_keeper_endpoint_resolves_once_and_appends_one_fixed_redacted_audit_event():
    before_events = client.get("/api/audit-events").json()
    before_ids = {event["event_id"] for event in before_events}

    response = client.post(
        "/api/dedupe-groups/dup_ds_001/keeper",
        json={"keeper_resource_id": "res_ds_009"},
    )

    assert response.status_code == 200
    assert response.json()["selected_keeper_id"] == "res_ds_009"
    assert response.json()["review_status"] == "resolved"
    assert client.get("/api/resources/res_ds_009").json()["dedupe"]["action"] == "keep"
    assert client.get("/api/resources/res_ds_010").json()["dedupe"]["action"] == "duplicate"
    new_events = [
        event for event in client.get("/api/audit-events").json() if event["event_id"] not in before_ids
    ]
    assert len(new_events) == 1
    assert new_events[0]["action"] == "dedupe_keeper_selected"
    assert new_events[0]["task_or_resource"] == "dup_ds_001"
    assert new_events[0]["redacted"] is True
    assert new_events[0]["detail"] == "Dedupe keeper selected; catalog state updated without file operations."

    assert client.post(
        "/api/dedupe-groups/dup_ds_001/keeper",
        json={"keeper_resource_id": "res_ds_009"},
    ).status_code == 409
    assert {event["event_id"] for event in client.get("/api/audit-events").json()} == {
        event["event_id"] for event in [*before_events, *new_events]
    }


def test_keeper_endpoint_rejects_missing_group_and_nonmember_without_audit_event():
    before_ids = {event["event_id"] for event in client.get("/api/audit-events").json()}

    missing = client.post(
        "/api/dedupe-groups/missing/keeper",
        json={"keeper_resource_id": "res_ds_009"},
    )
    not_member = client.post(
        "/api/dedupe-groups/dup_ds_001/keeper",
        json={"keeper_resource_id": "res_os_001"},
    )

    assert missing.status_code == 404
    assert missing.json()["detail"] == "dedupe group not found"
    assert not_member.status_code == 422
    assert not_member.json()["detail"] == "keeper resource is not a member of this dedupe group"
    assert {event["event_id"] for event in client.get("/api/audit-events").json()} == before_ids


def test_cors_allows_local_vite_origin():
    response = client.options(
        "/api/dashboard",
        headers={
            "Origin": "http://127.0.0.1:5173",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://127.0.0.1:5173"


def test_retention_settings_expose_local_audit_policy():
    response = client.get("/api/settings/retention")
    assert response.status_code == 200
    payload = response.json()
    assert payload["audit_retention_days"] == 30
    assert payload["run_event_retention_days"] == 14

    updated = client.put(
        "/api/settings/retention",
        json={"audit_retention_days": 31, "run_event_retention_days": 15},
    )
    assert updated.status_code == 200
    assert updated.json() == {"audit_retention_days": 31, "run_event_retention_days": 15}

    preview = client.post("/api/settings/retention/prune", json={})
    assert preview.status_code == 200
    assert preview.json()["preview"] is True
    assert preview.json()["deleted_audit_events"] == 0

    confirmed = client.post(
        "/api/settings/retention/prune",
        json={"confirm": "PRUNE_LOCAL_LOGS"},
    )
    assert confirmed.status_code == 200
    assert confirmed.json()["preview"] is False


def test_create_keyword_task_persists_into_dashboard():
    response = client.post(
        "/api/tasks",
        json={"title": "408 操作系统进程调度", "task_type": "keyword"},
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["task_type"] == "keyword"
    assert payload["status"] == "searching"

    dashboard_response = client.get("/api/dashboard")
    assert dashboard_response.status_code == 200
    task = next(item for item in dashboard_response.json()["tasks"] if item["task_id"] == payload["task_id"])
    assert task["title"] == "408 操作系统进程调度"
    assert task["task_type"] == "keyword"


def test_dashboard_exposes_one_focused_latest_discovery_summary(monkeypatch):
    from app.discovery import DiscoveryCandidate, DiscoveryResult
    import app.main as api_main

    created = client.post(
        "/api/tasks",
        json={"title": "observable discovery", "task_type": "keyword"},
    )
    assert created.status_code == 200
    task_id = created.json()["task_id"]

    async def fake_discover(query: str) -> DiscoveryResult:
        assert query == "observable discovery"
        return DiscoveryResult(
            candidates=[
                DiscoveryCandidate(
                    adapter_id="github_public",
                    native_id="example/observable-discovery",
                    title="Observable discovery",
                    source_name="GitHub",
                    source_url="https://github.com/example/observable-discovery",
                    resource_type="repo",
                    trust_score=82,
                    acquisition_method="metadata_only",
                    updated_at=datetime(2026, 7, 10, tzinfo=timezone.utc),
                )
            ]
        )

    monkeypatch.setattr(api_main, "discover_public_candidates", fake_discover)
    discovery = client.post(f"/api/tasks/{task_id}/discover")
    assert discovery.status_code == 200

    dashboard_response = client.get("/api/dashboard")
    assert dashboard_response.status_code == 200
    focused = dashboard_response.json()["focused_discovery"]
    assert focused["task"]["task_id"] == task_id
    assert focused["run"] == discovery.json()["run"]
    assert focused["candidates"] == discovery.json()["candidates"]
    assert focused["adapter_outcomes"] == discovery.json()["adapter_outcomes"]


def test_create_keyword_task_waits_for_explicit_public_discovery():
    reset_local_state()
    response = client.post(
        "/api/tasks",
        json={"title": "computer network tcp congestion control", "task_type": "keyword"},
    )
    assert response.status_code == 200
    task_id = response.json()["task_id"]

    dashboard_response = client.get("/api/dashboard")
    assert dashboard_response.status_code == 200
    candidates = [
        item for item in dashboard_response.json()["candidates"] if item["task_id"] == task_id
    ]
    assert candidates == []


def test_create_known_path_task_generates_manual_relay_candidate():
    reset_local_state()
    source_url = "https://open.example.edu/os-scheduling.pdf"
    response = client.post(
        "/api/tasks",
        json={
            "title": "OS scheduling PDF",
            "task_type": "known_path",
            "source_url": source_url,
        },
    )
    assert response.status_code == 200
    task_id = response.json()["task_id"]

    dashboard_response = client.get("/api/dashboard")
    assert dashboard_response.status_code == 200
    candidates = [
        item for item in dashboard_response.json()["candidates"] if item["task_id"] == task_id
    ]
    assert len(candidates) == 1
    candidate = candidates[0]
    assert candidate["title"] == "OS scheduling PDF"
    assert candidate["source_url"] == source_url
    assert candidate["source_name"] == "open.example.edu"
    assert candidate["resource_type"] == "pdf"
    assert candidate["acquisition_method"] == "manual_relay"
    assert candidate["authorization_status"] == "needs_note"
    assert candidate["risk_level"] == "warning"


def test_candidate_decision_persists_into_dashboard_for_created_task():
    reset_local_state()
    created = client.post(
        "/api/tasks",
        json={
            "title": "distributed systems consensus notes",
            "task_type": "known_path",
            "source_url": "https://open.example.edu/consensus-notes.pdf",
        },
    )
    assert created.status_code == 200
    task_id = created.json()["task_id"]
    candidate_id = f"cand_{task_id}_001"

    decision = client.patch(f"/api/candidates/{candidate_id}/decision", json={"decision": "confirmed"})
    assert decision.status_code == 200
    assert decision.json()["decision"] == "confirmed"

    dashboard_response = client.get("/api/dashboard")
    assert dashboard_response.status_code == 200
    candidate = next(
        item for item in dashboard_response.json()["candidates"] if item["candidate_id"] == candidate_id
    )
    assert candidate["decision"] == "confirmed"


def test_create_known_path_task_persists_path_context():
    response = client.post(
        "/api/tasks",
        json={
            "title": "https://open.example.edu/os-scheduling.pdf",
            "task_type": "known_path",
            "source_url": "https://open.example.edu/os-scheduling.pdf",
        },
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["task_type"] == "known_path"
    assert payload["current_stage"] == "等待人工接力"
    assert payload["source_url"] == "https://open.example.edu/os-scheduling.pdf"


def test_confirm_manual_relay_persists_correlated_confirmation_without_starting_execution():
    reset_local_state()
    created = client.post(
        "/api/tasks",
        json={
            "title": "manual relay source",
            "task_type": "known_path",
            "source_url": "https://open.example.edu/manual-relay.pdf",
        },
    )
    assert created.status_code == 200
    task_id = created.json()["task_id"]
    candidate = next(item for item in client.get("/api/candidates").json() if item["task_id"] == task_id)

    confirmed = client.post(
        f"/api/tasks/{task_id}/relay/confirm",
        json={"candidate_id": candidate["candidate_id"]},
        headers={"Idempotency-Key": "api-manual-relay-confirm-key"},
    )
    assert confirmed.status_code == 200
    payload = confirmed.json()
    assert payload["task"]["status"] == "waiting_human"
    assert payload["confirmation"]["candidate_id"] == candidate["candidate_id"]
    assert payload["confirmation"]["execution_started"] is False

    dashboard = client.get("/api/dashboard")
    assert dashboard.status_code == 200
    task = next(item for item in dashboard.json()["tasks"] if item["task_id"] == task_id)
    assert task["status"] == "waiting_human"
    assert task["manual_relay_confirmation"]["confirmation_id"] == payload["confirmation"]["confirmation_id"]


def test_create_task_rejects_source_url_with_embedded_credentials():
    response = client.post(
        "/api/tasks",
        json={
            "title": "unsafe source",
            "task_type": "known_path",
            "source_url": "https://user:pass@example.com/file.pdf",
        },
    )
    assert response.status_code == 422


def test_create_task_rejects_source_url_with_secret_query():
    response = client.post(
        "/api/tasks",
        json={
            "title": "signed cloud drive link",
            "task_type": "known_path",
            "source_url": "https://open.example.edu/file.pdf?access_token=secret",
        },
    )
    assert response.status_code == 422


def test_create_task_rejects_private_source_url():
    response = client.post(
        "/api/tasks",
        json={
            "title": "private local target",
            "task_type": "known_path",
            "source_url": "http://127.0.0.1/private.pdf",
        },
    )
    assert response.status_code == 422


def test_create_known_path_task_requires_source_url():
    response = client.post(
        "/api/tasks",
        json={"title": "missing source", "task_type": "known_path"},
    )
    assert response.status_code == 422


def test_manifest_export_contains_required_fields():
    response = export_manifest_with_preview()
    assert response.status_code == 200
    payload = response.json()
    assert payload["no_secrets"] is True
    assert payload["resources"][0]["sha256"]
    assert payload["resources"][0]["audit_ref"]


def test_runs_endpoints_return_ordered_steps_and_events():
    runs_response = client.get("/api/runs")
    assert runs_response.status_code == 200
    runs = runs_response.json()
    assert runs
    assert any(item["status"] == "waiting_human" for item in runs)
    run_id = runs[0]["run_id"]

    steps_response = client.get(f"/api/runs/{run_id}/steps")
    assert steps_response.status_code == 200
    steps = steps_response.json()
    assert steps
    assert [item["order_index"] for item in steps] == sorted(item["order_index"] for item in steps)

    events_response = client.get(f"/api/runs/{run_id}/events")
    assert events_response.status_code == 200
    events = events_response.json()
    assert events
    assert [item["timestamp"] for item in events] == sorted(item["timestamp"] for item in events)
    assert all(item["redacted"] is True for item in events)


def test_audit_and_run_event_pages_use_bounded_opaque_cursors():
    first_audit = client.get("/api/audit-events/page", params={"limit": 1})
    assert first_audit.status_code == 200
    first_payload = first_audit.json()
    assert len(first_payload["items"]) == 1
    assert first_payload["next_cursor"]
    assert "audit_" not in first_payload["next_cursor"]

    second_audit = client.get(
        "/api/audit-events/page",
        params={"limit": 1, "cursor": first_payload["next_cursor"]},
    )
    assert second_audit.status_code == 200
    assert {item["event_id"] for item in first_payload["items"]}.isdisjoint(
        {item["event_id"] for item in second_audit.json()["items"]}
    )
    assert client.get("/api/audit-events/page", params={"cursor": "invalid"}).status_code == 422
    assert client.get("/api/audit-events/page", params={"cursor": "a"}).status_code == 422

    first_run_event = client.get("/api/runs/run_waiting_001/events/page", params={"limit": 1})
    assert first_run_event.status_code == 200
    assert len(first_run_event.json()["items"]) == 1


def test_run_retry_rejects_non_retryable_run():
    response = client.post("/api/runs/run_successful_001/retry")
    assert response.status_code == 409


def test_run_cancel_cancels_waiting_run_and_rejects_terminal_run():
    cancelled = client.post("/api/runs/run_waiting_001/cancel")
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"
    assert cancelled.json()["current_step"] == "cancelled_by_user"

    task = next(item for item in client.get("/api/tasks").json() if item["task_id"] == "task_408_os_001")
    assert task["status"] == "cancelled"
    work_item = client.get("/api/work-items/task_408_os_001")
    assert work_item.status_code == 200
    assert work_item.json()["task"]["status"] == "cancelled"
    assert work_item.json()["next_action"] == "no_action"
    assert all(item["code"] != "manual_relay_required" for item in work_item.json()["blockers"])

    blocked = client.post("/api/runs/run_successful_001/cancel")
    assert blocked.status_code == 409


def test_run_cancel_supports_queued_run_and_returns_typed_safe_errors():
    from app import storage
    from app.schemas import RunStatus

    reset_dev_state()
    queued = storage.get_run_by_id("run_waiting_001").model_copy(
        update={"status": RunStatus.queued, "current_step": "queued"}
    )
    storage.save_run(queued)

    cancelled = client.post("/api/runs/run_waiting_001/cancel")
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"

    for run_id, expected_status, expected_code in (
        ("run_successful_001", 409, "RUN_NOT_CANCELLABLE"),
        ("run_missing", 404, "RUN_NOT_FOUND"),
    ):
        response = client.post(f"/api/runs/{run_id}/cancel")
        assert response.status_code == expected_status
        payload = response.json()
        assert payload["error"]["code"] == expected_code
        assert payload["error"]["message"] == payload["detail"]
        assert "http" not in payload["detail"].lower()


def test_run_cancel_rejects_running_run_with_typed_safe_conflict():
    from app import storage
    from app.schemas import RunStatus

    reset_dev_state()
    running = storage.get_run_by_id("run_waiting_001").model_copy(
        update={"status": RunStatus.running, "current_step": "download"}
    )
    storage.save_run(running)

    response = client.post("/api/runs/run_waiting_001/cancel")

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "RUN_NOT_CANCELLABLE"
    assert response.json()["detail"] == "run is not cancellable"


def test_source_adapters_include_capability_matrix_and_health():
    response = client.get("/api/source-adapters")
    assert response.status_code == 200
    adapters = response.json()
    assert adapters
    adapter = adapters[0]
    assert set(adapter["capability"].keys()) == {
        "search",
        "metadata",
        "acquire",
        "manual_relay",
        "dedupe",
        "archive",
    }
    assert adapter["health"]["status"] in {"healthy", "degraded", "offline"}


def test_source_adapter_health_check_returns_typed_health():
    response = client.post("/api/source-adapters/github/health-check")
    assert response.status_code == 200
    payload = response.json()
    assert payload["adapter_id"] == "github"
    assert payload["status"] in {"healthy", "degraded", "offline"}
    assert "checked_at" in payload


def test_archive_records_and_verify_endpoint_expose_integrity_state():
    response = client.get("/api/archive-records")
    assert response.status_code == 200
    records = response.json()
    assert records
    assert len(records[0]["sha256"]) == 64

    verify = client.post(f"/api/archive-records/{records[0]['archive_id']}/verify")
    assert verify.status_code == 200
    payload = verify.json()
    assert payload["archive_id"] == records[0]["archive_id"]
    assert payload["status"] in {"valid", "warning", "blocked"}
    assert "issues" in payload


def test_archive_verify_persists_one_latest_health_record():
    first = client.post("/api/archive-records/arch_res_os_002/verify")

    assert first.status_code == 200
    assert first.json()["health"]["archive_id"] == "arch_res_os_002"
    assert first.json()["health"]["resource_id"] == "res_os_002"

    second = client.post("/api/archive-records/arch_res_os_002/verify")
    health_records = client.get("/api/archive-health")

    assert second.status_code == 200
    assert health_records.status_code == 200
    assert [item["archive_id"] for item in health_records.json()].count("arch_res_os_002") == 1


def test_selected_resource_readiness_preview_is_non_writing_and_explains_record_scope():
    before_audit = client.get("/api/audit-events").json()
    before_validations = client.get("/api/manifest/validations").json()

    response = client.post("/api/resources/res_os_002/readiness/preview")

    assert response.status_code == 200
    payload = response.json()
    assert payload["resource_id"] == "res_os_002"
    assert payload["archive_scope"] == "record_only"
    assert payload["archive"]["archive_id"] == "arch_res_os_002"
    assert payload["archive_health"] is None
    assert payload["manifest_preview"]["validation"]["resource_ids"] == ["res_os_002"]
    assert client.get("/api/audit-events").json() == before_audit
    assert client.get("/api/manifest/validations").json() == before_validations


def test_selected_resource_readiness_preview_returns_a_safe_not_found_error():
    response = client.post("/api/resources/resource-does-not-exist/readiness/preview")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "RESOURCE_NOT_FOUND"


def test_manifest_validate_returns_structured_quality_gate():
    response = client.post("/api/manifest/validate", json={"resource_ids": ["res_os_001"]})
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] in {"valid", "warning", "blocked"}
    assert "warnings" in payload
    assert "errors" in payload
    assert payload["resource_ids"] == ["res_os_001"]


def test_manifest_preview_returns_server_manifest_without_writing_history_audit_or_file(tmp_path, monkeypatch):
    export_root = tmp_path / "exports"
    monkeypatch.setenv("RESOURCE_OS_MANIFEST_EXPORT_DIR", str(export_root))
    before_history = client.get("/api/manifest/validations")
    before_audit = client.get("/api/audit-events")
    assert before_history.status_code == 200
    assert before_audit.status_code == 200

    preview = client.post("/api/manifest/preview", json={"resource_ids": ["res_os_002"]})

    assert preview.status_code == 200
    payload = preview.json()
    assert payload["manifest"]["export_path"] is None
    assert payload["manifest"]["resources"][0]["resource_id"] == "res_os_002"
    assert payload["validation"]["resource_ids"] == ["res_os_002"]
    assert client.get("/api/manifest/validations").json() == before_history.json()
    assert client.get("/api/audit-events").json() == before_audit.json()
    assert list(export_root.glob("*.json")) == []


def test_manifest_export_blocks_validation_errors():
    response = export_manifest_with_preview(["res_invalid_sha_001"])
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "MANIFEST_VALIDATION_BLOCKED"


def test_manifest_export_can_filter_selected_resources():
    response = export_manifest_with_preview(["res_os_002"])
    assert response.status_code == 200
    payload = response.json()
    assert [item["resource_id"] for item in payload["resources"]] == ["res_os_002"]
    assert payload["audit_refs"] == ["audit_003"]


def test_manifest_export_writes_a_managed_redacted_file(tmp_path, monkeypatch):
    export_root = tmp_path / "exports"
    monkeypatch.setenv("RESOURCE_OS_MANIFEST_EXPORT_DIR", str(export_root))

    response = export_manifest_with_preview(["res_os_002"])

    assert response.status_code == 200
    payload = response.json()
    assert payload["export_path"].startswith("exports/")
    exported_files = list(export_root.glob("resource-manifest-*.json"))
    assert len(exported_files) == 1
    exported = json.loads(exported_files[0].read_text(encoding="utf-8"))
    assert exported["resources"][0]["resource_id"] == "res_os_002"
    assert exported["no_secrets"] is True
    assert "password" not in exported_files[0].read_text(encoding="utf-8").lower()


def test_manual_relay_file_import_archives_and_makes_a_resource_manifest_ready(tmp_path, monkeypatch):
    monkeypatch.setenv("RESOURCE_OS_ARCHIVE_DIR", str(tmp_path / "archive"))
    reset_dev_state()
    task, candidate, confirmation = create_confirmed_manual_relay_context(
        "Manual relay operating systems notes",
        "https://open.example.edu/os-notes",
    )

    response = client.post(
        "/api/resources/import-local",
        data=manual_import_context_data(
            task,
            candidate,
            confirmation,
            "User completed manual relay and confirmed authorized access.",
        ),
        files={"file": ("os-notes.txt", b"authorized local import", "text/plain")},
        headers={"Idempotency-Key": "manifest-ready-manual-import-key"},
    )

    assert response.status_code == 201
    imported = response.json()
    assert imported["resource"]["sha256"] == "441c052f76654f37b3a56dade4cad3f19f156782e9dc20ac62bef05023cd74cc"
    assert imported["archive_record"]["integrity_status"] == "valid"
    assert imported["archive_record"]["scan_status"] == "pending"
    archived_files = list((tmp_path / "archive").rglob("*-os-notes.txt"))
    assert len(archived_files) == 1
    assert archived_files[0].read_bytes() == b"authorized local import"

    exported = export_manifest_with_preview([imported["resource"]["resource_id"]])
    assert exported.status_code == 200
    assert exported.json()["resources"][0]["audit_ref"] == imported["resource"]["audit_ref"]


def test_public_download_uses_confirmed_server_candidate_and_archives_it(tmp_path, monkeypatch):
    from app.public_acquisition import PublicAcquisitionResult
    from app.schemas import Candidate, RiskLevel
    from app.storage import replace_discovered_candidates
    import app.main as api_main

    monkeypatch.setenv("RESOURCE_OS_ARCHIVE_DIR", str(tmp_path / "archive"))
    created = client.post("/api/tasks", json={"title": "public downloader test", "task_type": "keyword"})
    assert created.status_code == 200
    task_id = created.json()["task_id"]
    candidate_id = f"cand_{task_id}_arxiv_public_test"
    replace_discovered_candidates(
        task_id,
        [
            Candidate(
                candidate_id=candidate_id,
                task_id=task_id,
                title="Public course note",
                source_name="arXiv",
                source_url="https://export.arxiv.org/pdf/2607.00001v1",
                resource_type="pdf",
                trust_score=88,
                authorization_status="authorized",
                duplicate_risk=RiskLevel.info,
                risk_level=RiskLevel.safe,
                acquisition_method="direct",
                updated_at=datetime.now(timezone.utc),
            )
        ],
    )
    candidate = next(item for item in client.get("/api/candidates").json() if item["candidate_id"] == candidate_id)
    confirmed = client.patch(
        f"/api/candidates/{candidate['candidate_id']}/decision",
        json={"decision": "confirmed"},
    )
    assert confirmed.status_code == 200

    received_urls: list[str] = []

    async def fake_download(url: str, *, destination_root, **_kwargs):
        received_urls.append(url)
        destination_root.mkdir(parents=True, exist_ok=True)
        file_path = destination_root / "course-note.txt"
        file_path.write_bytes(b"public course note")
        return PublicAcquisitionResult(
            filename=file_path.name,
            file_path=file_path,
            file_size=file_path.stat().st_size,
            sha256="6f45b83caa8fafc72c5e127a7900df30b033e44ec1367dfc930eae66dfdc2d69",
            mime_type="text/plain",
            final_url=url,
        )

    monkeypatch.setattr(api_main, "download_public_resource", fake_download)
    response = client.post(
        f"/api/candidates/{candidate['candidate_id']}/public-download",
        json={"source_url": "https://untrusted.example/ignored"},
    )

    assert response.status_code == 201
    payload = response.json()
    assert received_urls == [candidate["source_url"]]
    assert payload["run"]["status"] == "succeeded"
    assert payload["archive_record"]["acquisition_method"] == "direct"
    assert payload["resource"]["task_id"] == task_id
    assert payload["resource"]["candidate_id"] == candidate_id
    assert payload["resource"]["run_id"] == payload["run"]["run_id"]
    assert Path(payload["resource"]["local_path"]).name.endswith("-course-note.txt")
    assert client.get(f"/api/resources/{payload['resource']['resource_id']}").status_code == 200
    verification = client.post(f"/api/archive-records/{payload['archive_record']['archive_id']}/verify")
    assert verification.status_code == 200
    assert verification.json()["status"] == "valid"


def test_manual_relay_file_import_rejects_secret_like_authorization_note_before_writing(tmp_path, monkeypatch):
    archive_root = tmp_path / "archive"
    monkeypatch.setenv("RESOURCE_OS_ARCHIVE_DIR", str(archive_root))
    reset_dev_state()
    task, candidate, confirmation = create_confirmed_manual_relay_context(
        "Unsafe manual relay note",
        "https://open.example.edu/notes",
    )

    response = client.post(
        "/api/resources/import-local",
        data=manual_import_context_data(task, candidate, confirmation, "Cookie: session=do-not-store-this"),
        files={"file": ("unsafe.txt", b"must not be archived", "text/plain")},
        headers={"Idempotency-Key": "unsafe-manual-import-key"},
    )

    assert response.status_code == 422
    assert not list(archive_root.rglob("*"))


def test_archive_verify_blocks_when_imported_file_checksum_no_longer_matches(tmp_path, monkeypatch):
    archive_root = tmp_path / "archive"
    monkeypatch.setenv("RESOURCE_OS_ARCHIVE_DIR", str(archive_root))
    reset_dev_state()
    task, candidate, confirmation = create_confirmed_manual_relay_context(
        "Imported notes",
        "https://open.example.edu/notes",
    )

    imported = client.post(
        "/api/resources/import-local",
        data=manual_import_context_data(task, candidate, confirmation, "User manually confirmed authorized access."),
        files={"file": ("notes.txt", b"original archive content", "text/plain")},
        headers={"Idempotency-Key": "archive-verify-manual-import-key"},
    )
    assert imported.status_code == 201
    archive_id = imported.json()["archive_record"]["archive_id"]
    archived_file = next(archive_root.rglob("*-notes.txt"))
    archived_file.write_bytes(b"tampered archive content")

    verification = client.post(f"/api/archive-records/{archive_id}/verify")

    assert verification.status_code == 200
    assert verification.json()["status"] == "blocked"
    assert {issue["code"] for issue in verification.json()["issues"]} == {"sha256_mismatch"}


def test_candidate_decision_persists_into_dashboard():
    response = client.patch("/api/candidates/cand_linux_repo_002/decision", json={"decision": "confirmed"})
    assert response.status_code == 200
    assert response.json()["decision"] == "confirmed"

    dashboard_response = client.get("/api/dashboard")
    assert dashboard_response.status_code == 200
    candidate = next(
        item for item in dashboard_response.json()["candidates"] if item["candidate_id"] == "cand_linux_repo_002"
    )
    assert candidate["decision"] == "confirmed"


def test_candidate_decision_rejects_invalid_value_with_422():
    safe_client = TestClient(app, raise_server_exceptions=False)
    response = safe_client.patch("/api/candidates/cand_linux_repo_002/decision", json={"decision": "ship_it"})
    assert response.status_code == 422


def test_account_metadata_rejects_secret_field():
    response = client.post(
        "/api/account-metadata",
        json={
            "site": "example.com",
            "account_label": "research",
            "sensitive_flow": "login",
            "extra": {"password": "secret"},
        },
    )
    assert response.status_code == 422


def test_account_metadata_rejects_secret_field_variants():
    for key in ["session_id", "cookie_header", "authToken", "apiKey", "private_key"]:
        response = client.post(
            "/api/account-metadata",
            json={
                "site": f"{key}.example.com",
                "account_label": "research",
                "sensitive_flow": "login",
                "extra": {key: "secret"},
            },
        )
        assert response.status_code == 422, key


def test_dev_reset_local_state_requires_confirmation():
    response = client.post("/api/dev/reset-local-state", json={"confirm": "reset"})
    assert response.status_code == 422


def test_dev_reset_local_state_clears_mutable_demo_state():
    created = client.post(
        "/api/tasks",
        json={"title": "reset smoke task", "task_type": "keyword"},
    )
    assert created.status_code == 200
    task_id = created.json()["task_id"]

    decision = client.patch("/api/candidates/cand_linux_repo_002/decision", json={"decision": "confirmed"})
    assert decision.status_code == 200

    account = client.post(
        "/api/account-metadata",
        json={
            "site": "Reset Test",
            "account_label": "local",
            "sensitive_flow": "manual relay",
            "notes": "temporary mutable row",
        },
    )
    assert account.status_code == 200

    reset = client.post("/api/dev/reset-local-state", json={"confirm": "RESET_LOCAL_STATE"})
    assert reset.status_code == 200
    payload = reset.json()
    assert payload["status"] == "reset"
    assert payload["cleared"]["tasks"] >= 1
    assert payload["cleared"]["candidate_decisions"] >= 1
    assert payload["cleared"]["account_metadata"] >= 1

    dashboard = client.get("/api/dashboard")
    assert dashboard.status_code == 200
    data = dashboard.json()
    assert all(task["task_id"] != task_id for task in data["tasks"])
    candidate = next(item for item in data["candidates"] if item["candidate_id"] == "cand_linux_repo_002")
    assert candidate["decision"] == "pending"
    assert [item["site"] for item in data["account_metadata"]] == ["GitHub"]
