from __future__ import annotations

from datetime import datetime, timezone
from urllib.parse import parse_qs, urlsplit

import pytest

from app.schemas import SearchIntent
from app.services.search_intent import parse_search_intent
from app.services.search_planner import build_search_plan, describe_search_connectors


NOW = datetime(2026, 7, 15, 12, 0, tzinfo=timezone.utc)


def build_plan(query: str, configured: list[str]):
    return build_search_plan(
        parse_search_intent(query),
        configured_adapter_ids=configured,
        plan_id="plan_test",
        created_at=NOW,
        task_id="task_test",
    )


def test_wechat_plan_never_broadcasts_to_github_or_arxiv():
    plan = build_plan(
        '去微信公众号“牛南山”搜索“王道教材”',
        ["github_public", "arxiv_public", "searxng_public"],
    )

    assert [step.source_id for step in plan.steps] == [
        "local_catalog",
        "wechat_web_index",
        "wechat_manual_relay",
    ]
    web_step = plan.steps[1]
    assert web_step.query_summary == 'site:mp.weixin.qq.com "牛南山" "王道教材"'
    assert web_step.availability == "ready"
    assert web_step.route_status == "planned"
    assert web_step.connector_kind == "web_index"
    assert plan.task_id == "task_test"


def test_unconfigured_wechat_index_is_not_reported_as_empty():
    plan = build_plan(
        '去微信公众号“牛南山”搜索“王道教材”',
        ["github_public", "arxiv_public"],
    )

    web_step, relay_step = plan.steps[1:]
    assert web_step.route_status == "unconfigured"
    assert web_step.availability == "unconfigured"
    assert web_step.candidate_count == 0
    assert relay_step.execution_mode == "manual"
    assert relay_step.activation == "on_empty_or_unavailable"
    assert relay_step.route_status == "planned"
    assert relay_step.action_url is not None
    assert "网页索引未配置" in plan.warnings


def test_manual_search_url_percent_encodes_user_terms():
    plan = build_plan(
        '去微信公众号“牛 南山”搜索“王道 教材&讲义”',
        ["searxng_public"],
    )

    action_url = plan.steps[-1].action_url
    parsed = urlsplit(action_url or "")
    query = parse_qs(parsed.query)
    assert parsed.hostname == "weixin.sogou.com"
    assert query["query"] == ["牛 南山 王道 教材&讲义"]
    assert " " not in (action_url or "")


@pytest.mark.parametrize(
    ("query", "web_id", "platform", "expected_host"),
    [
        ("百度网盘 王道教材", "baidu_netdisk_web_index", "baidu_netdisk", "www.baidu.com"),
        ("夸克网盘 王道教材", "quark_netdisk_web_index", "quark_netdisk", "www.baidu.com"),
    ],
)
def test_netdisk_plans_are_public_leads_with_manual_acquisition_boundary(
    query: str,
    web_id: str,
    platform: str,
    expected_host: str,
):
    plan = build_plan(query, ["searxng_public"])

    web_step = next(step for step in plan.steps if step.source_id == web_id)
    relay_step = next(step for step in plan.steps if step.source_id.endswith("manual_relay"))
    assert web_step.target_platform == platform
    assert "公开分享线索" in web_step.reason
    assert relay_step.connector_kind == "manual_relay"
    assert "提取码" not in relay_step.model_dump_json()
    assert urlsplit(relay_step.action_url or "").hostname == expected_host


def test_explicit_structured_platforms_route_only_selected_sources():
    intent = SearchIntent(
        mode="broad",
        platforms=["github", "bilibili"],
        keywords=["408 知识图谱"],
        resource_types=["any"],
        include_local=False,
        access_expectation="manual_relay_allowed",
        parse_confidence=100,
    )

    plan = build_search_plan(
        intent,
        configured_adapter_ids=["github_public", "arxiv_public", "searxng_public"],
        plan_id="plan_selected",
        created_at=NOW,
    )

    source_ids = [step.source_id for step in plan.steps]
    assert source_ids == ["github_public", "bilibili_web_index", "bilibili_manual_relay"]
    assert "arxiv_public" not in source_ids
    assert "searxng_public" not in source_ids


