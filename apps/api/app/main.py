from __future__ import annotations

import hashlib
import os
from pathlib import Path, PurePosixPath
from datetime import datetime, timedelta, timezone
from typing import Literal
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import FastAPI, File, Form, Header, HTTPException, Query, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .demo_data import (
    ACCOUNT_METADATA,
    ADAPTER_CAPABILITIES,
    ADAPTER_HEALTH,
    ARCHIVE_RECORDS,
    AUDIT_EVENTS,
    CANDIDATES,
    DEDUPE_GROUPS,
    DEDUPE_MEMBERS,
    RESOURCES,
    RUN_EVENTS,
    ROUTING_RULES,
    RUN_STEPS,
    RUNS,
    SOURCE_ADAPTERS,
    TASKS,
    VALIDATION_ONLY_RESOURCES,
)
from .manifest import build_manifest
from .discovery import (
    configured_public_adapter_ids,
    discover_public_candidates,
    execute_search_plan,
)
from .public_acquisition import download_public_resource
from .services.acquisition import AcquisitionService
from .services.errors import ServiceBlocked, ServiceConflict, ServiceError, ServiceNotFound, ServicePersistenceError
from .services.discovery import DiscoveryService
from .services.execution import ExecutionService
from .services.manifest import ManifestService
from .services.local_import import LocalImportService
from .services.manual_relay import ManualRelayService
from .services.operations import OperationService
from .services.local_search import search_local_resources
from .services.search_intent import parse_search_intent
from .services.search_planner import build_search_plan, describe_search_connectors
from .services.search_relay import SearchRelayService
from .services.timeline import TimelineService
from .services.work_items import WorkItemQueryService
from .services.workflow import CandidateWorkflowService
from .services.candidate_decisions import CandidateDecisionService
from .services.catalog import CatalogService
from .schemas import (
    AccountMetadata,
    ApiError,
    ApiErrorResponse,
    AuditEventPage,
    AdapterHealth,
    ArchiveHealth,
    ArchiveRecord,
    ArchiveVerifyIssue,
    ArchiveVerifyResult,
    LocalResourceImportResult,
    PublicDownloadResult,
    AuditEvent,
    Candidate,
    CandidateAdvanceRequest,
    CandidateAdvanceResult,
    CandidateDecisionBatchRequest,
    CandidateDecisionPreview,
    CandidateDecisionUpdateRequest,
    Dashboard,
    DiscoveryAdapterDescriptor,
    DiscoveryProviderScope,
    DiscoveryRunSummary,
    DedupeGroupDetail,
    DedupeKeeperDecisionRequest,
    DevResetRequest,
    DevResetResponse,
    ManifestValidation,
    ManifestPreview,
    ManifestExport,
    ManifestExportRequest,
    ManifestSelectionRequest,
    ManualRelayConfirmationResult,
    ManualRelayConfirmRequest,
    OperationReceipt,
    Resource,
    ResourceReadinessPreview,
    ResourceMetadataRestoreRequest,
    ResourceMetadataRevision,
    ResourceMetadataUpdateRequest,
    SearchPlanPreview,
    SearchPlanPreviewRequest,
    SearchRelaySourceRequest,
    SearchRelaySourceResult,
    RetentionPruneRequest,
    RetentionPruneResult,
    RetentionSettings,
    RetentionSettingsUpdateRequest,
    RiskLevel,
    RoutingRule,
    Run,
    RunEventPage,
    RunStatus,
    RunEvent,
    RunStep,
    WorkbenchSummary,
    WorkItemPage,
    WorkItemView,
    Task,
    TaskCreateRequest,
    TaskDiscoveryResult,
    TaskStatus,
    TaskStatusUpdateRequest,
)
from .storage import (
    add_account_metadata,
    add_imported_resource,
    add_task,
    append_audit_event,
    append_run_event,
    DedupeGroupNotFound,
    DedupeKeeperNotMember,
    DedupeResolutionConflict,
    ResourceMetadataNotFound,
    ResourceMetadataRevisionNotFound,
    ResourceMetadataVersionConflict,
    get_adapter_health_by_id,
    get_archive_health,
    get_archive_record_by_id,
    get_dedupe_group_detail,
    get_resource_by_id,
    get_retention_settings,
    get_candidate_decision_records,
    get_operation_receipt,
    get_operation_receipt_by_key,
    get_run_by_id,
    get_task_overrides,
    init_storage,
    list_account_metadata,
    list_archive_health,
    list_archive_records,
    list_audit_events,
    list_created_tasks,
    list_discovered_candidates,
    list_dedupe_group_details,
    list_manifest_validations,
    list_run_events,
    list_run_steps,
    list_runs,
    list_resource_metadata_revisions,
    list_source_adapter_records,
    list_resources,
    list_routing_rules,
    reset_local_state,
    prune_retained_logs,
    persist_planned_discovery_completion,
    persist_manifest_export_completion,
    persist_search_relay_attachment,
    persist_candidate_workflow_advance,
    persist_archive_verification_completion,
    save_adapter_health,
    save_archive_health,
    save_operation_receipt,
    save_manifest_validation,
    save_run,
    save_run_step,
    cancel_run_and_task_with_audit,
    seed_operational_data,
    seed_resource_catalog,
    set_candidate_decision_with_audit,
    set_task_override,
    set_task_override_with_audit,
    resolve_dedupe_keeper,
    route_candidate,
    replace_discovered_candidates,
    seed_routing_rules,
    restore_resource_metadata_revision,
    update_resource_metadata,
    update_retention_settings,
    update_operation_receipt,
)

