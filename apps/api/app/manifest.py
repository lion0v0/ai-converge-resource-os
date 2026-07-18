from __future__ import annotations

from .schemas import ManifestExport, ManifestResource, Resource, _contains_forbidden_key


def build_manifest(resources: list[Resource]) -> ManifestExport:
    manifest_resources = [
        ManifestResource(
            resource_id=item.resource_id,
            title=item.title,
            resource_type=item.resource_type,
            local_path=item.local_path,
            sha256=item.sha256,
            source_url=item.source_url,
            source_name=item.source_name,
            authorization_note=item.authorization_note,
            audit_ref=item.audit_ref,
            provenance=item.provenance,
            dedupe=item.dedupe,
            metadata=item.metadata,
            acquired_at=item.acquired_at,
        )
        for item in resources
    ]
    no_secrets = all(_contains_forbidden_key(item.model_dump()) is None for item in manifest_resources)
    return ManifestExport(
        resources=manifest_resources,
        audit_refs=[item.audit_ref for item in resources],
        no_secrets=no_secrets,
    )
