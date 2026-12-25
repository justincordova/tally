import argparse
import getpass
import sys
from collections.abc import Sequence
from pathlib import Path

from cryptography.fernet import Fernet
from pydantic import ValidationError
from sqlalchemy.exc import OperationalError, ProgrammingError

from tally.config import get_settings
from tally.db import system_session
from tally.errors import TallyError
from tally.log import setup_logging
from tally.recurring import evaluate
from tally.security import MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH
from tally.services.auth import create_user as create_account
from tally.services.auth import find_user, reset_password
from tally.services.backup import restore_backup, run_backup
from tally.services.setup import prepare

MAX_EMAIL_LENGTH = 254


def say(message: str) -> None:
    sys.stdout.write(f"{message}\n")


def warn(message: str) -> None:
    sys.stderr.write(f"{message}\n")


def ask_password() -> str:
    password = getpass.getpass("Password: ")
    if not MIN_PASSWORD_LENGTH <= len(password) <= MAX_PASSWORD_LENGTH:
        raise TallyError(
            f"Use a password with {MIN_PASSWORD_LENGTH} to {MAX_PASSWORD_LENGTH} characters."
        )
    if getpass.getpass("Repeat password: ") != password:
        raise TallyError("The passwords don't match.")
    return password


def create_user(email: str) -> None:
    if get_settings().is_demo:
        raise TallyError("Demo mode creates its own user. Set APP_MODE to sandbox or production.")
    email = email.strip()
    if "@" not in email or len(email) > MAX_EMAIL_LENGTH:
        raise TallyError("Enter a valid email address.")
    with system_session() as db:
        user = find_user(db, email)
        if user is None:
            create_account(db, email, ask_password())
        else:
            say("That account exists. This sets a new password for it.")
            reset_password(db, user, ask_password())
        db.commit()
    if user is None:
        say(f"Created {email.lower()}.")
    else:
        say(f"Changed the password for {user.email}, and logged it out everywhere.")


def prepare_database() -> None:
    settings = get_settings()
    setup_logging(settings.log_level)
    with system_session() as db:
        prepare(db, settings)
        db.commit()


def back_up() -> None:
    settings = get_settings()
    setup_logging(settings.log_level)
    with system_session() as db:
        path = run_backup(db, settings)
    say(f"Backup saved to {path}")


def restore(path: Path) -> None:
    settings = get_settings()
    setup_logging(settings.log_level)
    restore_backup(path, settings)
    say("Restore finished.")


def generate_keys() -> None:
    say(f"TOKEN_ENCRYPTION_KEY={Fernet.generate_key().decode()}")
    say(f"BACKUP_ENCRYPTION_KEY={Fernet.generate_key().decode()}")
    warn("Add these to .env and save copies in a password manager, away from the backups.")


def evaluate_recurring() -> None:
    if not evaluate.FIXTURES.exists():
        raise TallyError("The labeled examples are missing. Run this from a copy of the repo.")
    evaluate.main()


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="tally", description="Manage a Tally installation.")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("prepare", help="load first-run data (the api container does this)")
    user = commands.add_parser(
        "create-user", help="create an account, or set a new password for one"
    )
    user.add_argument("email")
    commands.add_parser("backup", help="save an encrypted backup now")
    restore_parser = commands.add_parser("restore", help="load a backup into an empty database")
    restore_parser.add_argument("file", type=Path)
    commands.add_parser("generate-keys", help="print new encryption keys for .env")
    commands.add_parser("evaluate-recurring", help="score recurring detection on labeled examples")
    return parser


def run_command(arguments: argparse.Namespace) -> None:
    match arguments.command:
        case "prepare":
            prepare_database()
        case "create-user":
            create_user(arguments.email)
        case "backup":
            back_up()
        case "restore":
            restore(arguments.file)
        case "generate-keys":
            generate_keys()
        case "evaluate-recurring":
            evaluate_recurring()


def main(argv: Sequence[str] | None = None) -> int:
    arguments = build_parser().parse_args(argv)
    try:
        run_command(arguments)
    except TallyError as error:
        warn(f"Error: {error}")
    except ValidationError as error:
        # Printing the whole error would show the database password.
        problems = [
            f"{'.'.join(map(str, e['loc']))} {e['msg'].removeprefix('Value error, ')}".strip()
            for e in error.errors()
        ]
        warn(f"Error: check your settings. {'; '.join(problems)}")
    except OperationalError:
        warn("Error: can't connect to the database. Check that it is running and DATABASE_URL.")
    except ProgrammingError:
        warn("Error: the database is not set up. Run `alembic upgrade head` first.")
    except KeyboardInterrupt, EOFError:
        warn("Cancelled.")
    else:
        return 0
    return 1
