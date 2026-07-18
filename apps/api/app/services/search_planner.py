from __future__ import annotations

import re
from collections.abc import Sequence
from datetime import datetime
from urllib.parse import urlencode

from ..schemas import (
    SearchConnectorDescriptor,
    SearchIntent,
    SearchPlan,
    SearchPlanStep,
    SearchPlatform,
)


SITE_QUERIES: dict[SearchPlatform, tuple[str, str, str]] = {
    "gitee": ("gitee_web_index", "Gitee", "site:gitee.com"),
    "bilibili": ("bilibili_web_index", "B站", "site:bilibili.com/video"),
    "wechat": ("wechat_web_index", "微信公众号", "site:mp.weixin.qq.com"),
    "zhihu": ("zhihu_web_index", "知乎", "site:zhihu.com"),
    "csdn": ("csdn_web_index", "CSDN", "site:blog.csdn.net"),
    "baidu_netdisk": ("baidu_netdisk_web_index", "百度网盘", "site:pan.baidu.com"),
    "quark_netdisk": ("quark_netdisk_web_index", "夸克网盘", "site:pan.quark.cn"),
}
DISPLAY_NAMES: dict[SearchPlatform, str] = {
    "web": "通用网页",
    "github": "GitHub",
    "gitee": "Gitee",
    "arxiv": "arXiv",
    "bilibili": "B站",
    "wechat": "微信公众号",
    "zhihu": "知乎",
    "csdn": "CSDN",
    "baidu_netdisk": "百度网盘",
    "quark_netdisk": "夸克网盘",
    "local": "本地资源库",
}
MANUAL_RELAY_PLATFORMS: set[SearchPlatform] = {
    "gitee",
    "bilibili",
    "wechat",
    "zhihu",
    "csdn",
    "baidu_netdisk",
    "quark_netdisk",
}
ACADEMIC_TERMS = {
    "academic",
    "arxiv",
    "paper",
    "research",
    "论文",
    "学术",
    "研究",
}
REPOSITORY_TERMS = {
    "code",
    "git",
    "github",
    "gitee",
    "repo",
    "repository",
    "代码",
    "源码",
    "仓库",
    "项目",
}


def build_search_plan(
    intent: SearchIntent,
    *,
    configured_adapter_ids: Sequence[str],
    plan_id: str,
    created_at: datetime,
    task_id: str | None = None,
) -> SearchPlan:
    configured = set(configured_adapter_ids)
    steps: list[SearchPlanStep] = []

    if intent.mode == "known_path":
        raise ValueError("known path tasks do not use search plans")
    if intent.mode in {
        "platform_specific",
        "account_lookup",
        "account_content_search",
    } and len(intent.platforms) != 1:
        raise ValueError("platform-scoped intent requires exactly one platform")

    if intent.include_local or intent.mode == "local_only":
        steps.append(_local_step(intent, plan_id))

    if intent.mode != "local_only":
        if intent.platforms:
            for platform in dict.fromkeys(intent.platforms):
                if platform == "local":
                    if not any(step.source_id == "local_catalog" for step in steps):
                        steps.append(_local_step(intent, plan_id))
                    continue
                steps.extend(_platform_steps(intent, platform, configured, plan_id))
        else:
            steps.extend(_broad_steps(intent, configured, plan_id))

    steps = _deduplicate_steps(steps)
    warnings: list[str] = []
    if any(
        step.connector_kind == "web_index" and step.availability == "unconfigured"
        for step in steps
    ):
        warnings.append("网页索引未配置")
    if intent.needs_user_review:
        warnings.append("搜索意图需要确认")

    return SearchPlan(
        plan_id=plan_id,
        task_id=task_id,
        intent=intent,
        steps=steps,
        created_at=created_at,
        warnings=warnings,
        requires_user_review=intent.needs_user_review,
    )


