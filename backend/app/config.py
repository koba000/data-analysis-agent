"""Application settings loaded from environment / backend/.env."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

ReasoningEffort = Literal["low", "medium", "high"]

_BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(_BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    azure_openai_endpoint: str = Field(alias="AZURE_OPENAI_ENDPOINT")
    azure_openai_api_key: str = Field(alias="AZURE_OPENAI_API_KEY")
    deployment_gpt5_4: str = Field(alias="AZURE_OPENAI_DEPLOYMENT_GPT5_4")
    deployment_gpt5_4_mini: str = Field(alias="AZURE_OPENAI_DEPLOYMENT_GPT5_4_MINI")
    default_model_deployment: str = Field(alias="DEFAULT_MODEL_DEPLOYMENT")
    default_reasoning_effort: ReasoningEffort = Field(
        default="low", alias="DEFAULT_REASONING_EFFORT"
    )

    @property
    def known_deployments(self) -> set[str]:
        return {self.deployment_gpt5_4, self.deployment_gpt5_4_mini}


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
