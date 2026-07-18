from __future__ import annotations

from datetime import datetime, timezone

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import app


client = TestClient(app)


def build_planned_search(query: str, configured: list[str], *, include_local: bool = True):
    from app.services.search_intent import parse_search_intent
    from app.services.search_planner import build_search_plan

    return build_search_plan(
        parse_search_intent(query, include_local=include_local),
        configured_adapter_ids=configured,
        plan_id="plan_execution_test",
        created_at=datetime(2026, 7, 15, 12, 0, tzinfo=timezone.utc),
        task_id="task_execution_test",
    )


@pytest.fixture(autouse=True)
def reset_state(monkeypatch):
    monkeypatch.delenv("RESOURCE_OS_SEARXNG_URL", raising=False)
    monkeypatch.delenv("RESOURCE_OS_PUBLIC_RSS_FEEDS", raising=False)
    assert client.post("/api/dev/reset-local-state", json={"confirm": "RESET_LOCAL_STATE"}).status_code == 200


@pytest.mark.anyio
async def test_public_discovery_uses_keyless_github_and_arxiv_adapters_without_credentials():
    from app.discovery import discover_public_candidates

    requests: list[httpx.Request] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.host == "api.github.com":
            return httpx.Response(
                200,
                json={
                    "items": [
                        {
                            "id": 42,
                            "name": "os-courseware",
                            "full_name": "example/os-courseware",
                            "html_url": "https://github.com/example/os-courseware",
                            "description": "Public operating systems courseware",
                            "stargazers_count": 120,
                            "updated_at": "2026-07-10T00:00:00Z",
                        }
                    ]
                },
            )
        if request.url.host == "export.arxiv.org":
            return httpx.Response(
                200,
                text="""<?xml version=\"1.0\"?><feed xmlns=\"http://www.w3.org/2005/Atom\"><entry><id>http://arxiv.org/abs/2607.00001v1</id><title>Public systems paper</title><summary>Open research notes</summary><updated>2026-07-10T00:00:00Z</updated><author><name>Researcher</name></author></entry></feed>""",
                headers={"content-type": "application/atom+xml"},
            )
        raise AssertionError(f"unexpected host {request.url.host}")

    result = await discover_public_candidates(
        "operating systems",
        transport=httpx.MockTransport(handler),
        environment={},
    )

    assert {candidate.adapter_id for candidate in result.candidates} == {"github_public", "arxiv_public"}
    assert {outcome.adapter_id for outcome in result.adapter_outcomes} == {"github_public", "arxiv_public"}
    github = next(candidate for candidate in result.candidates if candidate.adapter_id == "github_public")
    arxiv = next(candidate for candidate in result.candidates if candidate.adapter_id == "arxiv_public")
    github_request = next(request for request in requests if request.url.host == "api.github.com")
    assert github_request.url.params["q"] == "operating systems in:name,description,readme"
    assert "sort" not in github_request.url.params
    assert "order" not in github_request.url.params
    assert github.acquisition_method == "metadata_only"
    assert arxiv.source_url == "https://export.arxiv.org/pdf/2607.00001v1"
    assert arxiv.acquisition_method == "direct"
    assert all("cookie" not in request.headers and "authorization" not in request.headers for request in requests)


