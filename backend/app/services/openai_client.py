"""Factory for the shared AsyncOpenAI client + per-session OpenAIChatClient."""

from __future__ import annotations

import httpx
from openai import AsyncOpenAI
from agent_framework_openai import OpenAIChatClient

from app.config import get_settings

# Reasoning models with code-interpreter can take several minutes per turn.
# The SDK's default 600s read timeout is too tight in practice (we've seen
# ReadTimeout on long Q6/Q9-style runs). Generous read timeout, modest connect.
_REQUEST_TIMEOUT = httpx.Timeout(connect=10.0, read=900.0, write=60.0, pool=10.0)

_shared_async_client: AsyncOpenAI | None = None


def get_async_openai() -> AsyncOpenAI:
    """Return a process-wide AsyncOpenAI configured for the Foundry v1 endpoint."""
    global _shared_async_client
    if _shared_async_client is None:
        s = get_settings()
        _shared_async_client = AsyncOpenAI(
            api_key=s.azure_openai_api_key,
            base_url=s.azure_openai_endpoint,
            timeout=_REQUEST_TIMEOUT,
            max_retries=2,
        )
    return _shared_async_client


async def close_shared_async_openai() -> None:
    global _shared_async_client
    if _shared_async_client is not None:
        await _shared_async_client.close()
        _shared_async_client = None


def build_chat_client(model_deployment: str) -> OpenAIChatClient:
    return OpenAIChatClient(model=model_deployment, async_client=get_async_openai())
