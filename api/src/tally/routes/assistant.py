import re
from collections.abc import Callable, Iterator
from functools import partial
from typing import Annotated, Any, ClassVar, Literal

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from tally.assistant.chat import ChatEvent, answer
from tally.assistant.client import AssistantClient, AssistantError
from tally.assistant.providers import Connection, check_base_url, get_client
from tally.assistant.settings import (
    access_of,
    load_account,
    load_settings,
    read_api_key,
    read_connection,
    save_api_key,
)
from tally.clock import today
from tally.config import Settings
from tally.db import DbSession, user_session
from tally.errors import TallyError
from tally.models.enums import AssistantProvider
from tally.ownership import owner_of
from tally.routes.deps import AppSettings
from tally.schemas import PatchModel

router = APIRouter(prefix="/assistant", tags=["assistant"])

KEY_PATTERN = re.compile(r"[\x21-\x7e]{10,300}")


class AssistantAccountOut(BaseModel):
    """The key itself is never sent to the browser."""

    provider: AssistantProvider
    connected: bool = Field(description="True once its key, or a custom server's address, is set.")
    has_key: bool
    base_url: str | None
    model: str | None


class AssistantSettingsOut(BaseModel):
    provider: AssistantProvider
    ready: bool = Field(description="True if the chosen provider is connected and has a model.")
    key_is_temporary: bool = Field(description="True if a restart forgets the keys.")
    accounts: list[AssistantAccountOut]
    custom_servers: list[str] = Field(description="The addresses a custom server can have.")
    can_read_transactions: bool
    can_read_budgets: bool
    can_read_accounts: bool
    can_read_bills: bool


class AssistantSettingsEdit(PatchModel):
    provider: AssistantProvider | None = None
    can_read_transactions: bool | None = None
    can_read_budgets: bool | None = None
    can_read_accounts: bool | None = None
    can_read_bills: bool | None = None


class AssistantAccountEdit(PatchModel):
    nullable: ClassVar[frozenset[str]] = frozenset({"api_key", "base_url"})

    api_key: str | None = Field(default=None, description="Null removes the saved key.")
    base_url: str | None = Field(
        default=None, max_length=300, description="Only for a custom server. Null removes it."
    )
    model: str | None = Field(default=None, min_length=1, max_length=200)


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(min_length=1, max_length=20_000)


class ChatRequest(BaseModel):
    messages: list[ChatMessage] = Field(min_length=1, max_length=40)


def get_client_factory() -> Callable[[Connection], AssistantClient]:
    return get_client


ClientFactory = Annotated[Callable[[Connection], AssistantClient], Depends(get_client_factory)]


def settings_out(db: Session, settings: Settings) -> AssistantSettingsOut:
    saved = load_settings(db)
    accounts = []
    for provider in AssistantProvider:
        account = load_account(db, provider)
        accounts.append(
            AssistantAccountOut(
                provider=provider,
                connected=read_connection(account, settings) is not None,
                has_key=read_api_key(account, settings) is not None,
                base_url=account.base_url,
                model=account.model,
            )
        )
    return AssistantSettingsOut(
        provider=saved.provider,
        ready=any(
            row.provider == saved.provider and row.connected and row.model for row in accounts
        ),
        key_is_temporary=settings.token_encryption_key is None,
        accounts=accounts,
        custom_servers=settings.custom_servers,
        can_read_transactions=saved.can_read_transactions,
        can_read_budgets=saved.can_read_budgets,
        can_read_accounts=saved.can_read_accounts,
        can_read_bills=saved.can_read_bills,
    )


@router.get("/settings")
def read_settings(db: DbSession, settings: AppSettings) -> AssistantSettingsOut:
    return settings_out(db, settings)


@router.patch("/settings")
def edit_settings(
    body: AssistantSettingsEdit, db: DbSession, settings: AppSettings
) -> AssistantSettingsOut:
    saved = load_settings(db)
    for name, value in body.model_dump(exclude_unset=True).items():
        setattr(saved, name, value)
    db.commit()
    return settings_out(db, settings)


