from __future__ import annotations

import builtins
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

import pytest

from app.schemas import DedupeInfo, ProvenanceNode, Resource, SearchIntent


NOW = datetime(2026, 7, 15, 12, 0, tzinfo=timezone.utc)


def _resource(
    resource_id: str,
    *,
    title: str = "Unrelated title",
    source_name: str = "Catalog source",
    metadata: dict[str, Any] | None = None,
    resource_type: str = "note",
    local_path: str | None = None,
) -> Resource:
    return Resource(
        resource_id=resource_id,
        title=title,
        resource_type=resource_type,
        local_path=local_path or f"E:/catalog/{resource_id}.txt",
        sha256="a" * 64,
        source_url=f"https://example.com/resources/{resource_id}",
        source_name=source_name,
        authorization_note="Public test fixture.",
        audit_ref=f"audit_{resource_id}",
        provenance=[
            ProvenanceNode(
                label="test fixture",
                detail=f"Fixture for {resource_id}",
                timestamp=NOW,
            )
        ],
        dedupe=DedupeInfo(group_id=None, similarity=0.0, action="keep"),
        metadata=metadata or {},
        acquired_at=NOW,
    )


def _intent(*keywords: str) -> SearchIntent:
    return SearchIntent(mode="broad", keywords=list(keywords), parse_confidence=100)


def _search() -> Callable[..., list[Any]]:
    from app.services.local_search import search_local_resources

    return search_local_resources


def test_normalizes_case_and_whitespace_and_orders_unique_match_fields():
    resource = _resource(
        "res_normalized",
        title="Deep\n   Learning Handbook",
        source_name="DEEP\tLEARNING Press",
        metadata={
            "topic": "deep  learning",
            "alternate_topic": "DEEP LEARNING systems",
        },
    )

    matches = _search()([resource], _intent("  deep   LEARNING  "))

    assert [match.resource_id for match in matches] == ["res_normalized"]
    assert matches[0].match_fields == ["title", "source", "metadata"]


@pytest.mark.parametrize(
    ("keyword", "metadata_value"),
    [
        ("alpha", "ALPHA"),
        ("42", 42),
        ("3.5", 3.5),
        ("true", True),
    ],
)
def test_searches_supported_scalar_metadata_values(keyword: str, metadata_value: Any):
    resource = _resource("res_scalar", metadata={"value": metadata_value})

    matches = _search()([resource], _intent(keyword))

    assert [match.resource_id for match in matches] == ["res_scalar"]
    assert matches[0].match_fields == ["metadata"]


def test_does_not_search_metadata_keys_or_values_inside_containers():
    resource = _resource(
        "res_containers",
        metadata={
            "needle": "unrelated value",
            "list_value": ["needle"],
            "tuple_value": ("needle",),
            "dict_value": {"nested": "needle"},
        },
    )

    assert _search()([resource], _intent("needle")) == []


def test_ranks_title_before_source_before_metadata_and_keeps_input_order():
    resources = [
        _resource("metadata_a", metadata={"topic": "needle"}),
        _resource("source_a", source_name="Needle archive"),
        _resource("title_a", title="Needle handbook"),
        _resource("title_b", title="Another needle guide"),
        _resource("source_b", source_name="Needle library"),
        _resource("metadata_b", metadata={"topic": "Another needle value"}),
    ]

    matches = _search()(resources, _intent("needle"))

    assert [(match.resource_id, match.match_fields) for match in matches] == [
        ("title_a", ["title"]),
        ("title_b", ["title"]),
        ("source_a", ["source"]),
        ("source_b", ["source"]),
        ("metadata_a", ["metadata"]),
        ("metadata_b", ["metadata"]),
    ]


def test_results_respect_custom_limit_and_hard_cap_of_ten():
    resources = [
        _resource(f"res_{index:02}", title=f"Needle result {index}")
        for index in range(12)
    ]

    search = _search()
    assert [match.resource_id for match in search(resources, _intent("needle"), limit=3)] == [
        "res_00",
        "res_01",
        "res_02",
    ]
    assert [match.resource_id for match in search(resources, _intent("needle"))] == [
        f"res_{index:02}" for index in range(10)
    ]
    assert len(search(resources, _intent("needle"), limit=100)) == 10


@pytest.mark.parametrize("limit", [0, -1])
def test_rejects_non_positive_limits(limit: int):
    with pytest.raises(ValueError, match="limit must be positive"):
        _search()([], _intent("needle"), limit=limit)


def test_does_not_search_excluded_fields_or_read_resource_files(monkeypatch, tmp_path):
    resource = _resource(
        "needle_resource",
        resource_type="needle",
        local_path=str(tmp_path / "needle.txt"),
    )
    search = _search()

    def fail_file_read(*_args: Any, **_kwargs: Any) -> None:
        raise AssertionError("local search must not read files")

    monkeypatch.setattr(builtins, "open", fail_file_read)
    monkeypatch.setattr(Path, "open", fail_file_read)
    monkeypatch.setattr(Path, "read_text", fail_file_read)
    monkeypatch.setattr(Path, "read_bytes", fail_file_read)

    assert search([resource], _intent("needle")) == []