def describe_search_connectors(
    configured_adapter_ids: Sequence[str],
) -> list[SearchConnectorDescriptor]:
    configured = set(configured_adapter_ids)
    web_availability = "ready" if "searxng_public" in configured else "unconfigured"
    return [
        SearchConnectorDescriptor(
            source_id="searxng_public",
            display_name="通用网页",
            target_platform="web",
            connector_kind="web_index",
            availability=web_availability,
            boundary="只发现公开网页元数据；登录或受限内容不自动获取。",
        ),
        SearchConnectorDescriptor(
            source_id="github_public",
            display_name="GitHub",
            target_platform="github",
            connector_kind="public_api",
            availability="ready" if "github_public" in configured else "unconfigured",
            boundary="只搜索公开仓库元数据，不访问私有仓库。",
        ),
        SearchConnectorDescriptor(
            source_id="gitee_web_index",
            display_name="Gitee",
            target_platform="gitee",
            connector_kind="web_index",
            availability=web_availability,
            boundary="通过公开网页索引发现仓库线索；受限页面转人工接力。",
        ),
        SearchConnectorDescriptor(
            source_id="arxiv_public",
            display_name="arXiv",
            target_platform="arxiv",
            connector_kind="public_api",
            availability="ready" if "arxiv_public" in configured else "unconfigured",
            boundary="只使用公开论文元数据和公开 PDF。",
        ),
        *_web_connector_descriptors(web_availability),
        SearchConnectorDescriptor(
            source_id="local_catalog",
            display_name="本地资源库",
            target_platform="local",
            connector_kind="local_index",
            availability="ready",
            boundary="只检索已归档资源的本地元数据。",
        ),
    ]


def _web_connector_descriptors(web_availability: str) -> list[SearchConnectorDescriptor]:
    boundaries = {
        "bilibili": "公开索引发现视频线索；登录或受限内容走人工接力。",
        "wechat": "公开索引发现文章线索；公众号内搜索走人工接力。",
        "zhihu": "公开索引发现文章线索；登录或受限内容走人工接力。",
        "csdn": "公开索引发现文章线索；登录或付费内容走人工接力。",
        "baidu_netdisk": "只发现公开分享线索；保存和获取走人工接力。",
        "quark_netdisk": "只发现公开分享线索；保存和获取走人工接力。",
    }
    return [
        SearchConnectorDescriptor(
            source_id=SITE_QUERIES[platform][0],
            display_name=DISPLAY_NAMES[platform],
            target_platform=platform,
            connector_kind="web_index",
            availability=web_availability,
            boundary=boundaries[platform],
        )
        for platform in (
            "bilibili",
            "wechat",
            "zhihu",
            "csdn",
            "baidu_netdisk",
            "quark_netdisk",
        )
    ]


def _local_step(intent: SearchIntent, plan_id: str) -> SearchPlanStep:
    return SearchPlanStep(
        step_id=_step_id(plan_id, "local_catalog"),
        source_id="local_catalog",
        display_name="本地资源库",
        target_platform="local",
        connector_kind="local_index",
        execution_mode="automatic",
        query_summary=_plain_query(intent),
        reason="检查本地已归档资源，结果与公网候选分开显示。",
        availability="ready",
        route_status="planned",
        next_action="查看本地已有资源",
    )


def _platform_steps(
    intent: SearchIntent,
    platform: SearchPlatform,
    configured: set[str],
    plan_id: str,
) -> list[SearchPlanStep]:
    if platform == "github":
        return [_api_step(intent, platform, "github_public", configured, plan_id)]
    if platform == "arxiv":
        return [_api_step(intent, platform, "arxiv_public", configured, plan_id)]
    if platform == "web":
        return _general_web_steps(intent, configured, plan_id)
    if platform in SITE_QUERIES:
        return _site_index_steps(intent, platform, configured, plan_id)
    raise ValueError(f"unsupported search platform: {platform}")


