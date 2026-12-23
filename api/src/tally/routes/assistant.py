import re
from collections.abc import Callable, Iterator
from typing import Annotated, Any, ClassVar, Literal

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from tally.assistant import sdk
from tally.assistant.chat import ChatEvent, answer
from tally.assistant.client import AssistantClient, AssistantError
from tally.assistant.settings import access_of, load_settings, read_api_key, save_api_key
from tally.clock import today
from tally.config import Settings
from tally.db import DbSession, get_session_factory
from tally.errors import TallyError
from tally.models import AssistantSettings
from tally.models.enums import AssistantModel
from tally.routes.deps import AppSettings
from tally.schemas import PatchModel

router = APIRouter(prefix="/assistant", tags=["assistant"])

KEY_PATTERN = re.compile(r"[\x21-\x7e]{10,300}")


class AssistantSettingsOut(BaseModel):
    """The key itself is never sent to the browser."""

    has_key: bool
    key_is_temporary: bool = Field(description="True if a restart forgets the key.")
    model: AssistantModel
    can_read_transactions: bool
    can_read_budgets: bool
    can_read_accounts: bool
    can_read_bills: bool


class AssistantSettingsEdit(PatchModel):
    nullable: ClassVar[frozenset[str]] = frozenset({"api_key"})

    api_key: str | None = Field(default=None, description="Null removes the saved key.")
    model: AssistantModel | None = None
    can_read_transactions: bool | None = None
    can_read_budgets: bool | None = None
    can_read_accounts: bool | None = None
    can_read_bills: bool | None = None


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(min_length=1, max_length=20_000)


class ChatRequest(BaseModel):
    messages: list[ChatMessage] = Field(min_length=1, max_length=40)


def get_client_factory() -> Callable[[str], AssistantClient]:
    return sdk.get_client


ClientFactory = Annotated[Callable[[str], AssistantClient], Depends(get_client_factory)]


def settings_out(saved: AssistantSettings, settings: Settings) -> AssistantSettingsOut:
    return AssistantSettingsOut(
        has_key=read_api_key(saved, settings) is not None,
        key_is_temporary=settings.token_encryption_key is None,
        model=saved.model,
        can_read_transactions=saved.can_read_transactions,
        can_read_budgets=saved.can_read_budgets,
        can_read_accounts=saved.can_read_accounts,
        can_read_bills=saved.can_read_bills,
    )


@router.get("/settings")
def read_settings(db: DbSession, settings: AppSettings) -> AssistantSettingsOut:
    return settings_out(load_settings(db), settings)


@router.patch("/settings")
def edit_settings(
    body: AssistantSettingsEdit, db: DbSession, settings: AppSettings, connect: ClientFactory
) -> AssistantSettingsOut:
    """Save the changes. A new key is tried first, so a typo is caught here."""
    edit = body.model_dump(exclude_unset=True)
    if body.api_key is not None:
        edit["api_key"] = key = body.api_key.strip()
        # Checked here because a validation error would repeat the key in its response.
        if not KEY_PATTERN.fullmatch(key):
            raise TallyError("That doesn't look like an API key. Copy the whole key again.")
        # Asking Anthropic can be slow, so do not keep a transaction open behind it.
        db.close()
        try:
            connect(key).check_key()
        except AssistantError as error:
            raise TallyError(str(error)) from error
    saved = load_settings(db)
    if "api_key" in edit:
        save_api_key(saved, edit.pop("api_key"), settings)
    for name, value in edit.items():
        setattr(saved, name, value)
    db.commit()
    return settings_out(saved, settings)


@router.post("/chat", response_class=StreamingResponse)
def chat(
    body: ChatRequest, db: DbSession, settings: AppSettings, connect: ClientFactory
) -> StreamingResponse:
    """Stream the answer as one JSON event per line. Chats are not saved."""
    saved = load_settings(db)
    api_key = read_api_key(saved, settings)
    if api_key is None:
        raise TallyError("Add your Anthropic API key in Settings first.")
    history: list[dict[str, Any]] = [
        {"role": message.role, "content": message.text} for message in body.messages
    ]
    if history[0]["role"] != "user" or history[-1]["role"] != "user":
        raise TallyError("A chat has to start and end with your message.")
    events = answer(
        connect(api_key),
        saved.model,
        access_of(saved),
        history,
        get_session_factory(),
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
