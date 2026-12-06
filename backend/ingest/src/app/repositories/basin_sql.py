"""Consultas a Basin SQL (API REST) sobre la tabla Iceberg `incidents`."""

import re
from typing import Any

import httpx

from app.core.config import Settings
from app.core.domain_errors import DatabaseUnavailableError, ExternalServiceError
from app.core.logger import logger

_SAFE_TABLE = re.compile(r"^[A-Za-z_][\w]*(\.[A-Za-z_][\w]*)?$")


class BasinSqlClient:
    def __init__(self, client: httpx.AsyncClient, settings: Settings) -> None:
        self._client = client
        self._settings = settings

    @property
    def table(self) -> str:
        table = self._settings.basin_sql_table
        if not _SAFE_TABLE.match(table):
            raise DatabaseUnavailableError("BASIN_SQL_TABLE inválido")
        return table

    async def query(self, sql: str) -> list[dict[str, Any]]:
        s = self._settings
        if not s.basin_sql_enabled:
            raise DatabaseUnavailableError("Basin SQL no está configurado")
        url = (
            "https://api.sql.cloudflarestorage.com/api/v1/accounts/"
            f"{s.basin_sql_account_id}/basin-sql/query/{s.basin_sql_bucket}"
        )
        try:
            response = await self._client.post(
                url, json={"query": sql}, headers={"Authorization": f"Bearer {s.basin_sql_token}"}
            )
        except httpx.HTTPError as exc:
            raise ExternalServiceError("Basin SQL no respondió") from exc
        if not response.is_success:
            logger.error("Basin SQL -> %s: %s", response.status_code, response.text[:300])
            raise ExternalServiceError("Basin SQL rechazó la consulta")
        return extract_rows(response.json())


def extract_rows(body: Any) -> list[dict[str, Any]]:
    """La forma de la respuesta no está documentada: acepta {result: {rows}}, {rows} o una lista."""
    node = body.get("result", body) if isinstance(body, dict) else body
    if isinstance(node, dict):
        rows = node.get("rows", node.get("data", []))
        columns = node.get("columns") or node.get("schema")
        if rows and isinstance(rows[0], list) and columns:
            names = [c["name"] if isinstance(c, dict) else str(c) for c in columns]
            return [dict(zip(names, row, strict=False)) for row in rows]
        return list(rows)
    return list(node or [])
