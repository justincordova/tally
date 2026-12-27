"""Clients built on OpenAI's SDK. This is the only module that touches it.

OpenAI's newer models only use tools through its Responses API. Everyone else copies the older
Chat Completions API, so there is one client for each.
"""

import json
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from typing import Any, cast

import openai

from tally.assistant.client import AssistantError, Reply, ToolCall

# Reasoning counts toward this, so it is higher than an answer needs.
MAX_TOKENS = 16_000
TIMEOUT_SECONDS = 120
KEY_CHECK_SECONDS = 15
OPENAI_URL = "https://api.openai.com/v1"
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/"
OPENROUTER_URL = "https://openrouter.ai/api/v1"
CUSTOM_NAME = "The server"
WRONG_ADDRESS = "No models were found at that address. Most addresses end in /v1."
STOP_REASONS = {
    "length": "max_tokens",
    "max_output_tokens": "max_tokens",
    "content_filter": "refusal",
}
# OpenAI and Gemini list every model they have, including ones that can't hold a chat.
NOT_CHAT = (
    "audio",
    "computer",
    "embedding",
    "image",
    "instruct",
    "live",
    "moderation",
    "realtime",
    "robotics",
    "search",
    "transcribe",
    "tts",
)


@contextmanager
def readable_errors(name: str) -> Iterator[None]:
    try:
        yield
    except (openai.AuthenticationError, openai.PermissionDeniedError) as error:
        raise AssistantError(f"{name} didn't accept your API key. Check it in Settings.") from error
    except openai.APIConnectionError as error:
        hint = "the address and that it's running" if name == CUSTOM_NAME else "your connection"
        raise AssistantError(f"{name} can't be reached. Check {hint}.") from error
    except openai.APIError as error:
        raise AssistantError(explain(name, error)) from error


def explain(name: str, error: openai.APIError) -> str:
    status = error.status_code if isinstance(error, openai.APIStatusError) else None
    # A failure partway through an answer has no status of its own, so read its details instead.
    details = f"{error.code} {error.body} {error.message}".lower()
    if status == 402 or "insufficient_quota" in details:
        return f"Your account is out of credit. {name} needs a top-up first."
    if status == 429 or "rate_limit" in details:
        return f"{name} says you've hit its limit. Wait a minute and try again."
    if status == 400 and "api key" in details:
        return f"{name} didn't accept your API key. Check it in Settings."
    if status in (400, 404) and "tool" in details:
        return "This model can't look up your numbers. Pick another one in Settings."
    if status == 404:
        return f"{name} doesn't have that model. Pick another one in Settings."
    if status == 503 or "overloaded" in details:
        return f"{name} is busy right now. Try again in a minute."
    code = f" (error {status})" if status is not None and status >= 400 else ""
    return f"{name} had a problem{code}. Try again."


def parse_input(arguments: str) -> Any:
    """Broken JSON is passed on as text, so the tool reports it and the model can try again."""
    try:
        return json.loads(arguments or "{}")
    except json.JSONDecodeError:
        return arguments


def result_text(result: dict[str, Any]) -> str:
    return f"Error: {result['content']}" if result["is_error"] else str(result["content"])


def can_chat(model: str) -> bool:
    return not any(word in model for word in NOT_CHAT)