app = FastAPI(title="AI Converge Resource OS API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173", "http://127.0.0.1:5175", "http://localhost:5175"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

MAX_LOCAL_IMPORT_BYTES = 256 * 1024 * 1024
ALLOWED_TASK_TRANSITIONS = {
    TaskStatus.draft: {TaskStatus.searching, TaskStatus.cancelled},
    TaskStatus.searching: {
        TaskStatus.reviewing,
        TaskStatus.waiting_human,
        TaskStatus.partial_failure,
        TaskStatus.failed,
        TaskStatus.cancelled,
    },
    TaskStatus.reviewing: {TaskStatus.searching, TaskStatus.confirmed, TaskStatus.partial_failure, TaskStatus.failed, TaskStatus.cancelled},
    TaskStatus.confirmed: {TaskStatus.acquiring, TaskStatus.partial_failure, TaskStatus.failed, TaskStatus.cancelled},
    TaskStatus.acquiring: {TaskStatus.waiting_human, TaskStatus.verifying, TaskStatus.partial_failure, TaskStatus.failed, TaskStatus.cancelled},
    TaskStatus.waiting_human: {
        TaskStatus.searching,
        TaskStatus.reviewing,
        TaskStatus.acquiring,
        TaskStatus.verifying,
        TaskStatus.cancelled,
    },
    TaskStatus.verifying: {TaskStatus.archived, TaskStatus.partial_failure, TaskStatus.failed, TaskStatus.cancelled},
    TaskStatus.archived: {TaskStatus.export_ready},
    TaskStatus.export_ready: {TaskStatus.exported},
    TaskStatus.partial_failure: {TaskStatus.searching, TaskStatus.acquiring, TaskStatus.failed, TaskStatus.cancelled},
    TaskStatus.failed: {TaskStatus.searching, TaskStatus.cancelled},
    TaskStatus.exported: set(),
    TaskStatus.cancelled: set(),
}
init_storage(ACCOUNT_METADATA)
seed_operational_data(
    RUNS,
    RUN_STEPS,
    RUN_EVENTS,
    SOURCE_ADAPTERS,
    ADAPTER_CAPABILITIES,
    ADAPTER_HEALTH,
    ARCHIVE_RECORDS,
    AUDIT_EVENTS,
)
seed_resource_catalog(RESOURCES, DEDUPE_GROUPS, DEDUPE_MEMBERS)
seed_routing_rules(ROUTING_RULES)


def candidates_with_decisions() -> list[Candidate]:
    stored_decisions = get_candidate_decision_records()
    generated = generated_candidates_for_tasks(list_created_tasks())
    candidates: list[Candidate] = []
    for candidate in [*generated, *CANDIDATES]:
        stored = stored_decisions.get(candidate.candidate_id)
        update: dict[str, object] = {"routing": route_candidate(candidate)}
        if stored is not None:
            update["decision"] = stored.decision
            update["updated_at"] = max(candidate.updated_at, stored.updated_at)
        candidates.append(candidate.model_copy(update=update))
    return candidates


def generated_candidates_for_tasks(tasks: list[Task]) -> list[Candidate]:
    candidates: list[Candidate] = []
    discovered_by_task: dict[str, list[Candidate]] = {}
    for candidate in list_discovered_candidates():
        discovered_by_task.setdefault(candidate.task_id, []).append(candidate)
    for task in tasks:
        if task.task_type in {"known_path", "manual_link"} and task.source_url:
            candidates.append(manual_path_candidate(task, task.source_url))
        elif task.task_type == "keyword":
            candidates.extend(discovered_by_task.get(task.task_id, []))
    return candidates


def keyword_candidates(task: Task) -> list[Candidate]:
    safe_task_path = task.task_id.replace("_", "-")
    title = task.title
    return [
        Candidate(
            candidate_id=f"cand_{task.task_id}_001",
            task_id=task.task_id,
            title=f"Open course note: {title}",
            source_name="Open Course Index",
            source_url=f"https://open.example.edu/resource-os/generated/{safe_task_path}/course-note",
            resource_type="web",
            trust_score=84,
            authorization_status="authorized",
            duplicate_risk=RiskLevel.info,
            risk_level=RiskLevel.safe,
            acquisition_method="direct",
            updated_at=task.updated_at,
        ),
        Candidate(
            candidate_id=f"cand_{task.task_id}_002",
            task_id=task.task_id,
            title=f"Reference PDF: {title}",
            source_name="Public PDF Mirror",
            source_url=f"https://open.example.edu/resource-os/generated/{safe_task_path}/reference.pdf",
            resource_type="pdf",
            trust_score=72,
            authorization_status="needs_note",
            duplicate_risk=RiskLevel.warning,
            risk_level=RiskLevel.warning,
            acquisition_method="manual_relay",
            updated_at=task.updated_at,
        ),
        Candidate(
            candidate_id=f"cand_{task.task_id}_003",
            task_id=task.task_id,
            title=f"Code companion: {title}",
            source_name="GitHub",
            source_url=f"https://github.com/example/resource-os-{safe_task_path}",
            resource_type="repo",
            trust_score=79,
            authorization_status="authorized",
            duplicate_risk=RiskLevel.info,
            risk_level=RiskLevel.safe,
            acquisition_method="direct",
            updated_at=task.updated_at,
        ),
    ]


def manual_path_candidate(task: Task, source_url: str) -> Candidate:
    parsed = urlsplit(source_url)
    return Candidate(
        candidate_id=f"cand_{task.task_id}_001",
        task_id=task.task_id,
        title=task.title,
        source_name=parsed.hostname or parsed.netloc,
        source_url=source_url,
        resource_type=resource_type_for_url(source_url),
        trust_score=68,
        authorization_status="needs_note",
        duplicate_risk=RiskLevel.info,
        risk_level=RiskLevel.warning,
        acquisition_method="manual_relay",
        updated_at=task.updated_at,
    )


def candidate_lookup(candidate_id: str) -> Candidate | None:
    return next((item for item in candidates_with_decisions() if item.candidate_id == candidate_id), None)


def find_candidate(candidate_id: str) -> Candidate:
    candidate = candidate_lookup(candidate_id)
    if not candidate:
        raise HTTPException(status_code=404, detail="candidate not found")
    return candidate


def resource_type_for_url(source_url: str):
    parsed = urlsplit(source_url)
    path = parsed.path.lower()
    host = (parsed.hostname or "").lower()
    if path.endswith(".pdf"):
        return "pdf"
    if "github.com" in host:
        return "repo"
    if path.endswith((".md", ".markdown", ".txt")):
        return "note"
    if path.endswith((".mp4", ".mov", ".webm")):
        return "video"
    return "web"


def resource_type_for_filename(filename: str):
    lowered = filename.lower()
    if lowered.endswith(".pdf"):
        return "pdf"
    if lowered.endswith((".md", ".markdown", ".txt")):
        return "note"
    if lowered.endswith((".mp4", ".mov", ".webm")):
        return "video"
    if lowered.endswith((".zip", ".tar", ".gz")):
        return "repo"
    return "web"


def retained_audit_events():
    cutoff = datetime.now(timezone.utc) - timedelta(days=get_retention_settings().audit_retention_days)
    return list_audit_events(cutoff)


def all_tasks() -> list[Task]:
    overrides = get_task_overrides()
    return [overrides.get(task.task_id, task) for task in [*list_created_tasks(), *TASKS]]


def task_lookup(task_id: str) -> Task | None:
    return next((item for item in all_tasks() if item.task_id == task_id), None)


def latest_discovery_run(task_id: str | None = None) -> Run | None:
    discovery_runs = [
        run
        for run in list_runs()
        if run.run_type == "discovery" and (task_id is None or run.task_id == task_id)
    ]
    return max(discovery_runs, key=lambda run: (run.started_at, run.updated_at, run.run_id), default=None)


def scoped_candidates(
    *,
    task_id: str,
    run_id: str | None,
    scope: Literal["current", "history", "all"],
) -> list[Candidate]:
    task_candidates = [candidate for candidate in candidates_with_decisions() if candidate.task_id == task_id]
    if scope == "all":
        return task_candidates
    selected_run_id = run_id or (latest.run_id if (latest := latest_discovery_run(task_id)) else None)
    if selected_run_id is None:
        return task_candidates
    if scope == "history":
        return [candidate for candidate in task_candidates if candidate.discovery_run_id != selected_run_id]
    return [candidate for candidate in task_candidates if candidate.discovery_run_id == selected_run_id]


def focused_discovery_summary() -> DiscoveryRunSummary | None:
    run = latest_discovery_run()
    if run is None:
        return None
    task = task_lookup(run.task_id)
    if task is None:
        return None
    candidates = [
        candidate
        for candidate in candidates_with_decisions()
        if candidate.task_id == task.task_id and candidate.discovery_run_id == run.run_id
    ]
    return DiscoveryRunSummary(
        task=task,
        run=run,
        candidates=candidates,
        adapter_outcomes=run.adapter_outcomes,
        general_web_configured=run.general_web_configured,
        search_plan=run.search_plan,
        local_matches=(
            search_local_resources(list_resources(), run.search_plan.intent)
            if run.search_plan is not None
            else []
        ),
    )


def find_task(task_id: str) -> Task:
    task = task_lookup(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="task not found")
    return task


def task_stage_for_status(status: TaskStatus) -> str:
    return {
        TaskStatus.draft: "draft",
        TaskStatus.searching: "searching_candidates",
        TaskStatus.reviewing: "reviewing_candidates",
        TaskStatus.confirmed: "candidate_confirmed",
        TaskStatus.acquiring: "acquiring_resource",
        TaskStatus.waiting_human: "waiting_manual_relay",
        TaskStatus.verifying: "verifying_archive",
        TaskStatus.archived: "archived",
        TaskStatus.export_ready: "manifest_ready",
        TaskStatus.exported: "manifest_exported",
        TaskStatus.partial_failure: "partial_failure",
        TaskStatus.failed: "failed",
        TaskStatus.cancelled: "cancelled",
    }[status]


def transition_task_status(
    task: Task,
    target_status: TaskStatus,
    *,
    current_stage: str | None = None,
) -> Task:
    if target_status == task.status:
        return task
    allowed_targets = ALLOWED_TASK_TRANSITIONS.get(task.status, set())
    if target_status not in allowed_targets:
        raise HTTPException(
            status_code=409,
            detail=f"invalid task transition: {task.status.value} -> {target_status.value}",
        )
    updated = task.model_copy(
        update={
            "status": target_status,
            "current_stage": current_stage or task_stage_for_status(target_status),
            "updated_at": datetime.now(timezone.utc),
        }
    )
    return set_task_override(updated)


def record_audit_event(
    *,
    actor: str,
    action: str,
    task_or_resource: str,
    result: str = "ok",
    detail: str,
    duration_ms: int = 0,
    event_id: str | None = None,
):
    return append_audit_event(
        AuditEvent(
            event_id=event_id or f"audit_{uuid4().hex[:12]}",
            timestamp=datetime.now(timezone.utc),
            actor=actor,
            action=action,
            task_or_resource=task_or_resource,
            result=result,
            duration_ms=duration_ms,
            redacted=True,
            detail=detail,
        )
    )


def audit_result_for_status(status: str) -> str:
    return "ok" if status == "valid" else status


def managed_archive_path(local_path: str) -> Path | None:
    logical_path = PurePosixPath(local_path)
    if not logical_path.parts or logical_path.parts[0] != "archive":
        return None
    relative_path = Path(*logical_path.parts[1:])
    if not relative_path.parts or ".." in relative_path.parts:
        return None
    archive_root = Path(os.environ.get("RESOURCE_OS_ARCHIVE_DIR", "data/archive")).resolve()
    candidate = (archive_root / relative_path).resolve()
    return candidate if archive_root == candidate.parent or archive_root in candidate.parents else None


def archive_file_issues(record: ArchiveRecord) -> list[ArchiveVerifyIssue]:
    file_path = managed_archive_path(record.local_path)
    if file_path is None:
        return []
    if not file_path.is_file():
        return [ArchiveVerifyIssue(code="archive_file_missing", message="Managed archive file is missing.", severity="blocked")]

    actual_size = file_path.stat().st_size
    if actual_size != record.file_size:
        return [ArchiveVerifyIssue(code="file_size_mismatch", message="Managed archive file size no longer matches its record.", severity="blocked")]

    digest = hashlib.sha256()
    with file_path.open("rb") as source:
        while chunk := source.read(64 * 1024):
            digest.update(chunk)
    if digest.hexdigest() != record.sha256:
        return [ArchiveVerifyIssue(code="sha256_mismatch", message="Managed archive checksum no longer matches its record.", severity="blocked")]
    return []


def execution_service() -> ExecutionService:
    return ExecutionService(
        list_runs=list_runs,
        get_run=get_run_by_id,
        list_steps=list_run_steps,
        list_events=list_run_events,
        save_run=save_run,
        get_archive=get_archive_record_by_id,
        archive_file_issues=archive_file_issues,
        save_archive_health=save_archive_health,
        record_audit=record_audit_event,
        now=lambda: datetime.now(timezone.utc),
        get_task=task_lookup,
        commit_cancel=cancel_run_and_task_with_audit,
        get_resource=get_resource_by_id,
        commit_archive_verification=persist_archive_verification_completion,
    )


def catalog_service() -> CatalogService:
    return CatalogService(
        get_resource=get_resource_by_id,
        list_archives=list_archive_records,
        get_archive_health=get_archive_health,
        preview_manifest=lambda resource_ids: manifest_service().preview(resource_ids),
        archive_scope=lambda record: "managed_file" if managed_archive_path(record.local_path) is not None else "record_only",
        now=lambda: datetime.now(timezone.utc),
    )


def configured_discovery_adapter_ids() -> list[str]:
    return configured_public_adapter_ids()


def discovery_provider_scope() -> DiscoveryProviderScope:
    display_names = {
        "github_public": "GitHub",
        "arxiv_public": "arXiv",
        "rss_public": "RSS",
        "searxng_public": "网页搜索",
    }
    adapter_ids = configured_discovery_adapter_ids()
    return DiscoveryProviderScope(
        adapters=[
            DiscoveryAdapterDescriptor(
                adapter_id=adapter_id,
                display_name=display_names.get(adapter_id, adapter_id),
            )
            for adapter_id in adapter_ids
        ],
        general_web_configured="searxng_public" in adapter_ids,
        connectors=describe_search_connectors(adapter_ids),
    )


def build_task_search_plan(task: Task, plan_id: str, created_at: datetime):
    intent = task.search_intent or parse_search_intent(task.title)
    return build_search_plan(
        intent,
        configured_adapter_ids=configured_discovery_adapter_ids(),
        plan_id=plan_id,
        created_at=created_at,
        task_id=task.task_id,
    )


async def execute_task_search_plan(plan, resources, step_observer):
    return await execute_search_plan(plan, resources=resources, step_observer=step_observer)


def discovery_service() -> DiscoveryService:
    return DiscoveryService(
        get_task=task_lookup,
        discover_public=discover_public_candidates,
        replace_candidates=replace_discovered_candidates,
        transition_task=transition_task_status,
        candidates_for_task=lambda task_id: [
            item for item in candidates_with_decisions() if item.task_id == task_id
        ],
        record_audit=record_audit_event,
        save_run=save_run,
        save_run_step=save_run_step,
        append_run_event=append_run_event,
        active_adapter_ids=configured_discovery_adapter_ids,
        build_plan=build_task_search_plan,
        execute_plan=execute_task_search_plan,
        list_resources=list_resources,
        persist_planned_completion=persist_planned_discovery_completion,
        get_run=get_run_by_id,
        identifier=lambda prefix: f"{prefix}_{uuid4().hex[:12]}",
        now=lambda: datetime.now(timezone.utc),
    )


def search_relay_service() -> SearchRelayService:
    return SearchRelayService(
        get_task=task_lookup,
        list_runs=list_runs,
        list_candidates=lambda task_id: [
            candidate for candidate in candidates_with_decisions() if candidate.task_id == task_id
        ],
        list_steps=list_run_steps,
        persist_attachment=persist_search_relay_attachment,
        identifier=lambda prefix: f"{prefix}_{uuid4().hex[:12]}",
        now=lambda: datetime.now(timezone.utc),
    )


def acquisition_service() -> AcquisitionService:
    archive_root = Path(os.environ.get("RESOURCE_OS_ARCHIVE_DIR", "data/archive")).resolve()
    return AcquisitionService(
        get_candidate=candidate_lookup,
        get_task=task_lookup,
        transition_task=lambda task, target, stage: transition_task_status(
            task,
            target,
            current_stage=stage,
        ),
        save_run=save_run,
        download=lambda url, destination_root: download_public_resource(
            url,
            destination_root=destination_root,
        ),
        persist_resource=add_imported_resource,
        record_audit=record_audit_event,
        archive_root=archive_root,
        resource_type_for_filename=resource_type_for_filename,
        identifier=lambda prefix: f"{prefix}_{uuid4().hex[:12]}",
        now=lambda: datetime.now(timezone.utc),
        list_runs=list_runs,
    )


def timeline_service() -> TimelineService:
    return TimelineService()


def work_item_query_service() -> WorkItemQueryService:
    return WorkItemQueryService(
        list_tasks=all_tasks,
        list_candidates=candidates_with_decisions,
        list_runs=list_runs,
        list_resources=list_resources,
        list_archives=list_archive_records,
        list_audit_events=retained_audit_events,
        now=lambda: datetime.now(timezone.utc),
    )


def operation_service() -> OperationService:
    return OperationService(
        find_by_key=get_operation_receipt_by_key,
        get_by_id=get_operation_receipt,
        save=save_operation_receipt,
        update=update_operation_receipt,
        identifier=lambda: f"op_{uuid4().hex[:16]}",
        now=lambda: datetime.now(timezone.utc),
    )


def candidate_decision_service() -> CandidateDecisionService:
    return CandidateDecisionService(
        list_candidates=candidates_with_decisions,
        apply_decision_with_audit=set_candidate_decision_with_audit,
        operations=operation_service(),
    )


def local_import_service() -> LocalImportService:
    archive_root = Path(os.environ.get("RESOURCE_OS_ARCHIVE_DIR", "data/archive")).resolve()
    return LocalImportService(
        get_task=task_lookup,
        get_candidate=candidate_lookup,
        get_run=get_run_by_id,
        get_resource=get_resource_by_id,
        list_archives=list_archive_records,
        persist_resource=add_imported_resource,
        operations=operation_service(),
        archive_root=archive_root,
        max_bytes=MAX_LOCAL_IMPORT_BYTES,
        resource_type_for_filename=resource_type_for_filename,
        identifier=lambda prefix: f"{prefix}_{uuid4().hex[:12]}",
        now=lambda: datetime.now(timezone.utc),
    )


def manual_relay_service() -> ManualRelayService:
    return ManualRelayService(
        get_task=task_lookup,
        get_candidate=candidate_lookup,
        get_run=get_run_by_id,
        save_task_with_audit=set_task_override_with_audit,
        operations=operation_service(),
        identifier=lambda prefix: f"{prefix}_{uuid4().hex[:12]}",
        now=lambda: datetime.now(timezone.utc),
    )


def safe_service_error_response(error: ServiceError, status_code: int) -> JSONResponse:
    payload = ApiErrorResponse(
        error=ApiError(
            code=error.code,
            message=error.safe_message,
            retryable=error.retryable,
            operation_id=error.operation_id,
        ),
        detail=error.safe_message,
    )
    return JSONResponse(status_code=status_code, content=payload.model_dump(mode="json", exclude_none=True))


def manifest_service() -> ManifestService:
    export_root = Path(os.environ.get("RESOURCE_OS_MANIFEST_EXPORT_DIR", "data/exports")).resolve()
    return ManifestService(
        list_resources=list_resources,
        list_validation_fixtures=lambda: VALIDATION_ONLY_RESOURCES,
        list_archives=list_archive_records,
        list_audit_events=list_audit_events,
        archive_file_issues=archive_file_issues,
        save_validation=save_manifest_validation,
        operations=operation_service(),
        record_audit=lambda **entry: record_audit_event(actor="system", **entry),
        build_manifest=build_manifest,
        export_root=export_root,
        validation_id_factory=lambda: f"validation_{uuid4().hex[:12]}",
        list_tasks=all_tasks,
        commit_export_completion=persist_manifest_export_completion,
    )


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "mode": "local"}


