"""The real clients against canned HTTP responses. Nothing here opens a network connection."""

import json
from collections.abc import Callable
from typing import Any

import httpx2
import pytest

from tally.assistant.client import AssistantError, Reply, ToolCall
from tally.assistant.openai_sdk import (
    CUSTOM_NAME,
    CompatibleClient,
    GeminiClient,
    OpenAIClient,
    OpenRouterClient,
)

TOOL = {"name": "read_totals", "description": "Totals", "input_schema": {"type": "object"}}
QUESTION = {"role": "user", "content": "How much?"}
RESULT = {
    "role": "user",
    "content": [
        {"type": "tool_result", "tool_use_id": "c1", "content": "42", "is_error": False},
        {"type": "tool_result", "tool_use_id": "c2", "content": "No such tool", "is_error": True},
    ],
}


class Server:
    """Answers every request with one response and remembers what was sent."""

    def __init__(self, *events: dict[str, Any], status: int = 200, body: Any = None) -> None:
        self.events, self.status, self.body = events, status, body
        self.requests: list[httpx2.Request] = []

    def __call__(self, request: httpx2.Request) -> httpx2.Response:
        self.requests.append(request)
        if self.body is not None:
            return httpx2.Response(self.status, json=self.body)
        lines = "".join(f"data: {json.dumps(event)}\n\n" for event in self.events)
        return httpx2.Response(
            200, text=f"{lines}data: [DONE]\n\n", headers={"content-type": "text/event-stream"}
        )

    @property
    def http(self) -> httpx2.Client:
        return httpx2.Client(transport=httpx2.MockTransport(self))

    @property
    def sent(self) -> Any:
        return json.loads(self.requests[-1].content)


def compatible(server: Server) -> CompatibleClient:
    return CompatibleClient(CUSTOM_NAME, "http://local/v1", "none", server.http)


def chunk(finish: str | None = None, **delta: Any) -> dict[str, Any]:
    choice = {"index": 0, "delta": delta, "finish_reason": finish}
    return {"id": "x", "object": "chat.completion.chunk", "created": 1, "choices": [choice]}


def call(index: int, arguments: str, **fields: Any) -> dict[str, Any]:
    name = fields.pop("name", None)
    return {"index": index, "function": {"name": name, "arguments": arguments}, **fields}


def talk(client: Any, *messages: dict[str, Any]) -> list[Any]:
    return list(client.stream("m", "Be brief", [TOOL], messages or [QUESTION]))


def test_chat_text_streams_and_calls_go_back_with_their_signatures() -> None:
    signature = {"google": {"thought_signature": "abc"}}
    server = Server(
        chunk(role="assistant", content="Let me "),
        chunk(content="look.", reasoning_details=[{"type": "reasoning.text", "text": "hm"}]),
        chunk(tool_calls=[call(0, '{"a":', id="c1", name="read_totals", extra_content=signature)]),
        chunk(tool_calls=[call(0, " 1}")]),
        chunk(tool_calls=[call(0, "", id="c2", name="other")]),
        chunk("tool_calls"),
    )
    client = compatible(server)
    *text, reply = talk(client)
    assert text == ["Let me ", "look."]
    assert reply.tool_calls == [
        ToolCall("c1", "read_totals", {"a": 1}),
        ToolCall("c2", "other", {}),
    ]

    talk(client, QUESTION, {"role": "assistant", "content": reply.content}, RESULT)
    system, question, turn, first, second = server.sent["messages"]
    assert (system["role"], question) == ("system", QUESTION)
    assert turn["tool_calls"][0]["extra_content"] == signature
    assert turn["tool_calls"][0]["function"]["arguments"] == '{"a": 1}'
    assert turn["reasoning_details"] == [{"type": "reasoning.text", "text": "hm"}]
    assert first == {"role": "tool", "tool_call_id": "c1", "content": "42"}
    assert second["content"] == "Error: No such tool"
    assert server.sent["tools"][0]["function"]["parameters"] == {"type": "object"}


def test_broken_tool_input_is_kept_as_text() -> None:
    server = Server(chunk(tool_calls=[call(0, "{oops", id="c1", name="x")]), chunk("tool_calls"))
    assert talk(compatible(server))[-1].tool_calls == [ToolCall("c1", "x", "{oops")]


@pytest.mark.parametrize(
    ("finish", "stop"), [("length", "max_tokens"), ("content_filter", "refusal"), ("stop", None)]
)
def test_chat_stop_reasons_are_translated(finish: str, stop: str | None) -> None:
    assert talk(compatible(Server(chunk(finish, content="Hi"))))[-1].stop_reason == stop


def test_a_dropped_chat_has_no_reply() -> None:
    assert talk(compatible(Server(chunk(content="Hi")))) == ["Hi"]


def response(status: str, output: list[Any], reason: str | None = None) -> dict[str, Any]:
    return {
        "type": f"response.{status}",
        "sequence_number": 9,
        "response": {
            "id": "r1",
            "object": "response",
            "created_at": 1,
            "model": "m",
            "status": status,
            "output": output,
            "incomplete_details": {"reason": reason} if reason else None,
        },
    }


