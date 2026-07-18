from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from typing import Literal

from ..schemas import ArchiveHealth, ArchiveRecord, ArchiveVerifyIssue, ManifestPreview, Resource, ResourceReadinessPreview
from .errors import ServiceNotFound


ArchiveScope = Literal["managed_file", "record_only", "unavailable", "ambiguous"]
ArchiveScopeResolver = Callable[[ArchiveRecord], Literal["managed_file", "record_only"]]
ManifestPreviewBuilder = Callable[[list[str]], ManifestPreview]


class CatalogService:
    """Builds non-writing readiness evidence for one catalog resource."""

    def __init__(
        self,
        *,
        get_resource: Callable[[str], Resource | None],
        list_archives: Callable[[], list[ArchiveRecord]],
        get_archive_health: Callable[[str], ArchiveHealth | None],
        preview_manifest: ManifestPreviewBuilder,
        archive_scope: ArchiveScopeResolver,
        now: Callable[[], datetime],
    ) -> None:
        self._get_resource = get_resource
        self._list_archives = list_archives
        self._get_archive_health = get_archive_health
        self._preview_manifest = preview_manifest
        self._archive_scope = archive_scope
        self._now = now

    def preview_readiness(self, resource_id: str) -> ResourceReadinessPreview:
        resource = self._get_resource(resource_id)
        if resource is None:
            raise ServiceNotFound("RESOURCE_NOT_FOUND", "resource not found")

        records = [record for record in self._list_archives() if record.resource_id == resource_id]
        archive, scope, issues = self._resolve_archive(records)
        health = self._get_archive_health(archive.archive_id) if archive is not None else None
        if archive is not None:
            self._append_health_issues(health, issues)

        manifest_preview = self._preview_manifest([resource_id]) if archive is not None else None
        if manifest_preview is not None:
            self._append_manifest_issues(manifest_preview, issues)
        return ResourceReadinessPreview(
            resource_id=resource_id,
            checked_at=self._now(),
            status=self._status_for(scope, issues),
            archive=archive,
            archive_health=health,
            archive_scope=scope,
            manifest_preview=manifest_preview,
            issues=issues,
        )

    def _resolve_archive(
        self,
        records: list[ArchiveRecord],
    ) -> tuple[ArchiveRecord | None, ArchiveScope, list[ArchiveVerifyIssue]]:
        if not records:
            return None, "unavailable", [
                ArchiveVerifyIssue(
                    code="archive_record_missing",
                    message="No archive record is available for this resource.",
                    severity="warning",
                )
            ]
        if len(records) > 1:
            return None, "ambiguous", [
                ArchiveVerifyIssue(
                    code="archive_record_ambiguous",
                    message="Multiple archive records match this resource; select a record before verifying.",
                    severity="warning",
                )
            ]

        archive = records[0]
        scope = self._archive_scope(archive)
        issues: list[ArchiveVerifyIssue] = []
        if scope == "record_only":
            issues.append(
                ArchiveVerifyIssue(
                    code="archive_scope_record_only",
                    message="Archive evidence is record-only and has not been live-file verified here.",
                    severity="warning",
                )
            )
        return archive, scope, issues

    @staticmethod
    def _append_health_issues(
        health: ArchiveHealth | None,
        issues: list[ArchiveVerifyIssue],
    ) -> None:
        if health is None:
            issues.append(
                ArchiveVerifyIssue(
                    code="archive_not_verified",
                    message="Archive has not been verified yet.",
                    severity="warning",
                )
            )
            return
        if health.status == "valid":
            return
        issues.extend(health.issues)
        if health.status == "blocked" and not any(
            issue.severity == "blocked" for issue in health.issues
        ):
            issues.append(
                ArchiveVerifyIssue(
                    code="archive_health_blocked",
                    message="Latest archive verification is blocked.",
                    severity="blocked",
                )
            )
            return
        if health.issues:
            return
        issues.append(
            ArchiveVerifyIssue(
                code="archive_health_blocked" if health.status == "blocked" else "archive_health_warning",
                message="Latest archive verification requires review.",
                severity="blocked" if health.status == "blocked" else "warning",
            )
        )

    @staticmethod
    def _append_manifest_issues(
        preview: ManifestPreview,
        issues: list[ArchiveVerifyIssue],
    ) -> None:
        for issue in preview.validation.errors:
            issues.append(
                ArchiveVerifyIssue(
                    code=f"manifest_{issue.code}",
                    message=issue.message,
                    severity="blocked",
                )
            )
        for issue in preview.validation.warnings:
            issues.append(
                ArchiveVerifyIssue(
                    code=f"manifest_{issue.code}",
                    message=issue.message,
                    severity="warning",
                )
            )

    @staticmethod
    def _status_for(
        scope: ArchiveScope,
        issues: list[ArchiveVerifyIssue],
    ) -> Literal["valid", "review", "blocked", "unavailable"]:
        if scope == "unavailable":
            return "unavailable"
        if any(issue.severity == "blocked" for issue in issues):
            return "blocked"
        if scope in {"record_only", "ambiguous"} or issues:
            return "review"
        return "valid"