@pytest.mark.anyio
async def test_searxng_discovery_normalizes_public_metadata_when_explicitly_configured():
    from app.discovery import discover_public_candidates

    requests: list[httpx.Request] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.host == "api.github.com":
            return httpx.Response(200, json={"items": []})
        if request.url.host == "export.arxiv.org":
            return httpx.Response(200, text='<feed xmlns="http://www.w3.org/2005/Atom" />')
        if request.url.host == "search.example.test":
            return httpx.Response(
                200,
                json={
                    "results": [
                        {
                            "url": "https://example.edu/408/os-notes.pdf",
                            "title": "408 operating systems notes",
                            "content": "Public course notes with provenance.",
                            "engine": "bing",
                            "publishedDate": "2026-07-10T00:00:00Z",
                        }
                    ]
                },
            )
        raise AssertionError(f"unexpected host {request.url.host}")

    result = await discover_public_candidates(
        "408 operating systems",
        transport=httpx.MockTransport(handler),
        environment={"RESOURCE_OS_SEARXNG_URL": "https://search.example.test"},
    )

    candidate = next(item for item in result.candidates if item.adapter_id == "searxng_public")
    outcome = next(item for item in result.adapter_outcomes if item.adapter_id == "searxng_public")
    searx_request = next(request for request in requests if request.url.host == "search.example.test")
    assert candidate.source_url == "https://example.edu/408/os-notes.pdf"
    assert candidate.snippet == "Public course notes with provenance."
    assert candidate.provider_attribution == "SearXNG / bing"
    assert candidate.acquisition_method == "metadata_only"
    assert outcome.status == "succeeded"
    assert outcome.candidate_count == 1
    assert searx_request.url.path == "/search"
    assert searx_request.url.params["q"] == "408 operating systems"
    assert searx_request.url.params["format"] == "json"
    assert "authorization" not in searx_request.headers
    assert "cookie" not in searx_request.headers


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("mode", "expected_status"),
    [("empty", "empty"), ("timeout", "failed"), ("malformed", "failed")],
)
async def test_searxng_discovery_reports_empty_timeout_and_malformed_results_safely(mode, expected_status):
    from app.discovery import discover_public_candidates

    async def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "api.github.com":
            return httpx.Response(200, json={"items": []})
        if request.url.host == "export.arxiv.org":
            return httpx.Response(200, text='<feed xmlns="http://www.w3.org/2005/Atom" />')
        if request.url.host == "search.example.test":
            if mode == "timeout":
                raise httpx.ReadTimeout("upstream timeout", request=request)
            if mode == "malformed":
                return httpx.Response(200, json={"results": "not-a-list"})
            return httpx.Response(200, json={"results": []})
        raise AssertionError(f"unexpected host {request.url.host}")

    result = await discover_public_candidates(
        "operating systems",
        transport=httpx.MockTransport(handler),
        environment={"RESOURCE_OS_SEARXNG_URL": "https://search.example.test"},
    )

    outcome = next(item for item in result.adapter_outcomes if item.adapter_id == "searxng_public")
    assert outcome.status == expected_status
    assert outcome.error_summary in {None, "Adapter unavailable."}
    assert all("timeout" not in failure.lower() and "not-a-list" not in failure.lower() for failure in result.failures)


@pytest.mark.anyio
async def test_searxng_rejects_credential_bearing_configuration_without_sending_it():
    from app.discovery import discover_public_candidates

    requested_hosts: list[str | None] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        requested_hosts.append(request.url.host)
        if request.url.host == "api.github.com":
            return httpx.Response(200, json={"items": []})
        if request.url.host == "export.arxiv.org":
            return httpx.Response(200, text='<feed xmlns="http://www.w3.org/2005/Atom" />')
        raise AssertionError("credential-bearing SearXNG endpoint must not be requested")

    result = await discover_public_candidates(
        "operating systems",
        transport=httpx.MockTransport(handler),
        environment={"RESOURCE_OS_SEARXNG_URL": "https://user:password@search.example.test"},
    )

    outcome = next(item for item in result.adapter_outcomes if item.adapter_id == "searxng_public")
    assert outcome.status == "failed"
    assert outcome.error_summary == "Adapter unavailable."
    assert "search.example.test" not in requested_hosts
    serialized = repr(result).lower()
    assert "password@" not in serialized
    assert "user:password" not in serialized


@pytest.mark.anyio
async def test_planned_wechat_search_calls_only_searxng_and_preserves_source_evidence():
    from app.discovery import execute_search_plan

    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        assert request.url.host == "search.example.test"
        assert request.url.path == "/search"
        assert request.url.params["q"] == 'site:mp.weixin.qq.com "牛南山" "王道教材"'
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "url": "https://mp.weixin.qq.com/s/public-article",
                        "title": "牛南山：王道教材说明",
                        "content": "公开文章摘要",
                        "engine": "bing",
                    }
                ]
            },
        )

    plan = build_planned_search(
        '去微信公众号“牛南山”搜索“王道教材”',
        ["github_public", "arxiv_public", "searxng_public"],
    )
    result = await execute_search_plan(
        plan,
        resources=[],
        transport=httpx.MockTransport(handler),
        environment={"RESOURCE_OS_SEARXNG_URL": "https://search.example.test"},
    )

    assert len(requests) == 1
    assert [candidate.adapter_id for candidate in result.candidates] == ["wechat_web_index"]
    candidate = result.candidates[0]
    assert candidate.target_platform == "wechat"
    assert candidate.result_origin == "web_index"
    assert candidate.account_evidence == "检索约束：牛南山（未核验）"
    assert candidate.acquisition_method == "manual_relay"
    assert candidate.manual_relay_kind == "restricted_content"
    outcomes = {outcome.source_id: outcome for outcome in result.step_outcomes}
    assert outcomes["wechat_web_index"].route_status == "found"
    assert outcomes["wechat_manual_relay"].route_status == "skipped"
    assert all(
        "github" not in outcome.source_id and "arxiv" not in outcome.source_id
        for outcome in result.step_outcomes
    )


