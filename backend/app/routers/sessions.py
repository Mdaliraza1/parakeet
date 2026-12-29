import logging
import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy import insert, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.base import ProviderError
from app.ai.prompts import answer_prompt
from app.ai.registry import Registry, get_registry
from app.answers import stream_answer
from app.config import get_settings
from app.db import get_db
from app.documents import gather_excerpts
from app.models import (
    Answer,
    Document,
    InterviewSession,
    TranscriptSegment,
    User,
    session_documents,
)
from app.schemas import (
    AnswerOut,
    AskRequest,
    DocumentOut,
    ProviderOut,
    ProvidersOut,
    SegmentCreate,
    SegmentOut,
    SessionCreate,
    SessionDetail,
    SessionOut,
    Speaker,
)
from app.security import current_user

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api", tags=["sessions"])

MAX_AUDIO_BYTES = 25 * 1024 * 1024
AUDIO_TYPES = {"flac", "mp3", "mp4", "mpeg", "mpga", "m4a", "ogg", "wav", "webm"}


async def owned_session(
    session_id: uuid.UUID,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
) -> InterviewSession:
    session = await db.get(InterviewSession, session_id)
    if session is None or session.user_id != user.id:
        raise HTTPException(404, "Session not found.")
    return session


async def active_session(
    session: InterviewSession = Depends(owned_session),
) -> InterviewSession:
    if session.ended_at:
        raise HTTPException(409, "This session has ended.")
    return session


@router.get("/providers", response_model=ProvidersOut)
async def providers(user: User = Depends(current_user), registry: Registry = Depends(get_registry)):
    return ProvidersOut(
        default=registry.default,
        chat=[ProviderOut(name=p.name, model=p.model) for p in registry.chat.values()],
        transcription=registry.transcriber is not None,
    )


@router.post("/sessions", response_model=SessionOut, status_code=201)
async def create_session(
    body: SessionCreate,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
    registry: Registry = Depends(get_registry),
):
    provider = body.provider or registry.default
    if provider is None:
        raise HTTPException(503, "No AI provider is configured. Add an API key to .env.")
    if provider not in registry.chat:
        raise HTTPException(422, f"Provider '{provider}' is not configured.")
    document_ids = set(body.document_ids)
    owned = await db.scalars(
        select(Document.id).where(Document.id.in_(document_ids), Document.user_id == user.id)
    )
    if set(owned) != document_ids:
        raise HTTPException(422, "One of the documents no longer exists.")
    session = InterviewSession(
        user_id=user.id,
        provider=provider,
        **body.model_dump(exclude={"provider", "document_ids"}),
    )
    db.add(session)
    await db.flush()
    if document_ids:
        await db.execute(
            insert(session_documents),
            [{"session_id": session.id, "document_id": d} for d in document_ids],
        )
    await db.commit()
    return session


