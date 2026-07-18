import importlib
import sqlite3

import pytest

from app.demo_data import DEDUPE_GROUPS, DEDUPE_MEMBERS, RESOURCES


def reload_storage(monkeypatch, db_path):
    monkeypatch.setenv("RESOURCE_OS_DB_PATH", str(db_path))
    import app.storage as storage_module

    return importlib.reload(storage_module)


def seeded_storage(monkeypatch, tmp_path):
    storage = reload_storage(monkeypatch, tmp_path / "catalog.sqlite3")
    storage.init_storage([])
    storage.seed_resource_catalog(RESOURCES, DEDUPE_GROUPS, DEDUPE_MEMBERS)
    return storage


def test_resource_catalog_seed_is_durable_after_storage_reload(monkeypatch, tmp_path):
    db_path = tmp_path / "catalog.sqlite3"
    storage = reload_storage(monkeypatch, db_path)
    storage.init_storage([])
    storage.seed_resource_catalog(RESOURCES, DEDUPE_GROUPS, DEDUPE_MEMBERS)

    reloaded = reload_storage(monkeypatch, db_path)

    assert {item.resource_id for item in reloaded.list_resources()} >= {"res_os_001", "res_ds_009"}
    assert reloaded.get_resource_by_id("missing") is None
    detail = reloaded.get_dedupe_group_detail("dup_ds_001")
    assert detail is not None
    assert {member.resource_id for member in detail.members} >= {"res_ds_009", "res_ds_010"}
    assert detail.review_status == "pending"
    assert detail.selected_keeper_id is None
    assert {item.group_id for item in reloaded.list_dedupe_group_details()} >= {"dup_os_001", "dup_ds_001"}


def test_keeper_resolution_is_append_only_and_changes_catalog_state_only(monkeypatch, tmp_path):
    db_path = tmp_path / "catalog.sqlite3"
    storage = seeded_storage(monkeypatch, tmp_path)
    before = {
        resource_id: storage.get_resource_by_id(resource_id)
        for resource_id in ("res_ds_009", "res_ds_010")
    }
    initial_detail = storage.get_dedupe_group_detail("dup_ds_001")

    resolved = storage.resolve_dedupe_keeper("dup_ds_001", "res_ds_009")

    assert resolved.review_status == "resolved"
    assert resolved.selected_keeper_id == "res_ds_009"
    assert storage.get_resource_by_id("res_ds_009").dedupe.action == "keep"
    assert storage.get_resource_by_id("res_ds_010").dedupe.action == "duplicate"
    for resource_id, resource_before in before.items():
        resource_after = storage.get_resource_by_id(resource_id)
        assert resource_after.model_dump(exclude={"dedupe"}) == resource_before.model_dump(exclude={"dedupe"})
        assert resource_after.dedupe.group_id == resource_before.dedupe.group_id
        assert resource_after.dedupe.similarity == resource_before.dedupe.similarity

    storage.seed_resource_catalog(RESOURCES, DEDUPE_GROUPS, DEDUPE_MEMBERS)
    reseeded_detail = storage.get_dedupe_group_detail("dup_ds_001")
    assert reseeded_detail.members == initial_detail.members
    with sqlite3.connect(db_path) as connection:
        assert connection.execute("SELECT COUNT(*) FROM dedupe_reviews").fetchone()[0] == 1
        assert connection.execute("SELECT COUNT(*) FROM dedupe_members").fetchone()[0] == len(DEDUPE_MEMBERS)
    with pytest.raises(storage.DedupeResolutionConflict):
        storage.resolve_dedupe_keeper("dup_ds_001", "res_ds_009")


def test_keeper_resolution_uses_narrow_exceptions_for_invalid_groups_and_members(monkeypatch, tmp_path):
    storage = seeded_storage(monkeypatch, tmp_path)

    with pytest.raises(storage.DedupeGroupNotFound):
        storage.resolve_dedupe_keeper("missing", "res_ds_009")
    with pytest.raises(storage.DedupeKeeperNotMember):
        storage.resolve_dedupe_keeper("dup_ds_001", "res_os_001")