@app.get("/api/dashboard", response_model=Dashboard)
def dashboard() -> Dashboard:
    return Dashboard(
        tasks=all_tasks(),
        candidates=candidates_with_decisions(),
        resources=list_resources(),
        dedupe_groups=list_dedupe_group_details(),
        audit_events=retained_audit_events(),
        source_adapters=SOURCE_ADAPTERS,
        account_metadata=list_account_metadata(),
        focused_discovery=focused_discovery_summary(),
        discovery_scope=discovery_provider_scope(),
    )


def candidate_workflow_service() -> CandidateWorkflowService:
    return CandidateWorkflowService(
        get_task=task_lookup,
        get_candidate=candidate_lookup,
        get_run=get_run_by_id,
        persist=persist_candidate_workflow_advance,
        operations=operation_service(),
        identifier=lambda prefix: f"{prefix}_{uuid4().hex[:12]}",
        now=lambda: datetime.now(timezone.utc),
    )


@app.get("/api/work-items", response_model=WorkItemPage)
def work_items(
    limit: int = Query(default=50, ge=1, le=100),
    cursor: str | None = None,
) -> WorkItemPage:
    try:
        return work_item_query_service().page(limit=limit, cursor=cursor)
    except ServiceBlocked as error:
        raise HTTPException(status_code=400, detail=error.safe_message) from error