def test_broad_resource_search_uses_local_and_web_without_code_or_arxiv_sources():
    plan = build_plan(
        "王道教材",
        ["github_public", "arxiv_public", "searxng_public"],
    )

    source_ids = [step.source_id for step in plan.steps]
    assert source_ids == ["local_catalog", "searxng_public"]
    assert "github_public" not in source_ids
    assert "arxiv_public" not in source_ids


def test_broad_academic_search_adds_arxiv_but_not_video_or_netdisk_sources():
    intent = SearchIntent(
        mode="broad",
        keywords=["operating systems research paper"],
        resource_types=["pdf"],
        include_local=True,
        parse_confidence=100,
    )
    plan = build_search_plan(
        intent,
        configured_adapter_ids=["github_public", "arxiv_public", "searxng_public"],
        plan_id="plan_academic",
        created_at=NOW,
    )

    source_ids = [step.source_id for step in plan.steps]
    assert source_ids == ["local_catalog", "searxng_public", "arxiv_public"]
    assert all("bilibili" not in source_id for source_id in source_ids)
    assert all("netdisk" not in source_id for source_id in source_ids)


def test_repository_term_matching_does_not_treat_digital_as_git():
    intent = SearchIntent(
        mode="broad",
        keywords=["digital logic textbook"],
        resource_types=["book"],
        include_local=True,
        parse_confidence=100,
    )
    plan = build_search_plan(
        intent,
        configured_adapter_ids=["github_public", "searxng_public"],
        plan_id="plan_digital",
        created_at=NOW,
    )

    assert [step.source_id for step in plan.steps] == ["local_catalog", "searxng_public"]


def test_broad_search_preserves_configured_rss_adapter():
    plan = build_plan(
        "王道教材",
        ["github_public", "arxiv_public", "searxng_public", "rss_public"],
    )

    assert [step.source_id for step in plan.steps] == [
        "local_catalog",
        "searxng_public",
        "rss_public",
    ]


def test_local_only_plan_has_one_ready_local_step_even_if_include_local_was_false():
    intent = SearchIntent(
        mode="local_only",
        platforms=["local"],
        keywords=["王道教材"],
        include_local=False,
        parse_confidence=100,
    )

    plan = build_search_plan(
        intent,
        configured_adapter_ids=[],
        plan_id="plan_local",
        created_at=NOW,
    )

    assert [step.source_id for step in plan.steps] == ["local_catalog"]
    assert plan.steps[0].availability == "ready"


def test_connector_matrix_exposes_real_availability_and_boundaries():
    connectors = describe_search_connectors(["github_public", "arxiv_public"])
    by_platform = {item.target_platform: item for item in connectors}

    assert set(by_platform) == {
        "web",
        "github",
        "gitee",
        "arxiv",
        "bilibili",
        "wechat",
        "zhihu",
        "csdn",
        "baidu_netdisk",
        "quark_netdisk",
        "local",
    }
    assert by_platform["github"].availability == "ready"
    assert by_platform["wechat"].availability == "unconfigured"
    assert by_platform["local"].availability == "ready"
    assert "人工接力" in by_platform["baidu_netdisk"].boundary


def test_configured_web_index_marks_site_sources_ready():
    connectors = describe_search_connectors(
        ["github_public", "arxiv_public", "searxng_public"]
    )
    by_platform = {item.target_platform: item for item in connectors}

    assert by_platform["web"].availability == "ready"
    assert by_platform["wechat"].availability == "ready"
    assert by_platform["quark_netdisk"].availability == "ready"


def test_platform_specific_intent_requires_exactly_one_platform():
    intent = SearchIntent(
        mode="platform_specific",
        keywords=["王道教材"],
        parse_confidence=50,
        needs_user_review=True,
    )

    with pytest.raises(ValueError, match="exactly one platform"):
        build_search_plan(
            intent,
            configured_adapter_ids=[],
            plan_id="plan_invalid",
            created_at=NOW,
        )
