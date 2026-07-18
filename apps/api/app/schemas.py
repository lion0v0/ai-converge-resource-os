from __future__ import annotations

import re
from datetime import datetime, timezone
from enum import StrEnum
from ipaddress import ip_address
from typing import Any, Literal
from urllib.parse import parse_qsl, urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


FORBIDDEN_SECRET_KEYS = {
    "password",
    "token",
    "cookie",
    "two_factor_seed",
    "raw_session",
    "2fa seed",
    "session",
    "api_key",
    "access_token",
    "refresh_token",
}
SAFE_SECRET_FIELD_KEYS = {
    "external_password_manager_ref",
    "no_secrets",
}
FORBIDDEN_SECRET_TOKENS = {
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
    "bearer",
}
FORBIDDEN_SECRET_TOKEN_GROUPS = (
    {"api", "key"},
    {"private", "key"},
    {"two", "factor"},
    {"raw", "session"},
    {"extraction", "code"},
    {"extract", "code"},
)

CAMEL_CASE_BOUNDARY = re.compile(r"(?<=[a-z0-9])(?=[A-Z])")
NON_ALPHANUMERIC = re.compile(r"[^a-z0-9]+")
SENSITIVE_SEARCH_VALUE = re.compile(
    r"(?i)(?:"
    r"\b(?:password|passwd|pwd|token|cookie|session|secret|credential|"
    r"api[ _-]?key|otp|2fa|captcha)\b|"
    r"(?:密码|口令|提取码|验证码|动态码|二次验证码|两步验证码)"
    r")\s*(?:=|:|：|\s)\s*\S+"
)


class RiskLevel(StrEnum):
    safe = "safe"
    info = "info"
    warning = "warning"
    blocker = "blocker"


class TaskStatus(StrEnum):
    draft = "draft"
    searching = "searching"
    reviewing = "reviewing"
    confirmed = "confirmed"
    acquiring = "acquiring"
    waiting_human = "waiting_human"
    verifying = "verifying"
    archived = "archived"
    export_ready = "export_ready"
    exported = "exported"
    partial_failure = "partial_failure"
    failed = "failed"
    cancelled = "cancelled"


class RunStatus(StrEnum):
    queued = "queued"
    running = "running"
    waiting_human = "waiting_human"
    verifying = "verifying"
    succeeded = "succeeded"
    partial_failure = "partial_failure"
    failed = "failed"
    cancelled = "cancelled"


class StepStatus(StrEnum):
    pending = "pending"
    running = "running"
    waiting_human = "waiting_human"
    succeeded = "succeeded"
    retryable_failed = "retryable_failed"
    failed = "failed"
    skipped = "skipped"
    cancelled = "cancelled"


class CandidateDecision(StrEnum):
    pending = "pending"
    confirmed = "confirmed"
    rejected = "rejected"
    later = "later"


class CandidateDecisionUpdateRequest(BaseModel):
    decision: CandidateDecision


class OperationTargetResult(BaseModel):
    target_id: str = Field(min_length=1)
    code: str = Field(min_length=1)
    message: str = Field(min_length=1)


class OperationReceipt(BaseModel):
    operation_id: str = Field(min_length=1)
    operation_type: Literal["candidate_decision_batch", "candidate_advance", "local_import", "manifest_export", "manual_relay_confirmation"]
    status: Literal["committing", "committed", "partially_committed", "failed", "compensated"]
    target_ids: list[str] = Field(default_factory=list)
    committed_ids: list[str] = Field(default_factory=list)
    skipped: list[OperationTargetResult] = Field(default_factory=list)
    failed: list[OperationTargetResult] = Field(default_factory=list)
    audit_refs: list[str] = Field(default_factory=list)
    created_at: datetime
    finished_at: datetime | None = None


class CandidateDecisionBatchRequest(BaseModel):
    candidate_ids: list[str] = Field(min_length=1, max_length=100)
    decision: CandidateDecision
    expected_updated_at: dict[str, datetime]

    @field_validator("candidate_ids")
    @classmethod
    def require_unique_candidate_ids(cls, value: list[str]) -> list[str]:
        normalized = [candidate_id.strip() for candidate_id in value]
        if any(not candidate_id for candidate_id in normalized):
            raise ValueError("candidate_ids must not contain blank values")
        if len(normalized) != len(set(normalized)):
            raise ValueError("candidate_ids must be unique")
        return normalized

    @model_validator(mode="after")
    def require_version_snapshot_for_every_candidate(self) -> "CandidateDecisionBatchRequest":
        candidate_ids = set(self.candidate_ids)
        snapshot_ids = set(self.expected_updated_at)
        if snapshot_ids != candidate_ids:
            raise ValueError("expected_updated_at must contain exactly one timestamp for every candidate_id")
        return self


