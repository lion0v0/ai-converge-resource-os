from __future__ import annotations

from datetime import datetime, timezone

from .schemas import (
    AccountMetadata,
    AdapterCapability,
    AdapterHealth,
    ArchiveRecord,
    AuditEvent,
    Candidate,
    DedupeGroup,
    DedupeMember,
    DedupeInfo,
    ProvenanceNode,
    Resource,
    RiskLevel,
    RoutingRule,
    Run,
    RunEvent,
    RunStatus,
    RunStep,
    SourceAdapter,
    StepStatus,
    Task,
    TaskStatus,
)


def dt(value: str) -> datetime:
    return datetime.fromisoformat(value).replace(tzinfo=timezone.utc)


RUNS = [
    Run(
        run_id="run_waiting_001",
        task_id="task_408_os_001",
        status=RunStatus.waiting_human,
        current_step="manual_authorization",
        retry_count=0,
        started_at=dt("2026-07-07T01:18:00"),
        finished_at=None,
        updated_at=dt("2026-07-07T01:24:00"),
    ),
    Run(
        run_id="run_successful_001",
        task_id="task_408_os_001",
        status=RunStatus.succeeded,
        current_step="archived",
        retry_count=0,
        started_at=dt("2026-07-07T01:16:00"),
        finished_at=dt("2026-07-07T01:31:00"),
        updated_at=dt("2026-07-07T01:31:00"),
    ),
]


RUN_STEPS = [
    RunStep(
        step_id="step_waiting_001",
        run_id="run_waiting_001",
        order_index=10,
        name="discover_candidates",
        status=StepStatus.succeeded,
        started_at=dt("2026-07-07T01:18:00"),
        finished_at=dt("2026-07-07T01:18:04"),
        duration_ms=4200,
    ),
    RunStep(
        step_id="step_waiting_002",
        run_id="run_waiting_001",
        order_index=20,
        name="manual_authorization",
        status=StepStatus.waiting_human,
        started_at=dt("2026-07-07T01:20:00"),
        redacted_message="Waiting for user authorization in the browser.",
        retryable=False,
    ),
    RunStep(
        step_id="step_success_001",
        run_id="run_successful_001",
        order_index=10,
        name="acquire_repository",
        status=StepStatus.succeeded,
        started_at=dt("2026-07-07T01:16:00"),
        finished_at=dt("2026-07-07T01:20:00"),
        duration_ms=240000,
    ),
    RunStep(
        step_id="step_success_002",
        run_id="run_successful_001",
        order_index=20,
        name="archive_and_verify",
        status=StepStatus.succeeded,
        started_at=dt("2026-07-07T01:20:00"),
        finished_at=dt("2026-07-07T01:31:00"),
        duration_ms=660000,
    ),
]


RUN_EVENTS = [
    RunEvent(
        event_id="evt_waiting_001",
        run_id="run_waiting_001",
        timestamp=dt("2026-07-07T01:18:01"),
        level="info",
        source="adapter.web",
        action="candidate_discovered",
        message="Found public course resource candidate.",
        redacted=True,
        correlation_id="corr_waiting_001",
        metadata={"resource_type": "pdf"},
    ),
    RunEvent(
        event_id="evt_waiting_002",
        run_id="run_waiting_001",
        timestamp=dt("2026-07-07T01:20:00"),
        level="warning",
        source="manual_relay",
        action="authorization_required",
        message="Manual authorization required before acquisition can continue.",
        redacted=True,
        correlation_id="corr_waiting_001",
        metadata={"reason": "needs_note"},
    ),
    RunEvent(
        event_id="evt_success_001",
        run_id="run_successful_001",
        timestamp=dt("2026-07-07T01:17:00"),
        level="info",
        source="adapter.github",
        action="clone_started",
        message="Repository acquisition started.",
        redacted=True,
        correlation_id="corr_success_001",
        metadata={"resource_type": "repo"},
    ),
    RunEvent(
        event_id="evt_success_002",
        run_id="run_successful_001",
        timestamp=dt("2026-07-07T01:31:00"),
        level="info",
        source="archive",
        action="integrity_verified",
        message="Archive integrity verified and manifest metadata prepared.",
        redacted=True,
        correlation_id="corr_success_001",
        metadata={"archive_id": "arch_res_os_002"},
    ),
]


