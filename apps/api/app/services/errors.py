from __future__ import annotations


class ServiceError(Exception):
    """A stable, redacted application-service error."""

    def __init__(
        self,
        code: str,
        safe_message: str,
        *,
        retryable: bool = False,
        operation_id: str | None = None,
    ) -> None:
        super().__init__(safe_message)
        self.code = code
        self.safe_message = safe_message
        self.retryable = retryable
        self.operation_id = operation_id


class ServiceNotFound(ServiceError):
    pass


class ServiceConflict(ServiceError):
    pass


class ServiceBlocked(ServiceError):
    pass


class ServicePersistenceError(ServiceError):
    pass
