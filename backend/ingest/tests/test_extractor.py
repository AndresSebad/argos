import asyncio
import json
from datetime import date

import httpx

from app.classifiers.rules import RulesClassifier
from app.pipeline.extractor import LlmExtractor
from app.pipeline.models import IncidentRow, IngestItem
from app.pipeline.workflow import IngestRun
from app.platform.local import InlineStep, MemoryObjectStore, StoreIncidentSink
from app.repositories.r2_store import IngestStore
from tests.conftest import NOW, FakeSource, make_item


def _ingest(item) -> IngestItem:
    from app.pipeline.models import content_hash, make_item_id

    return IngestItem(
        item_id=make_item_id(item),
        run_id="r",
        ingested_at=NOW,
        content_hash=content_hash(item),
        item=item,
    )


def _llm(answer):
    """Servidor de chat compatible con OpenAI que responde `answer(notas)`."""
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        calls.append(body)
        user = body["messages"][1]["content"]
        notas = json.loads(user.split("Notas:\n", 1)[1])
        content = json.dumps({"items": answer(notas)})
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

    return handler, calls


def test_extractor_parses_ids_names_and_dates(config):
    items = [
        _ingest(make_item("google_news", "Balacera en Bajos de Mena deja un herido")),
        _ingest(make_item("google_news", "Condenan a autor de homicidio de 2023")),
    ]

    def answer(notas):
        return [
            {
                "id": notas[0]["id"],
                "es_hecho": True,
                "comuna": "Puente Alto",  # nombre en vez de id: se acepta
                "tipos": ["disparos", "inventado"],
                "fecha": "2026-12-04",
                "lugar": "Bajos de Mena",
                "precision": "sector",
            },
            {"id": notas[1]["id"], "es_hecho": False, "comuna": None, "tipos": ["homicidio"]},
            {"id": "otro", "es_hecho": True},  # id desconocido: se ignora
        ]

    handler, calls = _llm(answer)

    async def go():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await LlmExtractor(client, api_key="k", model="m").extract(config, items)

    out = asyncio.run(go())
    assert len(calls) == 1 and calls[0]["model"] == "m"
    first = out[items[0].item_id]
    assert (first.es_hecho, first.comuna_id, first.tipos) == (True, "puente-alto", ["disparos"])
    assert first.fecha == date(2026, 12, 4)
    assert (first.lugar, first.precision) == ("Bajos de Mena", "sector")
    # Sin lugar: precisión de comuna
    assert out[items[1].item_id].precision == "comuna"
    assert out[items[1].item_id].es_hecho is False
    assert len(out) == 2


def test_extractor_failure_returns_nothing(config):
    items = [_ingest(make_item("prensa", "Balacera en Maipú"))]

    async def go():
        transport = httpx.MockTransport(lambda r: httpx.Response(500))
        async with httpx.AsyncClient(transport=transport) as client:
            return await LlmExtractor(client, api_key="k").extract(config, items)

    assert asyncio.run(go()) == {}


def test_run_with_llm_filters_noise_and_fixes_commune(config):
    sources = {
        "prensa": FakeSource(
            [
                # Reglas: Santiago (la ciudad) y disparos. LLM: pasó en Puente Alto
                make_item("prensa", "Nueva balacera en Santiago: herido en Bajos de Mena"),
                # Reglas: Las Condes y homicidio. LLM: es un juicio, no un hecho
                make_item("prensa", "Tribunal revisa homicidio de 2023 en Las Condes"),
                # Sin comuna ni delito: ni se le pregunta al modelo
                make_item("prensa", "Resultados del fútbol"),
            ]
        )
    }

    def answer(notas):
        out = []
        for nota in notas:
            if "Bajos de Mena" in nota["titulo"]:
                out.append(
                    {
                        "id": nota["id"],
                        "es_hecho": True,
                        "comuna": "puente-alto",
                        "tipos": ["disparos"],
                        "fecha": None,
                    }
                )
            else:
                out.append(
                    {
                        "id": nota["id"],
                        "es_hecho": False,
                        "comuna": "las-condes",
                        "tipos": ["homicidio"],
                        "fecha": "2023-05-01",
                    }
                )
        return out

    handler, calls = _llm(answer)
    memory = MemoryObjectStore()
    store, sink = IngestStore(memory), StoreIncidentSink(memory)
    asyncio.run(store.put_config(config))
    mock = httpx.MockTransport(handler)
    summary = asyncio.run(
        IngestRun(
            InlineStep(),
            store,
            sink,
            RulesClassifier(now=NOW),
            run_id="llm-1",
            params={"trigger": "manual", "sources": ["prensa"]},
            sources_factory=lambda client: sources,
            client_factory=lambda: httpx.AsyncClient(transport=mock),
            now=lambda: NOW,
            extractor_factory=lambda client: LlmExtractor(client, api_key="k"),
        ).run()
    )
    assert len(calls) == 1
    assert len(json.loads(calls[0]["messages"][1]["content"].split("Notas:\n")[1])) == 2
    rows = [IncidentRow.model_validate(r) for r in sink.rows]
    assert {(r.commune_id, r.crime_type_id) for r in rows} == {("puente-alto", "disparos")}
    assert summary["items_matched"] == 1
    unmatched = [k for k in memory.objects if k.startswith("unmatched/")]
    # El descarte queda con la razón del modelo, para afinar
    assert unmatched and '"es_hecho": false' in memory.objects[unmatched[0]]
    # Sin geocodificador, el hecho queda en el centro de su comuna
    assert rows[0].latitude and rows[0].longitude
    # Sin fecha del modelo se usa la de publicación
    assert rows[0].occurred_at.startswith(NOW.date().isoformat())
