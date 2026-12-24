"""The companies and servers that can answer, and how to reach each one."""

from dataclasses import dataclass
from urllib.parse import urlsplit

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


def clean_base_url(value: str) -> str:
    problem = TallyError("Enter a full address, such as http://host.docker.internal:11434/v1.")
    url = value.strip().rstrip("/")
    try:
        parts = urlsplit(url)
        _ = parts.port
    except ValueError as error:
        raise problem from error
    if parts.scheme not in ("http", "https") or not parts.hostname or " " in url:
        raise problem
    if parts.username or parts.password or parts.query or parts.fragment:
        raise TallyError("Leave passwords and anything after ? or # out of the address.")
    return url
