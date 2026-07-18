from datetime import datetime, timezone

import pytest
from pydantic import ValidationError

from app.manifest import build_manifest
from app import schemas
from app.schemas import (
    AccountMetadata,
    Candidate,
    Dashboard,
    DedupeGroupDetail,
    DedupeKeeperDecisionRequest,
    DedupeReview,
    ManifestExport,
    Resource,
)
from app.demo_data import CANDIDATES, DEDUPE_GROUPS, DEDUPE_MEMBERS, RESOURCES


def test_dedupe_keeper_request_requires_a_resource_id():
    assert DedupeKeeperDecisionRequest(keeper_resource_id="res_os_001").keeper_resource_id == "res_os_001"
    with pytest.raises(ValidationError):
        DedupeKeeperDecisionRequest(keeper_resource_id="   ")


def test_demo_dedupe_groups_have_two_or_more_catalog_members():
    resources_by_id = {resource.resource_id: resource for resource in RESOURCES}
    member_ids_by_group = {}
    for member in DEDUPE_MEMBERS:
        resource = resources_by_id[member.resource_id]
        assert resource.dedupe.group_id == member.group_id
        assert resource.dedupe.similarity == member.similarity
        member_ids_by_group.setdefault(member.group_id, set()).add(member.resource_id)
    assert {group.group_id for group in DEDUPE_GROUPS} == set(member_ids_by_group)
    assert all(len(ids) >= 2 for ids in member_ids_by_group.values())


def test_dedupe_group_detail_requires_a_pending_or_resolved_state():
    detail = DedupeGroupDetail(
        group_id="dup_test_001",
        evidence_summary="Title and source metadata overlap.",
        similarity_source="mixed",
        review_status="pending",
        selected_keeper_id=None,
        review_decision="pending",
        created_at="2026-07-10T00:00:00Z",
        reviewed_at=None,
        members=[],
    )
    assert detail.review_status == "pending"
    with pytest.raises(ValidationError):
        DedupeGroupDetail(**(detail.model_dump() | {"review_status": "invalid"}))


def test_dedupe_review_defaults_to_keeper_selected_and_restricts_actor():
    review = DedupeReview(
        review_id="dedupe_review_test_001",
        group_id="dup_os_001",
        keeper_resource_id="res_os_001",
        actor="user",
        created_at="2026-07-10T00:00:00Z",
    )

    assert review.decision == "keeper_selected"
    with pytest.raises(ValidationError):
        DedupeReview(**(review.model_dump() | {"actor": "system"}))


def test_dashboard_declares_typed_dedupe_groups():
    field = Dashboard.model_fields["dedupe_groups"]
    assert field.annotation == list[DedupeGroupDetail]
    assert field.default_factory is list


def test_account_metadata_rejects_forbidden_secret_key():
    with pytest.raises(ValidationError):
        AccountMetadata(
            site="example.com",
            account_label="research",
            sensitive_flow="login",
            extra={"token": "secret"},
        )


@pytest.mark.parametrize(
    "forbidden_key",
    [
        "session_id",
        "cookie_header",
        "auth_token",
        "bearer_token",
        "apiKey",
        "private_key",
        "secret",
        "csrf_token",
        "jwt",
        "otp_code",
        "two_factor_seed",
        "raw-session",
    ],
)
def test_account_metadata_rejects_forbidden_secret_key_variants(forbidden_key: str):
    with pytest.raises(ValidationError):
        AccountMetadata(
            site="example.com",
            account_label="research",
            external_password_manager_ref="1Password / Research",
            sensitive_flow="login",
            extra={forbidden_key: "secret"},
        )


def test_account_metadata_allows_external_password_manager_reference():
    account = AccountMetadata(
        site="example.com",
        account_label="research",
        external_password_manager_ref="1Password / Research",
        sensitive_flow="login",
    )

    assert account.external_password_manager_ref == "1Password / Research"


def test_manifest_rejects_forbidden_secret_key_in_metadata():
    payload = RESOURCES[0].model_copy(deep=True)
    payload.metadata["access_token"] = "secret"
    with pytest.raises(ValidationError):
        build_manifest([payload])


