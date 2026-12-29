import asyncio
import json
import uuid

import pytest
from arq import Retry
from conftest import register

from app import answers
from app.ai.base import Finish, ProviderError
from app.worker import summarise_session


def events(body):
    return [
        (block.split("\n")[0][7:], json.loads(block.split("\n")[1][6:]))
        for block in body.strip().split("\n\n")
    ]


async def say(client, session_id, speaker, text):
    r = await client.post(
        f"/api/sessions/{session_id}/segments", json={"speaker": speaker, "text": text}
    )
    assert r.status_code == 201, r.text


async def test_auth_flow(new_client):
    async with new_client() as c:
        assert (await c.get("/api/auth/me")).status_code == 401
        await register(c, "Ali@Example.com")
        assert (await c.get("/api/auth/me")).json()["email"] == "ali@example.com"
        await c.post("/api/auth/logout")
        assert (await c.get("/api/auth/me")).status_code == 401
        creds = {"email": "ali@example.com", "password": "wrong-password"}
        assert (await c.post("/api/auth/login", json=creds)).status_code == 401
        creds["password"] = "long-password"
        r = await c.post("/api/auth/login", json=creds)
        assert r.status_code == 200
        assert "HttpOnly" in r.headers["set-cookie"]
        assert (await c.post("/api/auth/register", json=creds)).status_code == 409


async def test_forged_cookie_is_rejected(new_client):
    async with new_client() as c:
        c.cookies.set("interviewpilot_session", "not.a.jwt")
        assert (await c.get("/api/auth/me")).status_code == 401


async def test_sessions_are_private_to_their_owner(client, new_client, session_id):
    async with new_client() as other:
        await register(other, "other@example.com")
        base = f"/api/sessions/{session_id}"
        assert (await other.get("/api/sessions")).json() == []
        assert (await other.get(base)).status_code == 404
        assert (await other.delete(base)).status_code == 404
        assert (await other.post(f"{base}/end")).status_code == 404
        assert (await other.post(f"{base}/answer", json={"question": "x"})).status_code == 404
        segment = {"speaker": "you", "text": "x"}
        assert (await other.post(f"{base}/segments", json=segment)).status_code == 404
    assert (await client.get(base)).status_code == 200


async def test_answer_streams_and_is_stored(client, session_id, provider):
    await say(client, session_id, "interviewer", "Why Python?")
    await say(client, session_id, "you", "Good question")
    r = await client.post(f"/api/sessions/{session_id}/answer", json={})
    assert [name for name, _ in events(r.text)] == ["start", "delta", "delta", "done"]
    assert "10y Python" in provider.prompts[0]
    assert provider.prompts[0].endswith("Question to answer now:\nWhy Python?")
    (stored,) = (await client.get(f"/api/sessions/{session_id}")).json()["answers"]
    assert (stored["content"], stored["status"]) == ("Hello world", "complete")
    assert stored["question"] == "Why Python?"


async def test_answer_needs_a_question(client, session_id):
    assert (await client.post(f"/api/sessions/{session_id}/answer", json={})).status_code == 422


async def test_provider_failure_keeps_partial_text(client, session_id, provider):
    provider.items = ["Half", ProviderError("Slow down.", code="rate_limited", retryable=True)]
    r = await client.post(f"/api/sessions/{session_id}/answer", json={"question": "Q"})
    assert events(r.text)[-1] == (
        "error",
        {"code": "rate_limited", "message": "Slow down.", "retryable": True},
    )
    (stored,) = (await client.get(f"/api/sessions/{session_id}")).json()["answers"]
    assert (stored["content"], stored["status"]) == ("Half", "failed")


async def test_unexpected_error_does_not_leak_details(client, session_id, provider):
    provider.items = [RuntimeError("secret detail")]
    r = await client.post(f"/api/sessions/{session_id}/answer", json={"question": "Q"})
    assert events(r.text)[-1][1]["code"] == "internal"
    assert "secret detail" not in r.text