@app.get("/api/work-items/{task_id}", response_model=WorkItemView)
def work_item(task_id: str) -> WorkItemView:
    try:
        return work_item_query_service().get(task_id)
    except ServiceNotFound as error:
        raise HTTPException(status_code=404, detail=error.safe_message) from error


@app.get("/api/workbench/summary", response_model=WorkbenchSummary)
def workbench_summary() -> WorkbenchSummary:
    return work_item_query_service().summary()


@app.get("/api/tasks")
def tasks():
    return all_tasks()


@app.post("/api/discovery/plan", response_model=SearchPlanPreview)
def preview_discovery_plan(payload: SearchPlanPreviewRequest) -> SearchPlanPreview:
    intent = (
        parse_search_intent(payload.query, include_local=payload.include_local)
        if payload.query is not None
        else payload.intent.model_copy(update={"include_local": payload.include_local})
    )
    plan = build_search_plan(
        intent,
        configured_adapter_ids=configured_discovery_adapter_ids(),
        plan_id=f"plan_preview_{uuid4().hex[:12]}",
        created_at=datetime.now(timezone.utc),
    )
    return SearchPlanPreview(intent=intent, plan=plan)


@app.post("/api/tasks", response_model=Task)
def create_task(payload: TaskCreateRequest) -> Task:
    now = datetime.now(timezone.utc)
    is_path_task = payload.task_type in {"known_path", "manual_link"}
    search_intent = (
        payload.search_intent or parse_search_intent(payload.title)
        if payload.task_type == "keyword"
        else None
    )
    task = Task(
        task_id=f"task_{uuid4().hex[:12]}",
        title=payload.title,
        task_type=payload.task_type,
        source_url=payload.source_url,
        status=TaskStatus.waiting_human if is_path_task else TaskStatus.searching,
        current_stage="等待人工接力" if is_path_task else "搜索候选资源",
        risk_level=RiskLevel.warning if is_path_task else RiskLevel.info,
        created_at=now,
        updated_at=now,
        search_intent=search_intent,
    )
    saved = add_task(task)
    record_audit_event(
        actor="user",
        action="task_created",
        task_or_resource=saved.task_id,
        detail=f"Task created with type {saved.task_type}.",
    )
    return saved


