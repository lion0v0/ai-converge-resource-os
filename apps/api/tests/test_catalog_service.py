from __future__ import annotations

from datetime import datetime, timezone

from app.demo_data import ARCHIVE_RECORDS, RESOURCES
from app.schemas import ArchiveHealth, ArchiveVerifyIssue, ManifestPreview


def test_catalog_service_marks_multiple_archive_records_as_ambiguous_without_selecting_one():
    from app.services.catalog import CatalogService

    resource = RESOURCES[1]
    duplicate_record = ARCHIVE_RECORDS[1].model_copy(update={"archive_id": "arch_res_os_002_duplicate"})
    health_lookups = []
    preview_calls = []

    service = CatalogService(
        get_resource=lambda resource_id: resource if resource_id == resource.resource_id else None,
        list_archives=lambda: [ARCHIVE_RECORDS[1], duplicate_record],
        get_archive_health=lambda archive_id: health_lookups.append(archive_id) or None,
        preview_manifest=lambda resource_ids: preview_calls.append(resource_ids) or ManifestPreview.model_validate({
            "preview_id": "manifest_preview_test",
            "selection_digest": "a" * 64,
            "manifest": {
                "resources": [{
                    **resource.model_dump(mode="json"),
                }],
                "audit_refs": [resource.audit_ref],
                "no_secrets": True,
            },
            "validation": {
                "validation_id": "validation_test",
                "status": "warning",
                "warnings": [],
                "errors": [],
                "resource_ids": resource_ids,
            },
        }),
        archive_scope=lambda _record: "record_only",
        now=lambda: datetime(2026, 7, 11, tzinfo=timezone.utc),
    )

    preview = service.preview_readiness(resource.resource_id)

    assert preview.status == "review"
    assert preview.archive is None
    assert preview.archive_scope == "ambiguous"
    assert preview.manifest_preview is None
    assert [issue.code for issue in preview.issues] == ["archive_record_ambiguous"]
    assert health_lookups == []
    assert preview_calls == []


def test_catalog_service_combines_record_only_health_and_manifest_preview_without_writes():
    from app.services.catalog import CatalogService

    resource = RESOURCES[1]
    archive = ARCHIVE_RECORDS[1]
    health = ArchiveHealth(
        archive_id=archive.archive_id,
        resource_id=resource.resource_id,
        status="valid",
        checked_at=datetime(2026, 7, 11, tzinfo=timezone.utc),
        issues=[],
    )
    preview_calls = []
    manifest_preview = ManifestPreview.model_validate({
        "preview_id": "manifest_preview_test",
        "selection_digest": "a" * 64,
        "manifest": {
            "resources": [{
                **resource.model_dump(mode="json"),
            }],
            "audit_refs": [resource.audit_ref],
            "no_secrets": True,
        },
        "validation": {
            "validation_id": "validation_test",
            "status": "valid",
            "warnings": [],
            "errors": [],
            "resource_ids": [resource.resource_id],
        },
    })

    service = CatalogService(
        get_resource=lambda resource_id: resource if resource_id == resource.resource_id else None,
        list_archives=lambda: [archive],
        get_archive_health=lambda archive_id: health if archive_id == archive.archive_id else None,
        preview_manifest=lambda resource_ids: preview_calls.append(resource_ids) or manifest_preview,
        archive_scope=lambda _record: "record_only",
        now=lambda: datetime(2026, 7, 11, tzinfo=timezone.utc),
    )

    preview = service.preview_readiness(resource.resource_id)

    assert preview.status == "review"
    assert preview.archive_scope == "record_only"
    assert preview.archive_health == health
    assert preview.manifest_preview == manifest_preview
    assert [issue.code for issue in preview.issues] == ["archive_scope_record_only"]
    assert preview_calls == [[resource.resource_id]]


def test_catalog_service_marks_missing_archive_unavailable_without_previewing_manifest():
    from app.services.catalog import CatalogService

    resource = RESOURCES[1]
    health_lookups = []
    preview_calls = []
    service = CatalogService(
        get_resource=lambda resource_id: resource if resource_id == resource.resource_id else None,
        list_archives=lambda: [],
        get_archive_health=lambda archive_id: health_lookups.append(archive_id) or None,
        preview_manifest=lambda resource_ids: preview_calls.append(resource_ids),
        archive_scope=lambda _record: "record_only",
        now=lambda: datetime(2026, 7, 11, tzinfo=timezone.utc),
    )

    preview = service.preview_readiness(resource.resource_id)

    assert preview.status == "unavailable"
    assert preview.archive is None
    assert preview.archive_scope == "unavailable"
    assert preview.manifest_preview is None
    assert [issue.code for issue in preview.issues] == ["archive_record_missing"]
    assert health_lookups == []
    assert preview_calls == []


def test_catalog_service_preserves_a_blocked_health_status_when_legacy_issues_are_only_warnings():
    from app.services.catalog import CatalogService

    health = ArchiveHealth(
        archive_id="arch_test",
        resource_id="res_test",
        status="blocked",
        checked_at=datetime(2026, 7, 11, tzinfo=timezone.utc),
        issues=[
            ArchiveVerifyIssue(
                code="legacy_warning",
                message="Legacy warning payload.",
                severity="warning",
            )
        ],
    )
    issues = []

    CatalogService._append_health_issues(health, issues)

    assert [(issue.code, issue.severity) for issue in issues] == [
        ("legacy_warning", "warning"),
        ("archive_health_blocked", "blocked"),
    ]
