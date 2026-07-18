from __future__ import annotations

import asyncio
import ipaddress
import os
import re
import xml.etree.ElementTree as element_tree
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime, timezone
from hashlib import sha256
from typing import Literal
from urllib.parse import parse_qsl, urlsplit, urlunsplit

import httpx

from .schemas import (
    DiscoveryAdapterOutcome,
    LocalSearchMatch,
    Resource,
    SENSITIVE_SEARCH_VALUE,
    SearchPlan,
    SearchPlanStep,
    SearchPlatform,
)
from .services.local_search import search_local_resources


DISCOVERY_USER_AGENT = "AI-Resource-OS/0.1 public-discovery"
MAX_DISCOVERY_RESPONSE_BYTES = 2 * 1024 * 1024
ATOM = "{http://www.w3.org/2005/Atom}"
PLATFORM_RESULT_DOMAINS: dict[SearchPlatform, tuple[str, ...]] = {
    "gitee": ("gitee.com", "www.gitee.com"),
    "bilibili": ("bilibili.com", "www.bilibili.com", "m.bilibili.com"),
    "wechat": ("mp.weixin.qq.com",),
    "zhihu": ("zhihu.com", "www.zhihu.com", "zhuanlan.zhihu.com"),
    "csdn": ("csdn.net", "www.csdn.net", "blog.csdn.net"),
    "baidu_netdisk": ("pan.baidu.com",),
    "quark_netdisk": ("pan.quark.cn",),
}
RESTRICTED_CONTENT_PLATFORMS: set[SearchPlatform] = {
    "bilibili",
    "wechat",
    "zhihu",
    "csdn",
}
NETDISK_PLATFORMS: set[SearchPlatform] = {"baidu_netdisk", "quark_netdisk"}
URL_PARAMETER_CAMEL_BOUNDARY = re.compile(r"(?<=[a-z0-9])(?=[A-Z])")
URL_PARAMETER_SPLIT = re.compile(r"[^a-z0-9\u4e00-\u9fff]+")
FORBIDDEN_URL_PARAMETER_TOKENS = {
    "password",
    "passwd",
    "pwd",
    "token",
    "cookie",
    "session",
    "secret",
    "credential",
    "credentials",
    "csrf",
    "jwt",
    "otp",
    "2fa",
    "captcha",
    "authorization",
    "bearer",
    "key",
    "密码",
    "提取码",
    "验证码",
}
FORBIDDEN_NORMALIZED_URL_PARAMETER_KEYS = {
    "accesstoken",
    "refreshtoken",
    "apikey",
    "extractioncode",
    "extractcode",
}


@dataclass(frozen=True)
class DiscoveryCandidate:
    adapter_id: str
    native_id: str
    title: str
    source_name: str
    source_url: str
    resource_type: Literal["pdf", "web", "video", "repo", "note", "book"]
    trust_score: int
    acquisition_method: Literal["direct", "manual_relay", "metadata_only"]
    updated_at: datetime
    snippet: str | None = None
    provider_attribution: str | None = None
    target_platform: SearchPlatform | None = None
    result_origin: Literal["public_api", "web_index"] = "public_api"
    account_evidence: str | None = None
    route_reason: str | None = None
    manual_relay_kind: Literal["platform_search", "restricted_content", "netdisk_share"] | None = None


@dataclass(frozen=True)
class DiscoveryResult:
    candidates: list[DiscoveryCandidate] = field(default_factory=list)
    failures: list[str] = field(default_factory=list)
    adapter_outcomes: list[DiscoveryAdapterOutcome] = field(default_factory=list)


@dataclass(frozen=True)
class PlannedDiscoveryResult:
    candidates: list[DiscoveryCandidate] = field(default_factory=list)
    local_matches: list[LocalSearchMatch] = field(default_factory=list)
    step_outcomes: list[SearchPlanStep] = field(default_factory=list)
    failures: list[str] = field(default_factory=list)