def test_openai_keeps_nothing_and_gets_its_reasoning_back() -> None:
    reasoning = {"type": "reasoning", "id": "rs1", "summary": [], "encrypted_content": "zzz"}
    function = {
        "type": "function_call",
        "id": "fc1",
        "call_id": "c1",
        "name": "read_totals",
        "arguments": '{"a": 1}',
    }
    text = {
        "type": "response.output_text.delta",
        "sequence_number": 1,
        "item_id": "m1",
        "output_index": 0,
        "content_index": 0,
        "delta": "Looking.",
        "logprobs": [],
    }
    server = Server(text, response("completed", [reasoning, function]))
    client = OpenAIClient("sk-test", server.http)
    said, reply = talk(client)
    assert said == "Looking."
    assert reply == Reply([reasoning, function], [ToolCall("c1", "read_totals", {"a": 1})], None)

    talk(client, QUESTION, {"role": "assistant", "content": reply.content}, RESULT)
    assert server.sent["store"] is False
    assert server.sent["input"] == [
        QUESTION,
        reasoning,
        function,
        {"type": "function_call_output", "call_id": "c1", "output": "42"},
        {"type": "function_call_output", "call_id": "c2", "output": "Error: No such tool"},
    ]


def test_openai_stop_reasons_are_translated() -> None:
    refusal = {
        "type": "message",
        "id": "m1",
        "role": "assistant",
        "status": "completed",
        "content": [{"type": "refusal", "refusal": "No."}],
    }
    for event, stop in (
        (response("incomplete", [], "max_output_tokens"), "max_tokens"),
        (response("incomplete", [], "content_filter"), "refusal"),
        (response("completed", [refusal]), "refusal"),
    ):
        assert talk(OpenAIClient("k", Server(event).http))[-1].stop_reason == stop


def test_failures_partway_through_an_answer_are_errors() -> None:
    failed = {"type": "error", "sequence_number": 1, "code": "server_error", "message": "x"}
    for event in (response("failed", []), failed):
        with pytest.raises(AssistantError):
            talk(OpenAIClient("k", Server(event).http))
    with pytest.raises(AssistantError, match="limit"):
        talk(compatible(Server({"error": {"code": "rate_limit_exceeded", "message": "slow"}})))


def models(*ids: str) -> dict[str, Any]:
    rows = [
        {"id": name, "object": "model", "created": at, "owned_by": "x"}
        for at, name in enumerate(ids)
    ]
    return {"object": "list", "data": rows}


def test_model_lists_leave_out_ones_that_cannot_chat() -> None:
    router = Server(body=models("b/two", "a/one"))
    assert OpenRouterClient("k", router.http).list_models() == ["a/one", "b/two"]
    assert router.requests[-1].url.params["supported_parameters"] == "tools"
    openai = Server(body=models("gpt-old", "gpt-new", "gpt-new-audio", "text-embedding-3", "tts-1"))
    assert OpenAIClient("k", openai.http).list_models() == ["gpt-new", "gpt-old"]
    google = Server(body=models("models/gemini-b", "models/gemini-a-image", "models/imagen"))
    assert GeminiClient("k", google.http).list_models() == ["gemini-b"]


def test_openrouter_checks_the_key_itself() -> None:
    server = Server(body={"data": {}})
    OpenRouterClient("k", server.http).check_key()
    assert server.requests[-1].url.path == "/api/v1/key"


@pytest.mark.parametrize(
    ("status", "error", "words"),
    [
        (401, {"message": "bad"}, "API key"),
        (400, {"message": "API key not valid"}, "API key"),
        (402, {"message": "add credits"}, "out of credit"),
        (404, {"message": "no such model"}, "doesn't have that model"),
        (400, {"message": "llama does not support tools"}, "can't look up"),
        (500, {"message": "secret detail"}, r"had a problem \(error 500\)"),
    ],
)
def test_provider_errors_become_plain_sentences(
    status: int, error: dict[str, str], words: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("time.sleep", lambda _seconds: None)
    with pytest.raises(AssistantError, match=words) as caught:
        talk(compatible(Server(status=status, body={"error": error})))
    assert "secret" not in str(caught.value)


def answer_with(reply: Callable[[httpx2.Request], httpx2.Response]) -> CompatibleClient:
    http = httpx2.Client(transport=httpx2.MockTransport(reply))
    return CompatibleClient(CUSTOM_NAME, "http://local", "none", http)


def test_wrong_addresses_are_explained() -> None:
    def refuse(request: httpx2.Request) -> httpx2.Response:
        raise httpx2.ConnectError("refused", request=request)

    for reply, words in (
        (lambda _request: httpx2.Response(404, text="404 page not found"), "/v1"),
        (lambda _request: httpx2.Response(200, html="<html></html>"), "/v1"),
        (refuse, "running"),
    ):
        with pytest.raises(AssistantError, match=words):
            answer_with(reply).check_key()


def test_openai_failures_and_dropped_answers() -> None:
    failed = {"type": "response.failed", "sequence_number": 1, "response": {}}
    client = OpenAIClient("key", Server(failed).http)
    with pytest.raises(AssistantError, match="OpenAI had a problem"):
        talk(client)
    assert talk(OpenAIClient("key", Server().http)) == []


def test_a_busy_server_is_named(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("time.sleep", lambda _: None)
    with pytest.raises(AssistantError, match="busy"):
        talk(compatible(Server(status=503, body={"error": {"message": "later"}})))


def test_checking_an_openai_key_lists_its_models() -> None:
    OpenAIClient("key", Server(body=models("gpt-5")).http).check_key()
    with pytest.raises(AssistantError, match="API key"):
        OpenAIClient("key", Server(status=401, body={"error": {"message": "no"}}).http).check_key()
