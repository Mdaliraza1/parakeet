import asyncio
import json
import logging
import uuid
from collections.abc import AsyncIterator
from contextlib import aclosing

from app.ai.base import ChatProvider, Finish, ProviderError
from app.ai.prompts import ANSWER_SYSTEM
from app.db import get_sessionmaker
from app.models import Answer

log = logging.getLogger(__name__)
_saves: set[asyncio.Task] = set()  # keeps saves alive after the client disconnects


def sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


async def _save(answer: Answer) -> int:
    async with get_sessionmaker()() as db:
        db.add(answer)
        await db.commit()
        return answer.id


async def stream_answer(
    provider: ChatProvider, session_id: uuid.UUID, question: str, prompt: str
) -> AsyncIterator[str]:
    """Stream an answer as server-sent events and store whatever was produced.

    A client that disconnects cancels this generator, which also stops the provider call.
    """
    parts: list[str] = []
    status = "cancelled"
    error: ProviderError | None = None
    save: asyncio.Task[int] | None = None
    try:
        yield sse("start", {"provider": provider.name, "model": provider.model})
        try:
            async with aclosing(provider.stream(ANSWER_SYSTEM, prompt)) as stream:
                async for item in stream:
                    if isinstance(item, Finish):
                        status = item.reason
                    else:
                        parts.append(item)
                        yield sse("delta", {"text": item})
        except ProviderError as exc:
            status, error = "failed", exc
        except Exception:
            log.exception("Unexpected error while streaming an answer")
            status = "failed"
            error = ProviderError("Something went wrong. Please try again.", code="internal")
    finally:
        # Reached on cancellation too, where awaiting here directly would be cancelled.
        if parts or error:
            save = asyncio.create_task(
                _save(
                    Answer(
                        session_id=session_id,
                        question=question,
                        content="".join(parts),
                        provider=provider.name,
                        model=provider.model,
                        status=status,
                    )
                )
            )
            _saves.add(save)
            save.add_done_callback(_saves.discard)

    answer_id = None
    if save:
        try:
            answer_id = await asyncio.shield(save)
        except Exception:
            log.exception("Could not store an answer")
    if error:
        yield sse(
            "error", {"code": error.code, "message": error.message, "retryable": error.retryable}
        )
    else:
        yield sse("done", {"id": answer_id, "status": status})
