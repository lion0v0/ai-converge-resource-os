import importlib

import pytest

from app.demo_data import DEDUPE_GROUPS, DEDUPE_MEMBERS, RESOURCES, ROUTING_RULES
from app.schemas import AuditEvent, Candidate, RiskLevel, Run, RunEvent, RunStatus


def reload_storage(monkeypatch, db_path):
    monkeypatch.setenv("RESOURCE_OS_DB_PATH", str(db_path))
    import app.storage as storage_module

    return importlib.reload(storage_module)


def seeded_storage(monkeypatch, tmp_path):
    storage = reload_storage(monkeypatch, tmp_path / "resource-governance.sqlite3")
    storage.init_storage([])
    storage.seed_resource_catalog(RESOURCES, DEDUPE_GROUPS, DEDUPE_MEMBERS)
    return storage


def test_metadata_update_and_restore_create_immutable_snapshots(monkeypatch, tmp_path):
    storage = seeded_storage(monkeypatch, tmp_path)
    before = storage.get_resource_by_id("res_os_001")

    assert before.metadata_version == 1
    initial_revisions = storage.list_resource_metadata_revisions("res_os_001")
    assert [revision.version for revision in initial_revisions] == [1]

    updated = storage.update_resource_metadata(
        "res_os_001",
        {**before.metadata, "topic": "operating systems"},
        expected_version=before.metadata_version,
    )
    assert updated.metadata_version == 2
    assert updated.metadata["topic"] == "operating systems"

    revisions = storage.list_resource_metadata_revisions("res_os_001")
    assert [revision.version for revision in revisions] == [1, 2]
    assert revisions[0].metadata == before.metadata

    restored = storage.restore_resource_metadata_revision(
        "res_os_001",
        initial_revisions[0].revision_id,
        expected_version=updated.metadata_version,
    )
    assert restored.metadata_version == 3
    assert restored.metadata == before.metadata
    assert [revision.version for revision in storage.list_resource_metadata_revisions("res_os_001")] == [1, 2, 3]
    metadata_actions = [
        event.action
        for event in storage.list_audit_events()
        if event.task_or_resource == "res_os_001"
    ]
    assert metadata_actions[-2:] == [
        "resource_metadata_updated",
        "resource_metadata_restored",
    ]


def test_metadata_update_rejects_stale_version_and_cross_resource_restore(monkeypatch, tmp_path):
    storage = seeded_storage(monkeypatch, tmp_path)
    before = storage.get_resource_by_id("res_os_001")

    with pytest.raises(storage.ResourceMetadataVersionConflict):
        storage.update_resource_metadata("res_os_001", before.metadata, expected_version=0)

    other_revision = storage.list_resource_metadata_revisions("res_os_002")[0]
    with pytest.raises(storage.ResourceMetadataRevisionNotFound):
        storage.restore_resource_metadata_revision(
            "res_os_001",
            other_revision.revision_id,
            expected_version=before.metadata_version,
        )


def test_routing_prioritizes_authorization_then_risk_then_dedupe(monkeypatch, tmp_path):
    storage = seeded_storage(monkeypatch, tmp_path)
    storage.seed_routing_rules(ROUTING_RULES)

    authorization_attention = Candidate(
        candidate_id="cand_route_authorization",
        task_id="task_route",
        title="Authorization attention",
        source_name="Public source",
        source_url="https://example.com/authorization",
        resource_type="pdf",
        trust_score=70,
        authorization_status="needs_note",
        duplicate_risk=RiskLevel.warning,
        risk_level=RiskLevel.warning,
        acquisition_method="manual_relay",
        updated_at="2026-07-10T00:00:00Z",
    )
    risk_attention = authorization_attention.model_copy(
        update={
            "candidate_id": "cand_route_risk",
            "authorization_status": "authorized",
            "duplicate_risk": RiskLevel.safe,
            "risk_level": RiskLevel.warning,
            "acquisition_method": "direct",
        }
    )
    duplicate_attention = risk_attention.model_copy(
        update={
            "candidate_id": "cand_route_duplicate",
            "risk_level": RiskLevel.safe,
            "duplicate_risk": RiskLevel.warning,
        }
    )
    direct_acquire = duplicate_attention.model_copy(
        update={
            "candidate_id": "cand_route_direct",
            "duplicate_risk": RiskLevel.safe,
        }
    )

    assert storage.route_candidate(authorization_attention).rule_id == "route_authorization_attention"
    assert storage.route_candidate(risk_attention).rule_id == "route_risk_review"
    assert storage.route_candidate(duplicate_attention).rule_id == "route_dedupe_review"
    assert storage.route_candidate(direct_acquire).rule_id == "route_direct_acquire"
    assert [rule.rule_id for rule in storage.list_routing_rules()] == [
        "route_authorization_attention",
        "route_risk_review",
        "route_dedupe_review",
        "route_direct_acquire",
    ]


def test_retention_preview_and_confirm_protect_catalog_audit_references(monkeypatch, tmp_path):
    storage = seeded_storage(monkeypatch, tmp_path)
    stale_timestamp = "2020-01-01T00:00:00Z"
    storage.save_run(
        Run(
            run_id="run_retention_test",
            task_id="task_retention_test",
            status=RunStatus.succeeded,
            current_step="complete",
            retry_count=0,
            started_at=stale_timestamp,
            finished_at=stale_timestamp,
            updated_at=stale_timestamp,
        )
    )
    storage.append_audit_event(
        AuditEvent(
            event_id="audit_001",
            timestamp=stale_timestamp,
            actor="system",
            action="protected_test_event",
            task_or_resource="res_os_001",
            result="ok",
            duration_ms=0,
            redacted=True,
            detail="Protected catalog audit event.",
        )
    )
    storage.append_audit_event(
        AuditEvent(
            event_id="audit_expired_unprotected",
            timestamp=stale_timestamp,
            actor="system",
            action="expired_test_event",
            task_or_resource="test",
            result="ok",
            duration_ms=0,
            redacted=True,
            detail="Expired local audit event.",
        )
    )
    storage.append_run_event(
        RunEvent(
            event_id="run_event_expired_unprotected",
            run_id="run_retention_test",
            timestamp=stale_timestamp,
            level="info",
            source="test",
            action="expired_test_event",
            message="Expired local run event.",
            correlation_id="test-retention",
        )
    )
    storage.update_retention_settings(audit_retention_days=1, run_event_retention_days=1)

    preview = storage.prune_retained_logs(confirm=False)
    assert preview.preview is True
    assert preview.audit_event_candidates >= 1
    assert preview.run_event_candidates >= 1
    assert "audit_001" in {event.event_id for event in storage.list_audit_events()}

    committed = storage.prune_retained_logs(confirm=True)
    assert committed.preview is False
    assert committed.deleted_audit_events >= 1
    assert committed.deleted_run_events >= 1
    remaining_audits = {event.event_id for event in storage.list_audit_events()}
    assert "audit_001" in remaining_audits
    assert "audit_expired_unprotected" not in remaining_audits