ADAPTER_CAPABILITIES = {
    "web": AdapterCapability(
        search=True,
        metadata=True,
        acquire=True,
        manual_relay=True,
        dedupe=True,
        archive=True,
    ),
    "github": AdapterCapability(
        search=True,
        metadata=True,
        acquire=True,
        manual_relay=False,
        dedupe=True,
        archive=True,
    ),
}


ADAPTER_HEALTH = {
    "web": AdapterHealth(
        adapter_id="web",
        status="degraded",
        latest_run_id="run_waiting_001",
        latest_error="Waiting on manual authorization.",
        checked_at=dt("2026-07-07T01:24:00"),
        rate_limit_remaining=None,
    ),
    "github": AdapterHealth(
        adapter_id="github",
        status="healthy",
        latest_run_id="run_successful_001",
        latest_error=None,
        checked_at=dt("2026-07-07T01:31:00"),
        rate_limit_remaining=4872,
    ),
}


ARCHIVE_RECORDS = [
    ArchiveRecord(
        archive_id="arch_res_os_001",
        resource_id="res_os_001",
        local_path="E:/AIConverge/Archive/2026/os-scheduling.pdf",
        file_size=1843200,
        sha256="9f3c2b1a7e5d44c6b91a4d8a8f0b6e2d9f3c2b1a7e5d44c6b91a4d8a8f0b6e2d",
        mime_type="application/pdf",
        acquisition_method="manual_relay",
        integrity_status="warning",
        scan_status="clean",
        acquired_at=dt("2026-07-07T01:24:00"),
    ),
    ArchiveRecord(
        archive_id="arch_res_os_002",
        resource_id="res_os_002",
        local_path="E:/AIConverge/Archive/2026/linux-scheduler-lab",
        file_size=928400,
        sha256="2f8a6c4e9d1b40a4b3c5d7e8f90123452f8a6c4e9d1b40a4b3c5d7e8f9012345",
        mime_type="inode/directory",
        acquisition_method="direct",
        integrity_status="valid",
        scan_status="clean",
        acquired_at=dt("2026-07-07T01:29:00"),
    ),
]


VALIDATION_ONLY_RESOURCES = [
    Resource(
        resource_id="res_invalid_sha_001",
        title="Invalid checksum fixture",
        resource_type="pdf",
        local_path="E:/AIConverge/Archive/2026/invalid-checksum.pdf",
        sha256="invalid-sha-placeholder",
        source_url="https://open.example.edu/invalid-checksum.pdf",
        source_name="Open Course Index",
        authorization_note="Fixture used to exercise manifest validation blocking.",
        audit_ref="audit_validation_invalid_sha",
        provenance=[
            ProvenanceNode(
                label="validation fixture",
                detail="Used only by manifest quality gate tests.",
                timestamp=dt("2026-07-07T01:40:00"),
            )
        ],
        dedupe=DedupeInfo(group_id=None, similarity=0.0, action="keep"),
        metadata={"fixture": "manifest-validation"},
        acquired_at=dt("2026-07-07T01:40:00"),
        exported=False,
        risk_level=RiskLevel.warning,
    )
]


TASKS = [
    Task(
        task_id="task_408_os_001",
        title="408 真题解析公开资料",
        task_type="keyword",
        status=TaskStatus.waiting_human,
        current_stage="Manifest 打包",
        risk_level=RiskLevel.warning,
        created_at=dt("2026-07-07T01:10:00"),
        updated_at=dt("2026-07-07T01:24:00"),
    )
]


ROUTING_RULES = [
    RoutingRule(
        rule_id="route_authorization_attention",
        priority=10,
        label="授权注意",
        route="manual_relay",
        reason_code="authorization_attention",
        explanation="授权范围仍需用户确认，敏感登录或验证步骤必须人工接力。",
    ),
    RoutingRule(
        rule_id="route_risk_review",
        priority=20,
        label="风险复核",
        route="risk_review",
        reason_code="risk_attention",
        explanation="来源或内容风险尚未解除，需要先完成人工复核。",
    ),
    RoutingRule(
        rule_id="route_dedupe_review",
        priority=30,
        label="去重复核",
        route="dedupe_review",
        reason_code="duplicate_attention",
        explanation="候选与现有资源存在疑似重复，需要先确认保留依据。",
    ),
    RoutingRule(
        rule_id="route_direct_acquire",
        priority=40,
        label="直接获取准备",
        route="direct_acquire",
        reason_code="ready_for_direct_acquire",
        explanation="授权、风险与重复检查均未触发拦截，可进入后续获取计划。",
    ),
]