async def discover_public_candidates(
    query: str,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
    environment: Mapping[str, str] | None = None,
    clock: Callable[[], datetime] | None = None,
) -> DiscoveryResult:
    """Query bounded, keyless public metadata adapters without session forwarding."""
    query = query.strip()
    if not query:
        return DiscoveryResult(failures=["query is empty"])
    environment = os.environ if environment is None else environment
    clock = clock or (lambda: datetime.now(timezone.utc))

    async with httpx.AsyncClient(
        headers={"User-Agent": DISCOVERY_USER_AGENT, "Accept": "application/json, application/atom+xml, application/xml"},
        follow_redirects=False,
        timeout=httpx.Timeout(15.0, read=20.0),
        transport=transport,
        trust_env=False,
    ) as client:
        rss_feeds = _configured_rss_feeds(environment)
        jobs = [
            ("github_public", _discover_github(client, query)),
            ("arxiv_public", _discover_arxiv(client, query)),
        ]
        if rss_feeds:
            jobs.append(("rss_public", _discover_rss_feeds(client, rss_feeds, query)))
        searxng_url = environment.get("RESOURCE_OS_SEARXNG_URL", "").strip()
        if searxng_url:
            jobs.append(("searxng_public", _discover_searxng(client, searxng_url, query)))
        completed = await asyncio.gather(
            *(
                _run_adapter(adapter_id, job, query=query, clock=clock)
                for adapter_id, job in jobs
            )
        )

    candidates: list[DiscoveryCandidate] = []
    failures: list[str] = []
    outcomes: list[DiscoveryAdapterOutcome] = []
    for adapter_candidates, outcome, failure in completed:
        candidates.extend(adapter_candidates)
        outcomes.append(outcome)
        if failure:
            failures.append(failure)
    return DiscoveryResult(candidates=candidates, failures=failures, adapter_outcomes=outcomes)


async def execute_search_plan(
    plan: SearchPlan,
    *,
    resources: Sequence[Resource],
    transport: httpx.AsyncBaseTransport | None = None,
    environment: Mapping[str, str] | None = None,
    clock: Callable[[], datetime] | None = None,
    step_observer: Callable[[SearchPlanStep, str, datetime], Awaitable[None] | None] | None = None,
) -> PlannedDiscoveryResult:
    """Execute only the bounded connectors present in a validated search plan."""
    environment = os.environ if environment is None else environment
    clock = clock or (lambda: datetime.now(timezone.utc))
    local_step = next((step for step in plan.steps if step.source_id == "local_catalog"), None)
    if local_step is not None:
        await _notify_step_observer(
            step_observer,
            local_step.model_copy(update={"route_status": "running"}),
            "running",
            clock(),
        )
    local_matches = search_local_resources(resources, plan.intent) if local_step is not None else []

    ready_steps = [
        step
        for step in plan.steps
        if step.execution_mode == "automatic"
        and step.source_id != "local_catalog"
        and step.availability == "ready"
    ]
    completed: dict[str, tuple[list[DiscoveryCandidate], SearchPlanStep, str | None]] = {}
    if ready_steps:
        async with httpx.AsyncClient(
            headers={
                "User-Agent": DISCOVERY_USER_AGENT,
                "Accept": "application/json, application/atom+xml, application/xml",
            },
            follow_redirects=False,
            timeout=httpx.Timeout(15.0, read=20.0),
            transport=transport,
            trust_env=False,
        ) as client:
            async def run_observed(step: SearchPlanStep):
                await _notify_step_observer(
                    step_observer,
                    step.model_copy(update={"route_status": "running"}),
                    "running",
                    clock(),
                )
                execution = await _run_planned_step(
                    client,
                    step,
                    plan,
                    environment=environment,
                )
                await _notify_step_observer(step_observer, execution[1], "terminal", clock())
                return execution

            executions = await asyncio.gather(
                *(
                    run_observed(step)
                    for step in ready_steps
                )
            )
        completed = {step.step_id: execution for step, execution in zip(ready_steps, executions, strict=True)}

    candidates: list[DiscoveryCandidate] = []
    failures: list[str] = []
    automatic_outcomes: dict[str, SearchPlanStep] = {}
    for step in plan.steps:
        if step.execution_mode != "automatic":
            continue
        if step.source_id == "local_catalog":
            outcome = step.model_copy(
                update={
                    "route_status": "found" if local_matches else "empty",
                    "candidate_count": len(local_matches),
                    "next_action": "查看本地已有资源" if local_matches else "继续公网来源",
                }
            )
        elif step.step_id in completed:
            step_candidates, outcome, failure = completed[step.step_id]
            candidates.extend(step_candidates)
            if failure:
                failures.append(failure)
        else:
            outcome = _unavailable_planned_outcome(step)
        automatic_outcomes[step.step_id] = outcome
        if step.source_id == "local_catalog" or step.step_id not in completed:
            await _notify_step_observer(step_observer, outcome, "terminal", clock())

    step_outcomes: list[SearchPlanStep] = []
    for step in plan.steps:
        if step.execution_mode == "automatic":
            step_outcomes.append(automatic_outcomes[step.step_id])
            continue
        outcome = _manual_planned_outcome(step, plan.steps, automatic_outcomes)
        step_outcomes.append(outcome)
        await _notify_step_observer(step_observer, outcome, "terminal", clock())

    return PlannedDiscoveryResult(
        candidates=candidates,
        local_matches=local_matches,
        step_outcomes=step_outcomes,
        failures=failures,
    )


