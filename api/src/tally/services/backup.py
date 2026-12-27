"""Encrypted database backups. The unencrypted dump stays in memory and never touches the disk."""

import logging
import os
import subprocess
import tempfile
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken
from pydantic import SecretStr
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from tally.clock import utc_now
from tally.config import Settings, get_settings
from tally.db import CONNECT_TIMEOUT_SECONDS, system_session
from tally.errors import ConflictError, NotFoundError, TallyError
from tally.models.enums import RunKind
from tally.services import runs

KEEP = 14
SUFFIX = ".dump.enc"
TIMEOUT_SECONDS = 1800
UNEXPECTED_ERROR = "The backup stopped unexpectedly."

logger = logging.getLogger(__name__)


def backups_enabled(settings: Settings) -> bool:
    return not settings.is_demo and settings.backup_encryption_key is not None


def backup_cipher(settings: Settings) -> Fernet:
    if settings.backup_encryption_key is None:
        raise TallyError("Set BACKUP_ENCRYPTION_KEY first. `tally generate-keys` makes one.")
    try:
        return Fernet(settings.backup_encryption_key.get_secret_value())
    except ValueError:
        raise TallyError("BACKUP_ENCRYPTION_KEY is not a valid Fernet key.") from None


def postgres_environment(database_url: SecretStr) -> dict[str, str]:
    """Connection details for the Postgres tools. Command lines are visible to other processes."""
    url = make_url(database_url.get_secret_value())
    details = {
        "PGHOST": url.host,
        "PGPORT": str(url.port) if url.port else None,
        "PGUSER": url.username,
        "PGPASSWORD": url.password,
        "PGDATABASE": url.database,
    }
    return os.environ | {name: value for name, value in details.items() if value}


def run_tool(command: list[str], settings: Settings, data: bytes | None = None) -> bytes:
    tool = command[0]
    try:
        result = subprocess.run(  # noqa: S603
            command,
            input=data,
            stdin=subprocess.DEVNULL if data is None else None,
            capture_output=True,
            env=postgres_environment(settings.database_url),
            timeout=TIMEOUT_SECONDS,
            check=False,
        )
    except FileNotFoundError:
        raise TallyError(f"{tool} is not installed. Run this inside the api container.") from None
    except OSError as error:
        raise TallyError(f"{tool} can't be started: {error.strerror}.") from error
    except subprocess.TimeoutExpired:
        raise TallyError(f"{tool} took too long and was stopped.") from None
    if result.returncode != 0:
        # Later lines can quote table contents, so only the first one is safe to keep.
        lines = result.stderr.decode(errors="replace").splitlines()
        raise TallyError(next(iter(lines), f"{tool} failed without a message."))
    return result.stdout


def write_private(path: Path, data: bytes) -> None:
    """Write next to the target, then rename, so a crash never leaves half a backup."""
    handle, name = tempfile.mkstemp(dir=path.parent, prefix=".backup-")  # Created with mode 0600.
    temporary = Path(name)
    try:
        with os.fdopen(handle, "wb") as file:
            file.write(data)
            file.flush()
            os.fsync(file.fileno())
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def remove_old_backups(newest: Path, prefix: str) -> None:
    """Keep the newest backups. The one just written always stays, even if the clock moved back."""
    others = sorted(path for path in newest.parent.glob(f"{prefix}*{SUFFIX}") if path != newest)
    for path in others[: -(KEEP - 1)]:
        path.unlink()


def label(settings: Settings) -> bytes:
    """The first line inside the encryption, so a backup can only return to its own mode."""
    return f"tally_{settings.app_mode}\n".encode()


def create_backup(settings: Settings) -> Path:
    if settings.is_demo:
        raise TallyError("Backups are off in demo mode, because its data is generated.")
    cipher = backup_cipher(settings)
    dump = run_tool(["pg_dump", "--format=custom", "--no-owner", "--no-privileges"], settings)
    if not dump.startswith(b"PGDMP"):
        raise TallyError("pg_dump did not return a valid backup.")
    prefix = f"tally_{settings.app_mode}-"
    path = settings.backup_dir / f"{prefix}{utc_now():%Y%m%dT%H%M%S%fZ}{SUFFIX}"
    try:
        settings.backup_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        write_private(path, cipher.encrypt(label(settings) + dump))
        remove_old_backups(path, prefix)
    except OSError as error:
        raise TallyError(f"Can't write to the backup folder: {error.strerror}.") from error
    return path


def run_backup(db: Session, settings: Settings) -> Path:
    """Create a backup and record it. Commits, so the run is visible while it is in progress."""
    run = runs.start_run(db, RunKind.BACKUP)
    db.commit()
    try:
        path = create_backup(settings)
    except BaseException as error:
        runs.fail_run(run, str(error) if isinstance(error, TallyError) else UNEXPECTED_ERROR)
        db.commit()
        logger.error("Backup failed", exc_info=error)
        raise
    runs.finish_run(run)
    db.commit()
    logger.info("Backup saved to %s", path)
    return path


def run_backup_if_due(settings: Settings | None = None) -> None:
    """Back up once a day. The scheduler calls this often, so a sleeping Mac catches up."""
    settings = settings or get_settings()
    if not backups_enabled(settings):
        return
    with system_session() as db:
        if not runs.is_due(runs.latest_run(db, RunKind.BACKUP), utc_now()):
            return
        try:
            run_backup(db, settings)
        except TallyError:
            return  # It is already logged and recorded, and is tried again in an hour.


def is_empty(settings: Settings) -> bool:
    engine = create_engine(
        settings.database_url.get_secret_value(),
        poolclass=NullPool,
        connect_args={"connect_timeout": CONNECT_TIMEOUT_SECONDS},
    )
    with engine.connect() as connection:
        found = connection.scalar(
            text(
                "SELECT EXISTS (SELECT FROM pg_class c JOIN pg_namespace n"
                " ON n.oid = c.relnamespace WHERE n.nspname <> 'information_schema'"
                " AND n.nspname NOT LIKE 'pg\\_%')"
            )
        )
    return not found


def restore_backup(path: Path, settings: Settings) -> None:
    """Load a backup into an empty database. Existing data is never replaced."""
    cipher = backup_cipher(settings)
    if settings.is_demo:
        raise TallyError("Real data cannot be restored into demo mode.")
    try:
        encrypted = path.read_bytes()
    except FileNotFoundError:
        raise NotFoundError(f"There is no file at {path}.") from None
    except OSError as error:
        raise TallyError(f"Can't read {path}: {error.strerror}.") from error
    try:
        content = cipher.decrypt(encrypted)
    except InvalidToken:
        raise TallyError("The file is damaged, or it was made with a different key.") from None
    if not content.startswith(label(settings)):
        raise TallyError(f"This backup is not from {settings.app_mode} mode.")
    dump = content.removeprefix(label(settings))
    if not is_empty(settings):
        raise ConflictError("The database is not empty. Restore only into a new, empty database.")
    database = make_url(settings.database_url.get_secret_value()).database
    command = ["pg_restore", "--no-owner", "--no-privileges", "--single-transaction"]
    logger.info("Restoring a backup into the empty database")
    run_tool([*command, f"--dbname={database}"], settings, dump)
    # Someone may have logged out, or changed a password, since the backup was made.
    engine = create_engine(settings.database_url.get_secret_value(), poolclass=NullPool)
    with engine.begin() as connection:
        connection.execute(text("DELETE FROM sessions"))
