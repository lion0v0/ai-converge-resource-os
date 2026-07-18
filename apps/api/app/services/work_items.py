from __future__ import annotations

from collections.abc import Callable
from datetime import datetime

from ..schemas import ArchiveRecord, AuditEvent, Candidate, Resource, Run, Task, TaskStatus, WorkItemBlocker, WorkItemPage, WorkItemView, WorkbenchSummary
from .errors import ServiceNotFound
from .timeline import TimelineService


class WorkItemQueryService:
    """Builds task-centered read models from explicit durable identifiers only."""

    def __init__(
        self,
        *,
        list_tasks: Callable[[], list[Task]],
        list_candidates: Callable[[], list[Candidate]],
        list_runs: Callable[[], list[Run]],
        list_resources: Callable[[], list[Resource]],
        list_archives: Callable[[], list[ArchiveRecord]],
        list_audit_events: Callable[[], list[AuditEvent]],
        now: Callable[[], datetime],
    ) -> None:
        self._list_tasks = list_tasks
        self._list_candidates = list_candidates
        self._list_runs = list_runs
        self._list_resources = list_resources
        self._list_archives = list_archives
        self._list_audit_events = list_audit_events
        self._now = now
        self._timeline = TimelineService()

    def get(self, task_id: str) -> WorkItemView:
        task = next((item for item in self._list_tasks() if item.task_id == task_id), None)
        if task is None:
            raise ServiceNotFound("WORK_ITEM_NOT_FOUND", "work item not found")
        return self._build(task)

    def page(self, *, limit: int, cursor: str | None) -> WorkItemPage:
        views = [self._build(task) for task in self._list_tasks()]
        result = self._timeline.page(
            views,
            timestamp_for=lambda item: item.task.updated_at,
            identifier_for=lambda item: item.task.task_id,
            limit=limit,
            cursor=cursor,
        )
        return WorkItemPage(items=result.items, next_cursor=result.next_cursor)

    def summary(self, *, queue_limit: int = 8) -> WorkbenchSummary:
        views = [self._build(task) for task in self._list_tasks()]
        recovery = sorted(
            (item for item in views if item.blockers),
            key=lambda item: (_recovery_priority(item), item.task.updated_at, item.task.task_id),
            reverse=True,
        )[:queue_limit]
        active = sorted(
            (item for item in views if not item.blockers and item.task.status not in _TERMINAL_STATUSES),
            key=lambda item: (item.task.updated_at, item.task.task_id),
            reverse=True,
        )[:queue_limit]
        return WorkbenchSummary(
            recovery_queue=recovery,
            active_queue=active,
            counts={
                "total": len(views),
                "recovery": len([item for item in views if item.blockers]),
                "active": len([item for item in views if not item.blockers and item.task.status not in _TERMINAL_STATUSES]),
                "partial": len([item for item in views if item.correlation_status == "partial"]),
            },
            server_time=self._now(),
        )

    def _build(self, task: Task) -> WorkItemView:
        candidates = [item for item in self._list_candidates() if item.task_id == task.task_id]
        runs = [item for item in self._list_runs() if item.task_id == task.task_id]
        candidate_ids = {item.candidate_id for item in candidates}
        run_ids = {item.run_id for item in runs}

        # Resources currently have no durable task foreign key. They remain absent
        # from this read model until the correlated import/acquisition phase adds one.
        resources = [
            item
            for item in self._list_resources()
            if getattr(item, "task_id", None) == task.task_id
        ]
        resource_ids = {item.resource_id for item in resources}
        archives = [item for item in self._list_archives() if item.resource_id in resource_ids]

        missing_links: list[str] = []
        for run in runs:
            candidate_id = getattr(run, "candidate_id", None)
            if candidate_id is not None and candidate_id not in candidate_ids:
                missing_links.append(f"run_candidate:{run.run_id}")
        for resource in resources:
            candidate_id = getattr(resource, "candidate_id", None)
            run_id = getattr(resource, "run_id", None)
            if candidate_id is not None and candidate_id not in candidate_ids:
                missing_links.append(f"resource_candidate:{resource.resource_id}")
            if run_id is not None and run_id not in run_ids:
                missing_links.append(f"resource_run:{resource.resource_id}")

        durable_identifiers = {task.task_id, *candidate_ids, *run_ids, *resource_ids}
        durable_events = [
            item for item in self._list_audit_events() if item.task_or_resource in durable_identifiers
        ]
        last_event = max(durable_events, key=lambda item: (item.timestamp, item.event_id), default=None)
        blockers = _blockers_for(task)

        return WorkItemView(
            task=task,
            candidate_ids=sorted(candidate_ids),
            run_ids=sorted(run_ids),
            resource_ids=sorted(resource_ids),
            archive_ids=sorted(item.archive_id for item in archives),
            correlation_status="partial" if missing_links else "complete",
            missing_links=sorted(missing_links),
            blockers=blockers,
            next_action=_next_action_for(task),
            last_durable_event_id=last_event.event_id if last_event else None,
        )


def _next_action_for(task: Task) -> str:
    if task.status == TaskStatus.waiting_human and task.manual_relay_confirmation is not None:
        return "import_local_file"
    return {
        TaskStatus.draft: "start_discovery",
        TaskStatus.searching: "discover_candidates",
        TaskStatus.reviewing: "review_candidates",
        TaskStatus.confirmed: "acquire_resource",
        TaskStatus.acquiring: "monitor_acquisition",
        TaskStatus.waiting_human: "confirm_manual_relay",
        TaskStatus.verifying: "verify_archive",
        TaskStatus.archived: "prepare_manifest",
        TaskStatus.export_ready: "preview_manifest",
        TaskStatus.exported: "review_manifest",
        TaskStatus.partial_failure: "review_recovery",
        TaskStatus.failed: "review_recovery",
        TaskStatus.cancelled: "no_action",
    }[task.status]


_TERMINAL_STATUSES = {TaskStatus.exported, TaskStatus.cancelled}


def _blockers_for(task: Task) -> list[WorkItemBlocker]:
    if task.status == TaskStatus.waiting_human:
        if task.manual_relay_confirmation is not None:
            return [
                WorkItemBlocker(
                    code="LOCAL_FILE_IMPORT_REQUIRED",
                    message="Manual relay is confirmed; import the local file to continue.",
                    severity="warning",
                )
            ]
        return [
            WorkItemBlocker(
                code="MANUAL_RELAY_REQUIRED",
                message="Manual relay confirmation is required before local import can continue.",
                severity="warning",
            )
        ]
    if task.status in {TaskStatus.partial_failure, TaskStatus.failed}:
        return [
            WorkItemBlocker(
                code="RECOVERY_REQUIRED",
                message="The latest task attempt requires review before another action is taken.",
                severity="blocked",
                retryable=task.status == TaskStatus.partial_failure,
            )
        ]
    if task.status == TaskStatus.cancelled:
        return [
            WorkItemBlocker(
                code="TASK_CANCELLED",
                message="This task was cancelled and has no automatic next action.",
                severity="warning",
            )
        ]
    return []


def _recovery_priority(item: WorkItemView) -> int:
    codes = {blocker.code for blocker in item.blockers}
    if "RECOVERY_REQUIRED" in codes:
        return 3
    if "MANUAL_RELAY_REQUIRED" in codes:
        return 2
    return 1