async def _notify_step_observer(
    observer: Callable[[SearchPlanStep, str, datetime], Awaitable[None] | None] | None,
    step: SearchPlanStep,
    phase: str,
    timestamp: datetime,
) -> None:
    if observer is None:
        return
    result = observer(step, phase, timestamp)
    if result is not None:
        await result


async def _run_planned_step(
    client: httpx.AsyncClient,
    step: SearchPlanStep,
    plan: SearchPlan,
    *,
    environment: Mapping[str, str],
) -> tuple[list[DiscoveryCandidate], SearchPlanStep, str | None]:
    try:
        raw_candidates = await _execute_planned_source(client, step, environment)
    except httpx.HTTPStatusError as error:
        if error.response.status_code in {401, 403, 429}:
            outcome = step.model_copy(
                update={
                    "availability": "blocked",
                    "route_status": "platform_blocked",
                    "candidate_count": 0,
                    "safe_error_code": "PLATFORM_ACCESS_LIMITED",
                    "safe_error_summary": "来源拒绝访问或触发频率限制。",
                    "next_action": step.fallback or "进入人工接力",
                }
            )
            return [], outcome, f"{step.source_id}: platform access limited"
        return _failed_planned_step(step)
    except Exception:
        return _failed_planned_step(step)

    candidates = [
        _attribute_planned_candidate(candidate, step, plan)
        for candidate in raw_candidates
    ]
    outcome = step.model_copy(
        update={
            "route_status": "found" if candidates else "empty",
            "candidate_count": len(candidates),
            "safe_error_code": None,
            "safe_error_summary": None,
            "next_action": "审查候选" if candidates else (step.fallback or "调整关键词后重试"),
        }
    )
    return candidates, outcome, None


async def _execute_planned_source(
    client: httpx.AsyncClient,
    step: SearchPlanStep,
    environment: Mapping[str, str],
) -> list[DiscoveryCandidate]:
    if step.source_id == "github_public":
        return await _discover_github(client, step.query_summary)
    if step.source_id == "arxiv_public":
        return await _discover_arxiv(client, step.query_summary)
    if step.source_id == "rss_public":
        return await _discover_rss_feeds(
            client,
            _configured_rss_feeds(environment),
            step.query_summary,
        )
    if step.source_id == "searxng_public" or step.source_id.endswith("_web_index"):
        configured_url = environment.get("RESOURCE_OS_SEARXNG_URL", "").strip()
        if not configured_url:
            raise ValueError("SearXNG is not configured")
        return await _discover_searxng(
            client,
            configured_url,
            step.query_summary,
            output_adapter_id=step.source_id,
            target_platform=step.target_platform,
        )
    raise ValueError("unsupported planned source")


