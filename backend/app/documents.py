"""Reading uploaded documents, and choosing what parts of them to put in a prompt."""

import asyncio
import io
import logging
import re
import zipfile
from collections import defaultdict
from dataclasses import dataclass

import docx
from docx.table import Table
from pypdf import PdfReader
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import TSQUERY
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.base import Embedder, ProviderError
from app.config import get_settings
from app.models import Document, DocumentChunk

log = logging.getLogger(__name__)

MAX_PDF_PAGES = 100
MAX_DOCX_UNPACKED_BYTES = 50 * 1024 * 1024
MAX_TEXT_CHARS = 200_000
CHUNK_CHARS = 1000


class UnreadableDocument(Exception):
    """The message is safe to show to the user."""


def _pdf_text(data: bytes) -> str:
    reader = PdfReader(io.BytesIO(data))
    if len(reader.pages) > MAX_PDF_PAGES:
        raise UnreadableDocument(f"PDFs can have at most {MAX_PDF_PAGES} pages.")
    return "\n\n".join(page.extract_text() for page in reader.pages)


def _docx_blocks(container):
    for block in container.iter_inner_content():
        if isinstance(block, Table):  # many resume templates are laid out as tables
            for row in block.rows:
                # A merged cell is repeated once per column it spans.
                for cell in {id(cell._tc): cell for cell in row.cells}.values():
                    yield from _docx_blocks(cell)
        else:
            yield block.text


def _docx_text(data: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        if sum(item.file_size for item in archive.infolist()) > MAX_DOCX_UNPACKED_BYTES:
            raise UnreadableDocument("That Word file is too large.")
    return "\n".join(_docx_blocks(docx.Document(io.BytesIO(data))))


READERS = {
    "pdf": _pdf_text,
    "docx": _docx_text,
    "txt": lambda data: data.decode("utf-8-sig"),
    "md": lambda data: data.decode("utf-8-sig"),
}


def clean_text(text: str) -> str:
    text = text.replace("\x00", "").replace("\r\n", "\n")  # Postgres rejects NUL
    text = re.sub(r"[ \t\xa0]+", " ", text)
    text = re.sub(r" ?\n ?", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    if not text:
        raise UnreadableDocument("No text was found. If this is a scan, paste the text instead.")
    if len(text) > MAX_TEXT_CHARS:
        raise UnreadableDocument(f"Documents can have at most {MAX_TEXT_CHARS:,} characters.")
    return text


def read_document(extension: str, data: bytes) -> str:
    try:
        return clean_text(READERS[extension](data))
    except UnreadableDocument:
        raise
    except Exception as exc:  # parsers raise many different errors on damaged files
        log.warning("Could not read a %s file: %r", extension, exc)
        raise UnreadableDocument(
            "That file could not be read. It may be damaged or password protected."
        ) from exc


def split_text(text: str, size: int = CHUNK_CHARS) -> list[str]:
    """Pack whole lines into chunks of up to `size`, cutting only lines longer than that."""
    chunks: list[str] = []
    current = ""
    for line in text.split("\n"):
        while len(line) > size:
            cut = line.rfind(" ", 1, size + 1)
            cut = cut if cut > 0 else size
            if current:
                chunks.append(current)
                current = ""
            chunks.append(line[:cut])
            line = line[cut:].lstrip()
        if current and len(current) + 1 + len(line) > size:
            chunks.append(current)
            current = ""
        current = f"{current}\n{line}" if current else line
    chunks.append(current)
    return [chunk.strip() for chunk in chunks if chunk.strip()]


@dataclass(frozen=True)
class Excerpt:
    kind: str
    name: str
    text: str
    whole: bool


async def _embed_question(embedder: Embedder, question: str) -> list[float] | None:
    """Best effort: a slow or failing embedder must not hold up a live answer."""
    try:
        async with asyncio.timeout(get_settings().query_embedding_timeout_seconds):
            return (await embedder.embed([question], "query"))[0]
    except (ProviderError, TimeoutError) as exc:
        log.warning("Searching by keyword only, question embedding failed: %r", exc)
        return None


async def search_chunks(
    db: AsyncSession, documents: list[Document], question: str, embedder: Embedder | None
) -> list[DocumentChunk]:
    """Find the most relevant chunks by meaning and by keyword, best first."""
    limit = get_settings().search_chunks
    ids = [d.id for d in documents]
    # Vectors from another model are not comparable, so those documents are keyword only.
    embedded = [
        d.id for d in documents if embedder and d.embedding_model == embedder.embedding_model
    ]
    vector = await _embed_question(embedder, question) if embedder and embedded else None

    # Match any word of the question: by default Postgres would require all of them.
    any_word = func.replace(
        func.plainto_tsquery("english", question).cast(DocumentChunk.text.type), "&", "|"
    ).cast(TSQUERY)
    rankings = [
        await db.scalars(
            select(DocumentChunk)
            .where(DocumentChunk.document_id.in_(ids), DocumentChunk.search.op("@@")(any_word))
            .order_by(func.ts_rank(DocumentChunk.search, any_word).desc(), DocumentChunk.id)
            .limit(limit)
        )
    ]
    if vector is not None:
        rankings.append(
            await db.scalars(
                select(DocumentChunk)
                .where(DocumentChunk.document_id.in_(embedded))
                .order_by(DocumentChunk.embedding.cosine_distance(vector), DocumentChunk.id)
                .limit(limit)
            )
        )
    # Reciprocal rank fusion: the two scores are on different scales, their ranks are not.
    scores: dict[int, float] = defaultdict(float)
    found: dict[int, DocumentChunk] = {}
    for ranking in rankings:
        for rank, chunk in enumerate(ranking):
            scores[chunk.id] += 1 / (60 + rank)
            found[chunk.id] = chunk
    best = sorted(found, key=lambda i: scores[i], reverse=True)[:limit]
    return [found[i] for i in best]


async def gather_excerpts(
    db: AsyncSession, documents: list[Document], question: str, embedder: Embedder | None
) -> list[Excerpt]:
    """Whole documents, smallest first, while they fit; search results from the rest."""
    budget = get_settings().whole_documents_max_chars
    whole, large = [], []
    for document in sorted(documents, key=lambda d: len(d.text)):
        if len(document.text) <= budget:
            budget -= len(document.text)
            whole.append(document)
        else:
            large.append(document)

    by_document: dict = defaultdict(list)
    if large:
        for chunk in await search_chunks(db, large, question, embedder):
            by_document[chunk.document_id].append(chunk)
    excerpts = [Excerpt(d.kind, d.name, d.text, True) for d in whole]
    for document in large:
        if chunks := sorted(by_document[document.id], key=lambda c: c.position):
            text = "\n[...]\n".join(c.text for c in chunks)
            excerpts.append(Excerpt(document.kind, document.name, text, False))
    return excerpts
