"""In-memory session store. Volatile by design (process-lifetime only)."""

from __future__ import annotations

import asyncio
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Literal

from app.config import get_settings

ReasoningEffort = Literal["low", "medium", "high"]


@dataclass
class Session:
    id: str
    created_at: datetime
    model_deployment: str
    reasoning_effort: ReasoningEffort
    conversation_id: str | None = None
    file_id: str | None = None
    filename: str | None = None
    figures: dict[str, bytes] = field(default_factory=dict)
    # (container_id, container_file_id) -> figure_id (so we don't re-emit duplicates)
    _figure_keys: dict[tuple[str, str], str] = field(default_factory=dict)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    def register_figure(
        self, container_id: str, container_file_id: str, png_bytes: bytes
    ) -> tuple[str, bool]:
        """Register a figure if new. Returns (figure_id, is_new)."""
        key = (container_id, container_file_id)
        existing = self._figure_keys.get(key)
        if existing:
            return existing, False
        figure_id = f"fig_{len(self.figures) + 1:02d}"
        self.figures[figure_id] = png_bytes
        self._figure_keys[key] = figure_id
        return figure_id, True


class SessionStore:
    def __init__(self) -> None:
        self._sessions: dict[str, Session] = {}
        self._global_lock = asyncio.Lock()

    async def create(self) -> Session:
        s = get_settings()
        sess = Session(
            id=str(uuid.uuid4()),
            created_at=datetime.now(timezone.utc),
            model_deployment=s.default_model_deployment,
            reasoning_effort=s.default_reasoning_effort,
        )
        async with self._global_lock:
            self._sessions[sess.id] = sess
        return sess

    def get(self, session_id: str) -> Session | None:
        return self._sessions.get(session_id)

    async def delete(self, session_id: str) -> Session | None:
        async with self._global_lock:
            return self._sessions.pop(session_id, None)


_store = SessionStore()


def get_session_store() -> SessionStore:
    return _store
