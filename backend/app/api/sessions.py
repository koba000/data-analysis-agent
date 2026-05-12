"""Session lifecycle endpoints."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from app.models.schemas import SessionCreated, SessionDeleted
from app.services.openai_client import get_async_openai
from app.services.session_store import get_session_store

router = APIRouter(prefix="/api/sessions", tags=["sessions"])


@router.post("", response_model=SessionCreated)
async def create_session() -> SessionCreated:
    sess = await get_session_store().create()
    return SessionCreated(session_id=sess.id)


@router.delete("/{session_id}", response_model=SessionDeleted)
async def delete_session(session_id: str) -> SessionDeleted:
    store = get_session_store()
    sess = store.get(session_id)
    if sess is None:
        raise HTTPException(status_code=404, detail="session not found")
    # Best-effort cleanup of the uploaded file on Foundry.
    if sess.file_id:
        try:
            await get_async_openai().files.delete(sess.file_id)
        except Exception:  # noqa: BLE001 - best-effort
            pass
    await store.delete(session_id)
    return SessionDeleted(deleted=True)