def _attribute_planned_candidate(
    candidate: DiscoveryCandidate,
    step: SearchPlanStep,
    plan: SearchPlan,
) -> DiscoveryCandidate:
    acquisition_method = candidate.acquisition_method
    manual_relay_kind: Literal["platform_search", "restricted_content", "netdisk_share"] | None = None
    if step.target_platform in NETDISK_PLATFORMS:
        acquisition_method = "manual_relay"
        manual_relay_kind = "netdisk_share"
    elif step.target_platform in RESTRICTED_CONTENT_PLATFORMS:
        acquisition_method = "manual_relay"
        manual_relay_kind = "restricted_content"
    elif step.target_platform == "gitee":
        acquisition_method = "metadata_only"

    account_evidence = (
        f"检索约束：{plan.intent.account_or_source}（未核验）"
        if plan.intent.account_or_source
        else None
    )
    return replace(
        candidate,
        adapter_id=step.source_id,
        target_platform=step.target_platform,
        result_origin="web_index" if step.connector_kind == "web_index" else "public_api",
        account_evidence=account_evidence,
        route_reason=step.reason,
        acquisition_method=acquisition_method,
        manual_relay_kind=manual_relay_kind,
    )


def _failed_planned_step(
    step: SearchPlanStep,
) -> tuple[list[DiscoveryCandidate], SearchPlanStep, str]:
    outcome = step.model_copy(
        update={
            "availability": "degraded",
            "route_status": "failed",
            "candidate_count": 0,
            "safe_error_code": "CONNECTOR_FAILED",
            "safe_error_summary": "来源暂时不可用。",
            "next_action": step.fallback or "稍后重试",
        }
    )
    return [], outcome, f"{step.source_id}: unavailable"


def _unavailable_planned_outcome(step: SearchPlanStep) -> SearchPlanStep:
    if step.availability == "unconfigured":
        return step.model_copy(
            update={
                "route_status": "unconfigured",
                "candidate_count": 0,
                "safe_error_code": "CONNECTOR_UNCONFIGURED",
                "safe_error_summary": "来源未配置。",
            }
        )
    if step.availability == "blocked":
        return step.model_copy(
            update={
                "route_status": "platform_blocked",
                "candidate_count": 0,
                "safe_error_code": "PLATFORM_ACCESS_LIMITED",
                "safe_error_summary": "来源当前不可访问。",
            }
        )
    return step.model_copy(
        update={
            "route_status": "failed",
            "candidate_count": 0,
            "safe_error_code": "CONNECTOR_UNAVAILABLE",
            "safe_error_summary": "来源当前不可执行。",
        }
    )


def _manual_planned_outcome(
    step: SearchPlanStep,
    plan_steps: Sequence[SearchPlanStep],
    automatic_outcomes: Mapping[str, SearchPlanStep],
) -> SearchPlanStep:
    related = [
        automatic_outcomes[candidate.step_id]
        for candidate in plan_steps
        if candidate.execution_mode == "automatic"
        and candidate.target_platform == step.target_platform
        and candidate.step_id in automatic_outcomes
    ]
    fallback_statuses = {"empty", "unconfigured", "platform_blocked", "failed"}
    required = step.activation == "immediate" or not related or any(
        outcome.route_status in fallback_statuses for outcome in related
    )
    return step.model_copy(
        update={
            "route_status": "manual_required" if required else "skipped",
            "candidate_count": 0,
            "next_action": step.next_action if required else None,
        }
    )