def test_dedupe_reviews_enforce_one_decision_per_group_at_the_database_layer(monkeypatch, tmp_path):
    db_path = tmp_path / "catalog.sqlite3"
    storage = seeded_storage(monkeypatch, tmp_path)
    storage.resolve_dedupe_keeper("dup_ds_001", "res_ds_009")

    with sqlite3.connect(db_path) as connection:
        connection.execute("PRAGMA foreign_keys=ON")
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute(
                """
                INSERT INTO dedupe_reviews
                  (review_id, group_id, keeper_resource_id, payload_json, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (
                    "dedupe_review_direct_001",
                    "dup_ds_001",
                    "res_ds_010",
                    "{}",
                    "2026-07-10T00:00:00+00:00",
                ),
            )
    with pytest.raises(storage.DedupeResolutionConflict):
        storage.resolve_dedupe_keeper("dup_ds_001", "res_ds_010")


def test_legacy_duplicate_reviews_survive_migration_but_block_new_decisions(monkeypatch, tmp_path):
    db_path = tmp_path / "catalog.sqlite3"
    storage = seeded_storage(monkeypatch, tmp_path)

    with sqlite3.connect(db_path) as connection:
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("DROP TRIGGER IF EXISTS dedupe_reviews_one_per_group")
        connection.execute("DROP INDEX IF EXISTS dedupe_reviews_group_id_unique")
        connection.executemany(
            """
            INSERT INTO dedupe_reviews
              (review_id, group_id, keeper_resource_id, payload_json, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            [
                (
                    "dedupe_review_legacy_001",
                    "dup_ds_001",
                    "res_ds_009",
                    '{"review_id":"dedupe_review_legacy_001","group_id":"dup_ds_001","keeper_resource_id":"res_ds_009","decision":"keeper_selected","actor":"user","created_at":"2026-07-10T00:00:00+00:00"}',
                    "2026-07-10T00:00:00+00:00",
                ),
                (
                    "dedupe_review_legacy_002",
                    "dup_ds_001",
                    "res_ds_010",
                    '{"review_id":"dedupe_review_legacy_002","group_id":"dup_ds_001","keeper_resource_id":"res_ds_010","decision":"keeper_selected","actor":"user","created_at":"2026-07-10T00:01:00+00:00"}',
                    "2026-07-10T00:01:00+00:00",
                ),
            ],
        )

    storage.init_storage([])

    with sqlite3.connect(db_path) as connection:
        connection.execute("PRAGMA foreign_keys=ON")
        assert connection.execute("SELECT COUNT(*) FROM dedupe_reviews").fetchone()[0] == 2
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute(
                """
                INSERT INTO dedupe_reviews
                  (review_id, group_id, keeper_resource_id, payload_json, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (
                    "dedupe_review_direct_legacy_003",
                    "dup_ds_001",
                    "res_ds_009",
                    "{}",
                    "2026-07-10T00:02:00+00:00",
                ),
            )
    with pytest.raises(storage.DedupeResolutionConflict):
        storage.resolve_dedupe_keeper("dup_ds_001", "res_ds_009")


def test_reset_removes_catalog_in_foreign_key_order_and_reseeds_only_complete_p1_seeds(monkeypatch, tmp_path):
    storage = seeded_storage(monkeypatch, tmp_path)
    storage.resolve_dedupe_keeper("dup_ds_001", "res_ds_009")

    reset = storage.reset_local_state(
        [],
        resources=RESOURCES,
        dedupe_groups=DEDUPE_GROUPS,
        dedupe_members=DEDUPE_MEMBERS,
    )

    assert reset["dedupe_reviews"] == 1
    assert reset["dedupe_members"] == len(DEDUPE_MEMBERS)
    assert reset["dedupe_groups"] == len(DEDUPE_GROUPS)
    assert reset["resources"] == len(RESOURCES)
    assert reset["seed_resources"] == len(RESOURCES)
    assert reset["seed_dedupe_groups"] == len(DEDUPE_GROUPS)
    assert reset["seed_dedupe_members"] == len(DEDUPE_MEMBERS)
    assert storage.get_dedupe_group_detail("dup_ds_001").review_status == "pending"

    storage.reset_local_state([])

    assert storage.list_resources() == []
    assert storage.get_dedupe_group_detail("dup_ds_001") is None

    storage.reset_local_state(
        [],
        resources=RESOURCES,
        dedupe_groups=DEDUPE_GROUPS,
        dedupe_members=DEDUPE_MEMBERS,
    )
