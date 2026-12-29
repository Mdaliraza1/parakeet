import os

ADMIN_URL = os.environ.get(
    "TEST_DATABASE_URL",
    "postgresql+asyncpg://interviewpilot:interviewpilot@127.0.0.1:5433/interviewpilot_test",
)
# Set before importing the app: environment variables win over the developer's .env file.
os.environ.update(
    DATABASE_URL=ADMIN_URL,
    JWT_SECRET="test-secret-test-secret-test-secret",
    OPENAI_API_KEY="",
    GEMINI_API_KEY="",
    ANTHROPIC_API_KEY="",
    ENABLE_DEMO_PROVIDER="false",
    DEFAULT_PROVIDER="",
)

import httpx  # noqa: E402
import pytest  # noqa: E402
from sqlalchemy import text  # noqa: E402
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine  # noqa: E402
from sqlalchemy.pool import NullPool  # noqa: E402

from app import answers, db, worker  # noqa: E402
from app.ai.base import Finish  # noqa: E402
from app.ai.registry import Registry, get_registry  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Base  # noqa: E402


class FakeProvider:
    name = "fake"
    model = "fake-1"

    def __init__(self):
        self.items = ["Hello ", "world", Finish("complete")]
        self.prompts = []

    async def stream(self, system, prompt):
        self.prompts.append(prompt)
        for item in self.items:
            if isinstance(item, Exception):
                raise item
            yield item


class FakeTranscriber:
    text = "Tell me about yourself."

    async def transcribe(self, filename, audio, hint):
        return self.text


class FakeQueue:
    def __init__(self):
        self.jobs = []
        self.broken = False

    async def enqueue_job(self, name, *args):
        if self.broken:
            raise ConnectionError
        self.jobs.append((name, *args))


@pytest.fixture
async def sessions(monkeypatch):
    engine = create_async_engine(ADMIN_URL, poolclass=NullPool)
    async with engine.begin() as connection:
        await connection.execute(text("create extension if not exists vector"))
        await connection.run_sync(Base.metadata.drop_all)
        await connection.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    for module in (db, answers, worker):
        monkeypatch.setattr(module, "get_sessionmaker", lambda: maker)
    yield maker
    await engine.dispose()


@pytest.fixture
def provider():
    return FakeProvider()


@pytest.fixture
def registry(provider, monkeypatch):
    registry = Registry(chat={"fake": provider}, transcriber=FakeTranscriber(), default="fake")
    app.dependency_overrides[get_registry] = lambda: registry
    monkeypatch.setattr(worker, "get_registry", lambda: registry)
    yield registry
    app.dependency_overrides.clear()


@pytest.fixture
def queue():
    app.state.queue = FakeQueue()
    return app.state.queue


@pytest.fixture
def new_client(sessions, registry, queue):
    def make():
        return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")

    return make


@pytest.fixture
async def client(new_client):
    async with new_client() as c:
        await register(c, "ali@example.com")
        yield c


async def register(c, email):
    r = await c.post("/api/auth/register", json={"email": email, "password": "long-password"})
    assert r.status_code == 201, r.text


@pytest.fixture
async def session_id(client):
    r = await client.post("/api/sessions", json={"title": "Backend role", "notes": "10y Python"})
    assert r.status_code == 201, r.text
    return r.json()["id"]