async def _run_adapter(
    adapter_id: str,
    job: Awaitable[list[DiscoveryCandidate]],
    *,
    query: str,
    clock: Callable[[], datetime],
) -> tuple[list[DiscoveryCandidate], DiscoveryAdapterOutcome, str | None]:
    started_at = clock()
    try:
        candidates = await job
    except Exception:
        finished_at = clock()
        return (
            [],
            DiscoveryAdapterOutcome(
                adapter_id=adapter_id,
                display_name=_adapter_display_name(adapter_id),
                status="failed",
                candidate_count=0,
                started_at=started_at,
                finished_at=finished_at,
                query=query,
                error_summary="Adapter unavailable.",
            ),
            f"{adapter_id}: unavailable",
        )
    finished_at = clock()
    return (
        candidates,
        DiscoveryAdapterOutcome(
            adapter_id=adapter_id,
            display_name=_adapter_display_name(adapter_id),
            status="succeeded" if candidates else "empty",
            candidate_count=len(candidates),
            started_at=started_at,
            finished_at=finished_at,
            query=query,
        ),
        None,
    )


async def _discover_github(client: httpx.AsyncClient, query: str) -> list[DiscoveryCandidate]:
    response = await client.get(
        "https://api.github.com/search/repositories",
        params={"q": f"{query} in:name,description,readme", "per_page": 5},
    )
    payload = _json_payload(response)
    results: list[DiscoveryCandidate] = []
    for item in payload.get("items", []):
        native_id = str(item.get("id", "")).strip()
        source_url = str(item.get("html_url", "")).strip()
        title = str(item.get("full_name") or item.get("name") or "").strip()
        if not native_id or not source_url or not title:
            continue
        results.append(
            DiscoveryCandidate(
                adapter_id="github_public",
                native_id=native_id,
                title=title,
                source_name="GitHub",
                source_url=source_url,
                resource_type="repo",
                trust_score=min(95, 65 + min(int(item.get("stargazers_count") or 0), 300) // 10),
                acquisition_method="metadata_only",
                updated_at=_parse_timestamp(item.get("updated_at")),
                snippet=_compact_text(item.get("description")),
                provider_attribution="GitHub Search",
            )
        )
    return results


async def _discover_arxiv(client: httpx.AsyncClient, query: str) -> list[DiscoveryCandidate]:
    response = await client.get(
        "https://export.arxiv.org/api/query",
        params={"search_query": f'all:"{query}"', "start": 0, "max_results": 5, "sortBy": "relevance"},
    )
    content = _response_content(response)
    root = element_tree.fromstring(content)
    results: list[DiscoveryCandidate] = []
    for entry in root.findall(f"{ATOM}entry"):
        raw_id = (entry.findtext(f"{ATOM}id") or "").strip()
        native_id = raw_id.rsplit("/", 1)[-1]
        title = " ".join((entry.findtext(f"{ATOM}title") or "").split())
        if not native_id or not title:
            continue
        author = entry.findtext(f"{ATOM}author/{ATOM}name") or "arXiv"
        results.append(
            DiscoveryCandidate(
                adapter_id="arxiv_public",
                native_id=native_id,
                title=title,
                source_name=f"arXiv ({author.strip()})",
                source_url=f"https://export.arxiv.org/pdf/{native_id}",
                resource_type="pdf",
                trust_score=88,
                acquisition_method="direct",
                updated_at=_parse_timestamp(entry.findtext(f"{ATOM}updated")),
                snippet=_compact_text(entry.findtext(f"{ATOM}summary")),
                provider_attribution="arXiv API",
            )
        )
    return results


async def _discover_rss(client: httpx.AsyncClient, feed_url: str, query: str) -> list[DiscoveryCandidate]:
    response = await client.get(feed_url)
    content = _response_content(response)
    root = element_tree.fromstring(content)
    terms = {term.casefold() for term in query.split() if term}
    results: list[DiscoveryCandidate] = []
    for item in [*root.findall(".//item"), *root.findall(f".//{ATOM}entry")]:
        title = " ".join((item.findtext("title") or item.findtext(f"{ATOM}title") or "").split())
        link_node = item.find("link")
        if link_node is None:
            link_node = item.find(f"{ATOM}link")
        source_url = (link_node.get("href") if link_node is not None else None) or (link_node.text if link_node is not None else "")
        if (
            not title
            or not _is_safe_public_result_url(source_url)
            or (terms and not terms.intersection(title.casefold().split()))
        ):
            continue
        native_id = (item.findtext("guid") or item.findtext(f"{ATOM}id") or source_url).strip()
        results.append(
            DiscoveryCandidate(
                adapter_id="rss_public",
                native_id=sha256(native_id.encode()).hexdigest()[:20],
                title=title,
                source_name="Configured public RSS",
                source_url=source_url.strip(),
                resource_type="web",
                trust_score=60,
                acquisition_method="metadata_only",
                updated_at=datetime.now(timezone.utc),
                snippet=_compact_text(item.findtext("description") or item.findtext(f"{ATOM}summary")),
                provider_attribution="Configured RSS",
            )
        )
    return results[:5]


async def _discover_rss_feeds(
    client: httpx.AsyncClient,
    feed_urls: list[str],
    query: str,
) -> list[DiscoveryCandidate]:
    completed = await asyncio.gather(
        *(_discover_rss(client, feed_url, query) for feed_url in feed_urls),
        return_exceptions=True,
    )
    candidates = [candidate for result in completed if isinstance(result, list) for candidate in result]
    if not candidates:
        access_error = next(
            (
                result
                for result in completed
                if isinstance(result, httpx.HTTPStatusError)
                and result.response.status_code in {401, 403, 429}
            ),
            None,
        )
        if access_error is not None:
            raise access_error
        if completed and all(isinstance(result, Exception) for result in completed):
            raise ValueError("configured RSS feeds are unavailable")
    return candidates[:5]


async def _discover_searxng(
    client: httpx.AsyncClient,
    configured_url: str,
    query: str,
    *,
    output_adapter_id: str = "searxng_public",
    target_platform: SearchPlatform | None = None,
) -> list[DiscoveryCandidate]:
    endpoint = _searxng_search_endpoint(configured_url)
    response = await client.get(
        endpoint,
        params={"q": query, "format": "json", "safesearch": 1, "language": "all"},
        headers={"Accept": "application/json"},
    )
    payload = _json_payload(response)
    raw_results = payload.get("results")
    if not isinstance(raw_results, list):
        raise ValueError("invalid SearXNG response")

    candidates: list[DiscoveryCandidate] = []
    for item in raw_results[:10]:
        if not isinstance(item, dict):
            continue
        source_url = str(item.get("url") or "").strip()
        title = _redact_sensitive_result_text(_compact_text(item.get("title"), limit=240))
        if (
            not title
            or not _is_safe_public_result_url(source_url)
            or not _is_allowed_platform_result_url(source_url, target_platform)
        ):
            continue
        engine = _compact_text(item.get("engine"), limit=80)
        candidates.append(
            DiscoveryCandidate(
                adapter_id=output_adapter_id,
                native_id=sha256(source_url.encode("utf-8")).hexdigest()[:20],
                title=title,
                source_name=urlsplit(source_url).hostname or "Public web",
                source_url=source_url,
                resource_type=_resource_type_for_result(source_url),
                trust_score=68,
                acquisition_method="metadata_only",
                updated_at=_parse_timestamp(item.get("publishedDate")),
                snippet=_redact_sensitive_result_text(_compact_text(item.get("content"))),
                provider_attribution=f"SearXNG / {engine}" if engine else "SearXNG",
                target_platform=target_platform,
                result_origin="web_index",
            )
        )
    return candidates[:5]


def configured_public_adapter_ids(environment: Mapping[str, str] | None = None) -> list[str]:
    environment = os.environ if environment is None else environment
    adapter_ids = ["github_public", "arxiv_public"]
    if _configured_rss_feeds(environment):
        adapter_ids.append("rss_public")
    if environment.get("RESOURCE_OS_SEARXNG_URL", "").strip():
        adapter_ids.append("searxng_public")
    return adapter_ids


def _configured_rss_feeds(environment: Mapping[str, str] | None = None) -> list[str]:
    environment = os.environ if environment is None else environment
    raw = environment.get("RESOURCE_OS_PUBLIC_RSS_FEEDS", "")
    return [item.strip() for item in raw.split(",") if _is_safe_public_result_url(item.strip())]


def _searxng_search_endpoint(configured_url: str) -> str:
    parsed = urlsplit(configured_url.strip())
    if (
        parsed.scheme not in {"http", "https"}
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("invalid SearXNG endpoint")
    path = parsed.path.rstrip("/")
    if not path.endswith("/search"):
        path = f"{path}/search" if path else "/search"
    return urlunsplit((parsed.scheme, parsed.netloc, path, "", ""))


def _is_safe_public_result_url(value: str) -> bool:
    parsed = urlsplit(value)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        return False
    if parsed.username is not None or parsed.password is not None:
        return False
    if parsed.hostname.casefold() == "localhost":
        return False
    try:
        address = ipaddress.ip_address(parsed.hostname)
    except ValueError:
        address = None
    if address is not None and not address.is_global:
        return False
    parameters = [
        *parse_qsl(parsed.query, keep_blank_values=True),
        *parse_qsl(parsed.fragment, keep_blank_values=True),
    ]
    return all(not _is_forbidden_url_parameter_key(key) for key, _ in parameters)


def _is_forbidden_url_parameter_key(value: str) -> bool:
    split_value = URL_PARAMETER_CAMEL_BOUNDARY.sub("_", value.strip())
    tokens = tuple(
        token
        for token in URL_PARAMETER_SPLIT.split(split_value.casefold())
        if token
    )
    normalized = "".join(tokens)
    return (
        normalized in FORBIDDEN_NORMALIZED_URL_PARAMETER_KEYS
        or any(token in FORBIDDEN_URL_PARAMETER_TOKENS for token in tokens)
    )


def _is_allowed_platform_result_url(
    value: str,
    target_platform: SearchPlatform | None,
) -> bool:
    if target_platform is None or target_platform not in PLATFORM_RESULT_DOMAINS:
        return True
    hostname = (urlsplit(value).hostname or "").casefold().rstrip(".")
    allowed_domains = PLATFORM_RESULT_DOMAINS[target_platform]
    return hostname in allowed_domains


def _resource_type_for_result(source_url: str) -> Literal["pdf", "web", "video", "repo", "note", "book"]:
    parsed = urlsplit(source_url)
    path = parsed.path.casefold()
    if path.endswith(".pdf"):
        return "pdf"
    if parsed.hostname and parsed.hostname.casefold() == "github.com":
        return "repo"
    if path.endswith((".mp4", ".webm")):
        return "video"
    return "web"


def _compact_text(value: object, *, limit: int = 500) -> str | None:
    if not isinstance(value, str):
        return None
    normalized = " ".join(value.split()).strip()
    return normalized[:limit] or None


def _redact_sensitive_result_text(value: str | None) -> str | None:
    if value is None:
        return None
    return SENSITIVE_SEARCH_VALUE.sub("[敏感信息已移除]", value)


def _adapter_display_name(adapter_id: str) -> str:
    return {
        "github_public": "GitHub",
        "arxiv_public": "arXiv",
        "rss_public": "RSS",
        "searxng_public": "Web search",
    }.get(adapter_id, adapter_id.replace("_", " ").title())


def _json_payload(response: httpx.Response) -> dict:
    content = _response_content(response)
    try:
        payload = response.json()
    except ValueError as error:
        raise ValueError("invalid public adapter response") from error
    if not isinstance(payload, dict):
        raise ValueError("invalid public adapter response")
    return payload


def _response_content(response: httpx.Response) -> bytes:
    response.raise_for_status()
    declared_size = response.headers.get("content-length")
    if declared_size and int(declared_size) > MAX_DISCOVERY_RESPONSE_BYTES:
        raise ValueError("public adapter response too large")
    content = response.content
    if len(content) > MAX_DISCOVERY_RESPONSE_BYTES:
        raise ValueError("public adapter response too large")
    return content


def _parse_timestamp(value: object) -> datetime:
    if isinstance(value, str) and value:
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            pass
    return datetime.now(timezone.utc)
