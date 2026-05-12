"""File upload endpoint."""

from __future__ import annotations

import io
from pathlib import PurePosixPath

import pandas as pd
from fastapi import APIRouter, File, HTTPException, UploadFile

from app.models.schemas import UploadResponse
from app.services.openai_client import get_async_openai
from app.services.session_store import get_session_store

router = APIRouter(prefix="/api/sessions", tags=["upload"])

_ALLOWED_EXT = {".csv", ".xlsx", ".xls"}
_MAX_BYTES = 50 * 1024 * 1024  # 50 MB safety cap.


@router.post("/{session_id}/upload", response_model=UploadResponse)
async def upload_file(session_id: str, file: UploadFile = File(...)) -> UploadResponse:
    sess = get_session_store().get(session_id)
    if sess is None:
        raise HTTPException(status_code=404, detail="session not found")

    raw_name = file.filename or "upload"
    ext = PurePosixPath(raw_name).suffix.lower()
    if ext not in _ALLOWED_EXT:
        raise HTTPException(status_code=400, detail=f"unsupported extension: {ext}")

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="empty file")
    if len(data) > _MAX_BYTES:
        raise HTTPException(status_code=400, detail="file too large (>50MB)")

    upload_name = raw_name
    upload_bytes = data

    if ext in {".xlsx", ".xls"}:
        # Validate parseability and convert to CSV for CI compatibility.
        try:
            df = pd.read_excel(io.BytesIO(data))
        except Exception as e:  # noqa: BLE001
            raise HTTPException(status_code=400, detail=f"failed to parse excel: {e}") from e
        csv_buf = io.BytesIO()
        df.to_csv(csv_buf, index=False)
        upload_bytes = csv_buf.getvalue()
        upload_name = PurePosixPath(raw_name).with_suffix(".csv").name
    else:
        # Quick CSV sanity check (header only).
        try:
            pd.read_csv(io.BytesIO(data), nrows=1)
        except Exception as e:  # noqa: BLE001
            raise HTTPException(status_code=400, detail=f"failed to parse csv: {e}") from e

    # Replace any pre-existing file on this session.
    client = get_async_openai()
    if sess.file_id:
        try:
            await client.files.delete(sess.file_id)
        except Exception:  # noqa: BLE001
            pass

    uploaded = await client.files.create(
        file=(upload_name, upload_bytes),
        purpose="assistants",
    )

    async with sess.lock:
        sess.file_id = uploaded.id
        sess.filename = upload_name
        # New file ⇒ start a fresh server-side conversation on the next turn.
        sess.conversation_id = None

    return UploadResponse(
        filename=upload_name,
        file_id=uploaded.id,
        size_bytes=len(upload_bytes),
    )