class CandidateDecisionPreview(BaseModel):
    eligible_ids: list[str] = Field(default_factory=list)
    blocked: list[OperationTargetResult] = Field(default_factory=list)
    stale: list[OperationTargetResult] = Field(default_factory=list)
    route_buckets: dict[str, list[str]] = Field(default_factory=dict)


class ApiError(BaseModel):
    code: str = Field(min_length=1)
    message: str = Field(min_length=1)
    retryable: bool = False
    operation_id: str | None = None


class ApiErrorResponse(BaseModel):
    error: ApiError
    detail: str = Field(min_length=1)


class RoutingRule(BaseModel):
    rule_id: str
    priority: int = Field(ge=1)
    label: str = Field(min_length=1)
    route: Literal["manual_relay", "risk_review", "dedupe_review", "direct_acquire"]
    reason_code: str = Field(min_length=1)
    explanation: str = Field(min_length=1)
    enabled: bool = True


class RoutingDecision(BaseModel):
    route: Literal["manual_relay", "risk_review", "dedupe_review", "direct_acquire"]
    rule_id: str
    reason_code: str
    explanation: str


class ProvenanceNode(BaseModel):
    label: str
    detail: str
    timestamp: datetime


class DedupeInfo(BaseModel):
    group_id: str | None = None
    similarity: float = Field(ge=0, le=1)
    action: Literal["keep", "review", "duplicate"]


class DedupeMember(BaseModel):
    group_id: str
    resource_id: str
    similarity: float = Field(ge=0, le=1)
    evidence_summary: str = Field(min_length=1)


class DedupeGroup(BaseModel):
    group_id: str
    evidence_summary: str = Field(min_length=1)
    similarity_source: Literal["sha256", "title_source", "file_size", "mixed"]
    created_at: datetime


class DedupeGroupDetail(DedupeGroup):
    review_status: Literal["pending", "resolved"]
    selected_keeper_id: str | None = None
    review_decision: Literal["pending", "keeper_selected"]
    reviewed_at: datetime | None = None
    members: list[DedupeMember]


class DedupeReview(BaseModel):
    review_id: str
    group_id: str
    keeper_resource_id: str
    decision: Literal["keeper_selected"] = "keeper_selected"
    actor: Literal["user"]
    created_at: datetime


