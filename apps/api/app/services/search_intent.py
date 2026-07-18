from __future__ import annotations

import re

from ..schemas import SENSITIVE_SEARCH_VALUE, SearchIntent, SearchPlatform


PLATFORM_ALIASES: tuple[tuple[str, SearchPlatform], ...] = (
    ("微信公众号", "wechat"),
    ("微信文章", "wechat"),
    ("公众号", "wechat"),
    ("哔哩哔哩", "bilibili"),
    ("bilibili", "bilibili"),
    ("B站", "bilibili"),
    ("百度网盘", "baidu_netdisk"),
    ("百度云", "baidu_netdisk"),
    ("夸克网盘", "quark_netdisk"),
    ("夸克", "quark_netdisk"),
    ("GitHub", "github"),
    ("Gitee", "gitee"),
    ("arXiv", "arxiv"),
    ("知乎", "zhihu"),
    ("CSDN", "csdn"),
)
MANUAL_PLATFORMS: set[SearchPlatform] = {
    "wechat",
    "bilibili",
    "zhihu",
    "csdn",
    "baidu_netdisk",
    "quark_netdisk",
}
RESOURCE_TYPE_BY_PLATFORM = {
    "github": "repo",
    "gitee": "repo",
    "arxiv": "pdf",
    "bilibili": "video",
    "wechat": "web",
    "zhihu": "web",
    "csdn": "web",
    "baidu_netdisk": "any",
    "quark_netdisk": "any",
}
QUOTED_TEXT = re.compile(r"[“\"‘]([^”\"’]+)[”\"’]")
SEARCH_VERB = re.compile(r"(?:搜索|查找|搜|找)")
LEADING_FILLER = re.compile(
    r"^(?:去|到|在|从|请|帮我|我要|想要|上的|上|里的|里|中|内|关于)(?:\s+|$)"
)
SURROUNDING_PUNCTUATION = " \t\r\n，,。；;：:、-—_()（）[]【】{}<>《》‘’“”\"'"


def parse_search_intent(query: str, *, include_local: bool = True) -> SearchIntent:
    normalized = " ".join(query.split()).strip()
    if not normalized:
        raise ValueError("search query must not be blank")
    if SENSITIVE_SEARCH_VALUE.search(normalized):
        raise ValueError("sensitive search input is not allowed")

    matched = _match_platform(normalized)
    if matched is None:
        return SearchIntent(
            mode="broad",
            keywords=[normalized],
            resource_types=["any"],
            include_local=include_local,
            parse_confidence=90,
            needs_user_review=False,
        )

    platform, alias_end = matched
    account, keyword = _platform_parts(normalized, alias_end)
    needs_user_review = not bool(keyword)
    if not keyword:
        keyword = normalized

    mode = "platform_specific"
    if platform == "wechat" and account:
        mode = "account_content_search"
    elif platform == "wechat" and _is_wechat_account_lookup(normalized):
        mode = "account_lookup"
        account = keyword
        include_local = False

    return SearchIntent(
        mode=mode,
        platforms=[platform],
        account_or_source=account,
        keywords=[keyword],
        resource_types=[RESOURCE_TYPE_BY_PLATFORM.get(platform, "any")],
        include_local=include_local,
        access_expectation=(
            "manual_relay_allowed" if platform in MANUAL_PLATFORMS else "public_only"
        ),
        parse_confidence=96 if account and not needs_user_review else 90 if not needs_user_review else 55,
        needs_user_review=needs_user_review,
    )


def _is_wechat_account_lookup(query: str) -> bool:
    compact = re.sub(r"\s+", "", query)
    return any(
        marker in compact
        for marker in (
            "打开微信公众号搜索",
            "打开公众号搜索",
            "搜索微信公众号",
            "搜索公众号",
            "查找微信公众号",
            "查找公众号",
        )
    )


def _match_platform(query: str) -> tuple[SearchPlatform, int] | None:
    folded = query.casefold()
    matches: list[tuple[int, int, str, SearchPlatform]] = []
    for alias, platform in PLATFORM_ALIASES:
        position = folded.find(alias.casefold())
        if position >= 0:
            matches.append((position, -len(alias), alias, platform))
    if not matches:
        return None
    position, _, alias, platform = min(matches)
    return platform, position + len(alias)


def _platform_parts(query: str, alias_end: int) -> tuple[str | None, str]:
    tail = _clean_fragment(query[alias_end:])
    verb = SEARCH_VERB.search(tail)
    quoted = [value.strip() for value in QUOTED_TEXT.findall(query) if value.strip()]

    if verb is not None:
        before_verb = _clean_fragment(tail[: verb.start()])
        after_verb = _clean_fragment(tail[verb.end() :])
        if len(quoted) >= 2:
            return quoted[0], quoted[-1]
        if len(quoted) == 1:
            quoted_value = quoted[0]
            if quoted_value in before_verb:
                return quoted_value, _without_quotes(after_verb)
            return _without_quotes(before_verb) or None, quoted_value
        return before_verb or None, after_verb

    if len(quoted) >= 2:
        return quoted[0], quoted[-1]
    if len(quoted) == 1:
        return None, quoted[0]
    return None, _strip_platform_instruction(tail)


def _strip_platform_instruction(value: str) -> str:
    normalized = value
    previous = None
    while normalized != previous:
        previous = normalized
        normalized = LEADING_FILLER.sub("", normalized).strip(SURROUNDING_PUNCTUATION)
    return _without_quotes(normalized)


def _clean_fragment(value: str) -> str:
    normalized = value.strip(SURROUNDING_PUNCTUATION)
    previous = None
    while normalized != previous:
        previous = normalized
        normalized = LEADING_FILLER.sub("", normalized).strip(SURROUNDING_PUNCTUATION)
    return _without_quotes(normalized)


def _without_quotes(value: str) -> str:
    return value.strip(SURROUNDING_PUNCTUATION)
