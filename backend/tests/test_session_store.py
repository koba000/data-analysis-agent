"""Quick unit tests for session lifecycle endpoints."""

from __future__ import annotations

import pytest


@pytest.mark.asyncio
async def test_create_and_delete_session(client):
    r = await client.post("/api/sessions")
    assert r.status_code == 200
    sid = r.json()["session_id"]
    assert sid

    r = await client.delete(f"/api/sessions/{sid}")
    assert r.status_code == 200
    assert r.json() == {"deleted": True}

    r = await client.delete(f"/api/sessions/{sid}")
    assert r.status_code == 404


@pytest.mark.asyncio
async def test_health(client):
    r = await client.get("/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}


@pytest.mark.asyncio
async def test_settings_patch(client):
    sid = (await client.post("/api/sessions")).json()["session_id"]
    r = await client.patch(
        f"/api/sessions/{sid}/settings",
        json={"reasoning_effort": "medium"},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["ok"] is True
    assert body["reasoning_effort"] == "medium"

    r = await client.patch(
        f"/api/sessions/{sid}/settings",
        json={"model": "no-such-deployment"},
    )
    assert r.status_code == 400
