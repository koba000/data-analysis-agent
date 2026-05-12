"""Per-session settings (model + reasoning_effort)."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from app.config import get_settings
from app.models.schemas import SettingsOk, SettingsPatch
from app.services.session_store import get_session_store

router = APIRouter(prefix="/api/sessions", tags=["settings"])


@router.patch("/{session_id}/settings", response_model=SettingsOk)
async def patch_settings(session_id: str, body: SettingsPatch) -> SettingsOk:
    sess = get_session_store().get(session_id)
    if sess is None:
        raise HTTPException(status_code=404, detail="session not found")
    cfg = get_settings()

    async with sess.lock:
        if body.model is not None:
            if body.model not in cfg.known_deployments:
                raise HTTPException(
                    status_code=400,
                    detail=f"unknown model deployment: {body.model}",
                )
            sess.model_deployment = body.model
        if body.reasoning_effort is not None:
            sess.reasoning_effort = body.reasoning_effort

    return SettingsOk(
        model=sess.model_deployment,
        reasoning_effort=sess.reasoning_effort,
    )
