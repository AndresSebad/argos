"""Distribución de objetos en el bucket R2 del job. Todo es JSON salvo el Parquet de incidents."""

import json
from datetime import UTC, datetime, timedelta
from typing import Any

from pydantic import BaseModel

from app.pipeline.config_schema import SearchConfig
from app.pipeline.models import IngestItem, RunSummary
from app.pipeline.planner import PlanState
from app.platform.ports import ObjectStore

CONFIG_KEY = "config/search_config.json"
CURSORS_KEY = "state/cursors.json"
SEARCHES_KEY = "state/searches.json"
LOCK_KEY = "state/lock.json"
LOCK_TTL = timedelta(minutes=30)
SEEN_DAYS = 14


class SourceCursor(BaseModel):
    last_since: datetime | None = None
    last_ok_at: datetime | None = None
    last_error: str | None = None


class Lock(BaseModel):
    run_id: str
    expires_at: datetime


def _dump(model: BaseModel | Any) -> str:
    if isinstance(model, BaseModel):
        return model.model_dump_json(indent=2)
    return json.dumps(model, ensure_ascii=False, indent=2, default=str)


def raw_key(item: IngestItem) -> str:
    day = item.ingested_at.astimezone(UTC)
    return f"raw/{item.item.source}/{day:%Y/%m/%d}/{item.item_id}.json"


class IngestStore:
    def __init__(self, store: ObjectStore) -> None:
        self.store = store

    # --- config ---
    async def get_config(self) -> SearchConfig | None:
        text = await self.store.get_text(CONFIG_KEY)
        return SearchConfig.model_validate_json(text) if text else None

    async def put_config(self, config: SearchConfig) -> SearchConfig:
        current = await self.get_config()
        config = config.model_copy(update={"version": (current.version if current else 0) + 1})
        await self.store.put_text(f"config/history/v{config.version}.json", _dump(config))
        await self.store.put_text(CONFIG_KEY, _dump(config))
        return config

    # --- estado ---
    async def get_plan_state(self) -> PlanState:
        text = await self.store.get_text(SEARCHES_KEY)
        return PlanState.model_validate_json(text) if text else PlanState()

    async def put_plan_state(self, state: PlanState) -> None:
        await self.store.put_text(SEARCHES_KEY, _dump(state))

    async def get_cursors(self) -> dict[str, SourceCursor]:
        text = await self.store.get_text(CURSORS_KEY)
        raw = json.loads(text) if text else {}
        return {name: SourceCursor.model_validate(value) for name, value in raw.items()}

    async def put_cursors(self, cursors: dict[str, SourceCursor]) -> None:
        body = {name: cursor.model_dump(mode="json") for name, cursor in cursors.items()}
        await self.store.put_text(CURSORS_KEY, _dump(body))

    async def get_seen(self, source: str) -> dict[str, str]:
        """item_id -> fecha ISO en que se vio por primera vez."""
        text = await self.store.get_text(f"state/seen/{source}.json")
        return json.loads(text) if text else {}

    async def add_seen(self, source: str, item_ids: list[str], now: datetime) -> None:
        seen = await self.get_seen(source)
        cutoff = (now - timedelta(days=SEEN_DAYS)).isoformat()
        seen = {item_id: when for item_id, when in seen.items() if when >= cutoff}
        for item_id in item_ids:
            seen.setdefault(item_id, now.isoformat())
        await self.store.put_text(f"state/seen/{source}.json", json.dumps(seen))

    # --- lock: evita dos corridas a la vez pisando el estado ---
    async def acquire_lock(self, run_id: str, now: datetime) -> bool:
        text = await self.store.get_text(LOCK_KEY)
        if text:
            lock = Lock.model_validate_json(text)
            if lock.run_id != run_id and lock.expires_at > now:
                return False
        await self.store.put_text(LOCK_KEY, _dump(Lock(run_id=run_id, expires_at=now + LOCK_TTL)))
        return True

    async def release_lock(self, run_id: str) -> None:
        text = await self.store.get_text(LOCK_KEY)
        if text and Lock.model_validate_json(text).run_id == run_id:
            await self.store.delete(LOCK_KEY)

    # --- datos de la corrida ---
    async def put_raw(self, item: IngestItem) -> str:
        key = raw_key(item)
        await self.store.put_text(key, item.model_dump_json())
        return key

    async def get_raw(self, key: str) -> IngestItem | None:
        text = await self.store.get_text(key)
        return IngestItem.model_validate_json(text) if text else None

    async def put_jsonl(self, key: str, rows: list[BaseModel]) -> str:
        await self.store.put_text(
            key, "\n".join(row.model_dump_json() for row in rows), "application/x-ndjson"
        )
        return key

    async def get_jsonl(self, key: str) -> list[dict[str, Any]]:
        text = await self.store.get_text(key)
        return [json.loads(line) for line in (text or "").splitlines() if line.strip()]

    async def put_run_json(self, run_id: str, name: str, body: Any) -> None:
        await self.store.put_text(f"runs/{run_id}/{name}", _dump(body))

    async def put_summary(self, summary: RunSummary) -> None:
        await self.put_run_json(summary.run_id, "summary.json", summary)

    async def list_runs(self, limit: int) -> list[RunSummary]:
        keys = [k for k in await self.store.list_keys("runs/", 5000) if k.endswith("/summary.json")]
        runs = []
        for key in keys:
            text = await self.store.get_text(key)
            if text:
                runs.append(RunSummary.model_validate_json(text))
        runs.sort(key=lambda r: r.started_at, reverse=True)
        return runs[:limit]
