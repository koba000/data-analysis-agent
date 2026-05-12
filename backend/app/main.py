"""FastAPI entry point."""

from __future__ import annotations

import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import chat, figures, sessions, settings as settings_api, upload
from app.config import get_settings
from app.services.openai_client import close_shared_async_openai


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Validate config at startup (fail-fast on missing env vars).
    get_settings()
    try:
        yield
    finally:
        await close_shared_async_openai()


app = FastAPI(title="Data Analysis Agent Backend", lifespan=lifespan)

# Frontend (Next.js dev server) talks to us cross-origin. Origins are
# overridable via CORS_ALLOW_ORIGINS=comma,separated for non-default ports.
_default_origins = "http://localhost:3000,http://127.0.0.1:3000"
_origins = [o.strip() for o in os.getenv("CORS_ALLOW_ORIGINS", _default_origins).split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/config")
async def get_config() -> dict[str, object]:
    """FE 起動時に取得する: 利用可能なデプロイメント名 + デフォルト値."""
    s = get_settings()
    return {
        "deployments": {
            "gpt5_4": s.deployment_gpt5_4,
            "gpt5_4_mini": s.deployment_gpt5_4_mini,
        },
        "default_model": s.default_model_deployment,
        "default_reasoning_effort": s.default_reasoning_effort,
    }


app.include_router(sessions.router)
app.include_router(upload.router)
app.include_router(chat.router)
app.include_router(figures.router)
app.include_router(settings_api.router)
