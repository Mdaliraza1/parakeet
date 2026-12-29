import logging
import uuid

from arq import Retry
from arq.connections import RedisSettings
from sqlalchemy import select

from app.ai.base import ProviderError, collect
from app.ai.prompts import SUMMARY_SYSTEM, summary_prompt
from app.ai.registry import get_registry
from app.config import get_settings
from app.db import get_sessionmaker
from app.models import Document, DocumentChunk, InterviewSession, TranscriptSegment

log = logging.getLogger(__name__)
MAX_TRIES = 3
EMBED_BATCH = 64


async def summarise_session(ctx: dict, session_id: str) -> None:
    sessionmaker = get_sessionmaker()
    async with sessionmaker() as db:
        session = await db.get(InterviewSession, uuid.UUID(session_id))
        if session is None or session.summary_status != "pending":
            return
        segments = list(
            await db.scalars(
                select(TranscriptSegment)
                .where(TranscriptSegment.session_id == session.id)
                .order_by(TranscriptSegment.id)
            )
        )
        await db.commit()  # release the connection during the model call

        summary = None
        try:
            if not segments:
                summary = "Nothing was transcribed in this session."
            elif provider := get_registry().chat.get(session.provider):
                summary = await collect(provider, SUMMARY_SYSTEM, summary_prompt(session, segments))
        except ProviderError as exc:
            if exc.retryable and ctx["job_try"] < MAX_TRIES:
                raise Retry(defer=ctx["job_try"] * 10) from exc
            log.warning("Summary failed for session %s: %s", session_id, exc.message)
        except Exception:
            log.exception("Summary failed for session %s", session_id)

        session.summary = summary
        session.summary_status = "ready" if summary else "failed"
        await db.commit()


async def embed_document(ctx: dict, document_id: str) -> None:
    embedder = get_registry().embedder
    if embedder is None:
        return
    sessionmaker = get_sessionmaker()
    async with sessionmaker() as db:
        document = await db.get(Document, uuid.UUID(document_id))
        if document is None or document.embedding_model == embedder.embedding_model:
            return
        chunks = list(
            await db.scalars(
                select(DocumentChunk)
                .where(DocumentChunk.document_id == document.id)
                .order_by(DocumentChunk.position)
            )
        )
        await db.commit()  # release the connection during the model calls

        vectors: list[list[float]] = []
        try:
            for start in range(0, len(chunks), EMBED_BATCH):
                batch = [chunk.text for chunk in chunks[start : start + EMBED_BATCH]]
                vectors += await embedder.embed(batch, "document")
        except ProviderError as exc:
            if exc.retryable and ctx["job_try"] < MAX_TRIES:
                raise Retry(defer=ctx["job_try"] * 10) from exc
            # Keyword search still covers the document; the next worker start tries again.
            log.warning("Embedding failed for document %s: %s", document_id, exc.message)
            return

        # The lock makes a concurrent delete either finish first or wait for this commit.
        if await db.get(Document, document.id, with_for_update=True, populate_existing=True):
            for chunk, vector in zip(chunks, vectors, strict=True):
                chunk.embedding = vector
            document.embedding_model = embedder.embedding_model
        await db.commit()


async def queue_missing_embeddings(ctx: dict) -> None:
    """Embed documents uploaded before the current embedding model was configured."""
    embedder = get_registry().embedder
    if embedder is None:
        return
    async with get_sessionmaker()() as db:
        stale = await db.scalars(
            select(Document.id).where(
                Document.embedding_model.is_distinct_from(embedder.embedding_model)
            )
        )
        for document_id in stale:
            await ctx["redis"].enqueue_job("embed_document", str(document_id))


class WorkerSettings:
    functions = [summarise_session, embed_document]
    on_startup = queue_missing_embeddings
    redis_settings = RedisSettings.from_dsn(get_settings().redis_url)
    max_tries = MAX_TRIES
    job_timeout = 300
