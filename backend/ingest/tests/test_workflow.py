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
    # Con tipos de delito amplios una nota puede calzar en más de uno (robo-otros es genérico)
    assert {
        ("las-condes", "robo-vehiculo"),
        ("cerrillos", "disparos"),
        ("maipu", "accidente-vial"),
    } <= {(r.commune_id, r.crime_type_id) for r in rows}
    assert {r.severity for r in rows if r.commune_id == "cerrillos"} == {5}
    assert summary["rows_published"] == len(rows)
    assert "fetch:fiscalia" in step.names and "publish" in step.names
    assert any(k.startswith("unmatched/") for k in memory.objects)
    assert any(k.startswith("raw/fiscalia/2026/12/05/") for k in memory.objects)
    assert "state/lock.json" not in memory.objects
    cursors = json.loads(memory.objects["state/cursors.json"])
    assert cursors["cmf"]["last_error"] == "fuente caída"

    # Segunda corrida 20 min después: nada nuevo que publicar; la búsqueda de 60 min no toca
    summary2, _ = run(store, sink, sources, run_id="run-2", now=NOW + timedelta(minutes=20))
    assert summary2["items_new"] == 0
    assert len(sink.rows) == summary["rows_published"]  # la segunda corrida no suma filas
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
    from app.sources.base import SourceInput

    from app.services import sources as sources_module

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


def test_x_recientes_searches_by_keyword_with_since_and_paginates():
    from datetime import UTC, datetime

    from app.sources.base import SourceInput

    from app.services.x_recientes import XRecientesSource

    calls = []

    class FakeTreg:
        async def call(self, tool, *, body=None, **kwargs):
            calls.append(body)
            page = 2 if body.get("cursor") else 1
            ts = int(datetime(2026, 12, 6, 3, tzinfo=UTC).timestamp()) - page * 60
            rows = [
                {"id": f"{body['q']}-{page}-{n}", "text": f"balacera en Maipú {n}", "createdUtc": ts}
                for n in range(3)
            ]
            output = {"posts": rows}
            if page == 1:
                output["next_cursor"] = "c2"
            return {"output": output}

    source = XRecientesSource(FakeTreg(), keywords=("balacera", "portonazo"), pages=3)
    posts = asyncio.run(source.search(SourceInput(limit=100, since=datetime(2026, 12, 3, tzinfo=UTC))))
    assert len(posts) == 12  # 2 palabras x 2 páginas x 3 posts
    assert all("since:2026-12-03" in c["q"] and "lang:es" in c["q"] for c in calls)
    assert sum(1 for c in calls if c.get("cursor") == "c2") == 2
    assert posts == sorted(posts, key=lambda p: p.published_at, reverse=True)


def test_same_event_is_counted_once_across_sources_and_runs():
    from app.pipeline.eventos import agrupar
    from app.repositories.hechos import fila_a_hecho, filas_hechos

    def hechos(items):
        rows = [
            {
                "item_id": i,
                "commune_id": "maipu",
                "crime_type_id": "disparos",
                "source": src,
                "severity": None,
                "occurred_at": "2026-12-01T22:00:00+00:00",
                "ingested_at": "2026-12-02T00:00:00+00:00",
                "title": titulo,
                "url": "https://medio.cl/" + i,
            }
            for i, src, titulo in items
        ]
        return [fila_a_hecho(f) for f in filas_hechos(rows, {"maipu": "Maipú"})]

    primera = hechos(
        [
            ("a", "prensa", "Hombre de 33 años muere tras ataque a tiros en Maipú"),
            ("b", "google_news", "Muere hombre de 33 años baleado en Maipú - Biobío"),
            ("c", "google_news", "Choque múltiple en la Ruta 68 deja tres heridos"),
        ]
    )
    creados, cambiados = agrupar(primera, [])
    assert len(creados) == 2 and cambiados == []
    muerte = next(g for g in creados if g["item_id"] == "a")
    assert (muerte["menciones"], sorted(muerte["fuentes"])) == (2, ["google_news", "prensa"])

    # Otra corrida: repite lo mismo y trae una publicación nueva del mismo hecho
    existentes = [{**g, "fecha": g["fecha"]} for g in creados]
    segunda = hechos(
        [
            ("a", "prensa", "Hombre de 33 años muere tras ataque a tiros en Maipú"),
            ("d", "x", "Hombre de 33 años murió baleado en Maipú, informan vecinos"),
        ]
    )
    nuevos, cambios = agrupar(segunda, existentes)
    assert nuevos == []  # nada se agrega como fila nueva
    assert [(c["item_id"], c["menciones"]) for c in cambios] == [("a", 3)]


def test_reworded_headlines_about_the_same_event_are_merged():
    from app.pipeline.eventos import agrupar

    def hecho(i, titulo, texto=""):
        return {
            "item_id": i, "comuna_id": "las-condes", "tipo": "accidente-vial", "fuente": "google_news",
            "fecha": "2026-11-06T08:00:00+00:00", "titulo": titulo, "texto": texto,
        }

    titulares = [
        "Dijo que tenía una cirugía: médico sin licencia atropelló a inspector municipal en Las Condes",
        "Grabaron insólita excusa de médico para manejar sin papeles y su atropello a inspector de Las Condes",
        "La lista de infracciones que tenía vehículo de médico que atropelló a fiscalizador en Las Condes",
    ]
    creados, _ = agrupar([hecho(f"m{n}", t) for n, t in enumerate(titulares)], [])
    assert len(creados) == 1 and creados[0]["menciones"] == 3
    # El nombre de la comuna no cuenta como coincidencia: dos hechos distintos no se juntan
    otros, _ = agrupar(
        [hecho("a", "Choque en avenida Apoquindo deja dos lesionados en Las Condes"),
         hecho("b", "Atropello de ciclista en Las Condes termina con conductor detenido")],
        [],
    )
    assert len(otros) == 2
