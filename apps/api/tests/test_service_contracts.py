from __future__ import annotations

import inspect


def test_service_errors_have_safe_machine_readable_contracts_without_fastapi_dependency():
    from app.services import errors

    assert "fastapi" not in inspect.getsource(errors).lower()

    blocked = errors.ServiceBlocked("PUBLIC_DESTINATION_BLOCKED", "Public destination is not allowed.", retryable=False)
    conflict = errors.ServiceConflict("TASK_STATE_CONFLICT", "Task is not ready.", retryable=True)

    assert blocked.code == "PUBLIC_DESTINATION_BLOCKED"
    assert blocked.safe_message == "Public destination is not allowed."
    assert blocked.retryable is False
    assert conflict.code == "TASK_STATE_CONFLICT"
    assert conflict.retryable is True
    assert "password" not in repr(blocked).lower()


def test_service_ports_are_framework_independent_protocols():
    from app.services import ports

    source = inspect.getsource(ports).lower()
    assert "fastapi" not in source
    assert getattr(ports.AuditPort, "_is_protocol") is True
    assert getattr(ports.ManifestPort, "_is_protocol") is True
    assert getattr(ports.RunPort, "_is_protocol") is True
    assert getattr(ports.ArchivePort, "_is_protocol") is True
