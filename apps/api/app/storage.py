from __future__ import annotations

import os
import sqlite3
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from .schemas import (
    AccountMetadata,
    AdapterCapability,
    AdapterHealth,
    ArchiveHealth,
    ArchiveRecord,
    AuditEvent,
    CandidateDecision,
    Candidate,
    DedupeGroup,
    DedupeGroupDetail,
    DedupeMember,
    DedupeReview,
    ManifestValidation,
    OperationReceipt,
    Resource,
    ResourceMetadataRevision,
    RetentionPruneResult,
    RetentionSettings,
    RoutingDecision,
    RoutingRule,
    Run,
    RunEvent,
    RunStep,
    SourceAdapter,
    Task,
)


DB_PATH = Path(os.environ.get("RESOURCE_OS_DB_PATH", "data/resource-os.sqlite3"))


class DedupeGroupNotFound(LookupError):
    pass


class DedupeKeeperNotMember(ValueError):
    pass


class DedupeResolutionConflict(RuntimeError):
    pass


class ResourceMetadataNotFound(LookupError):
    pass


class ResourceMetadataRevisionNotFound(LookupError):
    pass


class ResourceMetadataVersionConflict(RuntimeError):
    pass


@dataclass(frozen=True)
class CandidateDecisionRecord:
    decision: CandidateDecision
    updated_at: datetime


def _connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DB_PATH)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA journal_mode=WAL")
    connection.execute("PRAGMA foreign_keys=ON")
    return connection