CANDIDATES = [
    Candidate(
        candidate_id="cand_os_pdf_001",
        task_id="task_408_os_001",
        title="操作系统：进程调度（完整版）",
        source_name="清华大学出版社",
        source_url="https://open.example.edu/os-scheduling.pdf",
        resource_type="pdf",
        trust_score=78,
        authorization_status="needs_note",
        duplicate_risk=RiskLevel.warning,
        risk_level=RiskLevel.warning,
        acquisition_method="manual_relay",
        updated_at=dt("2026-07-07T01:22:00"),
    ),
    Candidate(
        candidate_id="cand_linux_repo_002",
        task_id="task_408_os_001",
        title="linux-scheduler-lab",
        source_name="GitHub",
        source_url="https://github.com/example/linux-scheduler-lab",
        resource_type="repo",
        trust_score=86,
        authorization_status="authorized",
        duplicate_risk=RiskLevel.safe,
        risk_level=RiskLevel.safe,
        acquisition_method="direct",
        updated_at=dt("2026-07-07T01:21:00"),
    ),
]

CANDIDATES.extend(
    [
        Candidate(
            candidate_id="cand_os_web_003",
            task_id="task_408_os_001",
            title="Operating Systems: Three Easy Pieces notes",
            source_name="Public course notes",
            source_url="https://open.example.edu/ostep-notes",
            resource_type="web",
            trust_score=91,
            authorization_status="authorized",
            duplicate_risk=RiskLevel.info,
            risk_level=RiskLevel.safe,
            acquisition_method="direct",
            updated_at=dt("2026-07-07T01:23:00"),
        ),
        Candidate(
            candidate_id="cand_os_video_004",
            task_id="task_408_os_001",
            title="进程调度公开课节选",
            source_name="University Open Video",
            source_url="https://video.example.edu/os/process-scheduling",
            resource_type="video",
            trust_score=73,
            authorization_status="needs_note",
            duplicate_risk=RiskLevel.warning,
            risk_level=RiskLevel.warning,
            acquisition_method="metadata_only",
            updated_at=dt("2026-07-07T01:24:00"),
        ),
        Candidate(
            candidate_id="cand_os_book_005",
            task_id="task_408_os_001",
            title="操作系统概念学习提纲",
            source_name="Open Library Metadata",
            source_url="https://library.example.org/os-concepts-outline",
            resource_type="book",
            trust_score=69,
            authorization_status="unknown",
            duplicate_risk=RiskLevel.info,
            risk_level=RiskLevel.info,
            acquisition_method="manual_relay",
            updated_at=dt("2026-07-07T01:25:00"),
        ),
        Candidate(
            candidate_id="cand_os_repo_006",
            task_id="task_408_os_001",
            title="process-scheduler-visualizer",
            source_name="GitHub",
            source_url="https://github.com/example/process-scheduler-visualizer",
            resource_type="repo",
            trust_score=82,
            authorization_status="authorized",
            duplicate_risk=RiskLevel.safe,
            risk_level=RiskLevel.safe,
            acquisition_method="direct",
            updated_at=dt("2026-07-07T01:26:00"),
        ),
        Candidate(
            candidate_id="cand_os_pdf_007",
            task_id="task_408_os_001",
            title="408 操作系统错题整理样例",
            source_name="Personal public note",
            source_url="https://notes.example.net/408-os-mistakes.pdf",
            resource_type="pdf",
            trust_score=58,
            authorization_status="needs_note",
            duplicate_risk=RiskLevel.warning,
            risk_level=RiskLevel.warning,
            acquisition_method="manual_relay",
            updated_at=dt("2026-07-07T01:27:00"),
        ),
        Candidate(
            candidate_id="cand_os_note_008",
            task_id="task_408_os_001",
            title="PV 操作与同步互斥速查",
            source_name="Public Markdown",
            source_url="https://md.example.org/os/pv-sync-cheatsheet",
            resource_type="note",
            trust_score=76,
            authorization_status="authorized",
            duplicate_risk=RiskLevel.info,
            risk_level=RiskLevel.safe,
            acquisition_method="direct",
            updated_at=dt("2026-07-07T01:28:00"),
        ),
    ]
)


