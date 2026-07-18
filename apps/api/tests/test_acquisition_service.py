from __future__ import annotations

from datetime import datetime, timezone

import pytest

from app.public_acquisition import PublicAcquisitionResult
from app.schemas import Candidate, RiskLevel, RoutingDecision, Task, TaskStatus
from app.services.errors import ServicePersistenceError


@pytest.mark.anyio
async def test_acquisition_service_compensates_promoted_file_when_catalog_persistence_fails(tmp_path):
    from app.services.acquisition import AcquisitionService

    now = datetime(2026, 7, 10, 1, 0, tzinfo=timezone.utc)
    task = Task(
        task_id="task_acquisition_service",
        title="Public course note",
        task_type="keyword",
        status=TaskStatus.confirmed,
        current_stage="candidate_confirmed",
        risk_level=RiskLevel.info,
        created_at=now,
        updated_at=now,
    )
    candidate = Candidate(
        candidate_id="cand_acquisition_service",
        task_id=task.task_id,
        title="Public course note",
        source_name="Open Course Notes",
        source_url="https://public.example.edu/course-note.txt",
        resource_type="note",
        trust_score=90,
        authorization_status="authorized",
        duplicate_risk=RiskLevel.info,
        risk_level=RiskLevel.safe,
        acquisition_method="direct",
        decision="confirmed",
        routing=RoutingDecision(
            route="direct_acquire",
            rule_id="route_public_direct",
            reason_code="public_direct",
            explanation="Public direct acquisition is allowed.",
        ),
        updated_at=now,
    )
    saved_runs = []
    transitions = []
    audits = []

    def transition(current: Task, target: TaskStatus, stage: str | None = None) -> Task:
        transitions.append(target)
        return current.model_copy(update={"status": target, "current_stage": stage or target.value})

    async def download(_url: str, destination_root):
        destination_root.mkdir(parents=True, exist_ok=True)
        incoming = destination_root / "course-note.txt"
        incoming.write_bytes(b"public course note")
        return PublicAcquisitionResult(
            filename=incoming.name,
            file_path=incoming,
            file_size=incoming.stat().st_size,
            sha256="6f45b83caa8fafc72c5e127a7900df30b033e44ec1367dfc930eae66dfdc2d69",
            mime_type="text/plain",
            final_url="https://public.example.edu/course-note.txt",
        )

    service = AcquisitionService(
        get_candidate=lambda candidate_id: candidate if candidate_id == candidate.candidate_id else None,
        get_task=lambda task_id: task if task_id == task.task_id else None,
        transition_task=transition,
        save_run=lambda run: saved_runs.append(run) or run,
        download=download,
        persist_resource=lambda *_args: (_ for _ in ()).throw(RuntimeError("database unavailable")),
        record_audit=lambda **entry: audits.append(entry),
        archive_root=tmp_path / "archive",
        resource_type_for_filename=lambda _filename: "note",
        identifier=lambda prefix: f"{prefix}_service",
        now=lambda: now,
    )

    with pytest.raises(ServicePersistenceError, match="public acquisition persistence failed"):
        await service.acquire(candidate.candidate_id)

    assert [run.status.value for run in saved_runs] == ["running", "failed"]
    assert transitions == [TaskStatus.acquiring, TaskStatus.partial_failure]
    assert not list((tmp_path / "archive").rglob("*course-note.txt"))
    assert audits == [
        {
            "actor": "system",
            "action": "public_resource_acquisition_failed",
            "task_or_resource": candidate.candidate_id,
            "result": "failed",
            "detail": "Public acquisition persistence failed; promoted file was removed.",
        }
    ]