@pytest.mark.anyio
async def test_planned_local_matches_remain_separate_from_external_candidates():
    from app.demo_data import RESOURCES
    from app.discovery import execute_search_plan

    local_resource = RESOURCES[0].model_copy(
        update={
            "resource_id": "res_wangdao",
            "title": "王道教材配套讲义",
            "source_name": "个人归档",
            "metadata": {"subject": "408"},
        }
    )
    plan = build_planned_search("王道教材", [], include_local=True)

    result = await execute_search_plan(plan, resources=[local_resource], environment={})

    assert result.candidates == []
    assert [match.resource_id for match in result.local_matches] == ["res_wangdao"]
    outcomes = {outcome.source_id: outcome for outcome in result.step_outcomes}
    assert outcomes["local_catalog"].route_status == "found"
    assert outcomes["searxng_public"].route_status == "unconfigured"
    assert outcomes["web_manual_relay"].route_status == "manual_required"


@pytest.mark.anyio
async def test_planned_site_search_drops_results_outside_the_platform_domain_allowlist():
    from app.discovery import execute_search_plan

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "url": "https://github.com/example/not-wechat",
                        "title": "Unrelated repository",
                    },
                    {
                        "url": "https://mp.weixin.qq.com.evil.example/s/fake",
                        "title": "Lookalike domain",
                    },
                ]
            },
        )

    plan = build_planned_search(
        '去微信公众号“牛南山”搜索“王道教材”',
        ["searxng_public"],
        include_local=False,
    )
    result = await execute_search_plan(
        plan,
        resources=[],
        transport=httpx.MockTransport(handler),
        environment={"RESOURCE_OS_SEARXNG_URL": "https://search.example.test"},
    )

    assert result.candidates == []
    outcomes = {outcome.source_id: outcome for outcome in result.step_outcomes}
    assert outcomes["wechat_web_index"].route_status == "empty"
    assert outcomes["wechat_manual_relay"].route_status == "manual_required"


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("query", "source_id", "result_url", "platform"),
    [
        ("百度网盘 王道教材", "baidu_netdisk_web_index", "https://pan.baidu.com/s/public-share", "baidu_netdisk"),
        ("夸克网盘 王道教材", "quark_netdisk_web_index", "https://pan.quark.cn/s/public-share", "quark_netdisk"),
    ],
)
async def test_planned_netdisk_results_are_public_leads_with_manual_acquisition(
    query: str,
    source_id: str,
    result_url: str,
    platform: str,
):
    from app.discovery import execute_search_plan

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"results": [{"url": result_url, "title": "王道教材公开分享线索"}]},
        )

    plan = build_planned_search(query, ["searxng_public"], include_local=False)
    result = await execute_search_plan(
        plan,
        resources=[],
        transport=httpx.MockTransport(handler),
        environment={"RESOURCE_OS_SEARXNG_URL": "https://search.example.test"},
    )

    assert len(result.candidates) == 1
    candidate = result.candidates[0]
    assert candidate.adapter_id == source_id
    assert candidate.target_platform == platform
    assert candidate.acquisition_method == "manual_relay"
    assert candidate.manual_relay_kind == "netdisk_share"
    assert candidate.result_origin == "web_index"
    assert "公开分享线索" in (candidate.route_reason or "")


@pytest.mark.anyio
async def test_planned_netdisk_search_drops_share_urls_with_extraction_code_parameters():
    from app.discovery import execute_search_plan

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "url": "https://pan.baidu.com/s/public-share?pwd=do-not-store",
                        "title": "带提取码的分享链接",
                    }
                ]
            },
        )

    plan = build_planned_search("百度网盘 王道教材", ["searxng_public"], include_local=False)
    result = await execute_search_plan(
        plan,
        resources=[],
        transport=httpx.MockTransport(handler),
        environment={"RESOURCE_OS_SEARXNG_URL": "https://search.example.test"},
    )

    assert result.candidates == []
    assert "do-not-store" not in repr(result)
    outcomes = {outcome.source_id: outcome for outcome in result.step_outcomes}
    assert outcomes["baidu_netdisk_web_index"].route_status == "empty"
    assert outcomes["baidu_netdisk_manual_relay"].route_status == "manual_required"


