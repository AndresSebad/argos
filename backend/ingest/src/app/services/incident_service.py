from datetime import UTC, datetime, timedelta

from app.repositories.basin_sql import BasinSqlClient
from app.schemas.ingest import CommuneSummary


def summary_sql(table: str, since: datetime, min_severity: int) -> str:
    # Valores generados aquí (fecha y entero), no texto del usuario
    return (
        "SELECT commune_id, COUNT(DISTINCT item_id) AS items, SUM(severity) AS severity_sum, "
        "MAX(severity) AS severity_max, "
        "SUM(severity * requires_patrol * confidence) AS patrol_score, "
        "MAX(occurred_at) AS last_occurred_at "
        f"FROM {table} "
        f"WHERE ingested_at >= '{since.astimezone(UTC).isoformat()}' "
        f"AND severity >= {int(min_severity)} "
        "GROUP BY commune_id ORDER BY patrol_score DESC"
    )


async def commune_summary(
    basin: BasinSqlClient, since_hours: int, min_severity: int
) -> list[CommuneSummary]:
    since = datetime.now(UTC) - timedelta(hours=since_hours)
    rows = await basin.query(summary_sql(basin.table, since, min_severity))
    return [CommuneSummary.model_validate(row) for row in rows]
