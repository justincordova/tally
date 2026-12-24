class TallyError(Exception):
    """An expected problem with a message that is safe to show the user."""

    status_code = 400


class NotFoundError(TallyError):
    status_code = 404


class ConflictError(TallyError):
    status_code = 409


class BusyError(ConflictError):
    """Another job holds the sync lock, so this one did not start."""
