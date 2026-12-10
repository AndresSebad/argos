"""Configuración leída de variables de entorno (.env en local, vars/secrets en Cloudflare)."""

import os
from pathlib import Path

from dotenv import load_dotenv

_PROJECT_ROOT = Path(__file__).resolve().parents[3]
load_dotenv(_PROJECT_ROOT / ".env")

SEVERITY_MODELS = {"none", "rules", "jev", "clef", "clef-flash"}
MATCH_MODELS = {"rules", "llm"}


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

        # rules: comuna y delito por palabras clave. llm: además un LLM confirma cada candidato
        self.match_model: str = _optional("MATCH_MODEL", "rules").lower()
        if self.match_model not in MATCH_MODELS:
            raise RuntimeError(f"MATCH_MODEL must be one of {sorted(MATCH_MODELS)}")
        # API de chat compatible con OpenAI: Mistral por defecto, Inkling cambiando URL y modelo
        self.llm_base_url: str = _optional("LLM_BASE_URL", "https://api.mistral.ai/v1")
        self.llm_model: str = _optional("LLM_MODEL", "mistral-small-latest")
        self.llm_api_key: str = _optional("LLM_API_KEY")
        # Geocodificador compatible con Nominatim (vacío = cada hecho al centro de su comuna).
        # GEOCODER_KEY solo si el servicio lo pide (LocationIQ); Nominatim público no usa clave
        self.geocoder_url: str = _optional("GEOCODER_URL", "https://nominatim.openstreetmap.org")
        self.geocoder_key: str = _optional("GEOCODER_KEY")

        self.admin_token: str = _optional("INGEST_ADMIN_TOKEN")

        # treg.to (opcional): habilita X, TikTok, Instagram y Facebook como fuentes `query`
        self.treg_token: str = _optional("TREG_TOKEN")

        self.basin_sql_account_id: str = _optional("BASIN_SQL_ACCOUNT_ID")
        self.basin_sql_bucket: str = _optional("BASIN_SQL_BUCKET", "argos-ingest")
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
    def llm_enabled(self) -> bool:
        """MATCH_MODEL=llm sin LLM_API_KEY se queda en reglas (no rompe el deploy)."""
        return self.match_model == "llm" and bool(self.llm_api_key)

    @property
    def treg_enabled(self) -> bool:
        return bool(self.treg_token)

    @property
    def basin_sql_enabled(self) -> bool:
        return bool(self.basin_sql_account_id and self.basin_sql_token)


settings = Settings()