class OpenAIClient:
    def __init__(self, api_key: str, http_client: Any = None) -> None:
        self._client = openai.OpenAI(
            api_key=api_key, base_url=OPENAI_URL, timeout=TIMEOUT_SECONDS, http_client=http_client
        )

    def check_key(self) -> None:
        self.list_models()

    def list_models(self) -> list[str]:
        with readable_errors("OpenAI"):
            client = self._client.with_options(timeout=KEY_CHECK_SECONDS, max_retries=0)
            models = sorted(client.models.list(), key=lambda model: -model.created)
        return [
            model.id
            for model in models
            if model.id.startswith(("gpt-", "o1", "o3", "o4")) and can_chat(model.id)
        ]

    def stream(
        self,
        model: str,
        system: str,
        tools: Sequence[dict[str, Any]],
        messages: Sequence[dict[str, Any]],
    ) -> Iterator[str | Reply]:
        final = None
        with (
            readable_errors("OpenAI"),
            self._client.responses.create(
                model=model,
                instructions=system,
                input=cast(Any, response_items(messages)),
                tools=cast(Any, [response_tool(tool) for tool in tools]),
                max_output_tokens=MAX_TOKENS,
                # Keeps the user's finances out of OpenAI's saved responses.
                store=False,
                stream=True,
            ) as events,
        ):
            for event in events:
                if event.type == "response.output_text.delta":
                    yield event.delta
                elif event.type in ("response.completed", "response.incomplete"):
                    final = cast(Any, event).response
                elif event.type in ("response.failed", "error"):
                    raise AssistantError("OpenAI had a problem. Try again.")
        if final is None:
            return
        calls = []
        stop_reason = None
        if final.incomplete_details is not None:
            stop_reason = STOP_REASONS.get(final.incomplete_details.reason, "max_tokens")
        for item in final.output:
            if item.type == "function_call":
                calls.append(ToolCall(item.call_id, item.name, parse_input(item.arguments)))
            elif item.type == "message" and any(part.type == "refusal" for part in item.content):
                stop_reason = "refusal"
        # Reasoning has to go back along with the calls it led to.
        content = [item.model_dump(mode="json", exclude_unset=True) for item in final.output]
        yield Reply(content, calls, stop_reason)


def response_tool(tool: dict[str, Any]) -> dict[str, Any]:
    return {
        "type": "function",
        "name": tool["name"],
        "description": tool["description"],
        "parameters": tool["input_schema"],
        "strict": False,
    }