def init_storage(seed_accounts: list[AccountMetadata]) -> None:
    with _connect() as connection:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS candidate_decisions (
              candidate_id TEXT PRIMARY KEY,
              decision TEXT NOT NULL,
              updated_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS discovered_candidates (
              candidate_id TEXT PRIMARY KEY,
              task_id TEXT NOT NULL,
              payload_json TEXT NOT NULL,
              updated_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS account_metadata (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              site TEXT NOT NULL,
              account_label TEXT NOT NULL,
              payload_json TEXT NOT NULL,
              created_at TEXT NOT NULL,
              UNIQUE(site, account_label)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS tasks (
              task_id TEXT PRIMARY KEY,
              payload_json TEXT NOT NULL,
              created_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS task_overrides (
              task_id TEXT PRIMARY KEY,
              payload_json TEXT NOT NULL,
              updated_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS runs (
              run_id TEXT PRIMARY KEY,
              payload_json TEXT NOT NULL,
              updated_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS run_steps (
              step_id TEXT PRIMARY KEY,
              run_id TEXT NOT NULL,
              order_index INTEGER NOT NULL,
              payload_json TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              FOREIGN KEY(run_id) REFERENCES runs(run_id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS run_events (
              event_id TEXT PRIMARY KEY,
              run_id TEXT NOT NULL,
              timestamp TEXT NOT NULL,
              payload_json TEXT NOT NULL,
              FOREIGN KEY(run_id) REFERENCES runs(run_id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS source_adapters (
              adapter_id TEXT PRIMARY KEY,
              payload_json TEXT NOT NULL,
              updated_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS adapter_capabilities (
              adapter_id TEXT PRIMARY KEY,
              payload_json TEXT NOT NULL,
              updated_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS adapter_health (
              adapter_id TEXT PRIMARY KEY,
              payload_json TEXT NOT NULL,
              checked_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS archive_records (
              archive_id TEXT PRIMARY KEY,
              resource_id TEXT NOT NULL,
              payload_json TEXT NOT NULL,
              acquired_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS manifest_validations (
              validation_id TEXT PRIMARY KEY,
              status TEXT NOT NULL,
              payload_json TEXT NOT NULL,
              generated_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS archive_health (
              archive_id TEXT PRIMARY KEY,
              resource_id TEXT NOT NULL,
              payload_json TEXT NOT NULL,
              checked_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE INDEX IF NOT EXISTS archive_health_resource_id
            ON archive_health (resource_id)
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS operation_receipts (
              operation_id TEXT PRIMARY KEY,
              operation_type TEXT NOT NULL,
              idempotency_key TEXT NOT NULL,
              request_hash TEXT NOT NULL,
              payload_json TEXT NOT NULL,
              created_at TEXT NOT NULL,
              UNIQUE(operation_type, idempotency_key)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS audit_events (
              event_id TEXT PRIMARY KEY,
              timestamp TEXT NOT NULL,
              payload_json TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS retention_settings (
              settings_id INTEGER PRIMARY KEY CHECK (settings_id = 1),
              payload_json TEXT NOT NULL,
              updated_at TEXT NOT NULL
            )
            """
        )
        default_retention = RetentionSettings()
        connection.execute(
            """
            INSERT OR IGNORE INTO retention_settings (settings_id, payload_json, updated_at)
            VALUES (1, ?, ?)
            """,
            (default_retention.model_dump_json(), datetime.now(timezone.utc).isoformat()),
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS resources (
              resource_id TEXT PRIMARY KEY,
              payload_json TEXT NOT NULL,
              acquired_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS resource_metadata_revisions (
              revision_id TEXT PRIMARY KEY,
              resource_id TEXT NOT NULL,
              version INTEGER NOT NULL,
              payload_json TEXT NOT NULL,
              created_at TEXT NOT NULL,
              UNIQUE(resource_id, version),
              FOREIGN KEY(resource_id) REFERENCES resources(resource_id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS routing_rules (
              rule_id TEXT PRIMARY KEY,
              priority INTEGER NOT NULL,
              payload_json TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS dedupe_groups (
              group_id TEXT PRIMARY KEY,
              payload_json TEXT NOT NULL,
              created_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS dedupe_members (
              group_id TEXT NOT NULL,
              resource_id TEXT NOT NULL,
              payload_json TEXT NOT NULL,
              PRIMARY KEY (group_id, resource_id),
              FOREIGN KEY(group_id) REFERENCES dedupe_groups(group_id),
              FOREIGN KEY(resource_id) REFERENCES resources(resource_id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS dedupe_reviews (
              review_id TEXT PRIMARY KEY,
              group_id TEXT NOT NULL,
              keeper_resource_id TEXT NOT NULL,
              payload_json TEXT NOT NULL,
              created_at TEXT NOT NULL,
              FOREIGN KEY(group_id) REFERENCES dedupe_groups(group_id),
              FOREIGN KEY(keeper_resource_id) REFERENCES resources(resource_id)
            )
            """
        )
        connection.execute(
            """
            DROP INDEX IF EXISTS dedupe_reviews_group_id_unique
            """
        )
        connection.execute(
            """
            CREATE TRIGGER IF NOT EXISTS dedupe_reviews_one_per_group
            BEFORE INSERT ON dedupe_reviews
            FOR EACH ROW
            WHEN EXISTS (SELECT 1 FROM dedupe_reviews WHERE group_id = NEW.group_id)
            BEGIN
              SELECT RAISE(ABORT, 'dedupe review already exists for group');
            END
            """
        )
        row = connection.execute("SELECT COUNT(*) AS count FROM account_metadata").fetchone()
        if row and row["count"] == 0:
            now = datetime.now(timezone.utc).isoformat()
            connection.executemany(
                """
                INSERT OR IGNORE INTO account_metadata
                  (site, account_label, payload_json, created_at)
                VALUES (?, ?, ?, ?)
                """,
                [
                    (account.site, account.account_label, account.model_dump_json(), now)
                    for account in seed_accounts
                ],
            )


def seed_operational_data(
    runs: list[Run],
    run_steps: list[RunStep],
    run_events: list[RunEvent],
    source_adapters: list[SourceAdapter],
    adapter_capabilities: dict[str, AdapterCapability],
    adapter_health: dict[str, AdapterHealth],
    archive_records: list[ArchiveRecord],
    audit_events: list[AuditEvent],
) -> None:
    now = datetime.now(timezone.utc).isoformat()
    with _connect() as connection:
        connection.executemany(
            """
            INSERT OR IGNORE INTO runs (run_id, payload_json, updated_at)
            VALUES (?, ?, ?)
            """,
            [(run.run_id, run.model_dump_json(), run.updated_at.isoformat()) for run in runs],
        )
        connection.executemany(
            """
            INSERT OR IGNORE INTO run_steps (step_id, run_id, order_index, payload_json, updated_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            [
                (
                    step.step_id,
                    step.run_id,
                    step.order_index,
                    step.model_dump_json(),
                    (step.finished_at or step.started_at or datetime.now(timezone.utc)).isoformat(),
                )
                for step in run_steps
            ],
        )
        connection.executemany(
            """
            INSERT OR IGNORE INTO run_events (event_id, run_id, timestamp, payload_json)
            VALUES (?, ?, ?, ?)
            """,
            [(event.event_id, event.run_id, event.timestamp.isoformat(), event.model_dump_json()) for event in run_events],
        )
        connection.executemany(
            """
            INSERT OR IGNORE INTO source_adapters (adapter_id, payload_json, updated_at)
            VALUES (?, ?, ?)
            """,
            [
                (
                    adapter.adapter_id,
                    adapter.model_dump_json(),
                    (adapter.last_run_at or datetime.now(timezone.utc)).isoformat(),
                )
                for adapter in source_adapters
            ],
        )
        connection.executemany(
            """
            INSERT OR IGNORE INTO adapter_capabilities (adapter_id, payload_json, updated_at)
            VALUES (?, ?, ?)
            """,
            [
                (adapter_id, capability.model_dump_json(), now)
                for adapter_id, capability in adapter_capabilities.items()
            ],
        )
        connection.executemany(
            """
            INSERT OR IGNORE INTO adapter_health (adapter_id, payload_json, checked_at)
            VALUES (?, ?, ?)
            """,
            [
                (adapter_id, health.model_dump_json(), health.checked_at.isoformat())
                for adapter_id, health in adapter_health.items()
            ],
        )
        connection.executemany(
            """
            INSERT OR IGNORE INTO archive_records (archive_id, resource_id, payload_json, acquired_at)
            VALUES (?, ?, ?, ?)
            """,
            [
                (record.archive_id, record.resource_id, record.model_dump_json(), record.acquired_at.isoformat())
                for record in archive_records
            ],
        )
        connection.executemany(
            """
            INSERT OR IGNORE INTO audit_events (event_id, timestamp, payload_json)
            VALUES (?, ?, ?)
            """,
            [(event.event_id, event.timestamp.isoformat(), event.model_dump_json()) for event in audit_events],
        )


def seed_resource_catalog(
    resources: list[Resource],
    dedupe_groups: list[DedupeGroup],
    dedupe_members: list[DedupeMember],
) -> None:
    with _connect() as connection:
        connection.executemany(
            """
            INSERT OR IGNORE INTO resources (resource_id, payload_json, acquired_at)
            VALUES (?, ?, ?)
            """,
            [
                (resource.resource_id, resource.model_dump_json(), resource.acquired_at.isoformat())
                for resource in resources
            ],
        )
        connection.executemany(
            """
            INSERT OR IGNORE INTO resource_metadata_revisions
              (revision_id, resource_id, version, payload_json, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            [
                (
                    f"metadata_revision_{resource.resource_id}_v1",
                    resource.resource_id,
                    1,
                    ResourceMetadataRevision(
                        revision_id=f"metadata_revision_{resource.resource_id}_v1",
                        resource_id=resource.resource_id,
                        version=1,
                        operation="seed",
                        metadata=resource.metadata,
                        previous_revision_id=None,
                        actor="system",
                        created_at=resource.acquired_at,
                    ).model_dump_json(),
                    resource.acquired_at.isoformat(),
                )
                for resource in resources
            ],
        )
        connection.executemany(
            """
            INSERT OR IGNORE INTO dedupe_groups (group_id, payload_json, created_at)
            VALUES (?, ?, ?)
            """,
            [
                (group.group_id, group.model_dump_json(), group.created_at.isoformat())
                for group in dedupe_groups
            ],
        )
        connection.executemany(
            """
            INSERT OR IGNORE INTO dedupe_members (group_id, resource_id, payload_json)
            VALUES (?, ?, ?)
            """,
            [
                (member.group_id, member.resource_id, member.model_dump_json())
                for member in dedupe_members
            ],
        )


def list_resources() -> list[Resource]:
    with _connect() as connection:
        rows = connection.execute(
            "SELECT payload_json FROM resources ORDER BY acquired_at DESC"
        ).fetchall()
    return [Resource.model_validate_json(row["payload_json"]) for row in rows]


def get_resource_by_id(resource_id: str) -> Resource | None:
    with _connect() as connection:
        return _load_resource(connection, resource_id)


def _load_resource(connection: sqlite3.Connection, resource_id: str) -> Resource | None:
    row = connection.execute(
        "SELECT payload_json FROM resources WHERE resource_id = ?", (resource_id,)
    ).fetchone()
    return Resource.model_validate_json(row["payload_json"]) if row else None


def _save_resource(connection: sqlite3.Connection, resource: Resource) -> None:
    connection.execute(
        "UPDATE resources SET payload_json = ? WHERE resource_id = ?",
        (resource.model_dump_json(), resource.resource_id),
    )


def add_imported_resource(
    resource: Resource,
    archive_record: ArchiveRecord,
    audit_event: AuditEvent,
    task: Task | None = None,
    task_audit_event: AuditEvent | None = None,
    completed_operation_receipt: OperationReceipt | None = None,
) -> Resource:
    if (task is None) != (task_audit_event is None):
        raise ValueError("task and task_audit_event must be supplied together")
    with _connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        connection.execute(
            "INSERT INTO resources (resource_id, payload_json, acquired_at) VALUES (?, ?, ?)",
            (resource.resource_id, resource.model_dump_json(), resource.acquired_at.isoformat()),
        )
        revision = ResourceMetadataRevision(
            revision_id=f"metadata_revision_{resource.resource_id}_v1",
            resource_id=resource.resource_id,
            version=1,
            operation="seed",
            metadata=resource.metadata,
            previous_revision_id=None,
            actor="system",
            created_at=resource.acquired_at,
        )
        _save_metadata_revision(connection, revision)
        connection.execute(
            "INSERT INTO archive_records (archive_id, resource_id, payload_json, acquired_at) VALUES (?, ?, ?, ?)",
            (archive_record.archive_id, archive_record.resource_id, archive_record.model_dump_json(), archive_record.acquired_at.isoformat()),
        )
        connection.execute(
            "INSERT INTO audit_events (event_id, timestamp, payload_json) VALUES (?, ?, ?)",
            (audit_event.event_id, audit_event.timestamp.isoformat(), audit_event.model_dump_json()),
        )
        if task is not None and task_audit_event is not None:
            _save_task_override(connection, task)
            connection.execute(
                "INSERT INTO audit_events (event_id, timestamp, payload_json) VALUES (?, ?, ?)",
                (task_audit_event.event_id, task_audit_event.timestamp.isoformat(), task_audit_event.model_dump_json()),
            )
        if completed_operation_receipt is not None:
            _update_operation_receipt_in_transaction(connection, completed_operation_receipt)
    return resource


def list_resource_metadata_revisions(resource_id: str) -> list[ResourceMetadataRevision]:
    with _connect() as connection:
        rows = connection.execute(
            """
            SELECT payload_json FROM resource_metadata_revisions
            WHERE resource_id = ?
            ORDER BY version
            """,
            (resource_id,),
        ).fetchall()
    return [ResourceMetadataRevision.model_validate_json(row["payload_json"]) for row in rows]


def seed_routing_rules(rules: list[RoutingRule]) -> None:
    with _connect() as connection:
        connection.executemany(
            """
            INSERT OR IGNORE INTO routing_rules (rule_id, priority, payload_json)
            VALUES (?, ?, ?)
            """,
            [(rule.rule_id, rule.priority, rule.model_dump_json()) for rule in rules],
        )


def list_routing_rules() -> list[RoutingRule]:
    with _connect() as connection:
        rows = connection.execute(
            "SELECT payload_json FROM routing_rules ORDER BY priority, rule_id"
        ).fetchall()
    return [RoutingRule.model_validate_json(row["payload_json"]) for row in rows]


def route_candidate(candidate: Candidate) -> RoutingDecision:
    for rule in list_routing_rules():
        if not rule.enabled or not _routing_rule_matches(rule, candidate):
            continue
        return RoutingDecision(
            route=rule.route,
            rule_id=rule.rule_id,
            reason_code=rule.reason_code,
            explanation=rule.explanation,
        )
    return RoutingDecision(
        route="direct_acquire",
        rule_id="route_direct_acquire",
        reason_code="ready_for_direct_acquire",
        explanation="授权、风险与重复检查均未触发拦截，可进入后续获取计划。",
    )


def _routing_rule_matches(rule: RoutingRule, candidate: Candidate) -> bool:
    if rule.rule_id == "route_authorization_attention":
        return candidate.authorization_status != "authorized"
    if rule.rule_id == "route_risk_review":
        return candidate.risk_level in {"warning", "blocker"}
    if rule.rule_id == "route_dedupe_review":
        return candidate.duplicate_risk in {"warning", "blocker"}
    return rule.rule_id == "route_direct_acquire"


def _latest_metadata_revision(
    connection: sqlite3.Connection, resource_id: str
) -> ResourceMetadataRevision | None:
    row = connection.execute(
        """
        SELECT payload_json FROM resource_metadata_revisions
        WHERE resource_id = ?
        ORDER BY version DESC
        LIMIT 1
        """,
        (resource_id,),
    ).fetchone()
    return ResourceMetadataRevision.model_validate_json(row["payload_json"]) if row else None


def _save_metadata_revision(
    connection: sqlite3.Connection, revision: ResourceMetadataRevision
) -> None:
    connection.execute(
        """
        INSERT INTO resource_metadata_revisions
          (revision_id, resource_id, version, payload_json, created_at)
        VALUES (?, ?, ?, ?, ?)
        """,
        (
            revision.revision_id,
            revision.resource_id,
            revision.version,
            revision.model_dump_json(),
            revision.created_at.isoformat(),
        ),
    )


def _append_audit_event_in_transaction(
    connection: sqlite3.Connection,
    *,
    action: str,
    resource_id: str,
    detail: str,
) -> AuditEvent:
    event = AuditEvent(
        event_id=f"audit_{uuid4().hex[:12]}",
        timestamp=datetime.now(timezone.utc),
        actor="user",
        action=action,
        task_or_resource=resource_id,
        result="ok",
        duration_ms=0,
        redacted=True,
        detail=detail,
    )
    connection.execute(
        """
        INSERT INTO audit_events (event_id, timestamp, payload_json)
        VALUES (?, ?, ?)
        """,
        (event.event_id, event.timestamp.isoformat(), event.model_dump_json()),
    )
    return event


def update_resource_metadata(
    resource_id: str, metadata: dict, expected_version: int
) -> Resource:
    with _connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        resource = _load_resource(connection, resource_id)
        if resource is None:
            raise ResourceMetadataNotFound(resource_id)
        if resource.metadata_version != expected_version:
            raise ResourceMetadataVersionConflict(resource_id)
        previous = _latest_metadata_revision(connection, resource_id)
        now = datetime.now(timezone.utc)
        revision = ResourceMetadataRevision(
            revision_id=f"metadata_revision_{uuid4().hex[:12]}",
            resource_id=resource_id,
            version=resource.metadata_version + 1,
            operation="update",
            metadata=metadata,
            previous_revision_id=previous.revision_id if previous else None,
            actor="user",
            created_at=now,
        )
        _save_metadata_revision(connection, revision)
        updated = resource.model_copy(
            update={"metadata": metadata, "metadata_version": revision.version}
        )
        _save_resource(connection, updated)
        _append_audit_event_in_transaction(
            connection,
            action="resource_metadata_updated",
            resource_id=resource_id,
            detail="Resource metadata updated through versioned local history.",
        )
        return updated


def restore_resource_metadata_revision(
    resource_id: str, revision_id: str, expected_version: int
) -> Resource:
    with _connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        resource = _load_resource(connection, resource_id)
        if resource is None:
            raise ResourceMetadataNotFound(resource_id)
        if resource.metadata_version != expected_version:
            raise ResourceMetadataVersionConflict(resource_id)
        row = connection.execute(
            """
            SELECT payload_json FROM resource_metadata_revisions
            WHERE revision_id = ? AND resource_id = ?
            """,
            (revision_id, resource_id),
        ).fetchone()
        if row is None:
            raise ResourceMetadataRevisionNotFound(revision_id)
        source = ResourceMetadataRevision.model_validate_json(row["payload_json"])
        previous = _latest_metadata_revision(connection, resource_id)
        now = datetime.now(timezone.utc)
        revision = ResourceMetadataRevision(
            revision_id=f"metadata_revision_{uuid4().hex[:12]}",
            resource_id=resource_id,
            version=resource.metadata_version + 1,
            operation="restore",
            metadata=source.metadata,
            previous_revision_id=previous.revision_id if previous else None,
            actor="user",
            created_at=now,
        )
        _save_metadata_revision(connection, revision)
        restored = resource.model_copy(
            update={"metadata": source.metadata, "metadata_version": revision.version}
        )
        _save_resource(connection, restored)
        _append_audit_event_in_transaction(
            connection,
            action="resource_metadata_restored",
            resource_id=resource_id,
            detail="Resource metadata restored through versioned local history.",
        )
        return restored


def list_dedupe_group_details() -> list[DedupeGroupDetail]:
    with _connect() as connection:
        group_ids = connection.execute(
            "SELECT group_id FROM dedupe_groups ORDER BY created_at, group_id"
        ).fetchall()
        return [
            _load_dedupe_group_detail(connection, row["group_id"])
            for row in group_ids
        ]


def get_dedupe_group_detail(group_id: str) -> DedupeGroupDetail | None:
    with _connect() as connection:
        return _load_dedupe_group_detail(connection, group_id)


def _load_dedupe_group_detail(
    connection: sqlite3.Connection, group_id: str
) -> DedupeGroupDetail | None:
    group_row = connection.execute(
        "SELECT payload_json FROM dedupe_groups WHERE group_id = ?", (group_id,)
    ).fetchone()
    if group_row is None:
        return None

    group = DedupeGroup.model_validate_json(group_row["payload_json"])
    members = [
        DedupeMember.model_validate_json(row["payload_json"])
        for row in connection.execute(
            """
            SELECT payload_json FROM dedupe_members
            WHERE group_id = ?
            ORDER BY resource_id
            """,
            (group_id,),
        ).fetchall()
    ]
    review_row = connection.execute(
        """
        SELECT payload_json FROM dedupe_reviews
        WHERE group_id = ?
        ORDER BY created_at DESC, review_id DESC
        LIMIT 1
        """,
        (group_id,),
    ).fetchone()
    review = DedupeReview.model_validate_json(review_row["payload_json"]) if review_row else None
    return DedupeGroupDetail(
        **group.model_dump(),
        review_status="resolved" if review else "pending",
        selected_keeper_id=review.keeper_resource_id if review else None,
        review_decision="keeper_selected" if review else "pending",
        reviewed_at=review.created_at if review else None,
        members=members,
    )


def resolve_dedupe_keeper(group_id: str, keeper_resource_id: str) -> DedupeGroupDetail:
    with _connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        detail = _load_dedupe_group_detail(connection, group_id)
        if detail is None:
            raise DedupeGroupNotFound(group_id)
        if detail.review_status == "resolved":
            raise DedupeResolutionConflict(group_id)
        member_ids = {member.resource_id for member in detail.members}
        if keeper_resource_id not in member_ids:
            raise DedupeKeeperNotMember(group_id, keeper_resource_id)

        created_at = datetime.now(timezone.utc)
        review = DedupeReview(
            review_id=f"dedupe_review_{uuid4().hex[:12]}",
            group_id=group_id,
            keeper_resource_id=keeper_resource_id,
            actor="user",
            created_at=created_at,
        )
        try:
            connection.execute(
                """
                INSERT INTO dedupe_reviews
                  (review_id, group_id, keeper_resource_id, payload_json, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (
                    review.review_id,
                    group_id,
                    keeper_resource_id,
                    review.model_dump_json(),
                    created_at.isoformat(),
                ),
            )
        except sqlite3.IntegrityError as error:
            raise DedupeResolutionConflict(group_id) from error
        for resource_id in member_ids:
            resource = _load_resource(connection, resource_id)
            if resource is None:
                raise DedupeKeeperNotMember(group_id, keeper_resource_id)
            action = "keep" if resource_id == keeper_resource_id else "duplicate"
            updated = resource.model_copy(
                update={"dedupe": resource.dedupe.model_copy(update={"action": action})}
            )
            _save_resource(connection, updated)

        return _load_dedupe_group_detail(connection, group_id)


def reset_local_state(
    seed_accounts: list[AccountMetadata],
    runs: list[Run] | None = None,
    run_steps: list[RunStep] | None = None,
    run_events: list[RunEvent] | None = None,
    source_adapters: list[SourceAdapter] | None = None,
    adapter_capabilities: dict[str, AdapterCapability] | None = None,
    adapter_health: dict[str, AdapterHealth] | None = None,
    archive_records: list[ArchiveRecord] | None = None,
    audit_events: list[AuditEvent] | None = None,
    resources: list[Resource] | None = None,
    dedupe_groups: list[DedupeGroup] | None = None,
    dedupe_members: list[DedupeMember] | None = None,
) -> dict[str, int]:
    now = datetime.now(timezone.utc).isoformat()
    with _connect() as connection:
        deleted_decisions = connection.execute("DELETE FROM candidate_decisions").rowcount
        deleted_discovered_candidates = connection.execute("DELETE FROM discovered_candidates").rowcount
        deleted_tasks = connection.execute("DELETE FROM tasks").rowcount
        deleted_task_overrides = connection.execute("DELETE FROM task_overrides").rowcount
        deleted_accounts = connection.execute("DELETE FROM account_metadata").rowcount
        deleted_run_events = connection.execute("DELETE FROM run_events").rowcount
        deleted_run_steps = connection.execute("DELETE FROM run_steps").rowcount
        deleted_runs = connection.execute("DELETE FROM runs").rowcount
        deleted_adapter_health = connection.execute("DELETE FROM adapter_health").rowcount
        deleted_adapter_capabilities = connection.execute("DELETE FROM adapter_capabilities").rowcount
        deleted_source_adapters = connection.execute("DELETE FROM source_adapters").rowcount
        deleted_archive_health = connection.execute("DELETE FROM archive_health").rowcount
        deleted_archive_records = connection.execute("DELETE FROM archive_records").rowcount
        deleted_manifest_validations = connection.execute("DELETE FROM manifest_validations").rowcount
        deleted_operation_receipts = connection.execute("DELETE FROM operation_receipts").rowcount
        deleted_audit_events = connection.execute("DELETE FROM audit_events").rowcount
        deleted_retention_settings = connection.execute("DELETE FROM retention_settings").rowcount
        deleted_dedupe_reviews = connection.execute("DELETE FROM dedupe_reviews").rowcount
        deleted_dedupe_members = connection.execute("DELETE FROM dedupe_members").rowcount
        deleted_dedupe_groups = connection.execute("DELETE FROM dedupe_groups").rowcount
        deleted_metadata_revisions = connection.execute("DELETE FROM resource_metadata_revisions").rowcount
        deleted_resources = connection.execute("DELETE FROM resources").rowcount
        default_retention = RetentionSettings()
        connection.execute(
            """
            INSERT INTO retention_settings (settings_id, payload_json, updated_at)
            VALUES (1, ?, ?)
            """,
            (default_retention.model_dump_json(), now),
        )
        connection.executemany(
            """
            INSERT INTO account_metadata
              (site, account_label, payload_json, created_at)
            VALUES (?, ?, ?, ?)
            """,
            [
                (account.site, account.account_label, account.model_dump_json(), now)
                for account in seed_accounts
            ],
        )
    if all(
        seed is not None
        for seed in (
            runs,
            run_steps,
            run_events,
            source_adapters,
            adapter_capabilities,
            adapter_health,
            archive_records,
            audit_events,
        )
    ):
        seed_operational_data(
            runs or [],
            run_steps or [],
            run_events or [],
            source_adapters or [],
            adapter_capabilities or {},
            adapter_health or {},
            archive_records or [],
            audit_events or [],
        )
    if all(seed is not None for seed in (resources, dedupe_groups, dedupe_members)):
        seed_resource_catalog(
            resources or [],
            dedupe_groups or [],
            dedupe_members or [],
        )

    return {
        "candidate_decisions": deleted_decisions,
        "discovered_candidates": deleted_discovered_candidates,
        "tasks": deleted_tasks,
        "task_overrides": deleted_task_overrides,
        "account_metadata": deleted_accounts,
        "runs": deleted_runs,
        "run_steps": deleted_run_steps,
        "run_events": deleted_run_events,
        "source_adapters": deleted_source_adapters,
        "adapter_capabilities": deleted_adapter_capabilities,
        "adapter_health": deleted_adapter_health,
        "archive_health": deleted_archive_health,
        "archive_records": deleted_archive_records,
        "manifest_validations": deleted_manifest_validations,
        "operation_receipts": deleted_operation_receipts,
        "audit_events": deleted_audit_events,
        "retention_settings": deleted_retention_settings,
        "dedupe_reviews": deleted_dedupe_reviews,
        "dedupe_members": deleted_dedupe_members,
        "dedupe_groups": deleted_dedupe_groups,
        "resource_metadata_revisions": deleted_metadata_revisions,
        "resources": deleted_resources,
        "seed_accounts": len(seed_accounts),
        "seed_runs": len(runs or []),
        "seed_run_steps": len(run_steps or []),
        "seed_run_events": len(run_events or []),
        "seed_source_adapters": len(source_adapters or []),
        "seed_archive_records": len(archive_records or []),
        "seed_audit_events": len(audit_events or []),
        "seed_resources": len(resources or []),
        "seed_dedupe_groups": len(dedupe_groups or []),
        "seed_dedupe_members": len(dedupe_members or []),
    }


def get_candidate_decision_records() -> dict[str, CandidateDecisionRecord]:
    with _connect() as connection:
        rows = connection.execute("SELECT candidate_id, decision, updated_at FROM candidate_decisions").fetchall()
    return {
        row["candidate_id"]: CandidateDecisionRecord(
            decision=CandidateDecision(row["decision"]),
            updated_at=datetime.fromisoformat(row["updated_at"]),
        )
        for row in rows
    }


def get_candidate_decisions() -> dict[str, CandidateDecision]:
    return {
        candidate_id: record.decision
        for candidate_id, record in get_candidate_decision_records().items()
    }


def list_discovered_candidates() -> list[Candidate]:
    with _connect() as connection:
        rows = connection.execute(
            "SELECT payload_json FROM discovered_candidates ORDER BY updated_at DESC, candidate_id"
        ).fetchall()
    return [Candidate.model_validate_json(row["payload_json"]) for row in rows]


def replace_discovered_candidates(task_id: str, candidates: list[Candidate]) -> None:
    with _connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        connection.executemany(
            """
            INSERT INTO discovered_candidates (candidate_id, task_id, payload_json, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(candidate_id) DO UPDATE SET
              task_id = excluded.task_id,
              payload_json = excluded.payload_json,
              updated_at = excluded.updated_at
            """,
            [
                (candidate.candidate_id, task_id, candidate.model_dump_json(), candidate.updated_at.isoformat())
                for candidate in candidates
            ],
        )


def _save_candidate_decision(
    connection: sqlite3.Connection,
    candidate_id: str,
    decision: CandidateDecision,
    updated_at: datetime,
) -> None:
    connection.execute(
        """
        INSERT INTO candidate_decisions (candidate_id, decision, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(candidate_id) DO UPDATE SET
          decision = excluded.decision,
          updated_at = excluded.updated_at
        """,
        (candidate_id, decision.value, updated_at.isoformat()),
    )


def set_candidate_decision(candidate_id: str, decision: CandidateDecision) -> None:
    with _connect() as connection:
        _save_candidate_decision(connection, candidate_id, decision, datetime.now(timezone.utc))


def set_candidate_decision_with_audit(candidate_id: str, decision: CandidateDecision) -> AuditEvent:
    with _connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        _save_candidate_decision(connection, candidate_id, decision, datetime.now(timezone.utc))
        return _append_audit_event_in_transaction(
            connection,
            action="candidate_decision_updated",
            resource_id=candidate_id,
            detail=f"Candidate decision updated to {decision.value}.",
        )


def persist_candidate_workflow_advance(
    candidate_id: str,
    decision: CandidateDecision,
    task: Task,
    run: Run,
    run_event: RunEvent,
    audit_event: AuditEvent,
    completed_operation_receipt: OperationReceipt,
) -> None:
    with _connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        _save_candidate_decision(connection, candidate_id, decision, task.updated_at)
        _save_task_override(connection, task)
        connection.execute(
            """
            INSERT INTO runs (run_id, payload_json, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(run_id) DO UPDATE SET
              payload_json = excluded.payload_json,
              updated_at = excluded.updated_at
            """,
            (run.run_id, run.model_dump_json(), run.updated_at.isoformat()),
        )
        connection.execute(
            "INSERT INTO run_events (event_id, run_id, timestamp, payload_json) VALUES (?, ?, ?, ?)",
            (run_event.event_id, run_event.run_id, run_event.timestamp.isoformat(), run_event.model_dump_json()),
        )
        connection.execute(
            "INSERT INTO audit_events (event_id, timestamp, payload_json) VALUES (?, ?, ?)",
            (audit_event.event_id, audit_event.timestamp.isoformat(), audit_event.model_dump_json()),
        )
        _update_operation_receipt_in_transaction(connection, completed_operation_receipt)


def get_operation_receipt(operation_id: str) -> OperationReceipt | None:
    with _connect() as connection:
        row = connection.execute(
            "SELECT payload_json FROM operation_receipts WHERE operation_id = ?",
            (operation_id,),
        ).fetchone()
    return OperationReceipt.model_validate_json(row["payload_json"]) if row else None


def get_operation_receipt_by_key(
    operation_type: str,
    idempotency_key: str,
) -> tuple[OperationReceipt, str] | None:
    with _connect() as connection:
        row = connection.execute(
            """
            SELECT payload_json, request_hash
            FROM operation_receipts
            WHERE operation_type = ? AND idempotency_key = ?
            """,
            (operation_type, idempotency_key),
        ).fetchone()
    if row is None:
        return None
    return OperationReceipt.model_validate_json(row["payload_json"]), row["request_hash"]


def save_operation_receipt(
    receipt: OperationReceipt,
    *,
    idempotency_key: str,
    request_hash: str,
) -> tuple[OperationReceipt, bool]:
    with _connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        existing = connection.execute(
            """
            SELECT payload_json FROM operation_receipts
            WHERE operation_type = ? AND idempotency_key = ?
            """,
            (receipt.operation_type, idempotency_key),
        ).fetchone()
        if existing is not None:
            return OperationReceipt.model_validate_json(existing["payload_json"]), False
        connection.execute(
            """
            INSERT INTO operation_receipts
              (operation_id, operation_type, idempotency_key, request_hash, payload_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                receipt.operation_id,
                receipt.operation_type,
                idempotency_key,
                request_hash,
                receipt.model_dump_json(),
                receipt.created_at.isoformat(),
            ),
        )
    return receipt, True


def update_operation_receipt(receipt: OperationReceipt) -> OperationReceipt:
    with _connect() as connection:
        connection.execute(
            "UPDATE operation_receipts SET payload_json = ? WHERE operation_id = ?",
            (receipt.model_dump_json(), receipt.operation_id),
        )
    return receipt


def _update_operation_receipt_in_transaction(
    connection: sqlite3.Connection,
    receipt: OperationReceipt,
) -> None:
    row = connection.execute(
        "SELECT payload_json FROM operation_receipts WHERE operation_id = ?",
        (receipt.operation_id,),
    ).fetchone()
    if row is None:
        raise LookupError("operation receipt does not exist")
    existing = OperationReceipt.model_validate_json(row["payload_json"])
    if existing.status != "committing":
        raise ValueError("operation receipt is not pending completion")
    connection.execute(
        "UPDATE operation_receipts SET payload_json = ? WHERE operation_id = ?",
        (receipt.model_dump_json(), receipt.operation_id),
    )


def persist_manifest_export_completion(
    resources: list[Resource],
    tasks: list[Task],
    audit_event: AuditEvent,
    completed_operation_receipt: OperationReceipt,
) -> None:
    with _connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        for resource in resources:
            updated = connection.execute(
                "UPDATE resources SET payload_json = ? WHERE resource_id = ?",
                (resource.model_dump_json(), resource.resource_id),
            )
            if updated.rowcount != 1:
                raise LookupError(f"resource not found: {resource.resource_id}")
        for task in tasks:
            _save_task_override(connection, task)
        connection.execute(
            """
            INSERT INTO audit_events (event_id, timestamp, payload_json)
            VALUES (?, ?, ?)
            """,
            (
                audit_event.event_id,
                audit_event.timestamp.isoformat(),
                audit_event.model_dump_json(),
            ),
        )
        _update_operation_receipt_in_transaction(
            connection,
            completed_operation_receipt,
        )


def list_created_tasks() -> list[Task]:
    with _connect() as connection:
        rows = connection.execute(
            "SELECT payload_json FROM tasks ORDER BY created_at DESC"
        ).fetchall()
    return [Task.model_validate_json(row["payload_json"]) for row in rows]


def add_task(payload: Task) -> Task:
    with _connect() as connection:
        connection.execute(
            """
            INSERT INTO tasks (task_id, payload_json, created_at)
            VALUES (?, ?, ?)
            """,
            (payload.task_id, payload.model_dump_json(), payload.created_at.isoformat()),
        )
    return payload


def list_runs() -> list[Run]:
    with _connect() as connection:
        rows = connection.execute(
            "SELECT payload_json FROM runs ORDER BY updated_at DESC"
        ).fetchall()
    return [Run.model_validate_json(row["payload_json"]) for row in rows]


def get_run_by_id(run_id: str) -> Run | None:
    with _connect() as connection:
        row = connection.execute("SELECT payload_json FROM runs WHERE run_id = ?", (run_id,)).fetchone()
    return Run.model_validate_json(row["payload_json"]) if row else None


def save_run(payload: Run) -> Run:
    with _connect() as connection:
        connection.execute(
            """
            INSERT INTO runs (run_id, payload_json, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(run_id) DO UPDATE SET
              payload_json = excluded.payload_json,
              updated_at = excluded.updated_at
            """,
            (payload.run_id, payload.model_dump_json(), payload.updated_at.isoformat()),
        )
    return payload


def save_run_step(payload: RunStep) -> RunStep:
    updated_at = payload.finished_at or payload.started_at or datetime.now(timezone.utc)
    with _connect() as connection:
        connection.execute(
            """
            INSERT INTO run_steps (step_id, run_id, order_index, payload_json, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(step_id) DO UPDATE SET
              run_id = excluded.run_id,
              order_index = excluded.order_index,
              payload_json = excluded.payload_json,
              updated_at = excluded.updated_at
            """,
            (
                payload.step_id,
                payload.run_id,
                payload.order_index,
                payload.model_dump_json(),
                updated_at.isoformat(),
            ),
        )
    return payload


def list_run_steps(run_id: str) -> list[RunStep]:
    with _connect() as connection:
        rows = connection.execute(
            "SELECT payload_json FROM run_steps WHERE run_id = ? ORDER BY order_index",
            (run_id,),
        ).fetchall()
    return [RunStep.model_validate_json(row["payload_json"]) for row in rows]


def list_run_events(run_id: str) -> list[RunEvent]:
    with _connect() as connection:
        rows = connection.execute(
            "SELECT payload_json FROM run_events WHERE run_id = ? ORDER BY timestamp",
            (run_id,),
        ).fetchall()
    return [RunEvent.model_validate_json(row["payload_json"]) for row in rows]


def append_run_event(payload: RunEvent) -> RunEvent:
    with _connect() as connection:
        connection.execute(
            """
            INSERT INTO run_events (event_id, run_id, timestamp, payload_json)
            VALUES (?, ?, ?, ?)
            """,
            (payload.event_id, payload.run_id, payload.timestamp.isoformat(), payload.model_dump_json()),
        )
    return payload


def persist_search_relay_attachment(
    candidate: Candidate,
    task: Task,
    run: Run,
    step: RunStep,
    run_event: RunEvent,
    audit_event: AuditEvent,
) -> Candidate:
    with _connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        connection.execute(
            """
            INSERT INTO discovered_candidates (candidate_id, task_id, payload_json, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(candidate_id) DO UPDATE SET
              task_id = excluded.task_id,
              payload_json = excluded.payload_json,
              updated_at = excluded.updated_at
            """,
            (
                candidate.candidate_id,
                candidate.task_id,
                candidate.model_dump_json(),
                candidate.updated_at.isoformat(),
            ),
        )
        _save_task_override(connection, task)
        connection.execute(
            """
            INSERT INTO runs (run_id, payload_json, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(run_id) DO UPDATE SET
              payload_json = excluded.payload_json,
              updated_at = excluded.updated_at
            """,
            (run.run_id, run.model_dump_json(), run.updated_at.isoformat()),
        )
        step_updated_at = step.finished_at or step.started_at or datetime.now(timezone.utc)
        connection.execute(
            """
            INSERT INTO run_steps (step_id, run_id, order_index, payload_json, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(step_id) DO UPDATE SET
              run_id = excluded.run_id,
              order_index = excluded.order_index,
              payload_json = excluded.payload_json,
              updated_at = excluded.updated_at
            """,
            (
                step.step_id,
                step.run_id,
                step.order_index,
                step.model_dump_json(),
                step_updated_at.isoformat(),
            ),
        )
        connection.execute(
            """
            INSERT INTO run_events (event_id, run_id, timestamp, payload_json)
            VALUES (?, ?, ?, ?)
            """,
            (
                run_event.event_id,
                run_event.run_id,
                run_event.timestamp.isoformat(),
                run_event.model_dump_json(),
            ),
        )
        connection.execute(
            """
            INSERT INTO audit_events (event_id, timestamp, payload_json)
            VALUES (?, ?, ?)
            """,
            (
                audit_event.event_id,
                audit_event.timestamp.isoformat(),
                audit_event.model_dump_json(),
            ),
        )
    return candidate


def persist_planned_discovery_completion(
    candidates: list[Candidate],
    steps: list[RunStep],
    events: list[RunEvent],
    run: Run,
    task: Task,
    audit_event: AuditEvent,
) -> Run:
    with _connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        connection.executemany(
            """
            INSERT INTO discovered_candidates (candidate_id, task_id, payload_json, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(candidate_id) DO UPDATE SET
              task_id = excluded.task_id,
              payload_json = excluded.payload_json,
              updated_at = excluded.updated_at
            """,
            [
                (
                    candidate.candidate_id,
                    candidate.task_id,
                    candidate.model_dump_json(),
                    candidate.updated_at.isoformat(),
                )
                for candidate in candidates
            ],
        )
        connection.execute(
            """
            INSERT INTO runs (run_id, payload_json, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(run_id) DO UPDATE SET
              payload_json = excluded.payload_json,
              updated_at = excluded.updated_at
            """,
            (run.run_id, run.model_dump_json(), run.updated_at.isoformat()),
        )
        connection.executemany(
            """
            INSERT INTO run_steps (step_id, run_id, order_index, payload_json, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(step_id) DO UPDATE SET
              run_id = excluded.run_id,
              order_index = excluded.order_index,
              payload_json = excluded.payload_json,
              updated_at = excluded.updated_at
            """,
            [
                (
                    step.step_id,
                    step.run_id,
                    step.order_index,
                    step.model_dump_json(),
                    (
                        step.finished_at
                        or step.started_at
                        or datetime.now(timezone.utc)
                    ).isoformat(),
                )
                for step in steps
            ],
        )
        connection.executemany(
            """
            INSERT INTO run_events (event_id, run_id, timestamp, payload_json)
            VALUES (?, ?, ?, ?)
            """,
            [
                (
                    event.event_id,
                    event.run_id,
                    event.timestamp.isoformat(),
                    event.model_dump_json(),
                )
                for event in events
            ],
        )
        _save_task_override(connection, task)
        connection.execute(
            """
            INSERT INTO audit_events (event_id, timestamp, payload_json)
            VALUES (?, ?, ?)
            """,
            (
                audit_event.event_id,
                audit_event.timestamp.isoformat(),
                audit_event.model_dump_json(),
            ),
        )
    return run


def list_source_adapter_records() -> list[dict[str, object]]:
    with _connect() as connection:
        adapters = connection.execute(
            "SELECT adapter_id, payload_json FROM source_adapters ORDER BY adapter_id"
        ).fetchall()
        capabilities = {
            row["adapter_id"]: AdapterCapability.model_validate_json(row["payload_json"])
            for row in connection.execute("SELECT adapter_id, payload_json FROM adapter_capabilities").fetchall()
        }
        health = {
            row["adapter_id"]: AdapterHealth.model_validate_json(row["payload_json"])
            for row in connection.execute("SELECT adapter_id, payload_json FROM adapter_health").fetchall()
        }
    return [
        {
            "adapter": SourceAdapter.model_validate_json(row["payload_json"]),
            "capability": capabilities.get(row["adapter_id"]),
            "health": health.get(row["adapter_id"]),
        }
        for row in adapters
    ]


def get_adapter_health_by_id(adapter_id: str) -> AdapterHealth | None:
    with _connect() as connection:
        row = connection.execute(
            "SELECT payload_json FROM adapter_health WHERE adapter_id = ?",
            (adapter_id,),
        ).fetchone()
    return AdapterHealth.model_validate_json(row["payload_json"]) if row else None


def save_adapter_health(payload: AdapterHealth) -> AdapterHealth:
    with _connect() as connection:
        connection.execute(
            """
            INSERT INTO adapter_health (adapter_id, payload_json, checked_at)
            VALUES (?, ?, ?)
            ON CONFLICT(adapter_id) DO UPDATE SET
              payload_json = excluded.payload_json,
              checked_at = excluded.checked_at
            """,
            (payload.adapter_id, payload.model_dump_json(), payload.checked_at.isoformat()),
        )
    return payload


def list_archive_records() -> list[ArchiveRecord]:
    with _connect() as connection:
        rows = connection.execute(
            "SELECT payload_json FROM archive_records ORDER BY acquired_at DESC"
        ).fetchall()
    return [ArchiveRecord.model_validate_json(row["payload_json"]) for row in rows]


def get_archive_record_by_id(archive_id: str) -> ArchiveRecord | None:
    with _connect() as connection:
        row = connection.execute(
            "SELECT payload_json FROM archive_records WHERE archive_id = ?",
            (archive_id,),
        ).fetchone()
    return ArchiveRecord.model_validate_json(row["payload_json"]) if row else None


def save_archive_health(payload: ArchiveHealth) -> ArchiveHealth:
    with _connect() as connection:
        connection.execute(
            """
            INSERT INTO archive_health (archive_id, resource_id, payload_json, checked_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(archive_id) DO UPDATE SET
              resource_id = excluded.resource_id,
              payload_json = excluded.payload_json,
              checked_at = excluded.checked_at
            """,
            (
                payload.archive_id,
                payload.resource_id,
                payload.model_dump_json(),
                payload.checked_at.isoformat(),
            ),
        )
    return payload


def persist_archive_verification_completion(
    health: ArchiveHealth,
    audit_event: AuditEvent,
    task: Task | None,
    run: Run | None,
) -> ArchiveHealth:
    with _connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        connection.execute(
            """
            INSERT INTO archive_health (archive_id, resource_id, payload_json, checked_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(archive_id) DO UPDATE SET
              resource_id = excluded.resource_id,
              payload_json = excluded.payload_json,
              checked_at = excluded.checked_at
            """,
            (health.archive_id, health.resource_id, health.model_dump_json(), health.checked_at.isoformat()),
        )
        if task is not None:
            _save_task_override(connection, task)
        if run is not None:
            connection.execute(
                """
                INSERT INTO runs (run_id, payload_json, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(run_id) DO UPDATE SET
                  payload_json = excluded.payload_json,
                  updated_at = excluded.updated_at
                """,
                (run.run_id, run.model_dump_json(), run.updated_at.isoformat()),
            )
        connection.execute(
            "INSERT INTO audit_events (event_id, timestamp, payload_json) VALUES (?, ?, ?)",
            (audit_event.event_id, audit_event.timestamp.isoformat(), audit_event.model_dump_json()),
        )
    return health


def cancel_run_and_task_with_audit(
    run: Run,
    task: Task,
    audit_event: AuditEvent,
) -> Run:
    with _connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        connection.execute(
            """
            INSERT INTO runs (run_id, payload_json, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(run_id) DO UPDATE SET
              payload_json = excluded.payload_json,
              updated_at = excluded.updated_at
            """,
            (run.run_id, run.model_dump_json(), run.updated_at.isoformat()),
        )
        _save_task_override(connection, task)
        connection.execute(
            """
            INSERT INTO audit_events (event_id, timestamp, payload_json)
            VALUES (?, ?, ?)
            """,
            (audit_event.event_id, audit_event.timestamp.isoformat(), audit_event.model_dump_json()),
        )
    return run


def get_archive_health(archive_id: str) -> ArchiveHealth | None:
    with _connect() as connection:
        row = connection.execute(
            "SELECT payload_json FROM archive_health WHERE archive_id = ?",
            (archive_id,),
        ).fetchone()
    return ArchiveHealth.model_validate_json(row["payload_json"]) if row else None


def list_archive_health() -> list[ArchiveHealth]:
    with _connect() as connection:
        rows = connection.execute(
            "SELECT payload_json FROM archive_health ORDER BY checked_at DESC"
        ).fetchall()
    return [ArchiveHealth.model_validate_json(row["payload_json"]) for row in rows]


def save_manifest_validation(payload: ManifestValidation) -> ManifestValidation:
    with _connect() as connection:
        connection.execute(
            """
            INSERT INTO manifest_validations (validation_id, status, payload_json, generated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(validation_id) DO UPDATE SET
              status = excluded.status,
              payload_json = excluded.payload_json,
              generated_at = excluded.generated_at
            """,
            (
                payload.validation_id,
                payload.status,
                payload.model_dump_json(),
                payload.generated_at.isoformat(),
            ),
        )
    return payload


def list_manifest_validations(limit: int = 20) -> list[ManifestValidation]:
    with _connect() as connection:
        rows = connection.execute(
            """
            SELECT payload_json FROM manifest_validations
            ORDER BY generated_at DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
    return [ManifestValidation.model_validate_json(row["payload_json"]) for row in rows]


def list_audit_events(cutoff: datetime | None = None) -> list[AuditEvent]:
    with _connect() as connection:
        if cutoff is None:
            rows = connection.execute(
                "SELECT payload_json FROM audit_events ORDER BY timestamp"
            ).fetchall()
        else:
            rows = connection.execute(
                "SELECT payload_json FROM audit_events WHERE timestamp >= ? ORDER BY timestamp",
                (cutoff.isoformat(),),
            ).fetchall()
    return [AuditEvent.model_validate_json(row["payload_json"]) for row in rows]


def get_retention_settings() -> RetentionSettings:
    with _connect() as connection:
        return _load_retention_settings(connection)


def _load_retention_settings(connection: sqlite3.Connection) -> RetentionSettings:
    row = connection.execute(
        "SELECT payload_json FROM retention_settings WHERE settings_id = 1"
    ).fetchone()
    if row is None:
        settings = RetentionSettings()
        connection.execute(
            """
            INSERT INTO retention_settings (settings_id, payload_json, updated_at)
            VALUES (1, ?, ?)
            """,
            (settings.model_dump_json(), datetime.now(timezone.utc).isoformat()),
        )
        return settings
    return RetentionSettings.model_validate_json(row["payload_json"])


def update_retention_settings(
    *, audit_retention_days: int, run_event_retention_days: int
) -> RetentionSettings:
    settings = RetentionSettings(
        audit_retention_days=audit_retention_days,
        run_event_retention_days=run_event_retention_days,
    )
    with _connect() as connection:
        connection.execute(
            """
            INSERT INTO retention_settings (settings_id, payload_json, updated_at)
            VALUES (1, ?, ?)
            ON CONFLICT(settings_id) DO UPDATE SET
              payload_json = excluded.payload_json,
              updated_at = excluded.updated_at
            """,
            (settings.model_dump_json(), datetime.now(timezone.utc).isoformat()),
        )
        _append_audit_event_in_transaction(
            connection,
            action="retention_settings_updated",
            resource_id="retention_settings",
            detail="Local retention settings updated through the protected settings API.",
        )
    return settings


def prune_retained_logs(confirm: bool) -> RetentionPruneResult:
    now = datetime.now(timezone.utc)
    with _connect() as connection:
        settings = _load_retention_settings(connection)
        audit_cutoff = now.timestamp() - settings.audit_retention_days * 24 * 60 * 60
        run_cutoff = now.timestamp() - settings.run_event_retention_days * 24 * 60 * 60
        protected_refs = {
            Resource.model_validate_json(row["payload_json"]).audit_ref
            for row in connection.execute("SELECT payload_json FROM resources").fetchall()
        }
        expired_audits = [
            AuditEvent.model_validate_json(row["payload_json"])
            for row in connection.execute("SELECT payload_json FROM audit_events").fetchall()
        ]
        audit_ids = [
            event.event_id
            for event in expired_audits
            if event.timestamp.timestamp() < audit_cutoff and event.event_id not in protected_refs
        ]
        run_ids = [
            row["event_id"]
            for row in connection.execute("SELECT event_id, timestamp FROM run_events").fetchall()
            if datetime.fromisoformat(row["timestamp"]).timestamp() < run_cutoff
        ]
        if not confirm:
            return RetentionPruneResult(
                preview=True,
                audit_event_candidates=len(audit_ids),
                run_event_candidates=len(run_ids),
                deleted_audit_events=0,
                deleted_run_events=0,
                protected_audit_reference_count=len(protected_refs),
            )

        connection.execute("BEGIN IMMEDIATE")
        if audit_ids:
            connection.execute(
                f"DELETE FROM audit_events WHERE event_id IN ({','.join('?' for _ in audit_ids)})",
                audit_ids,
            )
        if run_ids:
            connection.execute(
                f"DELETE FROM run_events WHERE event_id IN ({','.join('?' for _ in run_ids)})",
                run_ids,
            )
        _append_audit_event_in_transaction(
            connection,
            action="retention_logs_pruned",
            resource_id="retention_settings",
            detail="Local retention cleanup completed through explicit confirmation.",
        )
        return RetentionPruneResult(
            preview=False,
            audit_event_candidates=len(audit_ids),
            run_event_candidates=len(run_ids),
            deleted_audit_events=len(audit_ids),
            deleted_run_events=len(run_ids),
            protected_audit_reference_count=len(protected_refs),
        )


def append_audit_event(payload: AuditEvent) -> AuditEvent:
    with _connect() as connection:
        connection.execute(
            """
            INSERT INTO audit_events (event_id, timestamp, payload_json)
            VALUES (?, ?, ?)
            ON CONFLICT(event_id) DO NOTHING
            """,
            (payload.event_id, payload.timestamp.isoformat(), payload.model_dump_json()),
        )
        row = connection.execute(
            "SELECT payload_json FROM audit_events WHERE event_id = ?",
            (payload.event_id,),
        ).fetchone()
    if row is None:
        raise RuntimeError("audit event disappeared after insert-or-load")
    return AuditEvent.model_validate_json(row["payload_json"])


def get_task_overrides() -> dict[str, Task]:
    with _connect() as connection:
        rows = connection.execute("SELECT task_id, payload_json FROM task_overrides").fetchall()
    return {row["task_id"]: Task.model_validate_json(row["payload_json"]) for row in rows}


def _save_task_override(connection: sqlite3.Connection, payload: Task) -> None:
    connection.execute(
        """
        INSERT INTO task_overrides (task_id, payload_json, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(task_id) DO UPDATE SET
          payload_json = excluded.payload_json,
          updated_at = excluded.updated_at
        """,
        (payload.task_id, payload.model_dump_json(), datetime.now(timezone.utc).isoformat()),
    )


def set_task_override(payload: Task) -> Task:
    with _connect() as connection:
        _save_task_override(connection, payload)
    return payload


def set_task_override_with_audit(
    payload: Task,
    audit_event: AuditEvent,
    completed_operation_receipt: OperationReceipt | None = None,
) -> Task:
    with _connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        _save_task_override(connection, payload)
        connection.execute(
            """
            INSERT INTO audit_events (event_id, timestamp, payload_json)
            VALUES (?, ?, ?)
            """,
            (audit_event.event_id, audit_event.timestamp.isoformat(), audit_event.model_dump_json()),
        )
        if completed_operation_receipt is not None:
            _update_operation_receipt_in_transaction(connection, completed_operation_receipt)
    return payload


def list_account_metadata() -> list[AccountMetadata]:
    with _connect() as connection:
        rows = connection.execute(
            "SELECT payload_json FROM account_metadata ORDER BY site, account_label"
        ).fetchall()
    return [AccountMetadata.model_validate_json(row["payload_json"]) for row in rows]


def add_account_metadata(payload: AccountMetadata) -> AccountMetadata:
    with _connect() as connection:
        connection.execute(
            """
            INSERT INTO account_metadata (site, account_label, payload_json, created_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(site, account_label) DO UPDATE SET
              payload_json = excluded.payload_json
            """,
            (
                payload.site,
                payload.account_label,
                payload.model_dump_json(),
                datetime.now(timezone.utc).isoformat(),
            ),
        )
    return payload
