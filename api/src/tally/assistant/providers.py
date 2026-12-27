"""The companies and servers that can answer, and how to reach each one."""

from dataclasses import dataclass

from tally.assistant import openai_sdk, sdk
from tally.assistant.client import AssistantClient
from tally.errors import TallyError
from tally.models.enums import AssistantProvider

DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5-6"
# Local servers such as Ollama ignore the key, but the SDK insists on one.
NO_KEY = "none"


@dataclass(frozen=True, slots=True)
class Connection:
    provider: AssistantProvider
    api_key: str | None
    base_url: str | None = None


def get_client(connection: Connection) -> AssistantClient:
    key = connection.api_key or NO_KEY
    match connection.provider:
        case AssistantProvider.ANTHROPIC:
            return sdk.AnthropicClient(key)
        case AssistantProvider.OPENAI:
            return openai_sdk.OpenAIClient(key)
        case AssistantProvider.GEMINI:
            return openai_sdk.GeminiClient(key)
        case AssistantProvider.OPENROUTER:
            return openai_sdk.OpenRouterClient(key)
        case AssistantProvider.CUSTOM:
            if connection.base_url is None:
                raise TallyError("Add the server's address first.")
            return openai_sdk.CompatibleClient(openai_sdk.CUSTOM_NAME, connection.base_url, key)


def check_base_url(value: str, allowed: list[str]) -> str:
    """Only servers listed in .env, because Tally can reach addresses its users can't."""
    url = value.strip().rstrip("/")
    if url not in allowed:
        raise TallyError("Add this server to ASSISTANT_SERVERS in .env and restart Tally first.")
    return url