PROVENANCE = [
    ProvenanceNode(label="来源发现", detail="Web 公开搜索", timestamp=dt("2026-07-07T01:18:00")),
    ProvenanceNode(label="授权确认", detail="需要人工说明", timestamp=dt("2026-07-07T01:20:00")),
    ProvenanceNode(label="本地归档", detail="等待 manifest 打包", timestamp=dt("2026-07-07T01:24:00")),
]


RESOURCES = [
    Resource(
        resource_id="res_os_001",
        title="操作系统：进程调度（完整版）",
        resource_type="pdf",
        local_path="E:/AIConverge/Archive/2026/os-scheduling.pdf",
        sha256="9f3c2b1a7e5d44c6b91a4d8a8f0b6e2d9f3c2b1a7e5d44c6b91a4d8a8f0b6e2d",
        source_url="https://open.example.edu/os-scheduling.pdf",
        source_name="清华大学出版社",
        authorization_note="公开页面可访问，需记录使用范围",
        audit_ref="audit_001",
        provenance=PROVENANCE,
        dedupe=DedupeInfo(group_id="dup_os_001", similarity=0.68, action="review"),
        metadata={"language": "zh", "pages": 42, "topic": "操作系统"},
        acquired_at=dt("2026-07-07T01:24:00"),
        exported=False,
        risk_level=RiskLevel.warning,
    )
]

RESOURCES.extend(
    [
        Resource(
            resource_id="res_os_002",
            title="linux-scheduler-lab",
            resource_type="repo",
            local_path="E:/AIConverge/Archive/2026/linux-scheduler-lab",
            sha256="2f8a6c4e9d1b40a4b3c5d7e8f90123452f8a6c4e9d1b40a4b3c5d7e8f9012345",
            source_url="https://github.com/example/linux-scheduler-lab",
            source_name="GitHub",
            authorization_note="Public repository; license note recorded.",
            audit_ref="audit_003",
            provenance=PROVENANCE,
            dedupe=DedupeInfo(group_id="dup_os_001", similarity=0.68, action="keep"),
            metadata={"language": "en", "topic": "scheduler", "files": 28},
            acquired_at=dt("2026-07-07T01:29:00"),
            exported=False,
            risk_level=RiskLevel.safe,
        ),
        Resource(
            resource_id="res_os_003",
            title="Operating Systems: Three Easy Pieces notes",
            resource_type="web",
            local_path="E:/AIConverge/Archive/2026/ostep-notes.html",
            sha256="8a7d6c5b4e3f2109b8c7d6e5f4a321098a7d6c5b4e3f2109b8c7d6e5f4a32109",
            source_url="https://open.example.edu/ostep-notes",
            source_name="Public course notes",
            authorization_note="Public educational page; source URL retained.",
            audit_ref="audit_004",
            provenance=PROVENANCE,
            dedupe=DedupeInfo(group_id="dup_os_002", similarity=0.34, action="keep"),
            metadata={"language": "en", "topic": "operating systems"},
            acquired_at=dt("2026-07-07T01:30:00"),
            exported=True,
            risk_level=RiskLevel.safe,
        ),
        Resource(
            resource_id="res_os_004",
            title="PV 操作与同步互斥速查",
            resource_type="note",
            local_path="E:/AIConverge/Archive/2026/pv-sync-cheatsheet.md",
            sha256="a1b2c3d4e5f67890123456789abcdef0a1b2c3d4e5f67890123456789abcdef0",
            source_url="https://md.example.org/os/pv-sync-cheatsheet",
            source_name="Public Markdown",
            authorization_note="Public note; human review not required.",
            audit_ref="audit_005",
            provenance=PROVENANCE,
            dedupe=DedupeInfo(group_id="dup_os_002", similarity=0.34, action="keep"),
            metadata={"language": "zh", "topic": "synchronization"},
            acquired_at=dt("2026-07-07T01:31:00"),
            exported=False,
            risk_level=RiskLevel.safe,
        ),
    ]
)

