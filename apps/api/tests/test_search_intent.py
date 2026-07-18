from __future__ import annotations

import pytest

from app.services.search_intent import parse_search_intent


def test_parses_quoted_wechat_account_and_keyword_without_broadcasting_platforms():
    intent = parse_search_intent('去微信公众号“牛南山”搜索“王道教材”')

    assert intent.mode == "account_content_search"
    assert intent.platforms == ["wechat"]
    assert intent.account_or_source == "牛南山"
    assert intent.keywords == ["王道教材"]
    assert intent.resource_types == ["web"]
    assert intent.include_local is True
    assert intent.access_expectation == "manual_relay_allowed"
    assert intent.parse_confidence >= 90
    assert intent.needs_user_review is False


def test_parses_unquoted_wechat_account_and_keyword_around_search_verb():
    intent = parse_search_intent("去公众号 牛南山 搜索 王道教材")

    assert intent.platforms == ["wechat"]
    assert intent.account_or_source == "牛南山"
    assert intent.keywords == ["王道教材"]
    assert intent.needs_user_review is False


def test_distinguishes_wechat_account_lookup_from_account_content_search():
    lookup = parse_search_intent("打开微信公众号搜索牛南山")
    content = parse_search_intent("去微信公众号牛南山搜索王道教材")

    assert lookup.mode == "account_lookup"
    assert lookup.platforms == ["wechat"]
    assert lookup.account_or_source == "牛南山"
    assert lookup.keywords == ["牛南山"]
    assert lookup.include_local is False
    assert content.mode == "account_content_search"
    assert content.account_or_source == "牛南山"
    assert content.keywords == ["王道教材"]


def test_parses_netdisk_aliases_as_manual_relay_platforms():
    baidu = parse_search_intent("百度网盘 王道教材")
    quark = parse_search_intent("夸克 王道教材")

    assert baidu.platforms == ["baidu_netdisk"]
    assert quark.platforms == ["quark_netdisk"]
    assert baidu.keywords == quark.keywords == ["王道教材"]
    assert baidu.access_expectation == quark.access_expectation == "manual_relay_allowed"


def test_plain_keyword_is_broad_and_keeps_the_query_intact():
    intent = parse_search_intent("  王道教材  ")

    assert intent.mode == "broad"
    assert intent.platforms == []
    assert intent.keywords == ["王道教材"]
    assert intent.resource_types == ["any"]


@pytest.mark.parametrize(
    ("query", "platform", "resource_type", "access_expectation"),
    [
        ("GitHub 408 知识图谱", "github", "repo", "public_only"),
        ("B站 王道 408 操作系统", "bilibili", "video", "manual_relay_allowed"),
        ("arXiv operating system scheduling", "arxiv", "pdf", "public_only"),
    ],
)
def test_platform_aliases_infer_resource_type_and_access_boundary(
    query: str,
    platform: str,
    resource_type: str,
    access_expectation: str,
):
    intent = parse_search_intent(query)

    assert intent.platforms == [platform]
    assert intent.resource_types == [resource_type]
    assert intent.access_expectation == access_expectation


def test_include_local_is_explicitly_controllable():
    intent = parse_search_intent("王道教材", include_local=False)

    assert intent.include_local is False


def test_keeps_a_repeated_platform_name_when_it_is_part_of_the_keyword():
    intent = parse_search_intent("GitHub GitHub Actions")

    assert intent.platforms == ["github"]
    assert intent.keywords == ["GitHub Actions"]


@pytest.mark.parametrize(
    ("query", "keyword"),
    [
        ("B站 在线课程", "在线课程"),
        ("公众号 内容运营", "内容运营"),
        ("知乎 上海高校资料", "上海高校资料"),
    ],
)
def test_does_not_strip_instruction_characters_from_keyword_words(query: str, keyword: str):
    assert parse_search_intent(query).keywords == [keyword]


@pytest.mark.parametrize(
    "query",
    [
        "微信公众号 token=do-not-store",
        "百度网盘 pwd:1234 王道教材",
        "B站 captcha=abcd 课程",
        "GitHub cookie=session-value repo",
        "百度网盘 王道教材 提取码:1234",
        "微信公众号 王道教材 验证码=5678",
        "知乎文章 密码 secret-value",
    ],
)
def test_rejects_credential_like_search_input(query: str):
    with pytest.raises(ValueError, match="sensitive search input"):
        parse_search_intent(query)


def test_rejects_blank_search_input():
    with pytest.raises(ValueError, match="must not be blank"):
        parse_search_intent("   ")
