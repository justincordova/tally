"""The client for Anthropic. This is the only module that touches Anthropic's SDK."""

from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from typing import Any, cast

import anthropic

from tally.assistant.client import AssistantClient, AssistantError, Reply, ToolCall

MAX_TOKENS = 8000
TIMEOUT_SECONDS = 120
KEY_CHECK_SECONDS = 15
BUSY = "Anthropic is busy right now. Try again in a minute."
LIMITED = "Your Anthropic account has hit its limit. Wait a minute and try again."


@contextmanager
def readable_errors() -> Iterator[None]:
    try:
        yield
    except (anthropic.AuthenticationError, anthropic.PermissionDeniedError) as error:
        raise AssistantError(
            "Anthropic didn't accept your API key. Check it in Settings."
        ) from error
    except anthropic.RateLimitError as error:
        raise AssistantError(LIMITED) from error
    except anthropic.APIConnectionError as error:
        raise AssistantError("Anthropic can't be reached. Check your connection.") from error
    except anthropic.APIStatusError as error:
        if "credit balance" in str(error):
            raise AssistantError("Your Anthropic account is out of credit.") from error
        # A failure partway through an answer still has status 200, so read its type instead.
        kind = str(error.body)
        if "rate_limit_error" in kind:
            raise AssistantError(LIMITED) from error
        if "overloaded_error" in kind:
            raise AssistantError(BUSY) from error
        code = f" (error {error.status_code})" if error.status_code >= 400 else ""
        raise AssistantError(f"Anthropic had a problem{code}. Try again.") from error
    except anthropic.APIError as error:
        raise AssistantError("Anthropic had a problem. Try again.") from error


class AnthropicClient:
    def __init__(self, api_key: str) -> None:
        self._client = anthropic.Anthropic(api_key=api_key, timeout=TIMEOUT_SECONDS)

    def check_key(self) -> None:
        with readable_errors():
            self._client.with_options(timeout=KEY_CHECK_SECONDS, max_retries=0).models.list(limit=1)

    def list_models(self) -> list[str]:
        with readable_errors():
            client = self._client.with_options(timeout=KEY_CHECK_SECONDS, max_retries=0)
            return [model.id for model in client.models.list(limit=100)]

    def stream(
        self,
        model: str,
        system: str,
        tools: Sequence[dict[str, Any]],
        messages: Sequence[dict[str, Any]],
    ) -> Iterator[str | Reply]:
        with (
            readable_errors(),
            self._client.messages.stream(
                model=model,
                max_tokens=MAX_TOKENS,
                system=system,
                tools=cast(Any, tools),
                messages=cast(Any, messages),
                cache_control={"type": "ephemeral"},
            ) as stream,
        ):
            yield from stream.text_stream
            message = stream.get_final_message()
        calls = [
            ToolCall(block.id, block.name, block.input)
            for block in message.content
            if block.type == "tool_use"
        ]
        yield Reply(message.content, calls, message.stop_reason)


def get_client(api_key: str) -> AssistantClient:
    return AnthropicClient(api_key)
