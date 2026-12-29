import logging
from collections.abc import AsyncIterator
from typing import Literal

import openai

from app.ai.base import EMBEDDING_DIMENSIONS, Finish, ProviderError, error_for_status, refused

log = logging.getLogger(__name__)


def _translate(exc: openai.OpenAIError) -> ProviderError:
    log.warning("OpenAI call failed: %r", exc)
    if isinstance(exc, openai.APIStatusError):
        return error_for_status("OpenAI", exc.status_code)
    return error_for_status("OpenAI", None)


class OpenAIProvider:
    name = "openai"

    def __init__(
        self,
        client: openai.AsyncOpenAI,
        model: str,
        transcription_model: str,
        embedding_model: str,
    ):
        self.client = client
        self.model = model
        self.transcription_model = transcription_model
        self.embedding_model = embedding_model

    async def stream(self, system: str, prompt: str) -> AsyncIterator[str | Finish]:
        try:
            async with await self.client.responses.create(
                model=self.model,
                instructions=system,
                input=prompt,
                reasoning={"effort": "low"},
                max_output_tokens=16000,
                store=False,
                stream=True,
            ) as events:
                async for event in events:
                    if event.type == "response.output_text.delta":
                        yield event.delta
                    elif event.type == "response.refusal.delta":
                        raise refused("OpenAI")
                    elif event.type == "response.completed":
                        yield Finish("complete")
                        return
                    elif event.type == "response.incomplete":
                        details = event.response.incomplete_details
                        if details and details.reason == "content_filter":
                            raise refused("OpenAI")
                        yield Finish("truncated")
                        return
                    elif event.type in ("response.failed", "error"):
                        log.warning("OpenAI stream failed: %r", event)
                        raise error_for_status("OpenAI", None)
        except openai.OpenAIError as exc:
            raise _translate(exc) from exc
        raise error_for_status("OpenAI", None)  # stream ended without a terminal event

    async def transcribe(self, filename: str, audio: bytes, hint: str) -> str:
        try:
            result = await self.client.audio.transcriptions.create(
                model=self.transcription_model, file=(filename, audio), prompt=hint
            )
        except openai.OpenAIError as exc:
            raise _translate(exc) from exc
        return result.text.strip()

    async def embed(
        self, texts: list[str], kind: Literal["document", "query"]
    ) -> list[list[float]]:
        try:
            result = await self.client.embeddings.create(
                model=self.embedding_model, input=texts, dimensions=EMBEDDING_DIMENSIONS
            )
        except openai.OpenAIError as exc:
            raise _translate(exc) from exc
        return [item.embedding for item in result.data]
