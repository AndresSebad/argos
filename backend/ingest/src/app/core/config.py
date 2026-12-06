"""Configuración leída de variables de entorno (.env en local, vars/secrets en Cloudflare)."""

import os
from pathlib import Path

from dotenv import load_dotenv

_PROJECT_ROOT = Path(__file__).resolve().parents[3]
load_dotenv(_PROJECT_ROOT / ".env")

SEVERITY_MODELS = {"none", "rules", "jev", "clef", "clef-flash"}


def _require(name: str) -> str:
    value = os.getenv(name)
    if value is None or not value.strip():
        raise RuntimeError(f"Missing required environment variable: {name}")
    return value.strip()


def _optional(name: str, default: str = "") -> str:
    return os.getenv(name, default).strip()


def _require_float(name: str) -> float:
    value = _require(name)
    try:
        return float(value)
    except ValueError as exc:
        raise RuntimeError(f"Environment variable {name} must be a number") from exc


class Settings:
    def __init__(self) -> None:
        self.app_env: str = _require("APP_ENV")
        self.http_timeout: float = _require_float("HTTP_TIMEOUT")

        self.severity_model: str = _optional("SEVERITY_MODEL", "none").lower()
        if self.severity_model not in SEVERITY_MODELS:
            raise RuntimeError(f"SEVERITY_MODEL must be one of {sorted(SEVERITY_MODELS)}")

        self.admin_token: str = _optional("INGEST_ADMIN_TOKEN")

        # treg.to (opcional): habilita X, TikTok, Instagram y Facebook como fuentes `query`
        self.treg_token: str = _optional("TREG_TOKEN")

        self.basin_sql_account_id: str = _optional("BASIN_SQL_ACCOUNT_ID")
        self.basin_sql_bucket: str = _optional("BASIN_SQL_BUCKET", "hack-ingest")
        self.basin_sql_table: str = _optional("BASIN_SQL_TABLE", "ingest.incidents")
        self.basin_sql_token: str = _optional("BASIN_SQL_TOKEN")

        # Solo local: Workers AI por REST cuando no hay binding
        self.cf_account_id: str = _optional("CF_ACCOUNT_ID")
        self.cf_ai_token: str = _optional("CF_AI_TOKEN")

        # Solo local: dónde se guardan los "objetos de R2"
        self.local_data_dir: Path = Path(
            _optional("LOCAL_DATA_DIR", str(_PROJECT_ROOT / ".local-data"))
        )

    @property
    def is_local(self) -> bool:
        return self.app_env.lower() in {"local", "test"}

    @property
    def treg_enabled(self) -> bool:
        return bool(self.treg_token)

    @property
    def basin_sql_enabled(self) -> bool:
        return bool(self.basin_sql_account_id and self.basin_sql_token)


settings = Settings()