@router.get("/sessions", response_model=list[SessionOut])
async def list_sessions(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    query = select(InterviewSession).where(InterviewSession.user_id == user.id)
    return (await db.scalars(query.order_by(InterviewSession.created_at.desc()))).all()


async def session_document_list(db: AsyncSession, session_id: uuid.UUID) -> list[Document]:
    query = (
        select(Document)
        .join(session_documents, session_documents.c.document_id == Document.id)
        .where(session_documents.c.session_id == session_id)
        .order_by(Document.created_at)
    )
    return list(await db.scalars(query))


@router.get("/sessions/{session_id}", response_model=SessionDetail)
async def get_session(
    session: InterviewSession = Depends(owned_session), db: AsyncSession = Depends(get_db)
):
    segments = await db.scalars(
        select(TranscriptSegment)
        .where(TranscriptSegment.session_id == session.id)
        .order_by(TranscriptSegment.id)
    )
    answers = await db.scalars(
        select(Answer).where(Answer.session_id == session.id).order_by(Answer.id)
    )
    return SessionDetail(
        **SessionOut.model_validate(session).model_dump(),
        documents=[
            DocumentOut.model_validate(d) for d in await session_document_list(db, session.id)
        ],
        segments=[SegmentOut.model_validate(s) for s in segments],
        answers=[AnswerOut.model_validate(a) for a in answers],
    )


@router.delete("/sessions/{session_id}", status_code=204)
async def delete_session(
    session: InterviewSession = Depends(owned_session), db: AsyncSession = Depends(get_db)
):
    await db.delete(session)
    await db.commit()


async def _add_segment(
    db: AsyncSession, session_id: uuid.UUID, speaker: str, text: str
) -> TranscriptSegment:
    segment = TranscriptSegment(session_id=session_id, speaker=speaker, text=text)
    db.add(segment)
    await db.commit()
    return segment


@router.post("/sessions/{session_id}/segments", response_model=SegmentOut, status_code=201)
async def add_segment(
    body: SegmentCreate,
    session: InterviewSession = Depends(active_session),
    db: AsyncSession = Depends(get_db),
):
    return await _add_segment(db, session.id, body.speaker, body.text)


@router.post("/sessions/{session_id}/audio", response_model=SegmentOut | None)
async def transcribe_audio(
    speaker: Speaker = Form(),
    file: UploadFile = File(),
    session: InterviewSession = Depends(active_session),
    db: AsyncSession = Depends(get_db),
    registry: Registry = Depends(get_registry),
):
    """Transcribe one clip into a transcript segment. Returns null when no speech is found."""
    if registry.transcriber is None:
        raise HTTPException(503, "Speech-to-text needs OPENAI_API_KEY.")
    extension = (file.filename or "").rpartition(".")[2].lower()
    if extension not in AUDIO_TYPES:
        raise HTTPException(415, "Unsupported audio format.")
    audio = await file.read(MAX_AUDIO_BYTES + 1)
    if not audio:
        raise HTTPException(422, "The audio file is empty.")
    if len(audio) > MAX_AUDIO_BYTES:
        raise HTTPException(413, "Audio clips can be at most 25 MB.")
    hint = " ".join(["Job interview.", session.role, session.company]).strip()
    try:
        text = await registry.transcriber.transcribe(f"clip.{extension}", audio, hint)
    except ProviderError as exc:
        raise HTTPException(502, exc.message) from exc
    # Given only noise, speech models may repeat the hint back as if it had been said.
    if not text or text.strip(" .").casefold() == hint.strip(" .").casefold():
        return None
    return await _add_segment(db, session.id, speaker, text)


@router.post("/sessions/{session_id}/answer")
async def answer(
    body: AskRequest,
    session: InterviewSession = Depends(active_session),
    db: AsyncSession = Depends(get_db),
    registry: Registry = Depends(get_registry),
):
    provider = registry.chat.get(session.provider)
    if provider is None:
        raise HTTPException(503, f"Provider '{session.provider}' is no longer configured.")
    recent = await db.scalars(
        select(TranscriptSegment)
        .where(TranscriptSegment.session_id == session.id)
        .order_by(TranscriptSegment.id.desc())
        .limit(get_settings().answer_context_segments)
    )
    segments = list(recent)[::-1]
    question = body.question or next(
        (s.text for s in reversed(segments) if s.speaker == "interviewer"), None
    )
    if question is None:
        raise HTTPException(422, "Type a question, or add something the interviewer said.")
    documents = await session_document_list(db, session.id)
    excerpts = await gather_excerpts(db, documents, question, registry.embedder)
    prompt = answer_prompt(session, segments, question, excerpts)
    session_id = session.id
    await db.close()  # do not hold a pooled connection while the answer streams
    return StreamingResponse(
        stream_answer(provider, session_id, question, prompt),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


async def _queue_summary(request: Request, db: AsyncSession, session: InterviewSession) -> None:
    try:
        await request.app.state.queue.enqueue_job("summarise_session", str(session.id))
    except Exception:
        log.exception("Could not queue the summary for session %s", session.id)
        session.summary_status = "failed"
        await db.commit()


@router.post("/sessions/{session_id}/end", response_model=SessionOut)
async def end_session(
    request: Request,
    session: InterviewSession = Depends(owned_session),
    db: AsyncSession = Depends(get_db),
):
    """End a session and queue its summary. Call again to retry a failed summary."""
    # A conditional update, so that two simultaneous calls queue only one summary.
    claimed = await db.scalar(
        update(InterviewSession)
        .where(
            InterviewSession.id == session.id,
            InterviewSession.summary_status.in_(["none", "failed"]),
        )
        .values(summary_status="pending", ended_at=session.ended_at or datetime.now(UTC))
        .returning(InterviewSession.id)
        .execution_options(synchronize_session=False)
    )
    await db.commit()
    await db.refresh(session)
    if claimed:
        await _queue_summary(request, db, session)
    return session
