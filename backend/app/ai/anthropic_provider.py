import logging
from collections.abc import AsyncIterator

import anthropic

from app.ai.base import Finish, ProviderError, error_for_status, refused

log = logging.getLogger(__name__)


def _translate(exc: anthropic.AnthropicError) -> ProviderError:
    log.warning("Anthropic call failed: %r", exc)
    if isinstance(exc, anthropic.APIStatusError):
        return error_for_status("Anthropic", exc.status_code)
    return error_for_status("Anthropic", None)


class AnthropicProvider:
    """Chat only: Anthropic has no embeddings or transcription API."""

    name = "anthropic"

    def __init__(self, client: anthropic.AsyncAnthropic, model: str):
        self.client = client
        self.model = model

    async def stream(self, system: str, prompt: str) -> AsyncIterator[str | Finish]:
        try:
            async with self.client.beta.messages.stream(
                model=self.model,
                max_tokens=16000,
                system=system,
                messages=[{"role": "user", "content": prompt}],
                output_config={"effort": "low"},
                # If a safety classifier declines, the API retries on a fallback model.
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
            ) as stream:
                async for text in stream.text_stream:
                    yield text
                stop_reason = (await stream.get_final_message()).stop_reason
        except anthropic.AnthropicError as exc:
            raise _translate(exc) from exc
        if stop_reason == "refusal":
            raise refused("Anthropic")
        yield Finish("complete" if stop_reason == "end_turn" else "truncated")
