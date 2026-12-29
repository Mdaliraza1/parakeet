from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Literal, Protocol

EMBEDDING_DIMENSIONS = 768


class ProviderError(Exception):
    """A provider failure with a message that is safe to show to the user."""

    def __init__(self, message: str, *, code: str, retryable: bool = False):
        super().__init__(message)
        self.message = message
        self.code = code
        self.retryable = retryable


def error_for_status(provider: str, status: int | None) -> ProviderError:
    if status in (401, 403):
        return ProviderError(f"{provider} rejected the API key.", code="auth")
    if status == 404:
        return ProviderError(f"{provider} does not offer the configured model.", code="model")
    if status == 429:
        return ProviderError(
            f"{provider} rate limit or quota reached.", code="rate_limited", retryable=True
        )
    if status is None or status >= 500:
        return ProviderError(
            f"{provider} is unavailable right now.", code="unavailable", retryable=True
        )
    return ProviderError(f"{provider} rejected the request.", code="bad_request")


def refused(provider: str) -> ProviderError:
    return ProviderError(f"{provider} declined to answer this.", code="refused")


@dataclass(frozen=True)
class Finish:
    """Always the last item of a stream that did not raise."""

    reason: Literal["complete", "truncated"]


class ChatProvider(Protocol):
    name: str
    model: str

    def stream(self, system: str, prompt: str) -> AsyncIterator[str | Finish]: ...


class Transcriber(Protocol):
    async def transcribe(self, filename: str, audio: bytes, hint: str) -> str: ...


class Embedder(Protocol):
    # Vectors from different models are not comparable: store this next to every vector.
    embedding_model: str

    async def embed(
        self, texts: list[str], kind: Literal["document", "query"]
    ) -> list[list[float]]: ...


async def collect(provider: ChatProvider, system: str, prompt: str) -> str:
    return "".join([p async for p in provider.stream(system, prompt) if isinstance(p, str)])