def response_items(messages: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for message in messages:
        content = message["content"]
        if isinstance(content, str):
            items.append({"role": message["role"], "content": content})
        elif message["role"] == "assistant":
            items += content
        else:
            items += (
                {
                    "type": "function_call_output",
                    "call_id": result["tool_use_id"],
                    "output": result_text(result),
                }
                for result in content
            )
    return items


class CompatibleClient:
    """Any server that speaks OpenAI's Chat Completions API."""

    def __init__(self, name: str, base_url: str, api_key: str, http_client: Any = None) -> None:
        self.name = name
        # A redirect could lead to an address that isn't allowed.
        http_client = http_client or openai.DefaultHttpxClient(follow_redirects=False)
        self._client = openai.OpenAI(
            api_key=api_key, base_url=base_url, timeout=TIMEOUT_SECONDS, http_client=http_client
        )
        self._quick = self._client.with_options(timeout=KEY_CHECK_SECONDS, max_retries=0)

    def check_key(self) -> None:
        self.list_models()

    def list_models(self) -> list[str]:
        return sorted(self.read_models())

    def read_models(self, **params: str) -> list[str]:
        try:
            with readable_errors(self.name):
                found = self._quick.get("/models", cast_to=object, options={"params": params})
        except AssistantError as error:
            if isinstance(error.__cause__, openai.NotFoundError):
                raise AssistantError(WRONG_ADDRESS) from error
            raise
        # A web page also answers with a success, so look at what came back.
        rows = found.get("data") if isinstance(found, dict) else None
        if not isinstance(rows, list):
            raise AssistantError(WRONG_ADDRESS)
        return [str(row["id"]) for row in rows if isinstance(row, dict) and "id" in row]

    def stream(
        self,
        model: str,
        system: str,
        tools: Sequence[dict[str, Any]],
        messages: Sequence[dict[str, Any]],
    ) -> Iterator[str | Reply]:
        turn = ChatTurn()
        with (
            readable_errors(self.name),
            self._client.chat.completions.create(
                model=model,
                messages=cast(Any, chat_messages(system, messages)),
                tools=cast(Any, [chat_tool(tool) for tool in tools]),
                max_tokens=MAX_TOKENS,
                stream=True,
            ) as chunks,
        ):
            for chunk in chunks:
                for choice in chunk.choices[:1]:
                    turn.add(choice)
                    if choice.delta.content:
                        yield choice.delta.content
        if turn.finish_reason is not None:
            yield turn.reply()


class GeminiClient(CompatibleClient):
    def __init__(self, api_key: str, http_client: Any = None) -> None:
        super().__init__("Google", GEMINI_URL, api_key, http_client)

    def list_models(self) -> list[str]:
        names = (model.removeprefix("models/") for model in super().list_models())
        return [name for name in names if name.startswith("gemini-") and can_chat(name)]


class OpenRouterClient(CompatibleClient):
    def __init__(self, api_key: str, http_client: Any = None) -> None:
        super().__init__("OpenRouter", OPENROUTER_URL, api_key, http_client)

    def check_key(self) -> None:
        # Its model list is public, so listing models would accept any key.
        with readable_errors(self.name):
            self._quick.get("/key", cast_to=object)

    def list_models(self) -> list[str]:
        return sorted(self.read_models(supported_parameters="tools"))


class ChatTurn:
    """Puts a streamed turn back together, so it can be sent back with the tool results."""

    def __init__(self) -> None:
        self.text = ""
        self.refused = False
        self.finish_reason: str | None = None
        self.calls: list[dict[str, Any]] = []
        self.positions: dict[int, int] = {}
        self.reasoning: list[Any] = []

    def add(self, choice: Any) -> None:
        delta = choice.delta
        self.text += delta.content or ""
        self.refused = self.refused or bool(delta.refusal)
        self.finish_reason = choice.finish_reason or self.finish_reason
        # OpenRouter's name for the thinking that some models need to see again.
        self.reasoning += (delta.model_extra or {}).get("reasoning_details") or []
        for part in delta.tool_calls or []:
            self.add_call(part)

    def add_call(self, part: Any) -> None:
        at = self.positions.get(part.index)
        # Some servers number every call 0, so a new id also starts a new call.
        if at is None or (part.id and part.id != self.calls[at]["id"]):
            at = self.positions[part.index] = len(self.calls)
            self.calls.append(
                {
                    "id": part.id or f"call-{at}",
                    "type": "function",
                    "function": {"name": "", "arguments": ""},
                }
            )
        call = self.calls[at]
        # Gemini refuses the next request without the signature it adds here.
        call.update(part.model_extra or {})
        if part.function is not None:
            call["function"]["name"] = part.function.name or call["function"]["name"]
            call["function"]["arguments"] += part.function.arguments or ""

    def reply(self) -> Reply:
        message: dict[str, Any] = {"role": "assistant", "content": self.text or None}
        if self.calls:
            message["tool_calls"] = self.calls
        if self.reasoning:
            message["reasoning_details"] = self.reasoning
        calls = [
            ToolCall(
                call["id"], call["function"]["name"], parse_input(call["function"]["arguments"])
            )
            for call in self.calls
        ]
        stop = "refusal" if self.refused else STOP_REASONS.get(self.finish_reason or "")
        return Reply(message, calls, stop)


def chat_tool(tool: dict[str, Any]) -> dict[str, Any]:
    return {
        "type": "function",
        "function": {
            "name": tool["name"],
            "description": tool["description"],
            "parameters": tool["input_schema"],
        },
    }


def chat_messages(system: str, messages: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    sent: list[dict[str, Any]] = [{"role": "system", "content": system}]
    for message in messages:
        content = message["content"]
        if isinstance(content, str):
            sent.append({"role": message["role"], "content": content})
        elif message["role"] == "assistant":
            sent.append(content)
        else:
            sent += (
                {
                    "role": "tool",
                    "tool_call_id": result["tool_use_id"],
                    "content": result_text(result),
                }
                for result in content
            )
    return sent
