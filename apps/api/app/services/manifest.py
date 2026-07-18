from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Callable
from pathlib import Path

from ..schemas import ArchiveRecord, ArchiveVerifyIssue, AuditEvent, ManifestExport, ManifestExportRequest, ManifestPreview, ManifestValidation, ManifestValidationIssue, OperationReceipt, OperationTargetResult, Resource, RiskLevel, Task, TaskStatus
from .errors import ServiceBlocked, ServiceConflict, ServiceNotFound, ServicePersistenceError
from .operations import OperationService


SHA256_RE = re.compile(r"^[0-9a-f]{64}$", re.IGNORECASE)

ArchiveIssueChecker = Callable[[ArchiveRecord], list[ArchiveVerifyIssue]]
AuditRecorder = Callable[..., AuditEvent | None]
ManifestBuilder = Callable[[list[Resource]], ManifestExport]
ValidationSaver = Callable[[ManifestValidation], ManifestValidation | None]
ExportCompletionCommitter = Callable[
    [list[Resource], list[Task], AuditEvent, OperationReceipt],
    object,
]


class ManifestService:
    """Coordinates Manifest selection, validation, managed export, and audit intent."""

    def __init__(
        self,
        *,
        list_resources: Callable[[], list[Resource]],
        list_validation_fixtures: Callable[[], list[Resource]],
        list_archives: Callable[[], list[ArchiveRecord]],
        list_audit_events: Callable[[], list[AuditEvent]],
        archive_file_issues: ArchiveIssueChecker,
        save_validation: ValidationSaver,
        operations: OperationService,
        record_audit: AuditRecorder,
        build_manifest: ManifestBuilder,
        export_root: Path,
        validation_id_factory: Callable[[], str],
        list_tasks: Callable[[], list[Task]] | None = None,
        commit_export_completion: ExportCompletionCommitter | None = None,
    ) -> None:
        self._list_resources = list_resources
        self._list_validation_fixtures = list_validation_fixtures
        self._list_archives = list_archives
        self._list_audit_events = list_audit_events
        self._archive_file_issues = archive_file_issues
        self._save_validation = save_validation
        self._operations = operations
        self._record_audit = record_audit
        self._build_manifest = build_manifest
        self._export_root = export_root
        self._validation_id_factory = validation_id_factory
        self._list_tasks = list_tasks
        self._commit_export_completion = commit_export_completion

    def select_resources(self, resource_ids: list[str] | None = None) -> list[Resource]:
        resources = self._list_resources()
        if resource_ids:
            lookup = {
                resource.resource_id: resource
                for resource in [*resources, *self._list_validation_fixtures()]
            }
            missing = sorted(resource_id for resource_id in resource_ids if resource_id not in lookup)
            if missing:
                raise ServiceNotFound(
                    "MANIFEST_RESOURCE_NOT_FOUND",
                    f"resource_id not found: {', '.join(missing)}",
                )
            return [lookup[resource_id] for resource_id in resource_ids]

        archived_resource_ids = {record.resource_id for record in self._list_archives()}
        return [resource for resource in resources if resource.resource_id in archived_resource_ids]

    def validate(self, resource_ids: list[str] | None = None) -> ManifestValidation:
        resources = self.select_resources(resource_ids)
        return self._validate_resources(resources)

    def _validate_resources(self, resources: list[Resource]) -> ManifestValidation:
        warnings: list[ManifestValidationIssue] = []
        errors: list[ManifestValidationIssue] = []
        seen_audit_refs: set[str] = set()
        archives_by_resource = {record.resource_id: record for record in self._list_archives()}
        audit_event_ids = {event.event_id for event in self._list_audit_events()}

        for resource in resources:
            self._validate_resource(
                resource,
                archives_by_resource=archives_by_resource,
                audit_event_ids=audit_event_ids,
                seen_audit_refs=seen_audit_refs,
                warnings=warnings,
                errors=errors,
            )

        status = "blocked" if errors else "warning" if warnings else "valid"
        return ManifestValidation(
            validation_id=self._validation_id_factory(),
            status=status,
            warnings=warnings,
            errors=errors,
            resource_ids=[resource.resource_id for resource in resources],
        )

    def export(self, request: ManifestExportRequest | None, *, idempotency_key: str) -> ManifestExport:
        if request is None or not request.preview_id or not request.selection_digest:
            raise ServiceConflict(
                "MANIFEST_PREVIEW_REQUIRED",
                "generate a Manifest preview before exporting",
            )

        normalized_request = {
            "resource_ids": list(request.resource_ids or []),
            "preview_id": request.preview_id,
            "selection_digest": request.selection_digest,
        }
        receipt, created = self._operations.begin_with_state(
            operation_type="manifest_export",
            idempotency_key=idempotency_key,
            normalized_request=normalized_request,
            target_ids=normalized_request["resource_ids"],
        )
        if not created:
            return self._replay_export(
                receipt,
                preview_id=request.preview_id,
                selection_digest=request.selection_digest,
                resource_ids=request.resource_ids,
            )

        preview = self.preview(request.resource_ids)
        if request.preview_id != preview.preview_id or request.selection_digest != preview.selection_digest:
            receipt = self._operations.complete(
                receipt,
                committed_ids=[],
                skipped=[],
                failed=[
                    OperationTargetResult(
                        target_id="manifest",
                        code="MANIFEST_PREVIEW_STALE",
                        message="Manifest preview is no longer current; generate a new preview before exporting.",
                    )
                ],
                audit_refs=[],
            )
            raise ServiceConflict(
                "MANIFEST_PREVIEW_STALE",
                "Manifest preview is no longer current; generate a new preview before exporting",
                operation_id=receipt.operation_id,
            )

        validation = preview.validation
        if validation.status == "blocked":
            try:
                self._save_validation(validation)
            except Exception as error:
                self._operations.complete(
                    receipt,
                    committed_ids=[],
                    skipped=[],
                    failed=[
                        OperationTargetResult(
                            target_id="manifest",
                            code="MANIFEST_VALIDATION_PERSISTENCE_FAILED",
                            message="Manifest validation history could not be saved.",
                        )
                    ],
                    audit_refs=[],
                )
                raise ServicePersistenceError(
                    "MANIFEST_VALIDATION_PERSISTENCE_FAILED",
                    "manifest validation history could not be saved",
                    retryable=True,
                    operation_id=receipt.operation_id,
                ) from error
            audit = self._record_audit(
                action="manifest_export_blocked",
                task_or_resource="manifest",
                result="blocked",
                detail=f"Manifest export blocked by validation {validation.validation_id}.",
            )
            receipt = self._operations.complete(
                receipt,
                committed_ids=[],
                skipped=[],
                failed=[
                    OperationTargetResult(
                        target_id="manifest",
                        code="MANIFEST_VALIDATION_BLOCKED",
                        message="validation blocked: manifest export contains blocking issues",
                    )
                ],
                audit_refs=[audit.event_id] if audit is not None else [],
            )
            raise ServiceBlocked(
                "MANIFEST_VALIDATION_BLOCKED",
                "validation blocked: manifest export contains blocking issues",
                operation_id=receipt.operation_id,
            )
        filename = self._managed_filename(preview.preview_id)

        try:
            self._save_validation(validation)
        except Exception as error:
            self._operations.complete(
                receipt,
                committed_ids=[],
                skipped=[],
                failed=[
                    OperationTargetResult(
                        target_id="manifest",
                        code="MANIFEST_VALIDATION_PERSISTENCE_FAILED",
                        message="Manifest validation history could not be saved.",
                    )
                ],
                audit_refs=[],
            )
            raise ServicePersistenceError(
                "MANIFEST_VALIDATION_PERSISTENCE_FAILED",
                "manifest validation history could not be saved",
                retryable=True,
                operation_id=receipt.operation_id,
            ) from error

        manifest = preview.manifest.model_copy(
            update={"export_path": f"exports/{filename}"}
        )
        exported_resources = [
            resource.model_copy(update={"exported": True})
            for resource in self.select_resources(request.resource_ids)
        ]
        try:
            self._write_managed_export(filename, manifest)
        except ServicePersistenceError as error:
            self._operations.complete(
                receipt,
                committed_ids=[],
                skipped=[],
                failed=[
                    OperationTargetResult(
                        target_id="manifest",
                        code="MANIFEST_EXPORT_WRITE_FAILED",
                        message="Managed Manifest export file could not be written.",
                    )
                ],
                audit_refs=[],
            )
            raise ServicePersistenceError(
                error.code,
                error.safe_message,
                retryable=error.retryable,
                operation_id=receipt.operation_id,
            ) from error
        if self._commit_export_completion is not None:
            receipt = self._commit_export_state(
                receipt,
                exported_resources,
                action="manifest_exported",
                result="ok" if validation.status == "valid" else validation.status,
                detail=f"Manifest export completed after validation {validation.validation_id}.",
            )
        else:
            audit = self._record_audit(
                action="manifest_exported",
                task_or_resource="manifest",
                result="ok" if validation.status == "valid" else validation.status,
                detail=f"Manifest export completed after validation {validation.validation_id}.",
                event_id=self._export_audit_event_id(receipt.operation_id),
            )
            receipt = self._operations.complete(
                receipt,
                committed_ids=validation.resource_ids,
                skipped=[],
                failed=[],
                audit_refs=[audit.event_id] if audit is not None else [],
            )
        return self._export_response(
            manifest,
            preview_id=preview.preview_id,
            selection_digest=preview.selection_digest,
            receipt=receipt,
        )

    def export_legacy(self, resource_ids: list[str] | None = None) -> ManifestExport:
        """Preserve the pre-V2 export contract for callers without V2 context."""
        resources = self.select_resources(resource_ids)
        validation = self._validate_resources(resources)
        self._save_validation(validation)
        if validation.status == "blocked":
            self._record_audit(
                action="manifest_export_blocked",
                task_or_resource="manifest",
                result="blocked",
                detail=f"Manifest export blocked by validation {validation.validation_id}.",
            )
            raise ServiceBlocked(
                "MANIFEST_VALIDATION_BLOCKED",
                "validation blocked: manifest export contains blocking issues",
            )
        filename = f"resource-manifest-{validation.validation_id}.json"
        manifest = self._build_manifest(resources).model_copy(update={"export_path": f"exports/{filename}"})
        self._write_managed_export(filename, manifest)
        self._record_audit(
            action="manifest_exported",
            task_or_resource="manifest",
            result="ok" if validation.status == "valid" else validation.status,
            detail=f"Manifest export completed after validation {validation.validation_id}.",
        )
        return manifest

    def preview(self, resource_ids: list[str] | None = None) -> ManifestPreview:
        resources = self.select_resources(resource_ids)
        validation = self._validate_resources(resources)
        manifest = self._build_manifest(resources)
        selection_digest = _selection_digest(manifest, validation)
        return ManifestPreview(
            preview_id=_preview_id(selection_digest, validation),
            selection_digest=selection_digest,
            manifest=manifest,
            validation=validation,
        )

    def validate_and_persist(self, resource_ids: list[str] | None = None) -> ManifestValidation:
        validation = self.validate(resource_ids)
        saved = self._save_validation(validation) or validation
        self._record_audit(
            action="manifest_validated",
            task_or_resource=saved.validation_id,
            result="ok" if saved.status == "valid" else saved.status,
            detail=f"Manifest validation completed with status {saved.status}.",
        )
        return saved

    def _replay_export(
        self,
        receipt: OperationReceipt,
        *,
        preview_id: str,
        selection_digest: str,
        resource_ids: list[str] | None,
    ) -> ManifestExport:
        filename = self._managed_filename(preview_id)
        manifest = self._read_managed_export(filename)
        if receipt.status == "committing":
            if manifest is None:
                preview = self.preview(resource_ids)
                if preview.preview_id == preview_id and preview.selection_digest == selection_digest and preview.validation.status == "blocked":
                    receipt = self._operations.complete(
                        receipt,
                        committed_ids=[],
                        skipped=[],
                        failed=[
                            OperationTargetResult(
                                target_id="manifest",
                                code="MANIFEST_VALIDATION_BLOCKED",
                                message="validation blocked: manifest export contains blocking issues",
                            )
                        ],
                        audit_refs=[],
                    )
                    self._raise_replayed_export_failure(receipt)
                raise ServiceConflict(
                    "MANIFEST_EXPORT_OPERATION_IN_PROGRESS",
                    "Manifest export is still being reconciled",
                    retryable=True,
                    operation_id=receipt.operation_id,
                )
            if self._commit_export_completion is not None:
                exported_resources = [
                    resource.model_copy(update={"exported": True})
                    for resource in self.select_resources(
                        [resource.resource_id for resource in manifest.resources]
                    )
                ]
                receipt = self._commit_export_state(
                    receipt,
                    exported_resources,
                    action="manifest_export_reconciled",
                    result="ok",
                    detail="A completed Manifest file was reconciled with its pending operation receipt.",
                )
            else:
                audit = self._record_audit(
                    action="manifest_export_reconciled",
                    task_or_resource="manifest",
                    result="ok",
                    detail="A completed Manifest file was reconciled with its pending operation receipt.",
                    event_id=self._export_audit_event_id(receipt.operation_id),
                )
                receipt = self._operations.complete(
                    receipt,
                    committed_ids=[resource.resource_id for resource in manifest.resources],
                    skipped=[],
                    failed=[],
                    audit_refs=[audit.event_id] if audit is not None else [],
                )
        if receipt.status == "failed":
            self._raise_replayed_export_failure(receipt)
        if receipt.status != "committed":
            raise ServiceConflict(
                "MANIFEST_EXPORT_OPERATION_FAILED",
                "Manifest export operation did not complete successfully",
                operation_id=receipt.operation_id,
            )
        if manifest is None:
            raise ServiceConflict(
                "MANIFEST_EXPORT_RECEIPT_INCOMPLETE",
                "Manifest export receipt does not resolve to a managed file",
                retryable=True,
                operation_id=receipt.operation_id,
            )
        return self._export_response(
            manifest,
            preview_id=preview_id,
            selection_digest=selection_digest,
            receipt=receipt,
        )

    def _commit_export_state(
        self,
        receipt: OperationReceipt,
        resources: list[Resource],
        *,
        action: str,
        result: str,
        detail: str,
    ) -> OperationReceipt:
        if self._commit_export_completion is None:
            raise RuntimeError("manifest export completion committer is unavailable")
        audit_id = self._export_audit_event_id(receipt.operation_id)
        completed = self._operations.completed_payload(
            receipt,
            committed_ids=[resource.resource_id for resource in resources],
            skipped=[],
            failed=[],
            audit_refs=[audit_id],
        )
        timestamp = completed.finished_at or receipt.created_at
        audit = AuditEvent(
            event_id=audit_id,
            timestamp=timestamp,
            actor="system",
            action=action,
            task_or_resource="manifest",
            result=result,
            duration_ms=max(0, int((timestamp - receipt.created_at).total_seconds() * 1000)),
            redacted=True,
            detail=detail,
        )
        selected_task_ids = {
            resource.task_id for resource in resources if resource.task_id is not None
        }
        tasks = [
            task.model_copy(
                update={
                    "status": TaskStatus.exported,
                    "current_stage": "manifest_exported",
                    "updated_at": timestamp,
                }
            )
            for task in (self._list_tasks() if self._list_tasks is not None else [])
            if task.task_id in selected_task_ids and task.status == TaskStatus.export_ready
        ]
        self._commit_export_completion(resources, tasks, audit, completed)
        return completed

    @staticmethod
    def _raise_replayed_export_failure(receipt: OperationReceipt) -> None:
        failure = receipt.failed[0] if receipt.failed else None
        if failure is None:
            raise ServiceConflict(
                "MANIFEST_EXPORT_OPERATION_FAILED",
                "Manifest export operation did not complete successfully",
                operation_id=receipt.operation_id,
            )
        if failure.code == "MANIFEST_VALIDATION_BLOCKED":
            raise ServiceBlocked(
                failure.code,
                failure.message,
                operation_id=receipt.operation_id,
            )
        if failure.code == "MANIFEST_PREVIEW_STALE":
            raise ServiceConflict(
                failure.code,
                failure.message,
                operation_id=receipt.operation_id,
            )
        if failure.code in {"MANIFEST_VALIDATION_PERSISTENCE_FAILED", "MANIFEST_EXPORT_WRITE_FAILED"}:
            raise ServicePersistenceError(
                failure.code,
                failure.message,
                retryable=True,
                operation_id=receipt.operation_id,
            )
        raise ServiceConflict(
            "MANIFEST_EXPORT_OPERATION_FAILED",
            "Manifest export operation did not complete successfully",
            operation_id=receipt.operation_id,
        )

    @staticmethod
    def _managed_filename(preview_id: str) -> str:
        return f"resource-manifest-{preview_id}.json"

    @staticmethod
    def _export_audit_event_id(operation_id: str) -> str:
        return f"audit_manifest_export_{operation_id}"

    def _export_response(
        self,
        manifest: ManifestExport,
        *,
        preview_id: str,
        selection_digest: str,
        receipt: OperationReceipt,
    ) -> ManifestExport:
        return manifest.model_copy(
            update={
                "preview_id": preview_id,
                "selection_digest": selection_digest,
                "operation_receipt": receipt,
            }
        )

    def _write_managed_export(self, filename: str, manifest: ManifestExport) -> None:
        temporary_path: Path | None = None
        try:
            self._export_root.mkdir(parents=True, exist_ok=True)
            temporary_path = self._export_root / f".{filename}.part"
            temporary_path.write_text(
                json.dumps(
                    manifest.model_dump(
                        mode="json",
                        exclude={"preview_id", "selection_digest", "operation_receipt"},
                    ),
                    ensure_ascii=False,
                    indent=2,
                ),
                encoding="utf-8",
            )
            temporary_path.replace(self._export_root / filename)
        except OSError as error:
            if temporary_path is not None:
                temporary_path.unlink(missing_ok=True)
            self._record_audit(
                action="manifest_export_failed",
                task_or_resource="manifest",
                result="failed",
                detail="Managed Manifest export file could not be written.",
            )
            raise ServicePersistenceError(
                "MANIFEST_EXPORT_WRITE_FAILED",
                "manifest export file write failed",
                retryable=True,
            ) from error

    def _read_managed_export(self, filename: str) -> ManifestExport | None:
        path = self._export_root / filename
        try:
            if not path.is_file():
                return None
            return ManifestExport.model_validate_json(path.read_text(encoding="utf-8"))
        except (OSError, ValueError, json.JSONDecodeError):
            return None

    def _validate_resource(
        self,
        resource: Resource,
        *,
        archives_by_resource: dict[str, ArchiveRecord],
        audit_event_ids: set[str],
        seen_audit_refs: set[str],
        warnings: list[ManifestValidationIssue],
        errors: list[ManifestValidationIssue],
    ) -> None:
        if not SHA256_RE.fullmatch(resource.sha256):
            errors.append(
                ManifestValidationIssue(
                    code="invalid_sha256",
                    resource_id=resource.resource_id,
                    message="Resource sha256 must be a 64-character hexadecimal digest.",
                    severity="blocked",
                    metadata={"field": "sha256"},
                )
            )
        if resource.audit_ref in seen_audit_refs:
            errors.append(
                ManifestValidationIssue(
                    code="duplicate_audit_ref",
                    resource_id=resource.resource_id,
                    message="Audit references must be unique in a manifest export.",
                    severity="blocked",
                    metadata={"audit_ref": resource.audit_ref},
                )
            )
        seen_audit_refs.add(resource.audit_ref)
        archive = archives_by_resource.get(resource.resource_id)
        if archive is None:
            errors.append(
                ManifestValidationIssue(
                    code="archive_record_missing",
                    resource_id=resource.resource_id,
                    message="Resource has no durable archive record for manifest validation.",
                    severity="blocked",
                )
            )
        else:
            self._validate_archive(resource, archive, warnings, errors)
        if resource.audit_ref not in audit_event_ids:
            errors.append(
                ManifestValidationIssue(
                    code="audit_reference_missing",
                    resource_id=resource.resource_id,
                    message="Resource audit reference does not resolve to a durable audit event.",
                    severity="blocked",
                    metadata={"audit_ref": resource.audit_ref},
                )
            )
        if resource.risk_level in {RiskLevel.warning, RiskLevel.blocker}:
            warnings.append(
                ManifestValidationIssue(
                    code="review_required",
                    resource_id=resource.resource_id,
                    message="Resource has a risk marker that should be reviewed before handoff.",
                    severity="warning",
                    metadata={"risk_level": resource.risk_level.value},
                )
            )

    def _validate_archive(
        self,
        resource: Resource,
        archive: ArchiveRecord,
        warnings: list[ManifestValidationIssue],
        errors: list[ManifestValidationIssue],
    ) -> None:
        for issue in self._archive_file_issues(archive):
            errors.append(
                ManifestValidationIssue(
                    code=issue.code,
                    resource_id=resource.resource_id,
                    message=issue.message,
                    severity=issue.severity,
                )
            )
        if archive.local_path != resource.local_path or archive.sha256 != resource.sha256:
            errors.append(
                ManifestValidationIssue(
                    code="archive_record_mismatch",
                    resource_id=resource.resource_id,
                    message="Archive record does not match the catalog path and checksum.",
                    severity="blocked",
                )
            )
        if archive.integrity_status != "valid":
            (errors if archive.integrity_status == "blocked" else warnings).append(
                ManifestValidationIssue(
                    code="archive_integrity_unverified",
                    resource_id=resource.resource_id,
                    message=f"Archive integrity status is {archive.integrity_status}.",
                    severity="blocked" if archive.integrity_status == "blocked" else "warning",
                )
            )
        if archive.scan_status not in {"clean", "pending"}:
            (errors if archive.scan_status == "blocked" else warnings).append(
                ManifestValidationIssue(
                    code="archive_scan_attention",
                    resource_id=resource.resource_id,
                    message=f"Archive scan status is {archive.scan_status}.",
                    severity="blocked" if archive.scan_status == "blocked" else "warning",
                )
            )


def _selection_digest(manifest: ManifestExport, validation: ManifestValidation) -> str:
    payload = {
        "resources": [resource.model_dump(mode="json") for resource in manifest.resources],
        "audit_refs": manifest.audit_refs,
        "no_secrets": manifest.no_secrets,
        "validation": {
            "status": validation.status,
            "warnings": [issue.model_dump(mode="json") for issue in validation.warnings],
            "errors": [issue.model_dump(mode="json") for issue in validation.errors],
            "resource_ids": validation.resource_ids,
        },
    }
    return _canonical_digest(payload)


def _preview_id(selection_digest: str, validation: ManifestValidation) -> str:
    payload = {
        "selection_digest": selection_digest,
        "status": validation.status,
        "resource_ids": validation.resource_ids,
    }
    return f"manifest_preview_{_canonical_digest(payload)[:24]}"


def _canonical_digest(payload: object) -> str:
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()
