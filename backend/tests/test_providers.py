"""Run the real vendor SDKs against a local stub of each vendor's HTTP API."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import anthropic
import openai
import pytest
from google import genai
from google.genai import types

from app.ai.anthropic_provider import AnthropicProvider
from app.ai.base import Finish, ProviderError
from app.ai.gemini_provider import GeminiProvider
from app.ai.openai_provider import OpenAIProvider
from app.ai.registry import build_registry
from app.config import Settings


class Stub:
    status = 200
    content_type = "text/event-stream"
    body = ""
    path = ""
    raw = b""

    @property
    def json(self):
        return json.loads(self.raw)

    def reply(self, body, status=200, content_type="application/json"):
        self.body = body if isinstance(body, str) else json.dumps(body)
        self.status, self.content_type = status, content_type

    def reply_sse(self, items, named=True):
        self.reply(
            "".join(
                (f"event: {i['type']}\n" if named else "") + f"data: {json.dumps(i)}\n\n"
                for i in items
            ),
            content_type="text/event-stream",
        )


@pytest.fixture
def stub():
    state = Stub()

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            state.path = self.path
            state.raw = self.rfile.read(int(self.headers["Content-Length"]))
            body = state.body.encode()
            self.send_response(state.status)
            self.send_header("Content-Type", state.content_type)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    state.url = f"http://127.0.0.1:{server.server_port}"
    yield state
    server.shutdown()
    server.server_close()


def openai_provider(url):
    client = openai.AsyncOpenAI(api_key="k", base_url=url, max_retries=0)
    return OpenAIProvider(client, "gpt-x", "stt-x", "emb-x")


def anthropic_provider(url):
    client = anthropic.AsyncAnthropic(api_key="k", base_url=url, max_retries=0)
    return AnthropicProvider(client, "claude-x")


def gemini_provider(url):
    options = types.HttpOptions(base_url=url, retry_options=types.HttpRetryOptions(attempts=1))
    client = genai.Client(api_key="k", http_options=options)
    return GeminiProvider(client, "gemini-x", "gemini-emb")


async def run(provider):
    return [item async for item in provider.stream("system", "prompt")]


def openai_events(final_type, details=None):
    response = {
        "id": "r",
        "object": "response",
        "created_at": 0,
        "model": "gpt-x",
        "output": [],
        "parallel_tool_calls": True,
        "tool_choice": "auto",
        "tools": [],
        "incomplete_details": details,
    }
    delta = {
        "type": "response.output_text.delta",
        "delta": "Hi",
        "item_id": "i",
        "output_index": 0,
        "content_index": 0,
        "sequence_number": 1,
        "logprobs": [],
    }
    return [delta, {"type": final_type, "response": response, "sequence_number": 2}]


def anthropic_events(stop_reason):
    message = {
        "id": "m",
        "type": "message",
        "role": "assistant",
        "model": "claude-x",
        "content": [],
        "stop_reason": None,
        "stop_sequence": None,
        "usage": {"input_tokens": 1, "output_tokens": 1},
    }
    return [
        {"type": "message_start", "message": message},
        {
            "type": "content_block_start",
            "index": 0,
            "content_block": {"type": "text", "text": ""},
        },
        {
            "type": "content_block_delta",
            "index": 0,
            "delta": {"type": "text_delta", "text": "Hi"},
        },
        {"type": "content_block_stop", "index": 0},
        {
            "type": "message_delta",
            "delta": {"stop_reason": stop_reason, "stop_sequence": None},
            "usage": {"output_tokens": 2},
        },
        {"type": "message_stop"},
    ]


def gemini_events(finish):
    parts = [{"text": "secret reasoning", "thought": True}, {"text": "Hi"}]
    candidate = {"content": {"role": "model", "parts": parts}, "finishReason": finish}
    return [{"candidates": [candidate]}]


async def test_openai_stream(stub):
    stub.reply_sse(openai_events("response.completed"))
    assert await run(openai_provider(stub.url)) == ["Hi", Finish("complete")]
    assert (stub.path, stub.json["store"], stub.json["instructions"]) == (
        "/responses",
        False,
        "system",
    )


async def test_openai_truncated_and_filtered(stub):
    stub.reply_sse(openai_events("response.incomplete", {"reason": "max_output_tokens"}))
    assert (await run(openai_provider(stub.url)))[-1] == Finish("truncated")
    stub.reply_sse(openai_events("response.incomplete", {"reason": "content_filter"}))
    with pytest.raises(ProviderError) as e:
        await run(openai_provider(stub.url))
    assert e.value.code == "refused"


async def test_openai_stream_cut_off(stub):
    stub.reply_sse(openai_events("response.completed")[:1])
    with pytest.raises(ProviderError) as e:
        await run(openai_provider(stub.url))
    assert e.value.code == "unavailable"


async def test_openai_transcribe_and_embed(stub):
    provider = openai_provider(stub.url)
    stub.reply({"text": " hello ", "languages": [{"code": "en"}]})
    assert await provider.transcribe("clip.webm", b"audio", "hint") == "hello"
    assert stub.path == "/audio/transcriptions"
    assert b'filename="clip.webm"' in stub.raw and b"stt-x" in stub.raw
    stub.reply(
        {
            "object": "list",
            "model": "emb-x",
            "data": [{"object": "embedding", "index": 0, "embedding": [0.5, 0.25]}],
            "usage": {"prompt_tokens": 1, "total_tokens": 1},
        }
    )
    assert await provider.embed(["a"], "document") == [[0.5, 0.25]]
    assert stub.json["dimensions"] == 768


async def test_anthropic_stream(stub):
    stub.reply_sse(anthropic_events("end_turn"))
    assert await run(anthropic_provider(stub.url)) == ["Hi", Finish("complete")]
    assert stub.path.startswith("/v1/messages")
    assert stub.json["fallbacks"] == "default"
    assert stub.json["output_config"] == {"effort": "low"}


async def test_anthropic_truncated_and_refused(stub):
    stub.reply_sse(anthropic_events("max_tokens"))
    assert (await run(anthropic_provider(stub.url)))[-1] == Finish("truncated")
    stub.reply_sse(anthropic_events("refusal"))
    with pytest.raises(ProviderError) as e:
        await run(anthropic_provider(stub.url))
    assert e.value.code == "refused"


async def test_gemini_stream_hides_thoughts(stub):
    stub.reply_sse(gemini_events("STOP"), named=False)
    assert await run(gemini_provider(stub.url)) == ["Hi", Finish("complete")]
    assert "gemini-x:streamGenerateContent" in stub.path


async def test_gemini_truncated_and_blocked(stub):
    stub.reply_sse(gemini_events("MAX_TOKENS"), named=False)
    assert (await run(gemini_provider(stub.url)))[-1] == Finish("truncated")
    for events in (gemini_events("SAFETY"), [{"promptFeedback": {"blockReason": "SAFETY"}}]):
        stub.reply_sse(events, named=False)
        with pytest.raises(ProviderError) as e:
            await run(gemini_provider(stub.url))
        assert e.value.code == "refused"


async def test_gemini_embeds_each_text_separately(stub):
    stub.reply({"embeddings": [{"values": [1.0]}, {"values": [2.0]}]})
    vectors = await gemini_provider(stub.url).embed(["a", "b"], "query")
    assert vectors == [[1.0], [2.0]]
    assert "query: a" in stub.raw.decode() and "query: b" in stub.raw.decode()
    stub.reply({"embeddings": [{"values": [1.0]}]})
    with pytest.raises(ProviderError):
        await gemini_provider(stub.url).embed(["a", "b"], "query")


@pytest.mark.parametrize("make", [openai_provider, anthropic_provider, gemini_provider])
@pytest.mark.parametrize(
    ("status", "code"), [(401, "auth"), (429, "rate_limited"), (503, "unavailable")]
)
async def test_http_errors_are_translated(stub, make, status, code):
    stub.reply(
        {"error": {"message": "m", "type": "t", "code": status, "status": "S"}}, status=status
    )
    with pytest.raises(ProviderError) as e:
        await run(make(stub.url))
    assert e.value.code == code


@pytest.mark.parametrize("make", [openai_provider, anthropic_provider, gemini_provider])
async def test_connection_failure_is_translated(make):
    with pytest.raises(ProviderError) as e:
        await run(make("http://127.0.0.1:9"))
    assert e.value.code == "unavailable"


def settings(**values):
    return Settings(_env_file=None, jwt_secret="x" * 32, **values)


def test_registry_follows_configured_keys():
    empty = build_registry(settings())
    assert (empty.chat, empty.default, empty.transcriber, empty.embedder) == ({}, None, None, None)
    only_claude = build_registry(settings(anthropic_api_key="k"))
    assert only_claude.default == "anthropic" and only_claude.embedder is None
    both = build_registry(settings(gemini_api_key="k", openai_api_key="k"))
    assert both.embedder is both.chat["openai"] is both.transcriber
    with pytest.raises(ValueError):
        build_registry(settings(default_provider="openai"))
