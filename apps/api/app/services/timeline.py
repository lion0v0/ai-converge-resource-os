from __future__ import annotations

import base64
import json
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import TypeVar

from .errors import ServiceBlocked


TimelineItem = TypeVar("TimelineItem")


@dataclass(frozen=True)
class TimelinePage:
    items: list[TimelineItem]
    next_cursor: str | None


class TimelineService:
    """Provides stable bounded pagination without exposing database offsets."""

    def page(
        self,
        items: list[TimelineItem],
        *,
        timestamp_for: Callable[[TimelineItem], datetime],
        identifier_for: Callable[[TimelineItem], str],
        limit: int,
        cursor: str | None,
    ) -> TimelinePage:
        after = _decode_cursor(cursor) if cursor else None
        ordered = sorted(
            items,
            key=lambda item: (timestamp_for(item).isoformat(), identifier_for(item)),
            reverse=True,
        )
        if after:
            ordered = [
                item
                for item in ordered
                if (timestamp_for(item).isoformat(), identifier_for(item)) < after
            ]
        window = ordered[: limit + 1]
        page_items = window[:limit]
        next_cursor = None
        if len(window) > limit and page_items:
            last = page_items[-1]
            next_cursor = _encode_cursor(timestamp_for(last), identifier_for(last))
        return TimelinePage(items=page_items, next_cursor=next_cursor)


def _encode_cursor(timestamp: datetime, identifier: str) -> str:
    payload = json.dumps(
        {"v": 1, "t": timestamp.isoformat(), "i": identifier},
        separators=(",", ":"),
    ).encode("utf-8")
    return base64.urlsafe_b64encode(payload).decode("ascii").rstrip("=")


def _decode_cursor(cursor: str) -> tuple[str, str]:
    try:
        padding = "=" * (-len(cursor) % 4)
        payload = json.loads(base64.urlsafe_b64decode(f"{cursor}{padding}").decode("utf-8"))
        if payload.get("v") != 1 or not isinstance(payload.get("t"), str) or not isinstance(payload.get("i"), str):
            raise ValueError("invalid shape")
        datetime.fromisoformat(payload["t"])
    except (ValueError, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ServiceBlocked("INVALID_TIMELINE_CURSOR", "timeline cursor is invalid") from error
    return payload["t"], payload["i"]
