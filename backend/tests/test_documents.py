import io
import zlib

import docx
import pytest
from arq import Retry
from conftest import register

from app.ai.base import EMBEDDING_DIMENSIONS, ProviderError
from app.documents import UnreadableDocument, read_document, split_text
from app.worker import embed_document, queue_missing_embeddings

TOPICS = ["payment", "kitchen", "garden"]


class FakeEmbedder:
    """Places a text on the axis of its topic. 'money' means payment, without sharing a word."""

    embedding_model = "fake-emb"
    error = None

    async def embed(self, texts, kind):
        if self.error:
            raise self.error
        vectors = []
        for text in texts:
            text = text.lower().replace("money", "payment")
            vector = [0.01] * EMBEDDING_DIMENSIONS
            for axis, topic in enumerate(TOPICS):
                vector[axis] += topic in text
            vectors.append(vector)
        return vectors


def make_pdf(text):
    stream = zlib.compress(f"BT /F1 12 Tf 50 700 Td ({text}) Tj ET".encode())
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R"
        b" /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d /Filter /FlateDecode >>\nstream\n%s\nendstream" % (len(stream), stream),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out, offsets = b"%PDF-1.4\n", []
    for number, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (number, body)
    xref = len(out)
    out += b"xref\n0 6\n0000000000 65535 f \n"
    out += b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    return out + b"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF" % xref


def make_docx():
    document = docx.Document()
    document.add_paragraph("Jane Doe")
    table = document.add_table(rows=1, cols=2)
    table.cell(0, 0).text = "Skills"
    table.cell(0, 1).text = "Python"
    merged = document.add_table(rows=1, cols=2)
    merged.cell(0, 0).merge(merged.cell(0, 1)).text = "Merged once"
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


async def add(client, text="Ten years of Python", kind="resume", **data):
    r = await client.post("/api/documents", data={"kind": kind, "text": text, **data})
    assert r.status_code == 201, r.text
    return r.json()["id"]


async def session_with(client, *document_ids):
    body = {"title": "t", "document_ids": list(document_ids)}
    r = await client.post("/api/sessions", json=body)
    assert r.status_code == 201, r.text
    return r.json()["id"]


async def ask(client, provider, session_id, question):
    r = await client.post(f"/api/sessions/{session_id}/answer", json={"question": question})
    assert "event: done" in r.text, r.text
    return provider.prompts[-1]


def big_document():
    """Too large to send whole, with one distinctive line in a different chunk per topic."""
    filler = "\n".join(f"General background sentence number {i}." for i in range(300))
    lines = [f"Project about the {topic} platform, codename {topic.upper()}X." for topic in TOPICS]
    return f"\n{filler}\n".join(["", *lines, ""])


def test_reads_pdf_docx_and_text():
    assert read_document("pdf", make_pdf("Senior engineer")) == "Senior engineer"
    assert (
        read_document("docx", make_docx()).split() == "Jane Doe Skills Python Merged once".split()
    )
    assert read_document("txt", "\ufeffA\x00B\r\n\r\n\r\n\r\nC  D".encode()) == "AB\n\nC D"


@pytest.mark.parametrize(
    ("extension", "data"),
    [
        ("pdf", b"nope"),
        ("docx", b"nope"),
        ("txt", b"\xff\xfe\xfa"),
        ("pdf", make_pdf("")),
        ("txt", b" "),
    ],
)
def test_unreadable_files_get_a_clear_error(extension, data):
    with pytest.raises(UnreadableDocument):
        read_document(extension, data)


def test_split_keeps_all_text_within_the_limit():
    text = "short\n" * 50 + "word " * 100 + "\n" + "x" * 250 + "\nend"
    chunks = split_text(text, 100)
    assert max(map(len, chunks)) <= 100
    assert "".join("".join(chunks).split()) == "".join(text.split())


async def test_upload_list_view_delete(client, queue):
    files = {"file": ("cv.pdf", make_pdf("Senior engineer"))}
    r = await client.post("/api/documents", data={"kind": "resume"}, files=files)
    assert r.status_code == 201, r.text
    document_id = r.json()["id"]
    assert r.json()["name"] == "cv.pdf"
    assert queue.jobs == [("embed_document", document_id)]
    assert [d["id"] for d in (await client.get("/api/documents")).json()] == [document_id]
    url = f"/api/documents/{document_id}"
    assert (await client.get(url)).json()["text"] == "Senior engineer"
    assert (await client.delete(url)).status_code == 204
    assert (await client.get("/api/documents")).json() == []


