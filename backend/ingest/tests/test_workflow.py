import asyncio
import json
from datetime import timedelta

from app.classifiers.rules import RulesClassifier
from app.pipeline.models import IncidentRow
from app.pipeline.workflow import IngestRun
from app.platform.local import InlineStep, MemoryObjectStore, StoreIncidentSink
from app.repositories.r2_store import IngestStore
from tests.conftest import NOW, FakeSource, make_item


def setup(config, sources):
    memory = MemoryObjectStore()
    store = IngestStore(memory)
    asyncio.run(store.put_config(config))
    sink = StoreIncidentSink(memory)
    return memory, store, sink


def run(store, sink, sources, run_id="run-1", now=NOW, params=None):
    step = InlineStep()
    result = asyncio.run(
        IngestRun(
            step,
            store,
            sink,
            RulesClassifier(now=now),
            run_id=run_id,
            params=params or {"trigger": "cron"},
            sources_factory=lambda client: sources,
            now=lambda: now,
        ).run()
    )
    return result, step


def test_full_run_publishes_rows_and_dedupes(config):
    fiscalia = FakeSource(
        [
            make_item("fiscalia", "Portonazo en Las Condes", "Encerrona y robo de auto"),
            make_item("fiscalia", "Balacera en Cerrillos deja heridos"),
            make_item("fiscalia", "Fiscalía publica cuenta pública"),
        ]
    )
    sources = {
        "fiscalia": fiscalia,
        "transporte_informa": FakeSource([make_item("transporte_informa", "Choque en Maipú")]),
        "cmf": FakeSource([], fail=True),
        "csirt": FakeSource([]),
    }
    memory, store, sink = setup(config, sources)

    summary, step = run(store, sink, sources)
    assert summary["status"] == "partial"
    assert summary["failed_sources"] == ["cmf"]
    assert summary["items_new"] == 4
    assert summary["items_matched"] == 3
    rows = [IncidentRow.model_validate(r) for r in sink.rows]
    assert {(r.commune_id, r.crime_type_id) for r in rows} == {
        ("las-condes", "robo-vehiculo"),
        ("cerrillos", "disparos"),
        ("maipu", "accidente-vial"),
    }
    assert {r.severity for r in rows if r.commune_id == "cerrillos"} == {5}
    assert summary["rows_published"] == len(rows) == 3
    assert "fetch:fiscalia" in step.names and "publish" in step.names
    assert any(k.startswith("unmatched/") for k in memory.objects)
    assert any(k.startswith("raw/fiscalia/2026/12/05/") for k in memory.objects)
    assert "state/lock.json" not in memory.objects
    cursors = json.loads(memory.objects["state/cursors.json"])
    assert cursors["cmf"]["last_error"] == "fuente caída"

    # Segunda corrida 20 min después: nada nuevo que publicar; la búsqueda de 60 min no toca
    summary2, _ = run(store, sink, sources, run_id="run-2", now=NOW + timedelta(minutes=20))
    assert summary2["items_new"] == 0
    assert len(sink.rows) == 3
    runs = asyncio.run(store.list_runs(10))
    assert [r.run_id for r in runs] == ["run-2", "run-1"]


def test_skips_without_config_or_with_lock(config):
    memory = MemoryObjectStore()
    store, sink = IngestStore(memory), StoreIncidentSink(memory)
    summary, _ = run(store, sink, {})
    assert summary["status"] == "skipped"

    asyncio.run(store.put_config(config))
    assert asyncio.run(store.acquire_lock("otra", NOW))
    summary, _ = run(store, sink, {"fiscalia": FakeSource([])})
    assert summary["status"] == "skipped" and "lock" in summary["reason"]


def test_publish_writes_hechos_without_texts(config):
    class Hechos:
        def __init__(self):
            self.filas = []

        async def save(self, filas):
            self.filas.extend(filas)

    sources = {"fiscalia": FakeSource([make_item("fiscalia", "Balacera en Maipú deja heridos")])}
    _, store, sink = setup(config, sources)
    hechos = Hechos()
    asyncio.run(
        IngestRun(
            InlineStep(),
            store,
            sink,
            RulesClassifier(now=NOW),
            run_id="run-h",
            params={"trigger": "manual"},
            sources_factory=lambda client: sources,
            now=lambda: NOW,
            hechos=hechos,
        ).run()
    )
    [fila] = hechos.filas
    assert fila[1:6] == ("maipu", "Maipú", "MAIPU", "disparos", "fiscalia")
    assert fila[6] == 5  # RulesClassifier; con SEVERITY_MODEL=none va -1 (null en D1)
    assert fila[8] == "Balacera en Maipú deja heridos" and fila[9].startswith("https://")
    assert fila[10] == "Balacera en Maipú deja heridos"  # texto (make_item usa el título)
    assert None not in fila


