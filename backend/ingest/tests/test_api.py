import json
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from app.core.config import settings
from app.main import app
from app.platform.local import MemoryObjectStore, StoreIncidentSink
from app.platform.ports import Platform
from tests.conftest import SEED


class Launcher:
    def __init__(self) -> None:
        self.params = []

    async def create(self, params):
        self.params.append(params)
        return "inst-1"


@pytest.fixture
def client(monkeypatch) -> Iterator[TestClient]:
    monkeypatch.setattr(settings, "admin_token", "secreto")
    store = MemoryObjectStore()
    app.state.platform = Platform(store, StoreIncidentSink(store), None, Launcher())
    with TestClient(app) as test_client:
        yield test_client
    app.state.platform = None


AUTH = {"Authorization": "Bearer secreto"}


def test_health(client):
    assert client.get("/api/health").json()["status"] == "ok"


def test_config_roundtrip(client):
    assert client.get("/api/ingest/config").status_code == 404
    body = json.loads(SEED.read_text(encoding="utf-8"))
    assert client.put("/api/ingest/config", json=body).status_code == 401
    saved = client.put("/api/ingest/config", json=body, headers=AUTH)
    assert saved.status_code == 200 and saved.json()["version"] == 1
    again = client.put("/api/ingest/config", json=body, headers=AUTH).json()
    assert again["version"] == 2
    assert client.get("/api/ingest/config").json()["version"] == 2


def test_config_with_unknown_source_is_422(client):
    body = json.loads(SEED.read_text(encoding="utf-8"))
    body["searches"][0]["sources"] = ["myspace"]
    assert client.put("/api/ingest/config", json=body, headers=AUTH).status_code == 422


def test_preview(client):
    body = json.loads(SEED.read_text(encoding="utf-8"))
    preview = client.post("/api/ingest/config/preview", json=body, headers=AUTH).json()
    assert {t["step"] for t in preview["tasks"]} >= {"fetch:fiscalia", "fetch:transporte_informa"}


def test_run_and_runs(client):
    response = client.post("/api/ingest/run", json={"sources": ["fiscalia"]}, headers=AUTH)
    assert response.status_code == 202 and response.json() == {"run_id": "inst-1"}
    assert client.get("/api/ingest/runs").json() == []


def test_summary_without_basin_is_503(client):
    assert client.get("/api/incidents/summary").status_code == 503