async def test_bad_uploads(client, monkeypatch):
    async def status(files=None, **data):
        r = await client.post("/api/documents", data={"kind": "resume", **data}, files=files)
        return r.status_code

    assert await status() == 422
    assert await status(text="a", files={"file": ("a.txt", b"b")}) == 422
    assert await status(text="a", kind="nope") == 422
    assert await status(files={"file": ("a.exe", b"b")}) == 415
    assert await status(files={"file": ("a.pdf", b"b")}) == 422
    monkeypatch.setattr("app.routers.documents.MAX_FILE_BYTES", 3)
    assert await status(files={"file": ("a.txt", b"1234")}) == 413


async def test_upload_survives_a_broken_queue(client, queue):
    queue.broken = True
    await add(client)


async def test_documents_are_private_to_their_owner(client, new_client):
    document_id = await add(client)
    async with new_client() as other:
        await register(other, "other@example.com")
        assert (await other.get("/api/documents")).json() == []
        assert (await other.get(f"/api/documents/{document_id}")).status_code == 404
        assert (await other.delete(f"/api/documents/{document_id}")).status_code == 404
        body = {"title": "t", "document_ids": [document_id]}
        assert (await other.post("/api/sessions", json=body)).status_code == 422
    assert (await client.get(f"/api/documents/{document_id}")).status_code == 200


async def test_small_documents_are_sent_whole(client, provider):
    resume = await add(client, "Led the Orion migration")
    job = await add(client, "Must know Kafka", kind="job", name="Acme role")
    await add(client, "Not attached")
    session_id = await session_with(client, resume, job, job)
    prompt = await ask(client, provider, session_id, "Hello?")
    assert "Resume: Resume\n\nLed the Orion migration" in prompt
    assert "Job description: Acme role\n\nMust know Kafka" in prompt
    assert "Not attached" not in prompt
    detail = (await client.get(f"/api/sessions/{session_id}")).json()
    assert {d["id"] for d in detail["documents"]} == {resume, job}

    await client.delete(f"/api/documents/{resume}")
    assert "Orion" not in await ask(client, provider, session_id, "Hello?")


async def test_large_document_is_searched_by_keyword(client, provider):
    session_id = await session_with(client, await add(client, big_document(), kind="other"))
    prompt = await ask(client, provider, session_id, "What did you do for a kitchen?")
    assert "KITCHENX" in prompt and "PAYMENTX" not in prompt
    assert "excerpts only" in prompt
    # No match, only stop words, and query syntax must all still produce an answer.
    for question in ("zzzz", "the of and", "a & | ! ( ' \\ :*"):
        await ask(client, provider, session_id, question)


async def test_large_document_is_searched_by_meaning(client, provider, registry):
    document_id = await add(client, big_document())
    session_id = await session_with(client, document_id)
    question = "Tell me about money"
    assert "PAYMENTX" not in await ask(client, provider, session_id, question)

    registry.embedder = FakeEmbedder()
    await embed_document({"job_try": 1}, document_id)
    assert (await client.get("/api/documents")).json()[0]["embedding_model"] == "fake-emb"
    assert "PAYMENTX" in await ask(client, provider, session_id, question)

    registry.embedder.error = ProviderError("down", code="unavailable")
    assert "KITCHENX" in await ask(client, provider, session_id, "kitchen")

    # After switching models the old vectors must not be compared with new ones.
    registry.embedder = FakeEmbedder()
    registry.embedder.embedding_model = "other-emb"
    assert "PAYMENTX" not in await ask(client, provider, session_id, question)


async def test_embedding_retries_and_catches_up(client, registry, queue):
    document_id = await add(client)
    await embed_document({"job_try": 1}, document_id)  # no embedder configured
    registry.embedder = FakeEmbedder()
    registry.embedder.error = ProviderError("down", code="unavailable", retryable=True)
    with pytest.raises(Retry):
        await embed_document({"job_try": 1}, document_id)
    await embed_document({"job_try": 3}, document_id)
    assert (await client.get("/api/documents")).json()[0]["embedding_model"] is None

    registry.embedder.error = None
    queue.jobs.clear()
    await queue_missing_embeddings({"redis": queue})
    assert queue.jobs == [("embed_document", document_id)]
    await embed_document({"job_try": 1}, document_id)
    queue.jobs.clear()
    await queue_missing_embeddings({"redis": queue})
    assert queue.jobs == []


async def test_document_deleted_while_embedding(client, registry):
    document_id = await add(client)

    class Deleting(FakeEmbedder):
        async def embed(self, texts, kind):
            assert (await client.delete(f"/api/documents/{document_id}")).status_code == 204
            return await super().embed(texts, kind)

    registry.embedder = Deleting()
    await embed_document({"job_try": 1}, document_id)
    assert (await client.get("/api/documents")).json() == []
