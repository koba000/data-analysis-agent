"""Shared pytest fixtures.

The E2E tests hit the real Foundry endpoint configured in `backend/.env`.
We talk to FastAPI via in-process ASGI transport (no separate uvicorn).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, AsyncIterator

import httpx
import pytest
import pytest_asyncio

REPO_ROOT = Path(__file__).resolve().parents[2]
SAMPLE_CSV = REPO_ROOT / "sample_data" / "sales_data.csv"


@pytest_asyncio.fixture(scope="function")
async def client() -> AsyncIterator[httpx.AsyncClient]:
    # Import inside the fixture so a missing .env raises at test setup, not at collection.
    from app.main import app

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport,
        base_url="http://test",
        timeout=httpx.Timeout(300.0, connect=10.0),
    ) as c:
        yield c


async def create_session_with_csv(client: httpx.AsyncClient) -> str:
    r = await client.post("/api/sessions")
    r.raise_for_status()
    sid = r.json()["session_id"]
    with SAMPLE_CSV.open("rb") as f:
        r = await client.post(
            f"/api/sessions/{sid}/upload",
            files={"file": (SAMPLE_CSV.name, f, "text/csv")},
        )
    r.raise_for_status()
    return sid


def _parse_sse_lines(raw: str) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    for line in raw.splitlines():
        line = line.strip()
        if not line.startswith("data:"):
            continue
        payload = line[5:].strip()
        if not payload:
            continue
        events.append(json.loads(payload))
    return events


async def send_chat(
    client: httpx.AsyncClient, session_id: str, message: str
) -> list[dict[str, Any]]:
    """Send one chat message and collect all SSE events into a list."""
    events: list[dict[str, Any]] = []
    async with client.stream(
        "POST",
        f"/api/sessions/{session_id}/chat",
        json={"message": message},
        timeout=httpx.Timeout(300.0, connect=10.0),
    ) as resp:
        assert resp.status_code == 200, await resp.aread()
        buf = ""
        async for chunk in resp.aiter_text():
            buf += chunk
            while "\n\n" in buf:
                frame, buf = buf.split("\n\n", 1)
                for ev in _parse_sse_lines(frame + "\n"):
                    events.append(ev)
        if buf.strip():
            for ev in _parse_sse_lines(buf):
                events.append(ev)
    return events


def text_of(events: list[dict[str, Any]]) -> str:
    return "".join(e.get("text", "") for e in events if e.get("type") == "text_delta")


def code_of(events: list[dict[str, Any]]) -> str:
    return "".join(e.get("code", "") for e in events if e.get("type") == "code_input_delta")


def assert_baseline(events: list[dict[str, Any]]) -> None:
    """Common assertions per PLAN §13.4."""
    errors = [e for e in events if e["type"] == "error"]
    assert not errors, f"got error events: {[e.get('message') for e in errors]}"
    types = [e["type"] for e in events]
    assert "done" in types, f"no 'done' event; types={set(types)}"
    started = [e for e in events if e["type"] == "code_exec_started"]
    finished = [e for e in events if e["type"] == "code_exec_finished"]
    assert started, f"no code_exec_started; types={set(types)}"
    assert any(e.get("status") == "ok" for e in finished), (
        f"no successful code_exec_finished; finished={finished}"
    )