def _api_step(
    intent: SearchIntent,
    platform: SearchPlatform,
    source_id: str,
    configured: set[str],
    plan_id: str,
) -> SearchPlanStep:
    available = source_id in configured
    return SearchPlanStep(
        step_id=_step_id(plan_id, source_id),
        source_id=source_id,
        display_name=DISPLAY_NAMES[platform],
        target_platform=platform,
        connector_kind="public_api",
        execution_mode="automatic",
        query_summary=_plain_query(intent),
        reason=f"使用 {DISPLAY_NAMES[platform]} 公开接口搜索元数据。",
        fallback="接口不可用时调整来源或转人工查找。",
        availability="ready" if available else "unconfigured",
        route_status="planned" if available else "unconfigured",
        next_action="等待公开接口返回" if available else "检查来源配置",
    )


def _site_index_steps(
    intent: SearchIntent,
    platform: SearchPlatform,
    configured: set[str],
    plan_id: str,
) -> list[SearchPlanStep]:
    source_id, display_name, site_prefix = SITE_QUERIES[platform]
    site_query = _site_query(site_prefix, intent)
    available = "searxng_public" in configured
    is_netdisk = platform in {"baidu_netdisk", "quark_netdisk"}
    web_step = SearchPlanStep(
        step_id=_step_id(plan_id, source_id),
        source_id=source_id,
        display_name=f"{display_name}公开索引",
        target_platform=platform,
        connector_kind="web_index",
        execution_mode="automatic",
        query_summary=site_query,
        reason=(
            "只发现公开分享线索，候选仍需授权审查和人工获取。"
            if is_netdisk
            else f"通过公开网页索引发现 {display_name} 候选。"
        ),
        fallback=f"转到 {display_name} 公开搜索人工接力。",
        availability="ready" if available else "unconfigured",
        route_status="planned" if available else "unconfigured",
        next_action="等待网页索引返回" if available else "进入人工接力",
    )
    relay_id = f"{platform}_manual_relay"
    relay_step = SearchPlanStep(
        step_id=_step_id(plan_id, relay_id),
        source_id=relay_id,
        display_name=f"{display_name}人工接力",
        target_platform=platform,
        connector_kind="manual_relay",
        execution_mode="manual",
        activation="on_empty_or_unavailable",
        query_summary=_plain_query(intent),
        reason="自动公开索引不可用或无结果时，由用户在外部完成平台搜索。",
        availability="ready",
        route_status="planned",
        next_action=f"打开 {display_name} 公开搜索",
        action_url=_manual_search_url(platform, intent, site_query),
    )
    return [web_step, relay_step]


def _general_web_steps(
    intent: SearchIntent,
    configured: set[str],
    plan_id: str,
) -> list[SearchPlanStep]:
    available = "searxng_public" in configured
    web_step = SearchPlanStep(
        step_id=_step_id(plan_id, "searxng_public"),
        source_id="searxng_public",
        display_name="通用网页",
        target_platform="web",
        connector_kind="web_index",
        execution_mode="automatic",
        query_summary=_plain_query(intent),
        reason="搜索公开网页、PDF 和来源线索。",
        fallback="网页索引不可用时转到公开搜索人工接力。",
        availability="ready" if available else "unconfigured",
        route_status="planned" if available else "unconfigured",
        next_action="等待网页索引返回" if available else "进入人工接力",
    )
    if available:
        return [web_step]
    relay_step = SearchPlanStep(
        step_id=_step_id(plan_id, "web_manual_relay"),
        source_id="web_manual_relay",
        display_name="网页搜索人工接力",
        target_platform="web",
        connector_kind="manual_relay",
        execution_mode="manual",
        activation="on_empty_or_unavailable",
        query_summary=_plain_query(intent),
        reason="网页索引未配置时由用户在公开搜索页继续。",
        availability="ready",
        route_status="planned",
        next_action="打开公开网页搜索",
        action_url=_baidu_search_url(_plain_query(intent)),
    )
    return [web_step, relay_step]


