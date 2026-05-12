"""Pydantic request/response schemas."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

ReasoningEffort = Literal["low", "medium", "high"]


class SessionCreated(BaseModel):
    session_id: str


class SessionDeleted(BaseModel):
    deleted: bool


class UploadResponse(BaseModel):
    filename: str
    file_id: str
    size_bytes: int


class ChatRequest(BaseModel):
    message: str = Field(min_length=1)


class SettingsPatch(BaseModel):
    model: str | None = None
    reasoning_effort: ReasoningEffort | None = None


class SettingsOk(BaseModel):
    ok: bool = True
    model: str
    reasoning_effort: ReasoningEffort