@pytest.mark.parametrize(
    "forbidden_key",
    [
        "session_id",
        "cookie_header",
        "auth_token",
        "bearer_token",
        "apiKey",
        "private_key",
        "secret",
        "csrf_token",
        "jwt",
        "otp_code",
        "two_factor_seed",
        "raw-session",
    ],
)
def test_manifest_rejects_forbidden_secret_key_variants_in_metadata(forbidden_key: str):
    payload = RESOURCES[0].model_copy(deep=True)
    payload.metadata[forbidden_key] = "secret"

    with pytest.raises(ValidationError):
        build_manifest([payload])


def test_manifest_requires_no_secrets_true():
    resource = RESOURCES[0]
    with pytest.raises(ValidationError):
        ManifestExport(
            generated_at=datetime.now(timezone.utc),
            export_target="408 Obsidian + AI 学习系统",
            resources=[
                {
                    "resource_id": resource.resource_id,
                    "title": resource.title,
                    "resource_type": resource.resource_type,
                    "local_path": resource.local_path,
                    "sha256": resource.sha256,
                    "source_url": resource.source_url,
                    "source_name": resource.source_name,
                    "authorization_note": resource.authorization_note,
                    "audit_ref": resource.audit_ref,
                    "provenance": resource.provenance,
                    "dedupe": resource.dedupe,
                    "metadata": resource.metadata,
                    "acquired_at": resource.acquired_at,
                }
            ],
            audit_refs=[resource.audit_ref],
            no_secrets=False,
        )


def test_candidate_rejects_source_url_with_embedded_credentials():
    payload = CANDIDATES[0].model_dump()
    payload["source_url"] = "https://user:pass@example.com/private.pdf"
    with pytest.raises(ValidationError):
        Candidate(**payload)


def test_candidate_rejects_source_url_with_secret_query_key():
    payload = CANDIDATES[0].model_dump()
    payload["source_url"] = "https://example.com/private.pdf?session_id=abc"
    with pytest.raises(ValidationError):
        Candidate(**payload)


@pytest.mark.parametrize(
    "source_url",
    [
        "http://localhost/private.pdf",
        "http://127.0.0.1/private.pdf",
        "http://[::1]/private.pdf",
        "http://10.0.0.5/private.pdf",
        "http://172.16.4.5/private.pdf",
        "http://192.168.1.8/private.pdf",
        "http://169.254.169.254/latest/meta-data",
    ],
)
def test_task_create_rejects_local_or_private_source_url(source_url: str):
    with pytest.raises(ValidationError):
        schemas.TaskCreateRequest(
            title="private target",
            task_type="known_path",
            source_url=source_url,
        )


def test_resource_rejects_source_url_with_embedded_credentials():
    payload = RESOURCES[0].model_dump()
    payload["source_url"] = "https://user:pass@example.com/private.pdf"
    with pytest.raises(ValidationError):
        Resource(**payload)


def test_resource_rejects_source_url_with_secret_fragment_key():
    payload = RESOURCES[0].model_dump()
    payload["source_url"] = "https://example.com/private.pdf#access_token=abc"
    with pytest.raises(ValidationError):
        Resource(**payload)


def test_run_event_rejects_secret_like_metadata_keys():
    with pytest.raises(ValidationError):
        schemas.RunEvent(
            event_id="evt_secret",
            run_id="run_001",
            timestamp=datetime.now(timezone.utc),
            level="warning",
            source="adapter.github",
            action="relay_failed",
            message="redacted failure detail",
            redacted=True,
            correlation_id="corr_001",
            metadata={"cookie_header": "secret"},
        )


def test_archive_record_requires_64_hex_sha256():
    with pytest.raises(ValidationError):
        schemas.ArchiveRecord(
            archive_id="arch_invalid",
            resource_id="res_os_001",
            local_path="E:/AIConverge/Archive/invalid.pdf",
            file_size=42,
            sha256="not-a-valid-sha",
            mime_type="application/pdf",
            acquisition_method="manual_relay",
            integrity_status="pending",
            scan_status="pending",
            acquired_at=datetime.now(timezone.utc),
        )


def test_archive_record_rejects_negative_file_size():
    with pytest.raises(ValidationError):
        schemas.ArchiveRecord(
            archive_id="arch_negative",
            resource_id="res_os_001",
            local_path="E:/AIConverge/Archive/negative.pdf",
            file_size=-1,
            sha256="a" * 64,
            mime_type="application/pdf",
            acquisition_method="direct",
            integrity_status="pending",
            scan_status="pending",
            acquired_at=datetime.now(timezone.utc),
        )