@pytest.mark.anyio
async def test_planned_search_redacts_secret_values_from_result_title_and_snippet():
    from app.discovery import execute_search_plan

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "url": "https://pan.baidu.com/s/public-share",
                        "title": "王道教材 提取码: title-secret",
                        "content": "公开分享，提取码: snippet-secret",
                    }
                ]
            },
        )

    plan = build_planned_search("百度网盘 王道教材", ["searxng_public"], include_local=False)
    result = await execute_search_plan(
        plan,
        resources=[],
        transport=httpx.MockTransport(handler),
        environment={"RESOURCE_OS_SEARXNG_URL": "https://search.example.test"},
    )

    assert len(result.candidates) == 1
    assert "[敏感信息已移除]" in result.candidates[0].title
    assert "[敏感信息已移除]" in (result.candidates[0].snippet or "")
    assert "title-secret" not in repr(result)
    assert "snippet-secret" not in repr(result)


@pytest.mark.anyio
@pytest.mark.parametrize(
    "result_url",
    [
        "https://pan.baidu.com/s/public-share?refresh_token=do-not-store",
        "https://pan.baidu.com/s/public-share#session_id=do-not-store",
    ],
)
async def test_planned_search_drops_compound_secret_parameter_keys(result_url: str):
    from app.discovery import execute_search_plan

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"results": [{"url": result_url, "title": "公开分享线索"}]},
        )

    plan = build_planned_search("百度网盘 王道教材", ["searxng_public"], include_local=False)
    result = await execute_search_plan(
        plan,
        resources=[],
        transport=httpx.MockTransport(handler),
        environment={"RESOURCE_OS_SEARXNG_URL": "https://search.example.test"},
    )

    assert result.candidates == []
    assert "do-not-store" not in repr(result)


@pytest.mark.anyio
async def test_planned_rss_access_limit_is_platform_blocked_instead_of_failed():
    from app.discovery import execute_search_plan

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(429, text="private upstream body")

    plan = build_planned_search("王道教材", ["rss_public"], include_local=False)
    result = await execute_search_plan(
        plan,
        resources=[],
        transport=httpx.MockTransport(handler),
        environment={"RESOURCE_OS_PUBLIC_RSS_FEEDS": "https://feeds.example.test/public.xml"},
    )

    outcomes = {outcome.source_id: outcome for outcome in result.step_outcomes}
    assert outcomes["rss_public"].route_status == "platform_blocked"
    assert outcomes["rss_public"].safe_error_code == "PLATFORM_ACCESS_LIMITED"
    assert "private upstream body" not in repr(result)


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("query", "valid_url", "login_url"),
    [
        ("Gitee 408 知识图谱", "https://gitee.com/example/repo", "https://passport.gitee.com/login"),
        ("B站 王道 408 操作系统", "https://www.bilibili.com/video/BV1test", "https://passport.bilibili.com/login"),
        ("知乎 王道教材", "https://www.zhihu.com/question/123", "https://passport.zhihu.com/login"),
        ("CSDN 王道教材", "https://blog.csdn.net/example/article/details/1", "https://passport.csdn.net/login"),
    ],
)
async def test_planned_site_search_accepts_only_explicit_content_hosts(
    query: str,
    valid_url: str,
    login_url: str,
):
    from app.discovery import execute_search_plan

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "results": [
                    {"url": valid_url, "title": "公开内容"},
                    {"url": login_url, "title": "登录页面"},
                ]
            },
        )

    plan = build_planned_search(query, ["searxng_public"], include_local=False)
    result = await execute_search_plan(
        plan,
        resources=[],
        transport=httpx.MockTransport(handler),
        environment={"RESOURCE_OS_SEARXNG_URL": "https://search.example.test"},
    )

    assert [candidate.source_url for candidate in result.candidates] == [valid_url]


