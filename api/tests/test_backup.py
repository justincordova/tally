import os
import shutil
import stat
import subprocess
from collections.abc import Iterator
from datetime import timedelta
from io import StringIO
from pathlib import Path

import pytest
from cryptography.fernet import Fernet
from factories import make_account, make_transaction
from pydantic import SecretStr
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from tally.clock import utc_now
from tally.config import AppMode, Settings, get_settings
from tally.db import get_engine
from tally.errors import ConflictError, TallyError
from tally.models import SyncRun, Transaction, UserSession
from tally.models.enums import RunKind, RunStatus
from tally.services import backup

DUMP = b"PGDMP pretend dump"


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    url = make_url(get_settings().database_url.get_secret_value()).set(database="tally_sandbox")
    return Settings(
        app_mode=AppMode.SANDBOX,
        database_url=SecretStr(url.render_as_string(hide_password=False)),
        backup_encryption_key=SecretStr(Fernet.generate_key().decode()),
        backup_dir=tmp_path / "backups",
    )


@pytest.fixture
def fake_dump(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(backup, "run_tool", lambda *_: DUMP)


@pytest.fixture
def broken_dump(monkeypatch: pytest.MonkeyPatch) -> None:
    def fail(*_: object) -> bytes:
        raise TallyError("pg_dump: error: connection failed")

    monkeypatch.setattr(backup, "run_tool", fail)


def add_run(db: Session, status: RunStatus, hours_ago: float) -> None:
    db.add(
        SyncRun(
            kind=RunKind.BACKUP, status=status, started_at=utc_now() - timedelta(hours=hours_ago)
        )
    )
    db.commit()


def install_tool(folder: Path, name: str, script: str) -> None:
    path = folder / name
    path.write_text(f"#!/bin/sh\n{script}\n")
    path.chmod(0o755)


@pytest.fixture
def postgres_tools(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Put real tools on the PATH, preferring the ones inside the test database's container.

    Their version always matches the server. The wrappers forward the environment, so the test
    also proves that the app passes the connection that way.
    """
    port = make_url(get_settings().database_url.get_secret_value()).port
    docker = shutil.which("docker")
    container = ""
    if docker:
        container = subprocess.run(
            [docker, "ps", "--filter", f"publish={port}", "--format", "{{.ID}}"],
            capture_output=True,
            text=True,
            check=False,
        ).stdout.strip()
    if container:
        folder = tmp_path / "bin"
        folder.mkdir()
        for name in ("pg_dump", "pg_restore"):
            variables = "-e PGUSER -e PGPASSWORD -e PGDATABASE"
            command = f'exec "{docker}" exec -i {variables} -e PGHOST=localhost {container} {name}'
            install_tool(folder, name, f'{command} "$@"')
        monkeypatch.setenv("PATH", f"{folder}{os.pathsep}{os.environ['PATH']}")
    elif not (shutil.which("pg_dump") and shutil.which("pg_restore")):
        pytest.skip("needs the test database in Docker, or pg_dump and pg_restore installed")


@pytest.fixture
def sandbox_copy(db: Session) -> Iterator[None]:
    """A tally_sandbox database with the same tables and rows as the test database."""
    account = make_account(db, name="Zoë's checking")
    make_transaction(db, account, "-1234.56", notes="kept")
    make_transaction(db, account, "0.10")
    db.add(UserSession(user_id=1, token_hash="x", csrf_token="x", expires_at=utc_now()))
    db.commit()
    db.close()
    get_engine().dispose()  # Postgres can only copy a database that nobody is using.
    run_sql(
        "DROP DATABASE IF EXISTS tally_sandbox", "CREATE DATABASE tally_sandbox TEMPLATE tally_demo"
    )
    yield
    run_sql("DROP DATABASE IF EXISTS tally_sandbox")


def run_sql(*statements: str) -> None:
    url = make_url(get_settings().database_url.get_secret_value()).set(database="postgres")
    engine = create_engine(url, isolation_level="AUTOCOMMIT")
    with engine.connect() as connection:
        for statement in statements:
            connection.execute(text(statement))
    engine.dispose()


def read_sandbox(settings: Settings) -> tuple[list[tuple[object, ...]], str | None]:
    engine = create_engine(settings.database_url.get_secret_value())
    with engine.connect() as connection:
        query = select(Transaction.id, Transaction.amount, Transaction.notes).order_by(
            Transaction.id
        )
        rows = [tuple(row) for row in connection.execute(query)]
        version = connection.scalar(text("SELECT version_num FROM alembic_version"))
    engine.dispose()
    return rows, version


def test_backup_restores_into_an_empty_database(
    sandbox_copy: None, postgres_tools: None, settings: Settings
) -> None:
    before = read_sandbox(settings)
    assert len(before[0]) == 2
    path = backup.create_backup(settings)
    with pytest.raises(ConflictError, match="not empty"):
        backup.restore_backup(path, settings)

    run_sql("DROP DATABASE tally_sandbox", "CREATE DATABASE tally_sandbox")
    backup.restore_backup(path, settings)
    assert read_sandbox(settings) == before
    engine = create_engine(settings.database_url.get_secret_value())
    with Session(engine) as restored:
        # Identity counters are restored too, so new rows do not collide with old ones.
        assert restored.scalar(select(func.count()).select_from(UserSession)) == 0
        account = make_account(restored, user_id=1)
        assert account.id == 2
    engine.dispose()


def test_failed_restore_leaves_the_database_empty(
    sandbox_copy: None, postgres_tools: None, settings: Settings
) -> None:
    dump = backup.run_tool(["pg_dump", "--format=custom"], settings)
    assert settings.backup_encryption_key is not None
    cipher = Fernet(settings.backup_encryption_key.get_secret_value())
    path = settings.backup_dir.parent / "cut.dump.enc"
    path.write_bytes(cipher.encrypt(backup.label(settings) + dump[: len(dump) * 3 // 4]))
    run_sql("DROP DATABASE tally_sandbox", "CREATE DATABASE tally_sandbox")
    with pytest.raises(TallyError):
        backup.restore_backup(path, settings)
    assert backup.is_empty(settings)


def test_backup_file_is_encrypted_and_private(settings: Settings, fake_dump: None) -> None:
    path = backup.create_backup(settings)
    assert settings.backup_encryption_key is not None
    assert DUMP not in path.read_bytes()
    assert Fernet(settings.backup_encryption_key.get_secret_value()).decrypt(path.read_bytes())
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert stat.S_IMODE(path.parent.stat().st_mode) == 0o700
    assert list(path.parent.iterdir()) == [path]


def test_password_is_passed_only_through_the_environment(
    settings: Settings, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    folder = tmp_path / "bin"
    folder.mkdir()
    install_tool(folder, "pg_dump", 'echo "PGDMP $PGPASSWORD $PGDATABASE args: $*"')
    monkeypatch.setenv("PATH", f"{folder}{os.pathsep}{os.environ['PATH']}")
    output = backup.run_tool(["pg_dump", "--format=custom"], settings).decode()
    assert output == "PGDMP tally tally_sandbox args: --format=custom\n"


def test_only_the_first_error_line_is_kept(
    settings: Settings, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    install_tool(tmp_path, "pg_dump", 'echo "pg_dump: error: no" >&2; echo "row data" >&2; exit 1')
    monkeypatch.setenv("PATH", f"{tmp_path}{os.pathsep}{os.environ['PATH']}")
    with pytest.raises(TallyError) as caught:
        backup.create_backup(settings)
    assert str(caught.value) == "pg_dump: error: no"


def test_missing_tool_is_explained(
    settings: Settings, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("PATH", str(tmp_path))
    with pytest.raises(TallyError, match="pg_dump is not installed"):
        backup.create_backup(settings)


def test_old_backups_are_removed_but_other_files_stay(settings: Settings, fake_dump: None) -> None:
    folder = settings.backup_dir
    folder.mkdir()
    old = [folder / f"tally_sandbox-202612{day:02}T000000Z.dump.enc" for day in range(1, 21)]
    other = [folder / "tally_production-20200101T000000Z.dump.enc", folder / "notes.txt"]
    for path in old + other:
        path.touch()
    newest = backup.create_backup(settings)
    assert set(folder.iterdir()) == {newest, *old[-13:], *other}


def test_new_backup_survives_a_clock_that_moved_back(settings: Settings, fake_dump: None) -> None:
    settings.backup_dir.mkdir()
    for day in range(1, 21):
        (settings.backup_dir / f"tally_sandbox-299912{day:02}T000000Z.dump.enc").touch()
    assert backup.create_backup(settings).exists()
    assert len(list(settings.backup_dir.iterdir())) == backup.KEEP


def test_failed_backup_deletes_nothing(settings: Settings, broken_dump: None) -> None:
    settings.backup_dir.mkdir()
    for day in range(1, 21):
        (settings.backup_dir / f"tally_sandbox-202612{day:02}T000000Z.dump.enc").touch()
    with pytest.raises(TallyError):
        backup.create_backup(settings)
    assert len(list(settings.backup_dir.iterdir())) == 20


@pytest.mark.parametrize(
    ("status", "hours_ago", "expected"),
    [
        (RunStatus.SUCCEEDED, 23, False),
        (RunStatus.SUCCEEDED, 25, True),
        (RunStatus.FAILED, 0.9, False),
        (RunStatus.FAILED, 1.1, True),
        (RunStatus.RUNNING, 0.1, False),
    ],
)
def test_backup_is_daily_and_waits_an_hour_after_a_failure(
    db: Session,
    settings: Settings,
    fake_dump: None,
    status: RunStatus,
    hours_ago: float,
    expected: bool,
) -> None:
    add_run(db, status, hours_ago)
    backup.run_backup_if_due(settings)
    assert settings.backup_dir.exists() is expected


def test_backup_runs_are_recorded(db: Session, settings: Settings, fake_dump: None) -> None:
    backup.run_backup_if_due(settings)
    run = db.scalars(select(SyncRun)).one()
    assert (run.kind, run.status) == (RunKind.BACKUP, RunStatus.SUCCEEDED)


def test_failures_are_recorded(db: Session, settings: Settings, broken_dump: None) -> None:
    backup.run_backup_if_due(settings)
    run = db.scalars(select(SyncRun)).one()
    assert (run.status, run.error) == (RunStatus.FAILED, "pg_dump: error: connection failed")


def test_backups_are_off_in_demo_mode_or_without_a_key(
    db: Session, settings: Settings, fake_dump: None
) -> None:
    keyless = settings.model_copy(update={"backup_encryption_key": None})
    demo = settings.model_copy(update={"app_mode": AppMode.DEMO})
    for off in (keyless, demo):
        backup.run_backup_if_due(off)
        with pytest.raises(TallyError):
            backup.create_backup(off)
    assert db.scalar(select(func.count()).select_from(SyncRun)) == 0


def test_restore_rejects_a_damaged_file_or_wrong_key(settings: Settings, tmp_path: Path) -> None:
    path = tmp_path / "x.dump.enc"
    path.write_bytes(Fernet(Fernet.generate_key()).encrypt(DUMP))
    with pytest.raises(TallyError, match="different key"):
        backup.restore_backup(path, settings)
    with pytest.raises(TallyError, match="no file"):
        backup.restore_backup(tmp_path / "missing", settings)


def test_restore_rejects_a_backup_from_another_mode(settings: Settings, tmp_path: Path) -> None:
    assert settings.backup_encryption_key is not None
    cipher = Fernet(settings.backup_encryption_key.get_secret_value())
    path = tmp_path / "x.dump.enc"
    path.write_bytes(cipher.encrypt(b"tally_production\n" + DUMP))
    with pytest.raises(TallyError, match="not from sandbox"):
        backup.restore_backup(path, settings)
    demo = get_settings().model_copy(
        update={"backup_encryption_key": settings.backup_encryption_key}
    )
    with pytest.raises(TallyError, match="demo mode"):
        backup.restore_backup(path, demo)


def test_a_bad_backup_key_is_explained(settings: Settings) -> None:
    broken = settings.model_copy(update={"backup_encryption_key": SecretStr("not-a-key")})
    with pytest.raises(TallyError, match="not a valid Fernet key"):
        backup.create_backup(broken)


def test_a_stuck_or_unusable_tool_is_explained(
    settings: Settings, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("PATH", str(tmp_path), prepend=os.pathsep)
    install_tool(tmp_path, "slow_tool", "exec sleep 5")
    monkeypatch.setattr(backup, "TIMEOUT_SECONDS", 0.1)
    with pytest.raises(TallyError, match="took too long"):
        backup.run_tool(["slow_tool"], settings)
    (tmp_path / "wrong_format").write_text("not a program")
    (tmp_path / "wrong_format").chmod(0o755)
    with pytest.raises(TallyError, match="can't be started"):
        backup.run_tool(["wrong_format"], settings)


def test_incomplete_dumps_and_unwritable_folders_are_reported(
    settings: Settings, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(backup, "run_tool", lambda *_: b"")
    with pytest.raises(TallyError, match="valid backup"):
        backup.create_backup(settings)
    monkeypatch.setattr(backup, "run_tool", lambda *_: DUMP)
    (tmp_path / "file").write_text("")
    blocked = settings.model_copy(update={"backup_dir": tmp_path / "file" / "backups"})
    with pytest.raises(TallyError, match="Can't write to the backup folder"):
        backup.create_backup(blocked)
    with pytest.raises(TallyError, match="Can't read"):
        backup.restore_backup(tmp_path, settings)
    with pytest.raises(TallyError, match="There is no file"):
        backup.restore_backup(tmp_path / "missing", settings)


def test_backup_results_are_logged(
    db: Session, settings: Settings, fake_dump: None, logs: StringIO
) -> None:
    backup.run_backup(db, settings)
    assert "INFO tally.services.backup [-] Backup saved to" in logs.getvalue()
    blocked = settings.model_copy(update={"backup_encryption_key": SecretStr("private-key")})
    with pytest.raises(TallyError):
        backup.run_backup(db, blocked)
    assert "ERROR tally.services.backup [-] Backup failed\nTraceback" in logs.getvalue()
    assert "private-key" not in logs.getvalue()