class DedupeKeeperDecisionRequest(BaseModel):
    keeper_resource_id: str = Field(min_length=1)

    @field_validator("keeper_resource_id")
    @classmethod
    def strip_keeper_resource_id(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("keeper_resource_id must not be blank")
        return value


SearchMode = Literal[
    "broad",
    "platform_specific",
    "account_lookup",
    "account_content_search",
    "local_only",
    "known_path",
]
SearchPlatform = Literal[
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
]
SearchRouteStatus = Literal[
    "planned",
    "running",
    "found",
    "empty",
    "unconfigured",
    "manual_required",
    "platform_blocked",
    "failed",
    "skipped",
    "cancelled",
]
SearchConnectorKind = Literal["public_api", "web_index", "local_index", "manual_relay"]
SearchExecutionMode = Literal["automatic", "manual"]
SearchAvailability = Literal["ready", "unconfigured", "degraded", "blocked"]
SearchActivation = Literal["immediate", "on_empty_or_unavailable", "after_candidate_confirmation"]


class SearchIntent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: SearchMode
    platforms: list[SearchPlatform] = Field(default_factory=list)
    account_or_source: str | None = Field(default=None, max_length=120)
    keywords: list[str] = Field(min_length=1, max_length=8)
    resource_types: list[
        Literal["pdf", "web", "video", "repo", "note", "book", "dataset", "any"]
    ] = Field(default_factory=lambda: ["any"])
    language: str | None = Field(default=None, max_length=20)
    time_range: Literal["day", "week", "month", "year"] | None = None
    include_local: bool = True
    access_expectation: Literal["public_only", "manual_relay_allowed"] = "public_only"
    parse_confidence: int = Field(ge=0, le=100)
    needs_user_review: bool = False

    @field_validator("account_or_source", "language")
    @classmethod
    def strip_optional_search_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = " ".join(value.split()).strip()
        if not normalized:
            return None
        if SENSITIVE_SEARCH_VALUE.search(normalized):
            raise ValueError("sensitive search input is not allowed")
        return normalized

    @field_validator("keywords")
    @classmethod
    def normalize_search_keywords(cls, value: list[str]) -> list[str]:
        normalized = [" ".join(keyword.split()).strip() for keyword in value]
        if any(not keyword for keyword in normalized):
            raise ValueError("keywords must not contain blank values")
        if any(SENSITIVE_SEARCH_VALUE.search(keyword) for keyword in normalized):
            raise ValueError("sensitive search input is not allowed")
        return list(dict.fromkeys(normalized))


class SearchPlanStep(BaseModel):
    model_config = ConfigDict(extra="forbid")

    step_id: str = Field(min_length=1)
    source_id: str = Field(min_length=1)
    display_name: str = Field(min_length=1)
    target_platform: SearchPlatform
    connector_kind: SearchConnectorKind
    execution_mode: SearchExecutionMode
    activation: SearchActivation = "immediate"
    query_summary: str = Field(min_length=1, max_length=240)
    reason: str = Field(min_length=1, max_length=240)
    fallback: str | None = Field(default=None, max_length=240)
    availability: SearchAvailability
    route_status: SearchRouteStatus = "planned"
    candidate_count: int = Field(default=0, ge=0)
    safe_error_code: str | None = Field(default=None, max_length=80)
    safe_error_summary: str | None = Field(default=None, max_length=240)
    next_action: str | None = Field(default=None, max_length=240)
    action_url: str | None = None

    @field_validator("action_url")
    @classmethod
    def reject_credentialed_action_url(cls, value: str | None) -> str | None:
        return _validate_public_source_url(value) if value is not None else None


class SearchPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    plan_id: str = Field(min_length=1)
    task_id: str | None = None
    intent: SearchIntent
    steps: list[SearchPlanStep]
    created_at: datetime
    warnings: list[str] = Field(default_factory=list)
    requires_user_review: bool = False


class SearchPlanPreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    query: str | None = Field(default=None, min_length=1, max_length=500)
    intent: SearchIntent | None = None
    include_local: bool = True

    @field_validator("query")
    @classmethod
    def normalize_preview_query(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = " ".join(value.split()).strip()
        if not normalized:
            raise ValueError("query must not be blank")
        if SENSITIVE_SEARCH_VALUE.search(normalized):
            raise ValueError("sensitive search input is not allowed")
        return normalized

    @model_validator(mode="after")
    def require_exactly_one_input(self) -> "SearchPlanPreviewRequest":
        if (self.query is None) == (self.intent is None):
            raise ValueError("exactly one of query or intent is required")
        return self


class LocalSearchMatch(BaseModel):
    resource_id: str
    title: str
    source_name: str
    resource_type: str
    match_fields: list[Literal["title", "source", "metadata"]]


class SearchConnectorDescriptor(BaseModel):
    source_id: str = Field(min_length=1)
    display_name: str = Field(min_length=1)
    target_platform: SearchPlatform
    connector_kind: SearchConnectorKind
    availability: SearchAvailability
    boundary: str = Field(min_length=1, max_length=240)


class SearchPlanPreview(BaseModel):
    intent: SearchIntent
    plan: SearchPlan


class SearchRelaySourceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source_url: str

    @field_validator("source_url")
    @classmethod
    def reject_credentialed_source_url(cls, value: str) -> str:
        return _validate_public_source_url(value)


class ManualRelayConfirmation(BaseModel):
    confirmation_id: str = Field(min_length=1)
    task_id: str = Field(min_length=1)
    candidate_id: str = Field(min_length=1)
    run_id: str | None = None
    confirmed_at: datetime
    execution_started: Literal[False] = False
    next_action: Literal["import_local_file"] = "import_local_file"


class ManualRelayConfirmRequest(BaseModel):
    candidate_id: str = Field(min_length=1)
    run_id: str | None = None

    @field_validator("candidate_id")
    @classmethod
    def strip_candidate_id(cls, value: str) -> str:
        return value.strip()


class Task(BaseModel):
    task_id: str
    title: str
    task_type: Literal["keyword", "known_path", "manual_link"]
    source_url: str | None = None
    status: TaskStatus
    current_stage: str
    risk_level: RiskLevel
    created_at: datetime
    updated_at: datetime
    manual_relay_confirmation: ManualRelayConfirmation | None = None
    search_intent: SearchIntent | None = None

    @field_validator("source_url")
    @classmethod
    def reject_credentialed_source_url(cls, value: str | None) -> str | None:
        if value is None:
            return value
        return _validate_public_source_url(value)


class TaskCreateRequest(BaseModel):
    title: str = Field(min_length=1)
    task_type: Literal["keyword", "known_path", "manual_link"] = "keyword"
    source_url: str | None = None
    search_intent: SearchIntent | None = None

    @field_validator("title")
    @classmethod
    def strip_title(cls, value: str) -> str:
        normalized = value.strip()
        if SENSITIVE_SEARCH_VALUE.search(normalized):
            raise ValueError("sensitive search input is not allowed")
        return normalized

    @field_validator("source_url")
    @classmethod
    def reject_credentialed_source_url(cls, value: str | None) -> str | None:
        if value is None:
            return value
        return _validate_public_source_url(value)

    @model_validator(mode="after")
    def require_source_for_known_path(self) -> "TaskCreateRequest":
        if self.task_type in {"known_path", "manual_link"} and not self.source_url:
            raise ValueError("source_url is required for known_path and manual_link tasks")
        return self


class TaskStatusUpdateRequest(BaseModel):
    status: TaskStatus


class CandidateAdvanceRequest(BaseModel):
    expected_updated_at: datetime


class CandidateAdvanceResult(BaseModel):
    task: Task
    candidate: Candidate
    run: Run
    operation_receipt: OperationReceipt
    next_action: Literal["confirm_manual_relay", "start_public_acquisition"]


class ManualRelayConfirmationResult(BaseModel):
    task: Task
    confirmation: ManualRelayConfirmation
    operation_receipt: OperationReceipt


class WorkItemBlocker(BaseModel):
    code: str = Field(min_length=1)
    message: str = Field(min_length=1)
    severity: Literal["warning", "blocked"]
    retryable: bool = False


class WorkItemView(BaseModel):
    task: Task
    candidate_ids: list[str] = Field(default_factory=list)
    run_ids: list[str] = Field(default_factory=list)
    resource_ids: list[str] = Field(default_factory=list)
    archive_ids: list[str] = Field(default_factory=list)
    correlation_status: Literal["complete", "partial"]
    missing_links: list[str] = Field(default_factory=list)
    blockers: list[WorkItemBlocker] = Field(default_factory=list)
    next_action: str = Field(min_length=1)
    last_durable_event_id: str | None = None


class WorkItemPage(BaseModel):
    items: list[WorkItemView]
    next_cursor: str | None = None


class WorkbenchSummary(BaseModel):
    recovery_queue: list[WorkItemView] = Field(default_factory=list)
    active_queue: list[WorkItemView] = Field(default_factory=list)
    counts: dict[str, int] = Field(default_factory=dict)
    server_time: datetime


class Candidate(BaseModel):
    candidate_id: str
    task_id: str
    discovery_run_id: str | None = None
    title: str
    source_name: str
    source_url: str
    resource_type: Literal["pdf", "web", "video", "repo", "note", "book"]
    trust_score: int = Field(ge=0, le=100)
    authorization_status: Literal["authorized", "needs_note", "unknown", "blocked"]
    duplicate_risk: RiskLevel
    risk_level: RiskLevel
    acquisition_method: Literal["direct", "manual_relay", "metadata_only"]
    decision: CandidateDecision = CandidateDecision.pending
    routing: RoutingDecision | None = None
    snippet: str | None = Field(default=None, max_length=500)
    provider_attribution: str | None = Field(default=None, max_length=120)
    target_platform: SearchPlatform | None = None
    result_origin: Literal["public_api", "web_index", "manual_relay"] | None = None
    account_evidence: str | None = Field(default=None, max_length=240)
    route_reason: str | None = Field(default=None, max_length=240)
    manual_relay_kind: Literal["platform_search", "restricted_content", "netdisk_share"] | None = None
    updated_at: datetime

    @field_validator("source_url")
    @classmethod
    def reject_credentialed_source_url(cls, value: str) -> str:
        return _validate_public_source_url(value)


class SearchRelaySourceResult(BaseModel):
    task: Task
    candidate: Candidate


class Resource(BaseModel):
    resource_id: str
    task_id: str | None = None
    candidate_id: str | None = None
    run_id: str | None = None
    title: str
    resource_type: str
    local_path: str
    sha256: str = Field(min_length=16)
    source_url: str
    source_name: str
    authorization_note: str
    audit_ref: str
    provenance: list[ProvenanceNode]
    dedupe: DedupeInfo
    metadata: dict[str, Any]
    metadata_version: int = Field(default=1, ge=1)
    acquired_at: datetime
    exported: bool = False
    risk_level: RiskLevel = RiskLevel.safe

    @field_validator("source_url")
    @classmethod
    def reject_credentialed_source_url(cls, value: str) -> str:
        return _validate_public_source_url(value)

    @field_validator("authorization_note")
    @classmethod
    def reject_credential_like_authorization_note(cls, value: str) -> str:
        return validate_authorization_note(value)


class ResourceMetadataRevision(BaseModel):
    revision_id: str
    resource_id: str
    version: int = Field(ge=1)
    operation: Literal["seed", "update", "restore"]
    metadata: dict[str, Any]
    previous_revision_id: str | None = None
    actor: Literal["system", "user"]
    created_at: datetime

    @model_validator(mode="after")
    def reject_forbidden_fields(self) -> "ResourceMetadataRevision":
        found = _contains_forbidden_key(self.metadata)
        if found:
            raise ValueError(f"Forbidden secret field is not allowed: {found}")
        return self


class ResourceMetadataUpdateRequest(BaseModel):
    metadata: dict[str, Any]
    expected_version: int = Field(ge=1)

    @model_validator(mode="after")
    def reject_forbidden_fields(self) -> "ResourceMetadataUpdateRequest":
        found = _contains_forbidden_key(self.metadata)
        if found:
            raise ValueError(f"Forbidden secret field is not allowed: {found}")
        return self


class ResourceMetadataRestoreRequest(BaseModel):
    expected_version: int = Field(ge=1)


class RetentionSettings(BaseModel):
    audit_retention_days: int = Field(default=30, ge=1, le=3650)
    run_event_retention_days: int = Field(default=14, ge=1, le=3650)


class RetentionSettingsUpdateRequest(RetentionSettings):
    pass


class RetentionPruneRequest(BaseModel):
    confirm: Literal["PRUNE_LOCAL_LOGS"] | None = None


class RetentionPruneResult(BaseModel):
    preview: bool
    audit_event_candidates: int = Field(ge=0)
    run_event_candidates: int = Field(ge=0)
    deleted_audit_events: int = Field(ge=0)
    deleted_run_events: int = Field(ge=0)
    protected_audit_reference_count: int = Field(ge=0)


class AuditEvent(BaseModel):
    event_id: str
    timestamp: datetime
    actor: Literal["system", "user"]
    action: str
    task_or_resource: str
    result: Literal["ok", "warning", "blocked", "failed"]
    duration_ms: int = Field(ge=0)
    redacted: bool = True
    detail: str


class DiscoveryAdapterOutcome(BaseModel):
    adapter_id: str = Field(min_length=1)
    display_name: str = Field(min_length=1)
    status: Literal["succeeded", "empty", "failed"]
    candidate_count: int = Field(ge=0)
    started_at: datetime
    finished_at: datetime
    query: str = Field(min_length=1)
    error_summary: str | None = None
    route_status: SearchRouteStatus | None = None
    availability: SearchAvailability | None = None
    execution_mode: SearchExecutionMode | None = None
    next_action: str | None = Field(default=None, max_length=240)


class Run(BaseModel):
    run_id: str
    task_id: str
    status: RunStatus
    current_step: str
    retry_count: int = Field(ge=0)
    started_at: datetime
    finished_at: datetime | None = None
    updated_at: datetime
    run_type: Literal["acquisition", "discovery"] | None = None
    adapter_outcomes: list[DiscoveryAdapterOutcome] = Field(default_factory=list)
    result_count: int | None = Field(default=None, ge=0)
    error_summary: str | None = None
    general_web_configured: bool = False
    search_plan: SearchPlan | None = None
    local_result_count: int = Field(default=0, ge=0)
    retry_of_run_id: str | None = None
    retry_source_id: str | None = None


class RunStep(BaseModel):
    step_id: str
    run_id: str
    order_index: int = Field(ge=0)
    name: str
    status: StepStatus
    started_at: datetime | None = None
    finished_at: datetime | None = None
    duration_ms: int | None = Field(default=None, ge=0)
    error_code: str | None = None
    redacted_message: str | None = None
    retryable: bool = False
    adapter_id: str | None = None
    candidate_count: int | None = Field(default=None, ge=0)
    query: str | None = None
    source_id: str | None = None
    target_platform: SearchPlatform | None = None
    connector_kind: SearchConnectorKind | None = None
    execution_mode: SearchExecutionMode | None = None
    activation: SearchActivation | None = None
    availability: SearchAvailability | None = None
    route_status: SearchRouteStatus | None = None
    next_action: str | None = Field(default=None, max_length=240)
    action_url: str | None = None

    @field_validator("action_url")
    @classmethod
    def reject_credentialed_action_url(cls, value: str | None) -> str | None:
        return _validate_public_source_url(value) if value is not None else None

    @model_validator(mode="after")
    def reject_forbidden_fields(self) -> "RunStep":
        found = _contains_forbidden_key(self.model_dump())
        if found:
            raise ValueError(f"Forbidden secret field is not allowed: {found}")
        return self


class RunEvent(BaseModel):
    event_id: str
    run_id: str
    timestamp: datetime
    level: Literal["info", "warning", "error"]
    source: str
    action: str
    message: str
    redacted: bool = True
    correlation_id: str
    metadata: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def reject_forbidden_fields(self) -> "RunEvent":
        found = _contains_forbidden_key(self.model_dump())
        if found:
            raise ValueError(f"Forbidden secret field is not allowed: {found}")
        return self


class AuditEventPage(BaseModel):
    items: list[AuditEvent]
    next_cursor: str | None = None


class RunEventPage(BaseModel):
    items: list[RunEvent]
    next_cursor: str | None = None


class AdapterCapability(BaseModel):
    search: bool
    metadata: bool
    acquire: bool
    manual_relay: bool
    dedupe: bool
    archive: bool


class AdapterHealth(BaseModel):
    adapter_id: str
    status: Literal["healthy", "degraded", "offline"]
    latest_run_id: str | None = None
    latest_error: str | None = None
    checked_at: datetime
    rate_limit_remaining: int | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def reject_forbidden_fields(self) -> "AdapterHealth":
        found = _contains_forbidden_key(self.model_dump())
        if found:
            raise ValueError(f"Forbidden secret field is not allowed: {found}")
        return self


class ArchiveRecord(BaseModel):
    archive_id: str
    resource_id: str
    local_path: str
    file_size: int = Field(ge=0)
    sha256: str
    mime_type: str
    acquisition_method: Literal["direct", "manual_relay", "metadata_only"]
    integrity_status: Literal["pending", "valid", "warning", "blocked"]
    scan_status: Literal["pending", "clean", "warning", "blocked"]
    acquired_at: datetime

    @field_validator("sha256")
    @classmethod
    def require_64_hex_sha256(cls, value: str) -> str:
        if not re.fullmatch(r"[0-9a-fA-F]{64}", value):
            raise ValueError("sha256 must be a 64-character hex digest")
        return value.lower()


class ArchiveVerifyIssue(BaseModel):
    code: str
    message: str
    severity: Literal["warning", "blocked"]


class ArchiveHealth(BaseModel):
    archive_id: str
    resource_id: str
    status: Literal["valid", "warning", "blocked"]
    checked_at: datetime
    issues: list[ArchiveVerifyIssue] = Field(default_factory=list)


class ArchiveVerifyResult(BaseModel):
    archive_id: str
    status: Literal["valid", "warning", "blocked"]
    issues: list[ArchiveVerifyIssue]
    health: ArchiveHealth | None = None


class LocalResourceImportResult(BaseModel):
    resource: Resource
    archive_record: ArchiveRecord
    correlation_status: Literal["complete", "partial"]
    operation_receipt: OperationReceipt | None = None
    next_action: Literal["verify_archive"] = "verify_archive"


class PublicDownloadResult(BaseModel):
    run: Run
    resource: Resource
    archive_record: ArchiveRecord


class TaskDiscoveryResult(BaseModel):
    task: Task
    run: Run
    candidates: list[Candidate]
    adapter_outcomes: list[DiscoveryAdapterOutcome] = Field(default_factory=list)
    general_web_configured: bool = False
    partial_failure: bool
    failures: list[str] = Field(default_factory=list)
    search_plan: SearchPlan | None = None
    local_matches: list[LocalSearchMatch] = Field(default_factory=list)


class ManifestValidationIssue(BaseModel):
    code: str
    resource_id: str | None = None
    message: str
    severity: Literal["warning", "blocked"]
    metadata: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def reject_forbidden_fields(self) -> "ManifestValidationIssue":
        found = _contains_forbidden_key(self.model_dump())
        if found:
            raise ValueError(f"Forbidden secret field is not allowed: {found}")
        return self


class ManifestValidation(BaseModel):
    validation_id: str
    generated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    status: Literal["valid", "warning", "blocked"]
    warnings: list[ManifestValidationIssue]
    errors: list[ManifestValidationIssue]
    resource_ids: list[str]


def _normalize_secret_key(key: Any) -> tuple[str, set[str]]:
    split_key = CAMEL_CASE_BOUNDARY.sub("_", str(key).strip())
    normalized = NON_ALPHANUMERIC.sub("_", split_key.lower()).strip("_")
    tokens = {token for token in normalized.split("_") if token}
    return normalized, tokens


def _is_forbidden_secret_key(key: Any) -> str | None:
    normalized, tokens = _normalize_secret_key(key)
    if normalized in SAFE_SECRET_FIELD_KEYS:
        return None
    if normalized in FORBIDDEN_SECRET_KEYS:
        return normalized
    matched_token = tokens & FORBIDDEN_SECRET_TOKENS
    if matched_token:
        return normalized
    if any(group.issubset(tokens) for group in FORBIDDEN_SECRET_TOKEN_GROUPS):
        return normalized
    return None


def _contains_forbidden_key(value: Any) -> str | None:
    if isinstance(value, dict):
        for key, child in value.items():
            forbidden_key = _is_forbidden_secret_key(key)
            if forbidden_key:
                return forbidden_key
            found = _contains_forbidden_key(child)
            if found:
                return found
    elif isinstance(value, list):
        for child in value:
            found = _contains_forbidden_key(child)
            if found:
                return found
    return None


def _validate_public_source_url(value: str) -> str:
    parsed = urlsplit(value)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError("source_url must be an http(s) URL")
    if parsed.username or parsed.password:
        raise ValueError("source_url must not include embedded credentials")
    _validate_public_source_host(parsed.hostname)
    secret_key = _forbidden_url_parameter(parsed.query) or _forbidden_url_parameter(parsed.fragment)
    if secret_key:
        raise ValueError(f"source_url must not include secret-like parameter: {secret_key}")
    return value


SECRET_LIKE_NOTE = re.compile(
    r"(?:\bcookie\s*[:=]|\b(?:password|passwd|token|session|api[_ -]?key)\s*[:=]|"
    r"\bauthorization\s*:\s*bearer\b|\bbearer\s+[A-Za-z0-9._~+\-/]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)",
    re.IGNORECASE,
)


def validate_authorization_note(value: str) -> str:
    normalized = value.strip()
    if SECRET_LIKE_NOTE.search(normalized):
        raise ValueError("authorization_note must not include credential-like content")
    return normalized


def _validate_public_source_host(hostname: str | None) -> None:
    if not hostname:
        raise ValueError("source_url must include a public host")

    normalized = hostname.rstrip(".").lower()
    if normalized == "localhost" or normalized.endswith(".localhost"):
        raise ValueError("source_url host must not be localhost")

    try:
        address = ip_address(normalized)
    except ValueError:
        return

    if not address.is_global:
        raise ValueError("source_url host must be a public internet address")


def _forbidden_url_parameter(value: str) -> str | None:
    if not value:
        return None
    for key, parameter_value in parse_qsl(value, keep_blank_values=True):
        forbidden_key = _is_forbidden_secret_key(key)
        if forbidden_key:
            return forbidden_key
        if SENSITIVE_SEARCH_VALUE.search(parameter_value):
            return "sensitive_value"
    return None


class AccountMetadata(BaseModel):
    site: str
    account_label: str
    external_password_manager_ref: str | None = None
    sensitive_flow: str
    last_relay_at: datetime | None = None
    notes: str | None = None
    extra: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def reject_forbidden_fields(self) -> "AccountMetadata":
        found = _contains_forbidden_key(self.model_dump())
        if found:
            raise ValueError(f"Forbidden secret field is not allowed: {found}")
        return self


class SourceAdapter(BaseModel):
    adapter_id: str
    label: str
    category: str
    status: Literal["ready", "needs_human", "disabled", "blocked"]
    capabilities: dict[str, bool]
    boundary_rules: list[str]
    last_run_at: datetime | None = None


class ManifestResource(BaseModel):
    resource_id: str
    title: str
    resource_type: str
    local_path: str
    sha256: str
    source_url: str
    source_name: str
    authorization_note: str
    audit_ref: str
    provenance: list[ProvenanceNode]
    dedupe: DedupeInfo
    metadata: dict[str, Any]
    acquired_at: datetime


class ManifestExport(BaseModel):
    manifest_version: str = "1.0.0"
    generated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    export_target: str = "408 Obsidian + AI 学习系统"
    export_path: str | None = None
    resources: list[ManifestResource]
    audit_refs: list[str]
    no_secrets: bool
    preview_id: str | None = None
    selection_digest: str | None = None
    operation_receipt: OperationReceipt | None = None

    @field_validator("resources")
    @classmethod
    def require_resources(cls, value: list[ManifestResource]) -> list[ManifestResource]:
        if not value:
            raise ValueError("Manifest export requires at least one resource")
        return value

    @model_validator(mode="after")
    def validate_no_secrets(self) -> "ManifestExport":
        found = _contains_forbidden_key(self.model_dump())
        if found:
            raise ValueError(f"Manifest contains forbidden secret field: {found}")
        if not self.no_secrets:
            raise ValueError("Manifest no_secrets must be true after validation")
        return self


class ManifestPreview(BaseModel):
    preview_id: str
    selection_digest: str
    manifest: ManifestExport
    validation: ManifestValidation


class ResourceReadinessPreview(BaseModel):
    resource_id: str
    checked_at: datetime
    status: Literal["valid", "review", "blocked", "unavailable"]
    archive: ArchiveRecord | None = None
    archive_health: ArchiveHealth | None = None
    archive_scope: Literal["managed_file", "record_only", "unavailable", "ambiguous"]
    manifest_preview: ManifestPreview | None = None
    issues: list[ArchiveVerifyIssue] = Field(default_factory=list)


class ManifestSelectionRequest(BaseModel):
    resource_ids: list[str] | None = None

    @field_validator("resource_ids")
    @classmethod
    def reject_empty_or_duplicate_resource_ids(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return value
        if not value:
            raise ValueError("resource_ids must include at least one id when provided")
        if len(set(value)) != len(value):
            raise ValueError("resource_ids must not contain duplicates")
        return value


class ManifestExportRequest(ManifestSelectionRequest):
    preview_id: str | None = None
    selection_digest: str | None = None


class DevResetRequest(BaseModel):
    confirm: Literal["RESET_LOCAL_STATE"]


class DevResetResponse(BaseModel):
    status: Literal["reset"]
    cleared: dict[str, int]


class DiscoveryRunSummary(BaseModel):
    task: Task
    run: Run
    candidates: list[Candidate]
    adapter_outcomes: list[DiscoveryAdapterOutcome] = Field(default_factory=list)
    general_web_configured: bool = False
    search_plan: SearchPlan | None = None
    local_matches: list[LocalSearchMatch] = Field(default_factory=list)


class DiscoveryAdapterDescriptor(BaseModel):
    adapter_id: str = Field(min_length=1)
    display_name: str = Field(min_length=1)


class DiscoveryProviderScope(BaseModel):
    adapters: list[DiscoveryAdapterDescriptor]
    general_web_configured: bool = False
    connectors: list[SearchConnectorDescriptor] = Field(
        default_factory=list,
        exclude_if=lambda value: not value,
    )


class Dashboard(BaseModel):
    model_config = ConfigDict(use_enum_values=True)

    tasks: list[Task]
    candidates: list[Candidate]
    resources: list[Resource]
    dedupe_groups: list[DedupeGroupDetail] = Field(default_factory=list)
    audit_events: list[AuditEvent]
    source_adapters: list[SourceAdapter]
    account_metadata: list[AccountMetadata]
    focused_discovery: DiscoveryRunSummary | None = None
    discovery_scope: DiscoveryProviderScope
