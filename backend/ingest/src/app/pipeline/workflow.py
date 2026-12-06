"""El job: plan -> fetch/query por fuente -> match -> classify -> publish -> checkpoint.

Cada paso es durable (se reintenta y su resultado queda guardado). Los pasos se pasan claves de
R2 e ids, nunca los ítems completos, porque cada resultado puede pesar como máximo 1 MiB.
"""

import json
from collections.abc import Callable
from datetime import UTC, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import httpx

from app.classifiers import ClassifyInput, SeverityClassifier
from app.core.http import create_http_client
from app.core.logger import logger
from app.pipeline.config_schema import SearchConfig
from app.pipeline.extractor import Extraction, LlmExtractor, is_candidate
from app.pipeline.geo import CommuneShapes, Geocoder, Locator
from app.pipeline.matcher import communes_for, crime_types_for, match_item, matches_for
from app.pipeline.models import (
    IncidentRow,
    IngestItem,
    Match,
    RunSummary,
    SeverityResult,
    SourceRun,
    Task,
    content_hash,
    make_item_id,
)
from app.pipeline.planner import PlanState, SearchState, build_plan, query_input
from app.platform.ports import HechosSink, IncidentSink, StepRunner
from app.repositories.hechos import filas_hechos
from app.repositories.r2_store import IngestStore, SourceCursor
from app.services.sources import build_ingest_sources
from app.sources.base import DataSource, SourceInput

MATCH_BATCH = 200
CLASSIFY_BATCH = 20
PUBLISH_BATCH = 500
# Hechos por paso de geocodificación: con 1 consulta/s a Nominatim, ~1 min en el peor caso
GEO_BATCH = 40
GEO_CACHE = "state/geocode.json"
CURSOR_OVERLAP = timedelta(hours=2)
# Con LLM: notas sobre hechos más viejos que esto (juicios, aniversarios) no entran a `hechos`
MAX_EVENT_AGE = timedelta(days=60)
CHILE = ZoneInfo("America/Santiago")

SourcesFactory = Callable[[httpx.AsyncClient], dict[str, DataSource]]
ExtractorFactory = Callable[[httpx.AsyncClient], LlmExtractor]
GeocoderFactory = Callable[[httpx.AsyncClient], Geocoder]


def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).isoformat()


def _chunks(items: list[Any], size: int) -> list[list[Any]]:
    return [items[i : i + size] for i in range(0, len(items), size)]