@pytest.mark.anyio
@pytest.mark.parametrize("status_code", [401, 403, 429])
async def test_planned_access_limited_source_is_platform_blocked(status_code: int):
    from app.discovery import execute_search_plan

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(status_code, json={"message": "sensitive upstream body"})

    plan = build_planned_search("GitHub 408 知识图谱", ["github_public"], include_local=False)
    result = await execute_search_plan(
        plan,
        resources=[],
        transport=httpx.MockTransport(handler),
    )

    assert result.candidates == []
    outcome = result.step_outcomes[0]
    assert outcome.source_id == "github_public"
    assert outcome.route_status == "platform_blocked"
    assert outcome.safe_error_code == "PLATFORM_ACCESS_LIMITED"
    assert outcome.candidate_count == 0
    assert "sensitive upstream body" not in repr(result)


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("configured", "mode", "expected_web_status"),
    [
        ([], "unconfigured", "unconfigured"),
        (["searxng_public"], "empty", "empty"),
        (["searxng_public"], "malformed", "failed"),
    ],
)
async def test_planned_wechat_fallback_distinguishes_unconfigured_empty_and_failed_sources(
    configured: list[str],
    mode: str,
    expected_web_status: str,
):
    from app.discovery import execute_search_plan

    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if mode == "malformed":
            return httpx.Response(200, json={"results": "private diagnostic value"})
        return httpx.Response(200, json={"results": []})

    plan = build_planned_search(
        '去微信公众号“牛南山”搜索“王道教材”',
        configured,
        include_local=False,
    )
    environment = (
        {"RESOURCE_OS_SEARXNG_URL": "https://search.example.test"}
        if "searxng_public" in configured
        else {}
    )
    result = await execute_search_plan(
        plan,
        resources=[],
        transport=httpx.MockTransport(handler),
        environment=environment,
    )

    outcomes = {outcome.source_id: outcome for outcome in result.step_outcomes}
    assert outcomes["wechat_web_index"].route_status == expected_web_status
    assert outcomes["wechat_manual_relay"].route_status == "manual_required"
    assert len(requests) == (0 if mode == "unconfigured" else 1)
    assert "private diagnostic value" not in repr(result)


def test_keyword_discovery_persists_normalized_candidates_and_does_not_take_client_urls(monkeypatch):
    from app.discovery import DiscoveryCandidate, PlannedDiscoveryResult
    import app.main as api_main

    monkeypatch.setenv("RESOURCE_OS_SEARXNG_URL", "https://search.example.test")
    created = client.post("/api/tasks", json={"title": "systems research", "task_type": "keyword"})
    assert created.status_code == 200
    task_id = created.json()["task_id"]

    async def fake_execute(plan, _resources, _step_observer):
        assert plan.intent.keywords == ["systems research"]
        outcomes = []
        for step in plan.steps:
            if step.source_id == "arxiv_public":
                outcomes.append(step.model_copy(update={"route_status": "found", "candidate_count": 1}))
            elif step.source_id == "searxng_public":
                outcomes.append(
                    step.model_copy(
                        update={
                            "availability": "degraded",
                            "route_status": "failed",
                            "safe_error_code": "CONNECTOR_FAILED",
                            "safe_error_summary": "来源暂时不可用。",
                        }
                    )
                )
            else:
                outcomes.append(step.model_copy(update={"route_status": "empty", "candidate_count": 0}))
        return PlannedDiscoveryResult(
            candidates=[
                DiscoveryCandidate(
                    adapter_id="arxiv_public",
                    native_id="2607.00001v1",
                    title="Systems research paper",
                    source_name="arXiv",
                    source_url="https://export.arxiv.org/pdf/2607.00001v1",
                    resource_type="pdf",
                    trust_score=88,
                    acquisition_method="direct",
                    updated_at=datetime(2026, 7, 10, tzinfo=timezone.utc),
                )
            ],
            step_outcomes=outcomes,
            failures=["searxng_public: token=do-not-store https://private.example/session"],
        )

    monkeypatch.setattr(api_main, "execute_task_search_plan", fake_execute)
    response = client.post(f"/api/tasks/{task_id}/discover", json={"query": "ignored client value"})

    assert response.status_code == 200
    payload = response.json()
    assert payload["task"]["status"] == "partial_failure"
    assert payload["partial_failure"] is True
    assert payload["run"]["status"] == "partial_failure"
    assert payload["run"]["run_type"] == "discovery"
    assert payload["run"]["result_count"] == 1
    assert payload["general_web_configured"] is True
    assert payload["run"]["general_web_configured"] is True
    assert payload["adapter_outcomes"] == payload["run"]["adapter_outcomes"]
    assert payload["candidates"][0]["source_url"] == "https://export.arxiv.org/pdf/2607.00001v1"
    assert payload["candidates"][0]["candidate_id"].startswith(f"cand_{task_id}_arxiv_public_")
    assert payload["candidates"][0]["discovery_run_id"] == payload["run"]["run_id"]
    persisted_run = client.get(f"/api/runs/{payload['run']['run_id']}")
    assert persisted_run.status_code == 200
    assert persisted_run.json() == payload["run"]
    run_events = client.get(f"/api/runs/{payload['run']['run_id']}/events").json()
    assert {event["action"] for event in run_events} >= {
        "search_plan_started",
        "search_step_failed",
        "discovery_partial_failure",
    }
    run_steps = client.get(f"/api/runs/{payload['run']['run_id']}/steps").json()
    assert {(step["adapter_id"], step["status"]) for step in run_steps} == {
        ("local_catalog", "succeeded"),
        ("searxng_public", "retryable_failed"),
        ("arxiv_public", "succeeded"),
    }
    dashboard_candidates = [item for item in client.get("/api/candidates").json() if item["task_id"] == task_id]
    assert dashboard_candidates == payload["candidates"]


