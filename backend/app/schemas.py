import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, StringConstraints

Speaker = Literal["you", "interviewer"]
DocumentKind = Literal["resume", "job", "other"]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=8000)]


class Credentials(BaseModel):
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)


class OrmModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class UserOut(OrmModel):
    id: uuid.UUID
    email: str


class SessionCreate(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    role: str = Field(default="", max_length=200)
    company: str = Field(default="", max_length=200)
    notes: str = Field(default="", max_length=20000)
    provider: str | None = None
    document_ids: list[uuid.UUID] = Field(default=[], max_length=10)


class SessionOut(OrmModel):
    id: uuid.UUID
    title: str
    role: str
    company: str
    notes: str
    provider: str
    created_at: datetime
    ended_at: datetime | None
    summary: str | None
    summary_status: str


class SegmentCreate(BaseModel):
    speaker: Speaker
    text: Text


class SegmentOut(OrmModel):
    id: int
    speaker: Speaker
    text: str
    created_at: datetime


class AnswerOut(OrmModel):
    id: int
    question: str
    content: str
    provider: str
    model: str
    status: str
    created_at: datetime


class DocumentOut(OrmModel):
    id: uuid.UUID
    kind: DocumentKind
    name: str
    embedding_model: str | None
    created_at: datetime


class DocumentDetail(DocumentOut):
    text: str


class SessionDetail(SessionOut):
    documents: list[DocumentOut]
    segments: list[SegmentOut]
    answers: list[AnswerOut]


class AskRequest(BaseModel):
    # Omit to answer the interviewer's most recent line.
    question: Text | None = None


class ProviderOut(BaseModel):
    name: str
    model: str


class ProvidersOut(BaseModel):
    default: str | None
    chat: list[ProviderOut]
    transcription: bool