def _broad_steps(
    intent: SearchIntent,
    configured: set[str],
    plan_id: str,
) -> list[SearchPlanStep]:
    if _is_repository_search(intent):
        steps = [
            _api_step(intent, "github", "github_public", configured, plan_id),
            *_site_index_steps(intent, "gitee", configured, plan_id),
        ]
    elif _is_video_search(intent):
        steps = _site_index_steps(intent, "bilibili", configured, plan_id)
    else:
        steps = _general_web_steps(intent, configured, plan_id)
        if _is_academic_search(intent):
            steps.append(_api_step(intent, "arxiv", "arxiv_public", configured, plan_id))
    if "rss_public" in configured:
        steps.append(_rss_step(intent, plan_id))
    return steps


def _rss_step(intent: SearchIntent, plan_id: str) -> SearchPlanStep:
    return SearchPlanStep(
        step_id=_step_id(plan_id, "rss_public"),
        source_id="rss_public",
        display_name="RSS",
        target_platform="web",
        connector_kind="public_api",
        execution_mode="automatic",
        query_summary=_plain_query(intent),
        reason="在本机配置的公开 RSS 源中匹配资源线索。",
        availability="ready",
        route_status="planned",
        next_action="等待 RSS 源返回",
    )


def _is_repository_search(intent: SearchIntent) -> bool:
    if "repo" in intent.resource_types:
        return True
    folded = _plain_query(intent).casefold()
    return _contains_any_term(folded, REPOSITORY_TERMS)


def _is_video_search(intent: SearchIntent) -> bool:
    return "video" in intent.resource_types


def _is_academic_search(intent: SearchIntent) -> bool:
    folded = _plain_query(intent).casefold()
    return _contains_any_term(folded, ACADEMIC_TERMS)


def _contains_any_term(value: str, terms: set[str]) -> bool:
    for term in terms:
        if term.isascii():
            if re.search(rf"(?<![a-z0-9]){re.escape(term)}(?![a-z0-9])", value):
                return True
        elif term in value:
            return True
    return False


def _site_query(site_prefix: str, intent: SearchIntent) -> str:
    quoted_terms = " ".join(f'"{term}"' for term in _terms(intent))
    return _bounded_text(f"{site_prefix} {quoted_terms}")


def _plain_query(intent: SearchIntent) -> str:
    return _bounded_text(" ".join(_terms(intent)))


def _terms(intent: SearchIntent) -> list[str]:
    values = [intent.account_or_source, *intent.keywords]
    normalized = [
        " ".join((value or "").replace('"', " ").split()).strip()
        for value in values
    ]
    return list(dict.fromkeys(value for value in normalized if value))


def _manual_search_url(
    platform: SearchPlatform,
    intent: SearchIntent,
    site_query: str,
) -> str:
    query = _plain_query(intent)
    if platform == "bilibili":
        return f"https://search.bilibili.com/all?{urlencode({'keyword': query})}"
    if platform == "wechat":
        return f"https://weixin.sogou.com/weixin?{urlencode({'type': 2, 'query': query})}"
    if platform == "zhihu":
        return f"https://www.zhihu.com/search?{urlencode({'q': query})}"
    if platform == "csdn":
        return f"https://so.csdn.net/so/search?{urlencode({'q': query})}"
    return _baidu_search_url(site_query)


def _baidu_search_url(query: str) -> str:
    return f"https://www.baidu.com/s?{urlencode({'wd': query})}"


def _bounded_text(value: str, limit: int = 240) -> str:
    normalized = " ".join(value.split()).strip()
    return normalized[:limit]


def _step_id(plan_id: str, source_id: str) -> str:
    return f"{plan_id}_{source_id}"


def _deduplicate_steps(steps: list[SearchPlanStep]) -> list[SearchPlanStep]:
    unique: list[SearchPlanStep] = []
    seen: set[str] = set()
    for step in steps:
        if step.source_id in seen:
            continue
        seen.add(step.source_id)
        unique.append(step)
    return unique
