import asyncio
from collections.abc import AsyncIterator

from app.ai.base import Finish


class DemoProvider:
    """Canned text for trying the app without an API key. It does not call any model."""

    name = "demo"
    model = "demo"

    async def stream(self, system: str, prompt: str) -> AsyncIterator[str | Finish]:
        text = (
            "**Demo reply, not AI generated.** Add an API key to `.env` to get real answers.\n\n"
            "- Open with a one-sentence answer\n- Back it up with one concrete example\n"
            "- Close with the result you achieved"
        )
        for word in text.split(" "):
            await asyncio.sleep(0.05)
            yield word + " "
        yield Finish("complete")
