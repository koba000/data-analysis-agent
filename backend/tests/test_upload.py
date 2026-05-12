"""Upload endpoint integration test (hits Foundry Files API)."""

from __future__ import annotations

from pathlib import Path

import pytest

from tests.conftest import SAMPLE_CSV


@pytest.mark.asyncio
async def test_csv_upload(client):
    sid = (await client.post("/api/sessions")).json()["session_id"]
    with SAMPLE_CSV.open("rb") as f:
        r = await client.post(
            f"/api/sessions/{sid}/upload",
            files={"file": (SAMPLE_CSV.name, f, "text/csv")},
        )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["filename"] == SAMPLE_CSV.name
    assert body["file_id"].startswith(("file-", "assistant-"))
    assert body["size_bytes"] > 0

    # Cleanup
    await client.delete(f"/api/sessions/{sid}")


@pytest.mark.asyncio
async def test_upload_rejects_unknown_session(client):
    with SAMPLE_CSV.open("rb") as f:
        r = await client.post(
            "/api/sessions/nope/upload",
            files={"file": (SAMPLE_CSV.name, f, "text/csv")},
        )
    assert r.status_code == 404
