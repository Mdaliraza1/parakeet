from functools import lru_cache

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file="../.env", extra="ignore")

    database_url: str = (
        "postgresql+asyncpg://interviewpilot:interviewpilot@127.0.0.1:5433/interviewpilot"
    )
    redis_url: str = "redis://127.0.0.1:6379/0"

    jwt_secret: SecretStr = Field(min_length=32)
    access_token_hours: int = 12
    cookie_secure: bool = False  # set true when served over HTTPS
    allow_registration: bool = True

    openai_api_key: SecretStr | None = None
    gemini_api_key: SecretStr | None = None
    anthropic_api_key: SecretStr | None = None
    enable_demo_provider: bool = False
    default_provider: str | None = None

    openai_model: str = "gpt-6.2-sol"
    gemini_model: str = "gemini-3.8-flash"
    anthropic_model: str = "claude-opus-5-6"

    transcription_model: str = "gpt-transcribe"
    openai_embedding_model: str = "text-embedding-3-small"
    gemini_embedding_model: str = "gemini-embedding-2"

    ai_timeout_seconds: float = 60
    # The live prompt carries only the most recent transcript lines, to keep answers fast.
    answer_context_segments: int = 40
    # Documents up to this size go into the prompt whole; larger sets are searched instead.
    whole_documents_max_chars: int = 16000
    search_chunks: int = 8
    query_embedding_timeout_seconds: float = 3

    @field_validator(
        "openai_api_key", "gemini_api_key", "anthropic_api_key", "default_provider", mode="before"
    )
    @classmethod
    def blank_is_unset(cls, value):
        return None if isinstance(value, str) and not value.strip() else value


@lru_cache
def get_settings() -> Settings:
    return Settings()