@router.patch("/accounts/{provider}")
def edit_account(
    provider: AssistantProvider,
    body: AssistantAccountEdit,
    db: DbSession,
    settings: AppSettings,
    connect: ClientFactory,
) -> AssistantSettingsOut:
    """Save the changes. A new key or address is tried first, so a typo is caught here."""
    edit = body.model_dump(exclude_unset=True)
    if body.api_key is not None:
        edit["api_key"] = body.api_key.strip()
        # Checked here because a validation error would repeat the key in its response.
        if not KEY_PATTERN.fullmatch(edit["api_key"]):
            raise TallyError("That doesn't look like an API key. Copy the whole key again.")
    if "base_url" in edit and provider != AssistantProvider.CUSTOM:
        raise TallyError("Only a custom server has an address.")
    if body.base_url is not None:
        edit["base_url"] = check_base_url(body.base_url, settings.custom_servers)
    account = load_account(db, provider)
    if "base_url" in edit and edit["base_url"] != account.base_url:
        # A key saved for one server is never sent to another, which has its own models too.
        edit.setdefault("api_key", None)
        edit.setdefault("model", None)
    if body.api_key is not None or body.base_url is not None:
        connection = Connection(
            provider,
            edit["api_key"] if "api_key" in edit else read_api_key(account, settings),
            edit.get("base_url", account.base_url),
        )
        has_model = edit.get("model", account.model) is not None
        # The provider can be slow, so do not keep a transaction open behind it.
        db.close()
        try:
            client = connect(connection)
            client.check_key()
            models = [] if has_model else client.list_models()
        except AssistantError as error:
            raise TallyError(str(error)) from error
        if len(models) == 1:
            edit["model"] = models[0]
        account = load_account(db, provider)
    if "api_key" in edit:
        save_api_key(account, edit.pop("api_key"), settings)
    for name, value in edit.items():
        setattr(account, name, value)
    db.commit()
    return settings_out(db, settings)


@router.get("/accounts/{provider}/models")
def list_models(
    provider: AssistantProvider, db: DbSession, settings: AppSettings, connect: ClientFactory
) -> list[str]:
    """The models the saved key can use, straight from the provider."""
    connection = read_connection(load_account(db, provider), settings)
    if connection is None:
        raise TallyError("Connect this provider first.")
    db.close()
    try:
        return connect(connection).list_models()
    except AssistantError as error:
        raise TallyError(str(error)) from error


@router.post("/chat", response_class=StreamingResponse)
def chat(
    body: ChatRequest, db: DbSession, settings: AppSettings, connect: ClientFactory
) -> StreamingResponse:
    """Stream the answer as one JSON event per line. Chats are not saved."""
    saved = load_settings(db)
    account = load_account(db, saved.provider)
    connection = read_connection(account, settings)
    if connection is None or account.model is None:
        raise TallyError("Finish setting up the assistant in Settings first.")
    history: list[dict[str, Any]] = [
        {"role": message.role, "content": message.text} for message in body.messages
    ]
    if history[0]["role"] != "user" or history[-1]["role"] != "user":
        raise TallyError("A chat has to start and end with your message.")
    events = answer(
        connect(connection),
        account.model,
        access_of(saved),
        history,
        partial(user_session, owner_of(db)),
        today(settings),
    )
    # The answer can take a minute, so do not keep a transaction open behind it.
    db.close()
    return StreamingResponse(
        to_lines(events),
        media_type="application/x-ndjson",
        # Tells nginx to pass each line on at once.
        headers={"X-Accel-Buffering": "no", "Cache-Control": "no-store"},
    )


def to_lines(events: Iterator[ChatEvent]) -> Iterator[str]:
    for event in events:
        yield event.model_dump_json() + "\n"
