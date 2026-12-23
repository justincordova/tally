from collections.abc import Callable
from pathlib import Path

import pytest
from cryptography.fernet import Fernet
from sqlalchemy.orm import Session

from tally import cli
from tally.config import AppMode, Settings, get_settings
from tally.models import User
from tally.recurring import evaluate
from tally.security import verify_password

PASSWORD = "a long enough password"


@pytest.fixture
def sandbox(monkeypatch: pytest.MonkeyPatch) -> Settings:
    settings = get_settings().model_copy(update={"app_mode": AppMode.SANDBOX})
    monkeypatch.setattr(cli, "get_settings", lambda: settings)
    return settings


@pytest.fixture
def type_passwords(monkeypatch: pytest.MonkeyPatch) -> Callable[..., None]:
    def answer(*passwords: str) -> None:
        answers = iter(passwords)
        monkeypatch.setattr("getpass.getpass", lambda _: next(answers))

    return answer


def test_create_user_then_update_it(
    db: Session,
    sandbox: Settings,
    type_passwords: Callable[..., None],
    capsys: pytest.CaptureFixture[str],
) -> None:
    type_passwords(PASSWORD, PASSWORD)
    assert cli.main(["create-user", "Me@Example.com"]) == 0
    assert "Created me@example.com" in capsys.readouterr().out

    type_passwords("another long password", "another long password")
    assert cli.main(["create-user", "new@example.com"]) == 0
    assert "Updated the login to new@example.com" in capsys.readouterr().out
    user = db.get(User, 1)
    assert user is not None
    assert user.email == "new@example.com"
    assert verify_password("another long password", user.password_hash)


@pytest.mark.parametrize(
    ("email", "passwords", "message"),
    [
        ("me@example.com", ["elevenchars"], "12 to 1024"),
        ("me@example.com", [PASSWORD, "something different"], "don't match"),
        ("not-an-email", [], "valid email"),
    ],
)
def test_create_user_rejects_bad_input(
    db: Session,
    sandbox: Settings,
    type_passwords: Callable[..., None],
    capsys: pytest.CaptureFixture[str],
    email: str,
    passwords: list[str],
    message: str,
) -> None:
    type_passwords(*passwords)
    assert cli.main(["create-user", email]) == 1
    assert message in capsys.readouterr().err
    assert db.get(User, 1) is None


@pytest.mark.parametrize("command", [["create-user", "me@example.com"], ["backup"]])
def test_demo_mode_refuses(
    db: Session, capsys: pytest.CaptureFixture[str], command: list[str]
) -> None:
    assert cli.main(command) == 1
    assert "demo mode" in capsys.readouterr().err.lower()


def test_restore_without_a_key_explains_what_to_do(capsys: pytest.CaptureFixture[str]) -> None:
    assert cli.main(["restore", str(Path("missing.dump.enc"))]) == 1
    assert "BACKUP_ENCRYPTION_KEY" in capsys.readouterr().err


def test_generate_keys_prints_two_usable_keys(capsys: pytest.CaptureFixture[str]) -> None:
    assert cli.main(["generate-keys"]) == 0
    keys = dict(line.split("=", 1) for line in capsys.readouterr().out.splitlines())
    assert keys.keys() == {"TOKEN_ENCRYPTION_KEY", "BACKUP_ENCRYPTION_KEY"}
    assert len({Fernet(key) and key for key in keys.values()}) == 2


def test_bad_settings_do_not_print_the_database_password(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://u:hunter2@localhost/wrong")
    monkeypatch.setattr(cli, "get_settings", Settings)
    assert cli.main(["backup"]) == 1
    error = capsys.readouterr().err
    assert "needs database tally_demo" in error
    assert "hunter2" not in error


def test_evaluate_recurring_ignores_its_own_command_name(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    examples = tmp_path / "recurring.json"
    examples.write_text("[]")
    monkeypatch.setattr(evaluate, "FIXTURES", examples)
    monkeypatch.setattr("sys.argv", ["tally", "evaluate-recurring"])
    assert cli.main() == 0
    assert "Precision" in capsys.readouterr().out


def test_unknown_command_exits_with_an_error() -> None:
    with pytest.raises(SystemExit) as caught:
        cli.main(["unknown"])
    assert caught.value.code == 2
