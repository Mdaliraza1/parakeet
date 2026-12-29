import asyncio
import logging
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.documents import READERS, UnreadableDocument, clean_text, read_document, split_text
from app.models import Document, DocumentChunk, User
from app.schemas import DocumentDetail, DocumentKind, DocumentOut
from app.security import current_user

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/documents", tags=["documents"])

MAX_FILE_BYTES = 10 * 1024 * 1024
DEFAULT_NAMES = {"resume": "Resume", "job": "Job description", "other": "Document"}


async def owned_document(
    document_id: uuid.UUID,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
) -> Document:
    document = await db.get(Document, document_id)
    if document is None or document.user_id != user.id:
        raise HTTPException(404, "Document not found.")
    return document


@router.post("", response_model=DocumentOut, status_code=201)
async def add_document(
    request: Request,
    kind: DocumentKind = Form(),
    name: str = Form(default="", max_length=200),
    text: str = Form(default=""),
    file: UploadFile | None = File(default=None),
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """Add a document from a file or from pasted text. Only the text is kept, not the file."""
    filename = (file.filename or "") if file else ""
    if bool(filename) == bool(text.strip()):
        raise HTTPException(422, "Choose a file or paste text, not both.")
    try:
        if filename:
            extension = filename.rpartition(".")[2].lower()
            if extension not in READERS:
                raise HTTPException(415, "Use a PDF, Word (.docx), .txt or .md file.")
            data = await file.read(MAX_FILE_BYTES + 1)
            if len(data) > MAX_FILE_BYTES:
                raise HTTPException(413, "Files can be at most 10 MB.")
            content = await asyncio.to_thread(read_document, extension, data)
        else:
            content = clean_text(text)
    except UnreadableDocument as exc:
        raise HTTPException(422, str(exc)) from exc

    document = Document(
        user_id=user.id,
        kind=kind,
        name=name.strip() or filename[:200] or DEFAULT_NAMES[kind],
        text=content,
    )
    db.add(document)
    await db.flush()
    db.add_all(
        DocumentChunk(document_id=document.id, position=i, text=chunk)
        for i, chunk in enumerate(split_text(content))
    )
    await db.commit()
    try:
        await request.app.state.queue.enqueue_job("embed_document", str(document.id))
    except Exception:
        # Not fatal: keyword search works, and the worker looks for missing embeddings on start.
        log.exception("Could not queue embeddings for document %s", document.id)
    return document


@router.get("", response_model=list[DocumentOut])
async def list_documents(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    query = select(Document).where(Document.user_id == user.id)
    return (await db.scalars(query.order_by(Document.created_at.desc()))).all()


@router.get("/{document_id}", response_model=DocumentDetail)
async def get_document(document: Document = Depends(owned_document)):
    return document


@router.delete("/{document_id}", status_code=204)
async def delete_document(
    document: Document = Depends(owned_document), db: AsyncSession = Depends(get_db)
):
    await db.delete(document)
    await db.commit()
