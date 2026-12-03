"""Runtime configuration, read once from environment variables."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Settings:
    database_url: str
    anthropic_api_key: str | None
    anthropic_model: str
    llm_timeout_s: float
    admin_token: str
    seed_path: Path
    policy_path: Path
    cors_origins: list[str]
    max_message_chars: int

    @property
    def llm_enabled(self) -> bool:
        return bool(self.anthropic_api_key)


def load_settings() -> Settings:
    return Settings(
        database_url=os.getenv("DATABASE_URL", f"sqlite:///{BASE_DIR / 'refunds.db'}"),
        anthropic_api_key=os.getenv("ANTHROPIC_API_KEY") or None,
        anthropic_model=os.getenv("ANTHROPIC_MODEL", "claude-opus-5-5"),
        llm_timeout_s=float(os.getenv("LLM_TIMEOUT_SECONDS", "45")),
        admin_token=os.getenv("ADMIN_TOKEN", "admin-demo-token"),
        seed_path=Path(os.getenv("SEED_PATH", BASE_DIR / "data" / "seed.json")),
        policy_path=Path(os.getenv("POLICY_PATH", BASE_DIR / "data" / "refund_policy.md")),
        cors_origins=[o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://localhost:3000").split(",") if o.strip()],
        max_message_chars=int(os.getenv("MAX_MESSAGE_CHARS", "2000")),
    )


settings = load_settings()