def test_adapter_capability_requires_full_v15_matrix():
    with pytest.raises(ValidationError):
        schemas.AdapterCapability(
            search=True,
            metadata=True,
            acquire=True,
            manual_relay=True,
            dedupe=True,
        )


def test_manifest_validation_issue_rejects_secret_like_metadata_keys():
    with pytest.raises(ValidationError):
        schemas.ManifestValidationIssue(
            code="secret_leak",
            resource_id="res_os_001",
            message="redacted validation issue",
            severity="blocked",
            metadata={"access_token": "secret"},
        )


def test_search_contracts_are_strict_and_backward_compatible():
    intent = schemas.SearchIntent(
        mode="platform_specific",
        platforms=["wechat"],
        account_or_source="牛南山",
        keywords=["王道教材"],
        resource_types=["web"],
        include_local=True,
        access_expectation="manual_relay_allowed",
        parse_confidence=96,
        needs_user_review=False,
    )
    request = schemas.TaskCreateRequest(
        title='去微信公众号“牛南山”搜索“王道教材”',
        task_type="keyword",
        search_intent=intent,
    )

    assert request.search_intent == intent
    assert schemas.Task(
        task_id="task_legacy",
        title="legacy keyword",
        task_type="keyword",
        status="searching",
        current_stage="searching",
        risk_level="info",
        created_at="2026-07-15T00:00:00Z",
        updated_at="2026-07-15T00:00:00Z",
    ).search_intent is None
    with pytest.raises(ValidationError):
        schemas.SearchIntent(**(intent.model_dump() | {"token": "do-not-store"}))


def test_search_plan_preview_requires_exactly_one_input():
    intent = schemas.SearchIntent(
        mode="broad",
        keywords=["王道教材"],
        parse_confidence=90,
    )

    assert schemas.SearchPlanPreviewRequest(query="王道教材").query == "王道教材"
    assert schemas.SearchPlanPreviewRequest(intent=intent).intent == intent
    with pytest.raises(ValidationError):
        schemas.SearchPlanPreviewRequest()
    with pytest.raises(ValidationError):
        schemas.SearchPlanPreviewRequest(query="王道教材", intent=intent)


def test_search_plan_step_and_relay_url_reject_secret_parameters():
    step_payload = {
        "step_id": "step_wechat_manual",
        "source_id": "wechat_manual_relay",
        "display_name": "微信公众号人工接力",
        "target_platform": "wechat",
        "connector_kind": "manual_relay",
        "execution_mode": "manual",
        "activation": "on_empty_or_unavailable",
        "query_summary": "牛南山 王道教材",
        "reason": "公开索引不可用时由用户继续",
        "availability": "ready",
        "route_status": "planned",
        "next_action": "打开公众号公开搜索",
        "action_url": "https://weixin.sogou.com/weixin?type=2&query=wangdao",
    }

    assert schemas.SearchPlanStep(**step_payload).target_platform == "wechat"
    with pytest.raises(ValidationError):
        schemas.SearchPlanStep(**(step_payload | {"action_url": "https://example.com/?token=secret"}))
    with pytest.raises(ValidationError):
        schemas.SearchRelaySourceRequest(
            source_url="https://mp.weixin.qq.com/s/article?pwd=1234"
        )
    with pytest.raises(ValidationError):
        schemas.SearchRelaySourceRequest(
            source_url="https://mp.weixin.qq.com/s/article",
            extraction_code="1234",
        )


@pytest.mark.parametrize(
    "source_url",
    [
        "https://pan.baidu.com/s/public?extraction_code=do-not-store",
        "https://pan.baidu.com/s/public?extract_code=do-not-store",
        "https://pan.baidu.com/s/public?q=token%3Ddo-not-store",
    ],
)
def test_search_relay_url_rejects_extraction_code_keys_and_sensitive_values(source_url: str):
    with pytest.raises(ValidationError):
        schemas.SearchRelaySourceRequest(source_url=source_url)


def test_persisted_search_run_step_rejects_secret_action_url():
    with pytest.raises(ValidationError):
        schemas.RunStep(
            step_id="step_wechat_manual",
            run_id="run_wechat",
            order_index=10,
            name="微信公众号人工接力",
            status="waiting_human",
            source_id="wechat_manual_relay",
            target_platform="wechat",
            connector_kind="manual_relay",
            execution_mode="manual",
            route_status="manual_required",
            action_url="https://example.com/search?token=do-not-store",
        )
