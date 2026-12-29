from dataclasses import dataclass, field
from functools import lru_cache

import anthropic
import openai
from google import genai
from google.genai import types

from app.ai.anthropic_provider import AnthropicProvider
from app.ai.base import ChatProvider, Embedder, Transcriber
from app.ai.demo_provider import DemoProvider
from app.ai.gemini_provider import GeminiProvider
from app.ai.openai_provider import OpenAIProvider
from app.config import Settings, get_settings


@dataclass
class Registry:
    chat: dict[str, ChatProvider] = field(default_factory=dict)
    transcriber: Transcriber | None = None
    embedder: Embedder | None = None  # None means search falls back to Postgres full text
    default: str | None = None


def build_registry(s: Settings) -> Registry:
    registry = Registry()
    if s.openai_api_key:
        provider = OpenAIProvider(
            openai.AsyncOpenAI(
                api_key=s.openai_api_key.get_secret_value(), timeout=s.ai_timeout_seconds
            ),
            s.openai_model,
            s.transcription_model,
            s.openai_embedding_model,
        )
        registry.chat["openai"] = registry.transcriber = registry.embedder = provider
    if s.gemini_api_key:
        gemini = GeminiProvider(
            genai.Client(
                api_key=s.gemini_api_key.get_secret_value(),
                http_options=types.HttpOptions(timeout=int(s.ai_timeout_seconds * 1000)),
            ),
            s.gemini_model,
            s.gemini_embedding_model,
        )
        registry.chat["gemini"] = gemini
        registry.embedder = registry.embedder or gemini
    if s.anthropic_api_key:
        registry.chat["anthropic"] = AnthropicProvider(
            anthropic.AsyncAnthropic(
                api_key=s.anthropic_api_key.get_secret_value(), timeout=s.ai_timeout_seconds
            ),
            s.anthropic_model,
        )
    if s.enable_demo_provider:
        registry.chat["demo"] = DemoProvider()

    if s.default_provider and s.default_provider not in registry.chat:
        raise ValueError(f"DEFAULT_PROVIDER={s.default_provider} is unknown or has no API key")
    registry.default = s.default_provider or next(iter(registry.chat), None)
    return registry


@lru_cache
def get_registry() -> Registry:
    return build_registry(get_settings())