@app.patch("/api/tasks/{task_id}/status", response_model=Task)
def update_task_status(task_id: str, payload: TaskStatusUpdateRequest) -> Task:
    task = find_task(task_id)
    updated = transition_task_status(task, payload.status)
    if updated.status != task.status:
        record_audit_event(
            actor="user",
            action="task_status_transitioned",
            task_or_resource=task_id,
            detail=f"Task status changed from {task.status.value} to {updated.status.value}.",
        )
    return updated


def _confirm_legacy_manual_relay(task_id: str) -> Task:
    task = find_task(task_id)
    if task.status != TaskStatus.waiting_human:
        raise HTTPException(status_code=409, detail="task is not waiting for manual relay")
    now = datetime.now(timezone.utc)
    updated = task.model_copy(
        update={
            "status": TaskStatus.acquiring,
            "current_stage": "监听授权下载",
            "updated_at": now,
        }
    )
    saved = set_task_override(updated)
    record_audit_event(
        actor="user",
        action="manual_relay_confirmed",
        task_or_resource=task_id,
        detail="Manual relay completed; acquisition may continue without storing credentials.",
    )
    return saved


@app.post("/api/tasks/{task_id}/relay/confirm", response_model=Task | ManualRelayConfirmationResult)
def confirm_manual_relay(
    task_id: str,
    payload: ManualRelayConfirmRequest | None = None,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key", min_length=1),
) -> Task | ManualRelayConfirmationResult | JSONResponse:
    if payload is None and idempotency_key is None:
        return _confirm_legacy_manual_relay(task_id)
    if payload is None or idempotency_key is None:
        raise HTTPException(
            status_code=422,
            detail="candidate_id and Idempotency-Key are required together for correlated manual relay confirmation",
        )
    try:
        return manual_relay_service().confirm(
            task_id=task_id,
            request=payload,
            idempotency_key=idempotency_key,
        )
    except ServiceNotFound as error:
        raise HTTPException(status_code=404, detail=error.safe_message) from error
    except ServiceConflict as error:
        return safe_service_error_response(error, status_code=409)
    except ServicePersistenceError as error:
        return safe_service_error_response(error, status_code=500)


@app.post(
    "/api/tasks/{task_id}/relay/source",
    response_model=SearchRelaySourceResult,
    status_code=status.HTTP_201_CREATED,
)
def attach_search_relay_source(
    task_id: str,
    payload: SearchRelaySourceRequest,
) -> SearchRelaySourceResult:
    try:
        return search_relay_service().attach_source(task_id, payload)
    except ServiceNotFound as error:
        raise HTTPException(status_code=404, detail=error.safe_message) from error
    except ServiceConflict as error:
        status_code = 422 if error.code == "SEARCH_RELAY_SOURCE_DOMAIN_MISMATCH" else 409
        raise HTTPException(status_code=status_code, detail=error.safe_message) from error