RESOURCES.extend(
    [
        Resource(
            resource_id="res_408_005",
            title="408 真题解析（2010-2024）",
            resource_type="pdf",
            local_path="E:/AIConverge/Archive/2026/408-past-papers.pdf",
            sha256="b1" * 32,
            source_url="https://open.example.edu/408-past-papers.pdf",
            source_name="Open Course Index",
            authorization_note="Public course page; source and usage scope retained.",
            audit_ref="audit_006",
            provenance=PROVENANCE,
            dedupe=DedupeInfo(group_id=None, similarity=0.18, action="keep"),
            metadata={"language": "zh", "topic": "408", "pages": 186},
            acquired_at=dt("2026-07-07T01:32:00"),
            exported=True,
            risk_level=RiskLevel.safe,
        ),
        Resource(
            resource_id="res_network_006",
            title="计算机网络知识图谱",
            resource_type="web",
            local_path="E:/AIConverge/Archive/2026/network-graph.html",
            sha256="c2" * 32,
            source_url="https://graph.example.edu/computer-network-map",
            source_name="Web crawl",
            authorization_note="Public web page; archived with original source URL.",
            audit_ref="audit_007",
            provenance=PROVENANCE,
            dedupe=DedupeInfo(group_id=None, similarity=0.22, action="keep"),
            metadata={"language": "zh", "topic": "computer networks", "items": 94},
            acquired_at=dt("2026-07-07T01:33:00"),
            exported=False,
            risk_level=RiskLevel.safe,
        ),
        Resource(
            resource_id="res_coa_007",
            title="组成原理实验讲义合集",
            resource_type="pdf",
            local_path="E:/AIConverge/Archive/2026/coa-lab-notes.pdf",
            sha256="d3" * 32,
            source_url="https://lab.example.edu/computer-organization-labs",
            source_name="University Lab Notes",
            authorization_note="Public lab notes; no credential material stored.",
            audit_ref="audit_008",
            provenance=PROVENANCE,
            dedupe=DedupeInfo(group_id=None, similarity=0.29, action="keep"),
            metadata={"language": "zh", "topic": "computer organization", "pages": 76},
            acquired_at=dt("2026-07-07T01:34:00"),
            exported=False,
            risk_level=RiskLevel.safe,
        ),
        Resource(
            resource_id="res_ds_008",
            title="数据结构题解仓库",
            resource_type="repo",
            local_path="E:/AIConverge/Archive/2026/ds-solutions",
            sha256="e4" * 32,
            source_url="https://github.com/example/ds-solutions",
            source_name="GitHub",
            authorization_note="Public repository; license note recorded.",
            audit_ref="audit_009",
            provenance=PROVENANCE,
            dedupe=DedupeInfo(group_id="dup_ds_001", similarity=0.91, action="review"),
            metadata={"language": "multi", "topic": "data structures", "files": 1842},
            acquired_at=dt("2026-07-07T01:35:00"),
            exported=False,
            risk_level=RiskLevel.safe,
        ),
        Resource(
            resource_id="res_zotero_009",
            title="Zotero 论文合集（CS）",
            resource_type="note",
            local_path="E:/AIConverge/Archive/2026/zotero-cs-reading.json",
            sha256="f5" * 32,
            source_url="https://zotero.example.org/groups/public-cs-reading",
            source_name="Zotero",
            authorization_note="User-authorized export; no credentials or session data retained.",
            audit_ref="audit_010",
            provenance=PROVENANCE,
            dedupe=DedupeInfo(group_id=None, similarity=0.16, action="keep"),
            metadata={"language": "multi", "topic": "papers", "items": 128},
            acquired_at=dt("2026-07-07T01:36:00"),
            exported=True,
            risk_level=RiskLevel.safe,
        ),
        Resource(
            resource_id="res_bilibili_010",
            title="B 站公开课字幕包",
            resource_type="video",
            local_path="E:/AIConverge/Archive/2026/bilibili-open-course-subs",
            sha256="a6" * 32,
            source_url="https://www.bilibili.com/video/BV1example",
            source_name="Bilibili",
            authorization_note="Public course metadata and subtitles; manual relay used when account access is required.",
            audit_ref="audit_011",
            provenance=PROVENANCE,
            dedupe=DedupeInfo(group_id=None, similarity=0.31, action="keep"),
            metadata={"language": "zh", "topic": "open course", "items": 36},
            acquired_at=dt("2026-07-07T01:37:00"),
            exported=False,
            risk_level=RiskLevel.warning,
        ),
        Resource(
            resource_id="res_dataset_011",
            title="公开数据集（汇总）",
            resource_type="web",
            local_path="E:/AIConverge/Archive/2026/public-datasets.md",
            sha256="b7" * 32,
            source_url="https://www.kaggle.com/datasets/example/public-cs-basics",
            source_name="Kaggle",
            authorization_note="Public dataset index; source license and URL retained.",
            audit_ref="audit_012",
            provenance=PROVENANCE,
            dedupe=DedupeInfo(group_id="dup_dataset_001", similarity=0.84, action="review"),
            metadata={"language": "en", "topic": "datasets", "items": 14},
            acquired_at=dt("2026-07-07T01:38:00"),
            exported=False,
            risk_level=RiskLevel.safe,
        ),
        Resource(
            resource_id="res_blog_012",
            title="技术博客合集（精选）",
            resource_type="web",
            local_path="E:/AIConverge/Archive/2026/selected-tech-blogs.html",
            sha256="c8" * 32,
            source_url="https://blogs.example.net/cs-selected",
            source_name="Web crawl",
            authorization_note="Public blog index; archived as metadata and source links.",
            audit_ref="audit_013",
            provenance=PROVENANCE,
            dedupe=DedupeInfo(group_id=None, similarity=0.19, action="keep"),
            metadata={"language": "zh", "topic": "technical blogs", "items": 52},
            acquired_at=dt("2026-07-07T01:39:00"),
            exported=False,
            risk_level=RiskLevel.safe,
        ),
    ]
)

