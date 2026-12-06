from datetime import UTC, datetime

from app.repositories.basin_sql import extract_rows
from app.services.incident_service import summary_sql


def test_summary_sql():
    sql = summary_sql("ingest.incidents", datetime(2026, 12, 5, tzinfo=UTC), 3)
    assert "FROM ingest.incidents" in sql
    assert "ingested_at >= '2026-12-05T00:00:00+00:00'" in sql
    assert "severity >= 3" in sql and "GROUP BY commune_id" in sql


def test_extract_rows_shapes():
    rows = [{"commune_id": "maipu", "items": 2}]
    assert extract_rows({"result": {"rows": rows}}) == rows
    assert extract_rows({"rows": rows}) == rows
    assert (
        extract_rows(
            {
                "result": {
                    "columns": [{"name": "commune_id"}, {"name": "items"}],
                    "rows": [["maipu", 2]],
                }
            }
        )
        == rows
    )