@app.get("/api/candidates")
def candidates(
    task: str | None = None,
    run: str | None = None,
    scope: Literal["current", "history", "all"] = "current",
):
    if task is None:
        if run is not None:
            raise HTTPException(status_code=422, detail="task is required when run is provided")
        return candidates_with_decisions()
    return scoped_candidates(task_id=task, run_id=run, scope=scope)


@app.post("/api/candidate-decisions/preview", response_model=CandidateDecisionPreview)
def preview_candidate_decisions(payload: CandidateDecisionBatchRequest) -> CandidateDecisionPreview:
    return candidate_decision_service().preview(payload)


@app.post("/api/candidate-decisions", response_model=OperationReceipt)
def commit_candidate_decisions(
    payload: CandidateDecisionBatchRequest,
    idempotency_key: str = Header(alias="Idempotency-Key", min_length=1),
) -> OperationReceipt | JSONResponse:
    try:
        return candidate_decision_service().commit(payload, idempotency_key=idempotency_key)
    except ServiceConflict as error:
        return safe_service_error_response(error, status_code=409)


@app.post(
    "/api/tasks/{task_id}/candidates/{candidate_id}/advance",
    response_model=CandidateAdvanceResult,
)
def advance_candidate_workflow(
    task_id: str,
    candidate_id: str,
    payload: CandidateAdvanceRequest,
    idempotency_key: str = Header(alias="Idempotency-Key", min_length=1),
) -> CandidateAdvanceResult | JSONResponse:
    try:
        return candidate_workflow_service().advance(
            task_id=task_id,
            candidate_id=candidate_id,
            request=payload,
            idempotency_key=idempotency_key,
        )
    except ServiceNotFound as error:
        return safe_service_error_response(error, status_code=404)
    except ServiceConflict as error:
        return safe_service_error_response(error, status_code=409)
    except ServiceBlocked as error:
        return safe_service_error_response(error, status_code=422)
    except ServicePersistenceError as error:
        return safe_service_error_response(error, status_code=500)


@app.get("/api/operations/{operation_id}", response_model=OperationReceipt)
def get_operation(operation_id: str) -> OperationReceipt:
    try:
        return operation_service().get(operation_id)
    except ServiceNotFound as error:
        raise HTTPException(status_code=404, detail=error.safe_message) from error


@app.post("/api/tasks/{task_id}/discover", response_model=TaskDiscoveryResult)
async def discover_task_candidates(task_id: str) -> TaskDiscoveryResult:
    try:
        return await discovery_service().discover(task_id)
    except ServiceNotFound as error:
        raise HTTPException(status_code=404, detail=error.safe_message) from error
    except ServiceConflict as error:
        raise HTTPException(status_code=409, detail=error.safe_message) from error


@app.get("/api/routing-rules", response_model=list[RoutingRule])
def routing_rules() -> list[RoutingRule]:
    return list_routing_rules()


@app.patch("/api/candidates/{candidate_id}/decision", response_model=Candidate)
def update_candidate_decision(candidate_id: str, payload: CandidateDecisionUpdateRequest) -> Candidate:
    decision = payload.decision
    for candidate in candidates_with_decisions():
        if candidate.candidate_id == candidate_id:
            event = set_candidate_decision_with_audit(candidate_id, decision)
            return candidate.model_copy(update={"decision": decision, "updated_at": event.timestamp})
    raise HTTPException(status_code=404, detail="candidate not found")


@app.post(
    "/api/candidates/{candidate_id}/public-download",
    response_model=PublicDownloadResult,
    status_code=status.HTTP_201_CREATED,
)
async def public_download_candidate(candidate_id: str) -> PublicDownloadResult:
    try:
        return await acquisition_service().acquire(candidate_id)
    except ServiceNotFound as error:
        raise HTTPException(status_code=404, detail=error.safe_message) from error
    except ServiceConflict as error:
        raise HTTPException(status_code=409, detail=error.safe_message) from error
    except ServiceBlocked as error:
        raise HTTPException(status_code=422, detail=error.safe_message) from error
    except ServicePersistenceError as error:
        raise HTTPException(status_code=500, detail=error.safe_message) from error


@app.get("/api/resources", response_model=list[Resource])
def resources() -> list[Resource]:
    return list_resources()


@app.post("/api/resources/import-local", response_model=LocalResourceImportResult, status_code=status.HTTP_201_CREATED)
async def import_local_resource(
    file: UploadFile = File(...),
    title: str = Form(..., min_length=1, max_length=240),
    source_url: str = Form(...),
    source_name: str = Form(..., min_length=1, max_length=160),
    authorization_note: str = Form(..., min_length=1, max_length=600),
    task_id: str | None = Form(default=None, min_length=1),
    candidate_id: str | None = Form(default=None, min_length=1),
    run_id: str | None = Form(default=None),
    relay_confirmation_id: str | None = Form(default=None, min_length=1),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key", min_length=1),
) -> LocalResourceImportResult | JSONResponse:
    try:
        return await local_import_service().import_file(
            upload=file,
            title=title,
            source_url=source_url,
            source_name=source_name,
            authorization_note=authorization_note,
            task_id=task_id,
            candidate_id=candidate_id,
            run_id=run_id,
            relay_confirmation_id=relay_confirmation_id,
            idempotency_key=idempotency_key,
        )
    except ServiceConflict as error:
        return safe_service_error_response(error, status_code=409)
    except ServiceBlocked as error:
        return safe_service_error_response(
            error,
            status_code=413 if error.code == "LOCAL_IMPORT_TOO_LARGE" else 422,
        )
    except ServicePersistenceError as error:
        return safe_service_error_response(error, status_code=500)


@app.get("/api/resources/{resource_id}", response_model=Resource)
def resource_detail(resource_id: str) -> Resource:
    resource = get_resource_by_id(resource_id)
    if not resource:
        raise HTTPException(status_code=404, detail="resource not found")
    return resource


@app.get(
    "/api/resources/{resource_id}/metadata-revisions",
    response_model=list[ResourceMetadataRevision],
)
def resource_metadata_revisions(resource_id: str) -> list[ResourceMetadataRevision]:
    if not get_resource_by_id(resource_id):
        raise HTTPException(status_code=404, detail="resource not found")
    return list_resource_metadata_revisions(resource_id)


@app.patch("/api/resources/{resource_id}/metadata", response_model=Resource)
def update_resource_metadata_endpoint(
    resource_id: str, payload: ResourceMetadataUpdateRequest
) -> Resource:
    try:
        updated = update_resource_metadata(
            resource_id, payload.metadata, payload.expected_version
        )
    except ResourceMetadataNotFound:
        raise HTTPException(status_code=404, detail="resource not found")
    except ResourceMetadataVersionConflict:
        raise HTTPException(status_code=409, detail="resource metadata version is stale")
    return updated