RESOURCES.extend(
    [
        Resource(
            resource_id="res_ds_009",
            title="Data structures problem solutions mirror",
            resource_type="repo",
            local_path="catalog/2026/data-structures-solutions-mirror",
            sha256="d9" * 32,
            source_url="https://github.com/example/data-structures-solutions-mirror",
            source_name="GitHub",
            authorization_note="Public demonstration repository; license note recorded.",
            audit_ref="audit_014",
            provenance=PROVENANCE,
            dedupe=DedupeInfo(group_id="dup_ds_001", similarity=0.89, action="review"),
            metadata={"language": "multi", "topic": "data structures", "files": 1839},
            acquired_at=dt("2026-07-07T01:40:00"),
            exported=False,
            risk_level=RiskLevel.safe,
        ),
        Resource(
            resource_id="res_ds_010",
            title="Data structures practice solutions",
            resource_type="repo",
            local_path="catalog/2026/data-structures-practice-solutions",
            sha256="e0" * 32,
            source_url="https://gitlab.com/example/data-structures-practice-solutions",
            source_name="GitLab",
            authorization_note="Public demonstration repository; license note recorded.",
            audit_ref="audit_015",
            provenance=PROVENANCE,
            dedupe=DedupeInfo(group_id="dup_ds_001", similarity=0.88, action="review"),
            metadata={"language": "multi", "topic": "data structures", "files": 1841},
            acquired_at=dt("2026-07-07T01:41:00"),
            exported=False,
            risk_level=RiskLevel.safe,
        ),
        Resource(
            resource_id="res_dataset_013",
            title="Public computer science dataset index",
            resource_type="web",
            local_path="catalog/2026/public-cs-dataset-index.html",
            sha256="f1" * 32,
            source_url="https://data.example.org/public-computer-science-datasets",
            source_name="Public Data Index",
            authorization_note="Public demonstration index; source and usage scope retained.",
            audit_ref="audit_016",
            provenance=PROVENANCE,
            dedupe=DedupeInfo(group_id="dup_dataset_001", similarity=0.84, action="review"),
            metadata={"language": "en", "topic": "datasets", "items": 14},
            acquired_at=dt("2026-07-07T01:42:00"),
            exported=False,
            risk_level=RiskLevel.safe,
        ),
    ]
)


DEDUPE_GROUPS = [
    DedupeGroup(
        group_id="dup_os_001",
        evidence_summary="Scheduling subject and source metadata overlap.",
        similarity_source="mixed",
        created_at=dt("2026-07-07T01:24:00"),
    ),
    DedupeGroup(
        group_id="dup_os_002",
        evidence_summary="Operating systems notes cover the same synchronization topic.",
        similarity_source="title_source",
        created_at=dt("2026-07-07T01:30:00"),
    ),
    DedupeGroup(
        group_id="dup_ds_001",
        evidence_summary="Data structures solution repositories have overlapping titles and file counts.",
        similarity_source="mixed",
        created_at=dt("2026-07-07T01:35:00"),
    ),
    DedupeGroup(
        group_id="dup_dataset_001",
        evidence_summary="Public dataset indexes describe the same computer science collection.",
        similarity_source="title_source",
        created_at=dt("2026-07-07T01:38:00"),
    ),
]