def test_discovery_reruns_append_candidates_and_candidate_api_exposes_current_history_and_all_scopes(monkeypatch):
    from app.discovery import DiscoveryCandidate, PlannedDiscoveryResult
    from app.schemas import Candidate
    from app.storage import replace_discovered_candidates
    import app.main as api_main

    created = client.post("/api/tasks", json={"title": "GitHub durable discovery", "task_type": "keyword"})
    assert created.status_code == 200
    task_id = created.json()["task_id"]
    legacy = Candidate(
        candidate_id=f"cand_{task_id}_legacy",
        task_id=task_id,
        title="Legacy candidate",
        source_name="Legacy index",
        source_url="https://legacy.example.edu/resource",
        resource_type="web",
        trust_score=60,
        authorization_status="unknown",
        duplicate_risk="info",
        risk_level="info",
        acquisition_method="metadata_only",
        updated_at=datetime(2026, 7, 9, tzinfo=timezone.utc),
    )
    replace_discovered_candidates(task_id, [legacy])
    attempts = 0

    async def fake_execute(plan, _resources, _step_observer) -> PlannedDiscoveryResult:
        nonlocal attempts
        attempts += 1
        assert plan.intent.platforms == ["github"]
        outcomes = [
            step.model_copy(
                update={
                    "route_status": "found" if step.source_id == "github_public" else "empty",
                    "candidate_count": 1 if step.source_id == "github_public" else 0,
                }
            )
            for step in plan.steps
        ]
        return PlannedDiscoveryResult(
            candidates=[
                DiscoveryCandidate(
                    adapter_id="github_public",
                    native_id="example/durable-discovery",
                    title=f"Discovery attempt {attempts}",
                    source_name="GitHub",
                    source_url="https://github.com/example/durable-discovery",
                    resource_type="repo",
                    trust_score=80,
                    acquisition_method="metadata_only",
                    updated_at=datetime(2026, 7, 10, attempts, tzinfo=timezone.utc),
                )
            ],
            step_outcomes=outcomes,
        )

    monkeypatch.setattr(api_main, "execute_task_search_plan", fake_execute)
    first = client.post(f"/api/tasks/{task_id}/discover")
    second = client.post(f"/api/tasks/{task_id}/discover")

    assert first.status_code == 200
    assert second.status_code == 200
    first_payload = first.json()
    second_payload = second.json()
    first_run_id = first_payload["run"]["run_id"]
    second_run_id = second_payload["run"]["run_id"]
    assert first_run_id != second_run_id
    assert {item["discovery_run_id"] for item in first_payload["candidates"]} == {first_run_id}
    assert {item["discovery_run_id"] for item in second_payload["candidates"]} == {second_run_id}
    assert first_payload["candidates"][0]["candidate_id"] != second_payload["candidates"][0]["candidate_id"]

    current = client.get(
        "/api/candidates",
        params={"task": task_id, "run": second_run_id, "scope": "current"},
    )
    implicit_current = client.get("/api/candidates", params={"task": task_id, "run": first_run_id})
    history = client.get(
        "/api/candidates",
        params={"task": task_id, "run": second_run_id, "scope": "history"},
    )
    all_for_task = client.get("/api/candidates", params={"task": task_id, "scope": "all"})

    assert current.status_code == implicit_current.status_code == history.status_code == all_for_task.status_code == 200
    assert {item["candidate_id"] for item in current.json()} == {
        second_payload["candidates"][0]["candidate_id"]
    }
    assert {item["candidate_id"] for item in implicit_current.json()} == {
        first_payload["candidates"][0]["candidate_id"]
    }
    assert {item["candidate_id"] for item in history.json()} == {
        legacy.candidate_id,
        first_payload["candidates"][0]["candidate_id"],
    }
    assert {item["candidate_id"] for item in all_for_task.json()} == {
        legacy.candidate_id,
        first_payload["candidates"][0]["candidate_id"],
        second_payload["candidates"][0]["candidate_id"],
    }
    unscoped_ids = {item["candidate_id"] for item in client.get("/api/candidates").json()}
    assert {item["candidate_id"] for item in all_for_task.json()} <= unscoped_ids


