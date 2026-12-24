"""What Tally needs from a language model. Tests use a fake.

`sdk.py` has the real one for Anthropic, and `openai_sdk.py` has the rest.
"""

from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from typing import Any, Protocol


class AssistantError(Exception):
    """The model could not answer. The message is safe to show the user and to log."""


@dataclass(frozen=True, slots=True)
class ToolCall:
    id: str
    name: str
    input: Any


@dataclass(frozen=True, slots=True)
class Reply:
    """A finished model turn. `content` goes back to the model unchanged if it called tools."""

    content: Any
    tool_calls: Sequence[ToolCall]
    stop_reason: str | None


class AssistantClient(Protocol):
    def check_key(self) -> None:
        """Raise AssistantError if the key does not work."""

    def list_models(self) -> list[str]:
        """The models this key can use for a chat."""

    def stream(
        self,
        model: str,
        system: str,
        tools: Sequence[dict[str, Any]],
        messages: Sequence[dict[str, Any]],
    ) -> Iterator[str | Reply]:
        """Yield text as it arrives, then the finished turn.

        A message's content is text, a `Reply.content` from this client, or tool results.
        """