async def test_disconnect_stops_provider_and_saves_partial(client, session_id):
    closed = asyncio.Event()

    class Hanging:
        name = model = "fake"

        async def stream(self, system, prompt):
            try:
                yield "Partial"
                await asyncio.Event().wait()
            finally:
                closed.set()

    received = asyncio.Event()

    async def consume():
        async for chunk in answers.stream_answer(Hanging(), uuid.UUID(session_id), "Q", "P"):
            if "Partial" in chunk:
                received.set()

    task = asyncio.create_task(consume())
    await asyncio.wait_for(received.wait(), 5)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert closed.is_set()
    await asyncio.wait_for(asyncio.gather(*answers._saves), 5)
    (stored,) = (await client.get(f"/api/sessions/{session_id}")).json()["answers"]
    assert (stored["content"], stored["status"]) == ("Partial", "cancelled")


async def test_audio_becomes_a_segment(client, session_id, registry):
    url = f"/api/sessions/{session_id}/audio"
    form = {"speaker": "interviewer"}
    r = await client.post(url, data=form, files={"file": ("a.webm", b"x")})
    assert (r.json()["speaker"], r.json()["text"]) == ("interviewer", "Tell me about yourself.")
    for nothing in ("", "job interview"):
        registry.transcriber.text = nothing
        r = await client.post(url, data=form, files={"file": ("a.webm", b"x")})
        assert r.status_code == 200 and r.json() is None
    assert (await client.post(url, data=form, files={"file": ("a.exe", b"x")})).status_code == 415
    assert (await client.post(url, data=form, files={"file": ("a.webm", b"")})).status_code == 422
    registry.transcriber = None
    r = await client.post(url, data=form, files={"file": ("a.webm", b"x")})
    assert r.status_code == 503


async def test_oversized_audio_is_rejected(client, session_id, monkeypatch):
    monkeypatch.setattr("app.routers.sessions.MAX_AUDIO_BYTES", 3)
    r = await client.post(
        f"/api/sessions/{session_id}/audio",
        data={"speaker": "you"},
        files={"file": ("a.webm", b"1234")},
    )
    assert r.status_code == 413


async def test_end_queues_one_summary_and_closes_session(client, session_id, queue):
    url = f"/api/sessions/{session_id}"
    await say(client, session_id, "interviewer", "Why us?")
    replies = await asyncio.gather(*(client.post(f"{url}/end") for _ in range(4)))
    assert all(r.status_code == 200 for r in replies)
    assert queue.jobs == [("summarise_session", session_id)]
    r = await client.post(f"{url}/segments", json={"speaker": "you", "text": "late"})
    assert r.status_code == 409
    await summarise_session({"job_try": 1}, session_id)
    detail = (await client.get(url)).json()
    assert (detail["summary"], detail["summary_status"]) == ("Hello world", "ready")


async def test_summary_can_be_retried_when_the_queue_is_down(client, session_id, queue):
    queue.broken = True
    r = await client.post(f"/api/sessions/{session_id}/end")
    assert r.json()["summary_status"] == "failed"
    queue.broken = False
    r = await client.post(f"/api/sessions/{session_id}/end")
    assert r.json()["summary_status"] == "pending"
    assert len(queue.jobs) == 1


async def test_summary_retries_then_fails(client, session_id, provider):
    await say(client, session_id, "you", "hi")
    await client.post(f"/api/sessions/{session_id}/end")
    provider.items = [ProviderError("down", code="unavailable", retryable=True)]
    with pytest.raises(Retry):
        await summarise_session({"job_try": 1}, session_id)
    await summarise_session({"job_try": 3}, session_id)
    assert (await client.get(f"/api/sessions/{session_id}")).json()["summary_status"] == "failed"


async def test_delete_removes_children(client, session_id, provider):
    provider.items = ["a", Finish("complete")]
    await say(client, session_id, "you", "hi")
    await client.post(f"/api/sessions/{session_id}/answer", json={"question": "Q"})
    assert (await client.delete(f"/api/sessions/{session_id}")).status_code == 204
    assert (await client.get(f"/api/sessions/{session_id}")).status_code == 404


async def test_unknown_provider_is_rejected(client):
    r = await client.post("/api/sessions", json={"title": "x", "provider": "nope"})
    assert r.status_code == 422