class IngestRun:
    def __init__(
        self,
        step: StepRunner,
        store: IngestStore,
        sink: IncidentSink,
        classifier: SeverityClassifier,
        *,
        run_id: str,
        params: dict[str, Any] | None = None,
        sources_factory: SourcesFactory = build_ingest_sources,
        client_factory: Callable[[], httpx.AsyncClient] = create_http_client,
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
        hechos: HechosSink | None = None,
        extractor_factory: ExtractorFactory | None = None,
        geocoder_factory: GeocoderFactory | None = None,
    ) -> None:
        self.step = step
        self.store = store
        self.sink = sink
        self.hechos = hechos
        self.classifier = classifier
        self.run_id = run_id
        self.params = params or {}
        self.sources_factory = sources_factory
        self.client_factory = client_factory
        self.now = now
        # None: solo reglas (MATCH_MODEL=rules o sin LLM_API_KEY)
        self.extractor_factory = extractor_factory
        # None: sin geocodificador, cada hecho queda en el centro de su comuna
        self.geocoder_factory = geocoder_factory

    # ------------------------------------------------------------------ orquestación
    async def run(self) -> dict[str, Any]:
        trigger = str(self.params.get("trigger") or "cron")
        started = await self.step.do("start", self._start)
        summary = RunSummary(
            run_id=self.run_id, trigger=trigger, status="ok", started_at=started["started_at"]
        )

        plan = await self.step.do("plan", self._plan)
        if plan.get("skip"):
            summary.status, summary.reason = "skipped", plan["skip"]
            summary.finished_at = started["started_at"]
            await self.step.do("summary", lambda: self._write_summary(summary))
            return summary.model_dump(mode="json")

        summary.config_version = plan["config_version"]
        try:
            await self._execute(plan, summary)
        except Exception as exc:
            summary.status, summary.reason = "failed", f"{type(exc).__name__}: {exc}"
            raise
        finally:
            await self.step.do("release", lambda: self._release(summary))
        return summary.model_dump(mode="json")

    async def _execute(self, plan: dict[str, Any], summary: RunSummary) -> None:
        runs: list[SourceRun] = []
        for raw_task in plan["tasks"]:
            task = Task.model_validate(raw_task)
            try:
                # Las consultas de pago no se reintentan (una repetida volvería a cobrar) y las
                # fuentes web, una sola vez: una caída no debe frenar la corrida por minutos
                result = await self.step.do(
                    task.step_name,
                    lambda t=task: self._fetch(t),
                    retries=0 if task.kind == "query" else 1,
                )
                runs.append(SourceRun.model_validate(result))
            except Exception as exc:  # noqa: BLE001 - una fuente caída no detiene la corrida
                logger.warning("Paso %s falló: %s", task.step_name, exc)
                runs.append(
                    SourceRun(source=task.source, step=task.step_name, ok=False, error=str(exc))
                )

        # item_id -> (clave raw, búsquedas que lo trajeron)
        items: dict[str, dict[str, Any]] = {}
        for task_raw, run in zip(plan["tasks"], runs, strict=True):
            for entry in run.item_ids:
                item_id, key = entry.split("|", 1)
                ref = items.setdefault(item_id, {"key": key, "source": run.source, "searches": []})
                ref["searches"] = sorted(set(ref["searches"]) | set(task_raw["search_ids"]))

        summary.items_fetched = sum(r.fetched for r in runs)
        summary.items_new = len(items)
        summary.failed_sources = sorted({r.source for r in runs if not r.ok})

        match_keys: list[str] = []
        geo_keys: list[str] = []
        refs = sorted(items.items())
        for n, batch in enumerate(_chunks(refs, MATCH_BATCH)):
            result = await self.step.do(f"match:{n}", lambda b=batch, n=n: self._match(n, b))
            summary.items_matched += result["matched"]
            match_keys.append(result["key"])
            for m in range(0, result["matched"], GEO_BATCH):
                key = await self.step.do(
                    f"geo:{n}:{m}", lambda k=result["key"], n=n, m=m: self._geo(k, n, m)
                )
                geo_keys.append(key)

        matched = []
        for key in match_keys:
            matched.extend(await self.step.do(f"read:{key}", lambda k=key: self._read(k)))

        classified_keys: list[str] = []
        for n, batch in enumerate(_chunks(matched, CLASSIFY_BATCH)):
            key = await self.step.do(f"classify:{n}", lambda b=batch, n=n: self._classify(n, b))
            classified_keys.append(key)

        published = await self.step.do(
            "publish", lambda: self._publish(match_keys, classified_keys, geo_keys)
        )
        summary.rows_published = published["rows"]
        summary.hechos_saved = published["hechos"]
        summary.sink_error = published["sink_error"]

        await self.step.do("checkpoint", lambda: self._checkpoint(plan, runs))
        if summary.failed_sources:
            summary.status = "partial"

    # ------------------------------------------------------------------ pasos
    async def _start(self) -> dict[str, Any]:
        return {"started_at": self.now().isoformat()}

    def _available_sources(self) -> list[str]:
        return list(self.sources_factory(httpx.AsyncClient()).keys())

    async def _plan(self) -> dict[str, Any]:
        config = await self.store.get_config()
        if config is None:
            return {"skip": "No hay config de búsqueda (PUT /api/ingest/config o seed)"}
        if not await self.store.acquire_lock(self.run_id, self.now()):
            return {"skip": "Otra corrida tiene el lock"}
        state = await self.store.get_plan_state()
        plan = build_plan(
            config,
            state,
            self._available_sources(),
            self.now(),
            force=self.params.get("trigger") == "manual",
            only_sources=self.params.get("sources") or None,
        )
        await self.store.put_run_json(self.run_id, "config.json", config)
        await self.store.put_run_json(self.run_id, "plan.json", plan)
        return {
            "config_version": config.version,
            "tasks": [t.model_dump(mode="json") for t in plan.tasks],
            "due_search_ids": plan.due_search_ids,
            "rotation": plan.rotation,
        }

    async def _config(self) -> SearchConfig:
        text = await self.store.store.get_text(f"runs/{self.run_id}/config.json")
        if text is None:
            raise RuntimeError("Falta la config de la corrida")
        return SearchConfig.model_validate_json(text)

    async def _fetch(self, task: Task) -> dict[str, Any]:
        config = await self._config()
        policy = config.policy(task.source)
        cursor = (await self.store.get_cursors()).get(task.source)
        now = self.now()
        since = now - timedelta(hours=policy.lookback_hours)
        if cursor and cursor.last_since:
            since = max(since, cursor.last_since - CURSOR_OVERLAP)

        data = query_input(config, task) if task.kind == "query" else SourceInput()
        data = data.model_copy(update={"since": since, "limit": policy.limit})
        async with self.client_factory() as client:
            source = self.sources_factory(client)[task.source]
            found = await source.search(data)

        seen = await self.store.get_seen(task.source)
        entries: list[str] = []
        newest: datetime | None = None
        for item in found:
            item_id = make_item_id(item)
            date = item.occurred_at or item.published_at
            if date is not None:
                date = date if date.tzinfo else date.replace(tzinfo=UTC)
                newest = max(newest, date) if newest else date
            if item_id in seen or any(e.startswith(item_id + "|") for e in entries):
                continue
            ingest = IngestItem(
                item_id=item_id,
                run_id=self.run_id,
                ingested_at=now,
                content_hash=content_hash(item),
                item=item,
            )
            key = await self.store.put_raw(ingest)
            entries.append(f"{item_id}|{key}")
        return SourceRun(
            source=task.source,
            step=task.step_name,
            ok=True,
            item_ids=entries,
            fetched=len(found),
            newest=_iso(newest),
        ).model_dump(mode="json")

    async def _match(self, n: int, batch: list[tuple[str, dict[str, Any]]]) -> dict[str, Any]:
        config = await self._config()
        loaded: list[tuple[str, dict[str, Any], IngestItem]] = []
        for item_id, ref in batch:
            item = await self.store.get_raw(ref["key"])
            if item is not None:
                loaded.append((item_id, ref, item))
        extracted = await self._extract(config, [item for _, _, item in loaded])

        records: list[dict[str, Any]] = []
        unmatched: list[dict[str, Any]] = []
        for item_id, ref, item in loaded:
            occurred = item.item.occurred_at or item.item.published_at
            extraction = extracted.get(item_id)
            if extraction is None:
                matches = match_item(item, config, ref["searches"])
            else:
                matches, occurred = self._apply(item, extraction, occurred, config, ref)
            entry = {
                "item_id": item_id,
                "raw_key": ref["key"],
                "source": item.item.source,
                "title": item.item.title,
                "content": item.item.content[:2000],
                "url": item.item.url,
                "latitude": item.item.latitude,
                "longitude": item.item.longitude,
                "occurred_at": _iso(occurred),
                "ingested_at": _iso(item.ingested_at),
                "matches": [m.model_dump() for m in matches],
                # Dónde, como texto: del LLM o la dirección que trae la fuente
                "lugar": extraction.lugar if extraction else item.item.address,
                "precision": extraction.precision if extraction else "calle",
            }
            if extraction is not None:
                entry["extraction"] = {
                    "es_hecho": extraction.es_hecho,
                    "comuna_id": extraction.comuna_id,
                    "tipos": extraction.tipos,
                    "fecha": extraction.fecha.isoformat() if extraction.fecha else None,
                    "razon": extraction.razon,
                    "modelo": extraction.modelo,
                }
            (records if matches else unmatched).append(entry)
        key = f"runs/{self.run_id}/matches-{n}.jsonl"
        await self._put_lines(key, records)
        if unmatched:
            day = self.now().strftime("%Y-%m-%d")
            await self._put_lines(f"unmatched/{day}/{self.run_id}-{n}.jsonl", unmatched)
        return {"key": key, "matched": len(records), "extracted": len(extracted)}

    async def _extract(
        self, config: SearchConfig, items: list[IngestItem]
    ) -> dict[str, Extraction]:
        """Le pregunta al LLM solo por los candidatos (las reglas vieron comuna o delito)."""
        if self.extractor_factory is None:
            return {}
        candidates = [
            item
            for item in items
            if is_candidate(
                item,
                communes_for(item, config.communes),
                crime_types_for(item, config.crime_types),
            )
        ]
        if not candidates:
            return {}
        async with self.client_factory() as client:
            return await self.extractor_factory(client).extract(config, candidates)

    def _apply(
        self,
        item: IngestItem,
        extraction: Extraction,
        occurred: datetime | None,
        config: SearchConfig,
        ref: dict[str, Any],
    ) -> tuple[list[Match], datetime | None]:
        """Matches y fecha según el LLM. Sin hecho, sin comuna o muy antiguo: no entra."""
        if extraction.fecha is not None:
            published = occurred.astimezone(CHILE).date() if occurred else None
            if published != extraction.fecha:
                occurred = datetime.combine(extraction.fecha, time(12), tzinfo=CHILE)
        too_old = occurred is not None and self.now() - occurred > MAX_EVENT_AGE
        if not extraction.es_hecho or extraction.comuna_id is None or too_old:
            return [], occurred
        # Si el modelo no eligió tipo, se usan los de las palabras clave
        crimes = extraction.tipos or [c.id for c in crime_types_for(item, config.crime_types)]
        matches = matches_for(item.item_id, [extraction.comuna_id], crimes, config, ref["searches"])
        return matches, occurred

    async def _read(self, key: str) -> list[dict[str, Any]]:
        """Solo lo necesario para clasificar: id, clave raw y matches."""
        return [
            {"item_id": r["item_id"], "raw_key": r["raw_key"], "matches": r["matches"]}
            for r in await self.store.get_jsonl(key)
        ]

    async def _classify(self, n: int, batch: list[dict[str, Any]]) -> str:
        config = await self._config()
        crimes = {c.id: c for c in config.crime_types}
        communes = {c.id: c for c in config.communes}
        inputs: list[ClassifyInput] = []
        for record in batch:
            item = await self.store.get_raw(record["raw_key"])
            if item is None:
                continue
            matches = [Match.model_validate(m) for m in record["matches"]]
            types = [crimes[m.crime_type_id] for m in matches if m.crime_type_id in crimes]
            first = communes.get(matches[0].commune_id) if matches else None
            inputs.append(
                ClassifyInput(
                    item=item,
                    crime_types=list({c.id: c for c in types}.values()),
                    commune_name=first.name if first else None,
                )
            )
        results = await self.classifier.classify(inputs)
        key = f"runs/{self.run_id}/classified-{n}.jsonl"
        return await self.store.put_jsonl(key, results)

    async def _geo(self, match_key: str, n: int, start: int) -> str:
        """Punto y precisión de cada hecho × comuna del lote `start:start+GEO_BATCH`."""
        config = await self._config()
        names = {c.id: c.name for c in config.communes}
        records = (await self.store.get_jsonl(match_key))[start : start + GEO_BATCH]
        cache_text = await self.store.store.get_text(GEO_CACHE)
        cache = json.loads(cache_text) if cache_text else {}
        places: dict[str, dict[str, Any]] = {}
        async with self.client_factory() as client:
            geocoder = self.geocoder_factory(client) if self.geocoder_factory else None
            locator = Locator(CommuneShapes(config), geocoder, cache)
            for record in records:
                for commune_id in dict.fromkeys(m["commune_id"] for m in record["matches"]):
                    place = await locator.locate(
                        commune_id,
                        names.get(commune_id, commune_id),
                        record.get("lugar"),
                        record.get("precision"),
                        record.get("latitude"),
                        record.get("longitude"),
                    )
                    if place:
                        places[f"{record['item_id']}|{commune_id}"] = place.to_dict()
        if geocoder and geocoder.calls:
            await self.store.store.put_text(
                GEO_CACHE, json.dumps(cache, ensure_ascii=False), "application/json"
            )
        key = f"runs/{self.run_id}/geo-{n}-{start}.json"
        await self.store.store.put_text(
            key, json.dumps(places, ensure_ascii=False), "application/json"
        )
        return key

    async def _publish(
        self, match_keys: list[str], classified_keys: list[str], geo_keys: list[str] | None = None
    ) -> dict[str, Any]:
        """Primero la D1 del MCP (idempotente), después el stream de Basin.

        Si el stream rechaza las filas (por ejemplo, un esquema viejo con campos obligatorios),
        se anota en el resumen y la corrida sigue: reintentar no lo arreglaría.
        """
        config = await self._config()
        crimes = {c.id: c for c in config.crime_types}
        results: dict[str, SeverityResult] = {}
        for key in classified_keys:
            for row in await self.store.get_jsonl(key):
                result = SeverityResult.model_validate(row)
                results[result.item_id] = result

        places: dict[str, dict[str, Any]] = {}
        for key in geo_keys or []:
            text = await self.store.store.get_text(key)
            places.update(json.loads(text) if text else {})

        rows: list[dict[str, Any]] = []
        texts: dict[str, str] = {}
        for key in match_keys:
            for record in await self.store.get_jsonl(key):
                texts[record["item_id"]] = record.get("content") or ""
                result = results.get(record["item_id"])
                if result is None:
                    continue
                for raw_match in record["matches"]:
                    match = Match.model_validate(raw_match)
                    crime = crimes.get(match.crime_type_id)
                    place = places.get(f"{match.item_id}|{match.commune_id}") or {}
                    rows.append(
                        IncidentRow(
                            item_id=match.item_id,
                            run_id=self.run_id,
                            search_id=match.search_id,
                            source=record["source"],
                            url=record["url"],
                            title=record["title"],
                            commune_id=match.commune_id,
                            crime_type_id=match.crime_type_id,
                            category=crime.category if crime else result.category,
                            latitude=place.get("lat", record["latitude"]),
                            longitude=place.get("lon", record["longitude"]),
                            occurred_at=record["occurred_at"],
                            ingested_at=record["ingested_at"],
                            base_severity=crime.base_severity if crime else (result.severity or 0),
                            severity=result.severity,
                            confidence=result.confidence,
                            requires_patrol=result.requires_patrol,
                            classifier=result.classifier,
                            classifier_version=result.classifier_version,
                            raw_key=record["raw_key"],
                        ).model_dump(mode="json")
                    )
        hechos = 0
        if self.hechos is not None and rows:
            names = {c.id: c.name for c in config.communes}
            filas = filas_hechos(rows, names, texts, places)
            await self.hechos.save(filas)
            hechos = len(filas)
        sink_error = None
        try:
            for chunk in _chunks(rows, PUBLISH_BATCH):
                await self.sink.send(chunk)
        except Exception as exc:  # noqa: BLE001 - el stream es una copia; la D1 ya quedó
            logger.warning("El stream rechazó filas: %s", exc)
            sink_error = f"{type(exc).__name__}: {exc}"[:500]
        return {"rows": len(rows), "hechos": hechos, "sink_error": sink_error}

    async def _checkpoint(self, plan: dict[str, Any], runs: list[SourceRun]) -> bool:
        now = self.now()
        cursors = await self.store.get_cursors()
        for run in runs:
            cursor = cursors.get(run.source, SourceCursor())
            if run.ok:
                newest = datetime.fromisoformat(run.newest) if run.newest else None
                if newest and (cursor.last_since is None or newest > cursor.last_since):
                    cursor.last_since = newest
                cursor.last_ok_at, cursor.last_error = now, None
                await self.store.add_seen(
                    run.source, [entry.split("|", 1)[0] for entry in run.item_ids], now
                )
            else:
                cursor.last_error = run.error
            cursors[run.source] = cursor
        await self.store.put_cursors(cursors)

        state = await self.store.get_plan_state()
        state = PlanState(
            searches={
                **state.searches,
                **{sid: SearchState(last_run_at=now) for sid in plan["due_search_ids"]},
            },
            rotation=plan["rotation"],
        )
        await self.store.put_plan_state(state)
        return True

    async def _write_summary(self, summary: RunSummary) -> bool:
        await self.store.put_summary(summary)
        return True

    async def _release(self, summary: RunSummary) -> bool:
        summary.finished_at = self.now().isoformat()
        await self.store.put_summary(summary)
        await self.store.release_lock(self.run_id)
        return True

    async def _put_lines(self, key: str, rows: list[dict[str, Any]]) -> None:
        body = "\n".join(json.dumps(r, ensure_ascii=False) for r in rows)
        await self.store.store.put_text(key, body, "application/x-ndjson")