@app.post(
    "/api/resources/{resource_id}/metadata-revisions/{revision_id}/restore",
    response_model=Resource,
)
def restore_resource_metadata_endpoint(
    resource_id: str,
    revision_id: str,
    payload: ResourceMetadataRestoreRequest,
) -> Resource:
    try:
        restored = restore_resource_metadata_revision(
            resource_id, revision_id, payload.expected_version
        )
    except ResourceMetadataNotFound:
        raise HTTPException(status_code=404, detail="resource not found")
    except ResourceMetadataRevisionNotFound:
        raise HTTPException(status_code=404, detail="resource metadata revision not found")
    except ResourceMetadataVersionConflict:
        raise HTTPException(status_code=409, detail="resource metadata version is stale")
    return restored


@app.get("/api/dedupe-groups", response_model=list[DedupeGroupDetail])
def dedupe_groups() -> list[DedupeGroupDetail]:
    return list_dedupe_group_details()


@app.get("/api/dedupe-groups/{group_id}", response_model=DedupeGroupDetail)
def dedupe_group_detail(group_id: str) -> DedupeGroupDetail:
    group = get_dedupe_group_detail(group_id)
    if not group:
        raise HTTPException(status_code=404, detail="dedupe group not found")
    return group


@app.post("/api/dedupe-groups/{group_id}/keeper", response_model=DedupeGroupDetail)
def select_dedupe_keeper(
    group_id: str, payload: DedupeKeeperDecisionRequest
) -> DedupeGroupDetail:
    try:
        resolved = resolve_dedupe_keeper(group_id, payload.keeper_resource_id)
    except DedupeGroupNotFound:
        raise HTTPException(status_code=404, detail="dedupe group not found")
    except DedupeKeeperNotMember:
        raise HTTPException(
            status_code=422,
            detail="keeper resource is not a member of this dedupe group",
        )
    except DedupeResolutionConflict:
        raise HTTPException(status_code=409, detail="dedupe group is already resolved")
    record_audit_event(
        actor="user",
        action="dedupe_keeper_selected",
        task_or_resource=group_id,
        detail="Dedupe keeper selected; catalog state updated without file operations.",
    )
    return resolved


@app.get("/api/audit-events")
def audit_events():
    return retained_audit_events()


@app.get("/api/audit-events/page", response_model=AuditEventPage)
def audit_event_page(
    cursor: str | None = None,
    limit: int = Query(default=50, ge=1, le=100),
    action: str | None = None,
    result: str | None = None,
) -> AuditEventPage:
    events = retained_audit_events()
    if action:
        events = [event for event in events if event.action == action]
    if result:
        events = [event for event in events if event.result == result]
    try:
        page = timeline_service().page(
            events,
            timestamp_for=lambda event: event.timestamp,
            identifier_for=lambda event: event.event_id,
            limit=limit,
            cursor=cursor,
        )
        return AuditEventPage(items=page.items, next_cursor=page.next_cursor)
    except ServiceBlocked as error:
        raise HTTPException(status_code=422, detail=error.safe_message) from error


@app.get("/api/runs", response_model=list[Run])
def runs() -> list[Run]:
    return execution_service().list_runs()


@app.get("/api/runs/{run_id}", response_model=Run)
def run_detail(run_id: str) -> Run:
    try:
        return execution_service().get_run(run_id)
    except ServiceNotFound as error:
        raise HTTPException(status_code=404, detail=error.safe_message) from error


@app.get("/api/runs/{run_id}/steps", response_model=list[RunStep])
def run_steps(run_id: str) -> list[RunStep]:
    try:
        return execution_service().list_steps(run_id)
    except ServiceNotFound as error:
        raise HTTPException(status_code=404, detail=error.safe_message) from error


@app.get("/api/runs/{run_id}/events", response_model=list[RunEvent])
def run_events(run_id: str) -> list[RunEvent]:
    try:
        return execution_service().list_events(run_id)
    except ServiceNotFound as error:
        raise HTTPException(status_code=404, detail=error.safe_message) from error


@app.get("/api/runs/{run_id}/events/page", response_model=RunEventPage)
def run_event_page(
    run_id: str,
    cursor: str | None = None,
    limit: int = Query(default=50, ge=1, le=100),
    level: str | None = None,
    source: str | None = None,
) -> RunEventPage:
    try:
        events = execution_service().list_events(run_id)
    except ServiceNotFound as error:
        raise HTTPException(status_code=404, detail=error.safe_message) from error
    if level:
        events = [event for event in events if event.level == level]
    if source:
        events = [event for event in events if event.source == source]
    try:
        page = timeline_service().page(
            events,
            timestamp_for=lambda event: event.timestamp,
            identifier_for=lambda event: event.event_id,
            limit=limit,
            cursor=cursor,
        )
        return RunEventPage(items=page.items, next_cursor=page.next_cursor)
    except ServiceBlocked as error:
        raise HTTPException(status_code=422, detail=error.safe_message) from error


@app.post("/api/runs/{run_id}/retry", response_model=Run)
def retry_run(run_id: str) -> Run:
    try:
        return execution_service().retry(run_id)
    except ServiceNotFound as error:
        raise HTTPException(status_code=404, detail=error.safe_message) from error
    except ServiceConflict as error:
        raise HTTPException(status_code=409, detail=error.safe_message) from error


@app.post(
    "/api/runs/{run_id}/steps/{source_id}/retry",
    response_model=TaskDiscoveryResult,
)
async def retry_discovery_source(run_id: str, source_id: str) -> TaskDiscoveryResult:
    try:
        return await discovery_service().retry_source(run_id, source_id)
    except ServiceNotFound as error:
        raise HTTPException(status_code=404, detail=error.safe_message) from error
    except ServiceConflict as error:
        raise HTTPException(status_code=409, detail=error.safe_message) from error


@app.post("/api/runs/{run_id}/cancel", response_model=Run)
def cancel_run(run_id: str) -> Run | JSONResponse:
    try:
        return execution_service().cancel(run_id)
    except ServiceNotFound as error:
        return safe_service_error_response(error, status_code=404)
    except ServiceConflict as error:
        return safe_service_error_response(error, status_code=409)
    except ServicePersistenceError as error:
        return safe_service_error_response(error, status_code=500)


