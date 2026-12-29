from contextlib import asynccontextmanager

from arq import create_pool
from arq.connections import RedisSettings
from fastapi import Depends, FastAPI
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.registry import get_registry
from app.config import get_settings
from app.db import get_db
from app.routers import auth, documents, sessions


@asynccontextmanager
async def lifespan(app: FastAPI):
    get_registry()  # fail at startup, not mid-interview, on a bad provider setting
    app.state.queue = await create_pool(RedisSettings.from_dsn(get_settings().redis_url))
    yield
    await app.state.queue.aclose()


app = FastAPI(title="InterviewPilot", lifespan=lifespan)
app.include_router(auth.router)
app.include_router(sessions.router)
app.include_router(documents.router)


@app.get("/api/health")
async def health(db: AsyncSession = Depends(get_db)):
    await db.execute(text("select 1"))
    return {"status": "ok"}