DEDUPE_MEMBERS = [
    DedupeMember(
        group_id="dup_os_001",
        resource_id="res_os_001",
        similarity=0.68,
        evidence_summary="Scheduling topic metadata overlap.",
    ),
    DedupeMember(
        group_id="dup_os_001",
        resource_id="res_os_002",
        similarity=0.68,
        evidence_summary="Scheduler repository metadata overlap.",
    ),
    DedupeMember(
        group_id="dup_os_002",
        resource_id="res_os_003",
        similarity=0.34,
        evidence_summary="Operating systems synchronization notes overlap.",
    ),
    DedupeMember(
        group_id="dup_os_002",
        resource_id="res_os_004",
        similarity=0.34,
        evidence_summary="Synchronization reference overlaps the notes.",
    ),
    DedupeMember(
        group_id="dup_ds_001",
        resource_id="res_ds_008",
        similarity=0.91,
        evidence_summary="Data structures solution repository title overlap.",
    ),
    DedupeMember(
        group_id="dup_ds_001",
        resource_id="res_ds_009",
        similarity=0.89,
        evidence_summary="Mirrored solution repository metadata overlap.",
    ),
    DedupeMember(
        group_id="dup_ds_001",
        resource_id="res_ds_010",
        similarity=0.88,
        evidence_summary="Practice solution repository title overlap.",
    ),
    DedupeMember(
        group_id="dup_dataset_001",
        resource_id="res_dataset_011",
        similarity=0.84,
        evidence_summary="Public dataset index topic overlap.",
    ),
    DedupeMember(
        group_id="dup_dataset_001",
        resource_id="res_dataset_013",
        similarity=0.84,
        evidence_summary="Computer science dataset index metadata overlap.",
    ),
]


AUDIT_EVENTS = [
    AuditEvent(
        event_id="audit_001",
        timestamp=dt("2026-07-07T01:18:00"),
        actor="system",
        action="发现候选",
        task_or_resource="task_408_os_001",
        result="ok",
        duration_ms=1200,
        detail="发现 2 条候选资源",
    ),
    AuditEvent(
        event_id="audit_002",
        timestamp=dt("2026-07-07T01:22:00"),
        actor="system",
        action="等待人工接力",
        task_or_resource="cand_os_pdf_001",
        result="warning",
        duration_ms=900,
        detail="需要用户确认授权范围",
    ),
]

AUDIT_EVENTS.extend(
    [
        AuditEvent(
            event_id="audit_003",
            timestamp=dt("2026-07-07T01:29:00"),
            actor="system",
            action="归档仓库",
            task_or_resource="res_os_002",
            result="ok",
            duration_ms=1840,
            detail="Public repository archived with license note.",
        ),
        AuditEvent(
            event_id="audit_004",
            timestamp=dt("2026-07-07T01:30:00"),
            actor="system",
            action="记录来源",
            task_or_resource="res_os_003",
            result="ok",
            duration_ms=740,
            detail="Source URL and provenance chain recorded.",
        ),
        AuditEvent(
            event_id="audit_005",
            timestamp=dt("2026-07-07T01:31:00"),
            actor="user",
            action="确认授权说明",
            task_or_resource="res_os_004",
            result="ok",
            duration_ms=620,
            detail="Human confirmation stored without secrets.",
        ),
    ]
)


SOURCE_ADAPTERS = [
    SourceAdapter(
        adapter_id="web",
        label="通用网页",
        category="Web",
        status="ready",
        capabilities={"search": True, "metadata": True, "acquire": True, "manual_relay": True},
        boundary_rules=["不保存密码", "不绕过验证码", "只处理授权资源"],
        last_run_at=dt("2026-07-07T01:18:00"),
    ),
    SourceAdapter(
        adapter_id="github",
        label="GitHub",
        category="Code",
        status="ready",
        capabilities={"search": True, "metadata": True, "acquire": True, "manual_relay": False},
        boundary_rules=["只处理公开或已授权仓库", "不抓取私密群"],
        last_run_at=dt("2026-07-07T01:17:00"),
    ),
]


ACCOUNT_METADATA = [
    AccountMetadata(
        site="GitHub",
        account_label="研究主号",
        external_password_manager_ref="1Password / GitHub-Research",
        sensitive_flow="登录 -> 邮箱验证 -> 2FA",
        last_relay_at=dt("2026-07-07T01:12:00"),
        notes="主要用于代码检索与仓库分析",
    )
]