def test_paid_queries_are_not_retried(config):
    from app.pipeline.config_schema import SearchConfig

    data = config.model_dump(mode="json")
    for search in data["searches"]:
        search["enabled"] = search["id"] == "rm-redes-violentos"
    social = SearchConfig.model_validate(data)
    sources = {"x": FakeSource([]), "fiscalia": FakeSource([])}
    _, store, sink = setup(social, sources)
    _, step = run(store, sink, sources, params={"trigger": "manual"})
    queries = [n for n in step.names if n.startswith("query:")]
    assert queries and all(step.retries[n] == 0 for n in queries)
    assert all(step.retries[n] == 1 for n in step.names if n.startswith("fetch:"))


def test_none_classifier_publishes_null_priority(config):
    from app.classifiers import build_classifier
    from app.repositories.hechos import filas_hechos

    sources = {"fiscalia": FakeSource([make_item("fiscalia", "Balacera en Maipú deja heridos")])}
    _, store, sink = setup(config, sources)
    asyncio.run(
        IngestRun(
            InlineStep(),
            store,
            sink,
            build_classifier("none", None),
            run_id="run-n",
            params={"trigger": "manual"},
            sources_factory=lambda client: sources,
            now=lambda: NOW,
        ).run()
    )
    [row] = sink.rows
    assert (row["severity"], row["confidence"], row["requires_patrol"]) == (None, None, None)
    assert row["base_severity"] == 5 and row["classifier"] == "none"
    assert filas_hechos(sink.rows, {"maipu": "Maipú"})[0][6] == -1


def test_stream_rejection_keeps_hechos_and_finishes(config):
    class BrokenSink:
        async def send(self, rows):
            raise RuntimeError("required field severity is missing")

    class Hechos:
        def __init__(self):
            self.filas = []

        async def save(self, filas):
            self.filas.extend(filas)

    sources = {"fiscalia": FakeSource([make_item("fiscalia", "Balacera en Maipú deja heridos")])}
    _, store, _ = setup(config, sources)
    hechos = Hechos()
    summary = asyncio.run(
        IngestRun(
            InlineStep(),
            store,
            BrokenSink(),
            RulesClassifier(now=NOW),
            run_id="run-b",
            params={"trigger": "manual"},
            sources_factory=lambda client: sources,
            now=lambda: NOW,
            hechos=hechos,
        ).run()
    )
    assert summary["status"] == "ok" and summary["hechos_saved"] == len(hechos.filas) == 1
    assert "severity" in summary["sink_error"]


def test_tiktok_in_ingest_makes_one_paid_call_per_search():
    import httpx

    from app.services import sources as sources_module
    from app.sources.base import SourceInput

    calls = []

    class FakeTreg:
        def __init__(self, *args, **kwargs):
            pass

        async def call(self, tool, **kwargs):
            calls.append(tool)
            videos = [{"id": str(n), "desc": "balacera en Vitacura"} for n in range(5)]
            return {"videos": videos}

    original, sources_module.settings.treg_token = sources_module.settings.treg_token, "x"
    try:
        import app.clients.treg_client as treg_module

        real, treg_module.TregClient = treg_module.TregClient, FakeTreg
        try:
            tiktok = sources_module.build_ingest_sources(httpx.AsyncClient())["tiktok"]
            asyncio.run(tiktok.search(SourceInput(query="balacera", limit=30)))
        finally:
            treg_module.TregClient = real
    finally:
        sources_module.settings.treg_token = original
    assert calls == ["treg.tiktok.search.videos"]


def test_hechos_titles_have_no_personal_data_and_social_has_no_link():
    from app.repositories.hechos import filas_hechos, titulo_seguro

    texto = "@vecino_lc balacera en Vitacura, auto BBCL-12, llamar al +56 9 1234 5678 RUT 12.345.678-9"
    limpio = titulo_seguro(texto)
    for dato in ("@vecino_lc", "BBCL-12", "1234 5678", "12.345.678-9"):
        assert dato not in limpio
    assert "balacera en Vitacura" in limpio and len(titulo_seguro("x" * 500)) == 200
    row = {
        "item_id": "a",
        "commune_id": "vitacura",
        "crime_type_id": "disparos",
        "source": "x",
        "severity": None,
        "occurred_at": None,
        "ingested_at": "2026-12-06T00:00:00+00:00",
        "title": texto,
        "url": "https://x.com/vecino_lc/status/1",
    }
    assert filas_hechos([row], {})[0][9] == ""


def test_hechos_text_is_redacted_and_longer_than_title():
    from app.repositories.hechos import filas_hechos

    largo = "Vecinos de Vitacura reportan balacera @testigo " + "detalle " * 100
    row = {
        "item_id": "b",
        "commune_id": "vitacura",
        "crime_type_id": "disparos",
        "source": "x",
        "severity": None,
        "occurred_at": None,
        "ingested_at": "2026-12-06T00:00:00+00:00",
        "title": largo[:79] + "…",
        "url": None,
    }
    texto = filas_hechos([row], {}, {"b": largo})[0][10]
    assert len(texto) == 600 and "@testigo" not in texto and "balacera" in texto