@app.get("/api/settings/retention", response_model=RetentionSettings)
def retention_settings() -> RetentionSettings:
    return get_retention_settings()


@app.put("/api/settings/retention", response_model=RetentionSettings)
def update_retention_settings_endpoint(
    payload: RetentionSettingsUpdateRequest,
) -> RetentionSettings:
    return update_retention_settings(
        audit_retention_days=payload.audit_retention_days,
        run_event_retention_days=payload.run_event_retention_days,
    )


@app.post("/api/settings/retention/prune", response_model=RetentionPruneResult)
def prune_retention_logs(payload: RetentionPruneRequest) -> RetentionPruneResult:
    return prune_retained_logs(confirm=payload.confirm == "PRUNE_LOCAL_LOGS")


@app.get("/api/source-adapters")
def source_adapters():
    return [
        {
            **record["adapter"].model_dump(mode="json"),
            "capability": record["capability"].model_dump(mode="json"),
            "health": record["health"].model_dump(mode="json"),
        }
        for record in list_source_adapter_records()
    ]


@app.post("/api/source-adapters/{adapter_id}/health-check", response_model=AdapterHealth)
def source_adapter_health_check(adapter_id: str) -> AdapterHealth:
    adapter_ids = {record["adapter"].adapter_id for record in list_source_adapter_records()}
    if adapter_id not in adapter_ids:
        raise HTTPException(status_code=404, detail="adapter not found")
    health = get_adapter_health_by_id(adapter_id)
    if not health:
        raise HTTPException(status_code=404, detail="adapter health not found")
    updated = health.model_copy(update={"checked_at": datetime.now(timezone.utc)})
    saved = save_adapter_health(updated)
    record_audit_event(
        actor="system",
        action="adapter_health_checked",
        task_or_resource=adapter_id,
        detail="Adapter health check refreshed from local connector metadata.",
    )
    return saved


@app.get("/api/archive-records")
def archive_records():
    return list_archive_records()


@app.post("/api/resources/{resource_id}/readiness/preview", response_model=ResourceReadinessPreview)
def preview_resource_readiness(resource_id: str) -> ResourceReadinessPreview | JSONResponse:
    try:
        return catalog_service().preview_readiness(resource_id)
    except ServiceNotFound as error:
        return safe_service_error_response(error, status_code=404)


@app.get("/api/archive-health", response_model=list[ArchiveHealth])
def archive_health() -> list[ArchiveHealth]:
    return list_archive_health()


@app.get("/api/archive-records/{archive_id}")
def archive_record_detail(archive_id: str):
    try:
        return execution_service().get_archive(archive_id)
    except ServiceNotFound as error:
        raise HTTPException(status_code=404, detail=error.safe_message) from error


@app.post("/api/archive-records/{archive_id}/verify", response_model=ArchiveVerifyResult)
def verify_archive_record(archive_id: str) -> ArchiveVerifyResult:
    try:
        return execution_service().verify_archive(archive_id)
    except ServiceNotFound as error:
        raise HTTPException(status_code=404, detail=error.safe_message) from error
    except ServicePersistenceError as error:
        return safe_service_error_response(error, status_code=500)


@app.get("/api/account-metadata")
def account_metadata():
    return list_account_metadata()


@app.post("/api/account-metadata", response_model=AccountMetadata)
def create_account_metadata(payload: AccountMetadata) -> AccountMetadata:
    saved = add_account_metadata(payload)
    record_audit_event(
        actor="user",
        action="account_metadata_upserted",
        task_or_resource=f"{saved.site}:{saved.account_label}",
        detail="Account metadata was updated without storing secrets.",
    )
    return saved


@app.post("/api/manifest/exports", response_model=ManifestExport)
def export_manifest(
    payload: ManifestExportRequest | None = None,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key", min_length=1),
) -> ManifestExport | JSONResponse:
    has_preview_binding = payload is not None and bool(payload.preview_id or payload.selection_digest)
    if idempotency_key is None and not has_preview_binding:
        try:
            return manifest_service().export_legacy(payload.resource_ids if payload else None)
        except ServiceNotFound as error:
            return safe_service_error_response(error, status_code=404)
        except ServiceBlocked as error:
            return safe_service_error_response(error, status_code=409)
        except ServicePersistenceError as error:
            return safe_service_error_response(error, status_code=500)
    if payload is None or idempotency_key is None:
        return safe_service_error_response(
            ServiceConflict(
                "MANIFEST_EXPORT_CONTEXT_REQUIRED",
                "preview binding and Idempotency-Key are required for a correlated Manifest export",
            ),
            status_code=422,
        )
    try:
        return manifest_service().export(payload, idempotency_key=idempotency_key)
    except ServiceNotFound as error:
        return safe_service_error_response(error, status_code=404)
    except ServiceConflict as error:
        return safe_service_error_response(error, status_code=409)
    except ServiceBlocked as error:
        return safe_service_error_response(error, status_code=409)
    except ServicePersistenceError as error:
        return safe_service_error_response(error, status_code=500)


@app.post("/api/manifest/preview", response_model=ManifestPreview)
def preview_manifest(payload: ManifestSelectionRequest | None = None) -> ManifestPreview | JSONResponse:
    resource_ids = payload.resource_ids if payload else None
    try:
        return manifest_service().preview(resource_ids)
    except ServiceNotFound as error:
        return safe_service_error_response(error, status_code=404)


@app.post("/api/manifest/validate", response_model=ManifestValidation)
def validate_manifest(payload: ManifestSelectionRequest | None = None) -> ManifestValidation:
    resource_ids = payload.resource_ids if payload else None
    try:
        return manifest_service().validate_and_persist(resource_ids)
    except ServiceNotFound as error:
        raise HTTPException(status_code=404, detail=error.safe_message) from error


@app.get("/api/manifest/validations", response_model=list[ManifestValidation])
def manifest_validations() -> list[ManifestValidation]:
    return list_manifest_validations()


@app.post("/api/dev/reset-local-state", response_model=DevResetResponse)
def reset_dev_local_state(payload: DevResetRequest) -> DevResetResponse:
    _ = payload
    return DevResetResponse(
        status="reset",
        cleared=reset_local_state(
            ACCOUNT_METADATA,
            RUNS,
            RUN_STEPS,
            RUN_EVENTS,
            SOURCE_ADAPTERS,
            ADAPTER_CAPABILITIES,
            ADAPTER_HEALTH,
            ARCHIVE_RECORDS,
            AUDIT_EVENTS,
            RESOURCES,
            DEDUPE_GROUPS,
            DEDUPE_MEMBERS,
        ),
    )
