import logging
from collections.abc import AsyncIterator
from typing import Literal

import httpx2
from google import genai
from google.genai import errors, types

from app.ai.base import EMBEDDING_DIMENSIONS, Finish, ProviderError, error_for_status, refused

log = logging.getLogger(__name__)


def _translate(exc: Exception) -> ProviderError:
    log.warning("Gemini call failed: %r", exc)
    status = exc.code if isinstance(exc, errors.APIError) else None
    # Gemini reports an invalid key as 400 INVALID_ARGUMENT rather than 401.
    if status == 400 and "API_KEY_INVALID" in str(exc):
        status = 401
    return error_for_status("Gemini", status)


class GeminiProvider:
    name = "gemini"

    def __init__(self, client: genai.Client, model: str, embedding_model: str):
        self.client = client
        self.model = model
        self.embedding_model = embedding_model

    async def stream(self, system: str, prompt: str) -> AsyncIterator[str | Finish]:
        finish = None
        try:
            chunks = await self.client.aio.models.generate_content_stream(
                model=self.model,
                contents=prompt,
                config=types.GenerateContentConfig(
                    system_instruction=system,
                    max_output_tokens=16000,
                    thinking_config=types.ThinkingConfig(thinking_level=types.ThinkingLevel.LOW),
                ),
            )
            async for chunk in chunks:
                if chunk.prompt_feedback and chunk.prompt_feedback.block_reason:
                    raise refused("Gemini")
                if not chunk.candidates:
                    continue
                candidate = chunk.candidates[0]
                for part in (candidate.content.parts if candidate.content else None) or []:
                    if part.text and not part.thought:
                        yield part.text
                finish = candidate.finish_reason or finish
        except (errors.APIError, httpx2.HTTPError) as exc:
            raise _translate(exc) from exc
        if finish == types.FinishReason.STOP:
            yield Finish("complete")
        elif finish == types.FinishReason.MAX_TOKENS:
            yield Finish("truncated")
        elif finish is None:
            raise error_for_status("Gemini", None)
        else:
            log.warning("Gemini stopped with %s", finish)
            raise refused("Gemini")

    async def embed(
        self, texts: list[str], kind: Literal["document", "query"]
    ) -> list[list[float]]:
        # gemini-embedding-2 takes the task as a text prefix, and merges a plain list of
        # strings into one vector, so each text gets its own Content.
        prefix = "task: search result | query: " if kind == "query" else "title: none | text: "
        try:
            result = await self.client.aio.models.embed_content(
                model=self.embedding_model,
                contents=[
                    types.Content(parts=[types.Part.from_text(text=prefix + text)])
                    for text in texts
                ],
                config=types.EmbedContentConfig(output_dimensionality=EMBEDDING_DIMENSIONS),
            )
        except (errors.APIError, httpx2.HTTPError) as exc:
            raise _translate(exc) from exc
        vectors = [e.values for e in result.embeddings or []]
        if len(vectors) != len(texts):
            raise ProviderError("Gemini returned the wrong number of embeddings.", code="bad_reply")
        return vectors
