import json
import os
from datetime import UTC, datetime
from pathlib import Path

import pytest

os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("HTTP_TIMEOUT", "5")

from app.sources.base import DataSource, SourceInput, SourceOutput

from app.pipeline.config_schema import SearchConfig

SEED = Path(__file__).parents[1] / "seed" / "search_config.json"
NOW = datetime(2026, 12, 5, 22, 0, tzinfo=UTC)


@pytest.fixture
def config() -> SearchConfig:
    return SearchConfig.model_validate(json.loads(SEED.read_text(encoding="utf-8")))


def make_item(source: str, title: str, content: str = "", **extra) -> SourceOutput:
    return SourceOutput(
        source=source,
        title=title,
        content=content or title,
        retrieved_at=NOW,
        published_at=extra.pop("published_at", NOW),
        external_id=extra.pop("external_id", title),
        url=extra.pop("url", f"https://example.cl/{abs(hash(title))}"),
        **extra,
    )


class FakeSource(DataSource):
    def __init__(self, items: list[SourceOutput], fail: bool = False) -> None:
        self.items = items
        self.fail = fail
        self.calls: list[SourceInput] = []

    async def search(self, data: SourceInput) -> list[SourceOutput]:
        self.calls.append(data)
        if self.fail:
            raise RuntimeError("fuente caída")
        return [i for i in self.items if not data.since or (i.published_at or NOW) >= data.since]
