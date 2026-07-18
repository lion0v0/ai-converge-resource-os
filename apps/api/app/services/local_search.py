from __future__ import annotations

from collections.abc import Sequence
from typing import Literal

from ..schemas import LocalSearchMatch, Resource, SearchIntent


MAX_LOCAL_SEARCH_RESULTS = 10
MatchField = Literal["title", "source", "metadata"]


def search_local_resources(
    resources: Sequence[Resource],
    intent: SearchIntent,
    *,
    limit: int = MAX_LOCAL_SEARCH_RESULTS,
) -> list[LocalSearchMatch]:
    if limit <= 0:
        raise ValueError("limit must be positive")

    result_limit = min(limit, MAX_LOCAL_SEARCH_RESULTS)
    keywords = tuple(
        dict.fromkeys(
            normalized
            for keyword in intent.keywords
            if (normalized := _normalize(keyword))
        )
    )
    if not keywords:
        return []

    ranked_matches: list[list[LocalSearchMatch]] = [[], [], []]
    for resource in resources:
        match_fields = _match_fields(resource, keywords)
        if not match_fields:
            continue

        rank = _rank(match_fields[0])
        if len(ranked_matches[rank]) < result_limit:
            ranked_matches[rank].append(
                LocalSearchMatch(
                    resource_id=resource.resource_id,
                    title=resource.title,
                    source_name=resource.source_name,
                    resource_type=resource.resource_type,
                    match_fields=match_fields,
                )
            )
        if len(ranked_matches[0]) == result_limit:
            break

    ordered = [match for matches in ranked_matches for match in matches]
    return ordered[:result_limit]


def _match_fields(resource: Resource, keywords: tuple[str, ...]) -> list[MatchField]:
    fields: list[MatchField] = []
    if _matches(resource.title, keywords):
        fields.append("title")
    if _matches(resource.source_name, keywords):
        fields.append("source")
    if any(
        _matches(value, keywords)
        for value in resource.metadata.values()
        if isinstance(value, (str, int, float, bool))
    ):
        fields.append("metadata")
    return fields


def _matches(value: str | int | float | bool, keywords: tuple[str, ...]) -> bool:
    normalized = _normalize(value)
    return any(keyword in normalized for keyword in keywords)


def _normalize(value: str | int | float | bool) -> str:
    return " ".join(str(value).split()).casefold()


def _rank(field: MatchField) -> int:
    return {"title": 0, "source": 1, "metadata": 2}[field]