def test_retry_failed_discovery_source_creates_a_linked_run_and_executes_only_that_source(monkeypatch):
    from app.discovery import DiscoveryCandidate, PlannedDiscoveryResult
    import app.main as api_main

    created = client.post(
        "/api/tasks",
        json={"title": "github systems resources", "task_type": "keyword"},
    )
    assert created.status_code == 200
    task_id = created.json()["task_id"]
    attempts = 0

    async def fake_execute(plan, _resources, _step_observer):
        nonlocal attempts
        attempts += 1
        if attempts == 2:
            assert [step.source_id for step in plan.steps] == ["github_public"]

        outcomes = []
        candidates = []
        for step in plan.steps:
            if step.source_id == "github_public" and attempts == 1:
                outcomes.append(
                    step.model_copy(
                        update={
                            "availability": "degraded",
                            "route_status": "failed",
                            "safe_error_code": "CONNECTOR_FAILED",
                            "safe_error_summary": "Source temporarily unavailable.",
                        }
                    )
                )
            elif step.source_id == "github_public":
                outcomes.append(step.model_copy(update={"route_status": "found", "candidate_count": 1}))
                candidates.append(
                    DiscoveryCandidate(
                        adapter_id="github_public",
                        native_id="example/retried-source",
                        title="Retried source",
                        source_name="GitHub",
                        source_url="https://github.com/example/retried-source",
                        resource_type="repo",
                        trust_score=80,
                        acquisition_method="metadata_only",
                        updated_at=datetime(2026, 7, 17, tzinfo=timezone.utc),
                    )
                )
            elif step.source_id in {"arxiv_public", "local_catalog"} and attempts == 1:
                outcomes.append(step.model_copy(update={"route_status": "found", "candidate_count": 1}))
                candidates.append(
                    DiscoveryCandidate(
                        adapter_id="arxiv_public",
                        native_id="2607.11111v1",
                        title="Existing successful source",
                        source_name="arXiv",
                        source_url="https://export.arxiv.org/pdf/2607.11111v1",
                        resource_type="pdf",
                        trust_score=88,
                        acquisition_method="direct",
                        updated_at=datetime(2026, 7, 16, tzinfo=timezone.utc),
                    )
                )
            else:
                outcomes.append(step.model_copy(update={"route_status": "empty", "candidate_count": 0}))
        return PlannedDiscoveryResult(candidates=candidates, step_outcomes=outcomes)

    monkeypatch.setattr(api_main, "execute_task_search_plan", fake_execute)
    first = client.post(f"/api/tasks/{task_id}/discover")
    assert first.status_code == 200
    original_run = first.json()["run"]
    assert original_run["status"] == "partial_failure"

    retried = client.post(
        f"/api/runs/{original_run['run_id']}/steps/github_public/retry"
    )
    assert retried.status_code == 200
    retry_payload = retried.json()
    assert retry_payload["run"]["run_id"] != original_run["run_id"]
    assert retry_payload["run"]["retry_of_run_id"] == original_run["run_id"]
    assert retry_payload["run"]["retry_source_id"] == "github_public"
    assert retry_payload["run"]["status"] == "succeeded"
    assert [step["source_id"] for step in retry_payload["search_plan"]["steps"]] == [
        "github_public"
    ]
    assert client.get(f"/api/runs/{original_run['run_id']}").json() == original_run

    not_retryable = client.post(
        f"/api/runs/{original_run['run_id']}/steps/local_catalog/retry"
    )
    assert not_retryable.status_code == 409
