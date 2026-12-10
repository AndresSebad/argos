from datetime import timedelta

import pytest
from pydantic import ValidationError

from app.pipeline.config_schema import SearchConfig, SourcePolicy
from app.pipeline.planner import PlanState, SearchState, build_plan, build_query, query_input
from tests.conftest import NOW

SOURCES = ["cmf", "csirt", "fiscalia", "prensa", "transporte_informa"]


def test_seed_is_valid(config):
    config.check_sources(
        {*SOURCES, "google_news", "x", "x_recientes", "tiktok", "instagram", "facebook"}
    )
    assert {c.id for c in config.communes} >= {"las-condes", "cerrillos"}


def test_unknown_reference_is_rejected(config):
    data = config.model_dump()
    data["searches"][0]["communes"] = ["no-existe"]
    with pytest.raises(ValidationError, match="comuna desconocida"):
        SearchConfig.model_validate(data)


def test_unknown_source_is_rejected(config):
    config.searches[0].sources = ["tiktok"]
    with pytest.raises(ValueError, match="tiktok"):
        config.check_sources(set(SOURCES))


def test_feed_sources_are_fetched_once_regardless_of_communes(config):
    plan = build_plan(config, PlanState(), SOURCES, NOW)
    feeds = [t for t in plan.tasks if t.kind == "feed"]
    assert sorted(t.source for t in feeds) == sorted(SOURCES)
    fiscalia = next(t for t in feeds if t.source == "fiscalia")
    assert set(fiscalia.search_ids) == {"rm-violentos", "rm-propiedad-vial"}


def test_searches_respect_frequency(config):
    state = PlanState(
        searches={
            "rm-propiedad-vial": SearchState(last_run_at=NOW),
            "rm-redes-violentos": SearchState(last_run_at=NOW),
            "rm-prensa": SearchState(last_run_at=NOW),
        }
    )
    plan = build_plan(config, state, SOURCES, NOW + timedelta(minutes=15))
    # d23-prensa (cada 15 min) nunca corrió y rm-violentos ya tocaba
    assert plan.due_search_ids == ["d23-prensa", "rm-violentos"]
    forced = build_plan(config, state, SOURCES, NOW + timedelta(minutes=15), force=True)
    assert set(forced.due_search_ids) == {
        "d23-prensa",
        "rm-prensa",
        "rm-violentos",
        "rm-propiedad-vial",
        "rm-redes-violentos",
    }


def test_query_sources_are_batched_and_rotated(config):
    config.sources["fiscalia"] = SourcePolicy(
        mode="query", max_queries_per_run=2, combos_per_query=3
    )
    for search in config.searches:
        search.sources = ["fiscalia"]
    plan = build_plan(config, PlanState(), ["fiscalia"], NOW)
    queries = [t for t in plan.tasks if t.kind == "query"]
    # Todas las comunas x todos los delitos, en lotes de 3 sin mezclar comunas
    total = len(config.communes) * len(config.crime_types)
    assert len(queries) == 2
    assert sum(len(t.combos) for t in queries) == 6
    assert plan.skipped_combos["fiscalia"] == total - 6
    # Primero las comunas de prioridad 1 (D23)
    first = {c.commune_id for t in queries for c in t.combos}
    assert first <= {"las-condes", "vitacura", "lo-barnechea", "providencia"}

    following = build_plan(config, PlanState(rotation=plan.rotation), ["fiscalia"], NOW)
    seen = {(c.commune_id, c.crime_type_id) for t in queries for c in t.combos}
    again = {(c.commune_id, c.crime_type_id) for t in following.tasks for c in t.combos}
    assert not seen & again


def test_build_query(config):
    config.sources["fiscalia"] = SourcePolicy(mode="query", combos_per_query=2)
    config.searches[0].sources = ["fiscalia"]
    combos = build_plan(config, PlanState(), ["fiscalia"], NOW).tasks[0].combos
    query = build_query(config, combos)
    assert query.startswith("(") and " OR " in query


def test_social_search_is_one_combo_per_call(config):
    plan = build_plan(config, PlanState(), ["x", "tiktok"], NOW)
    assert not [t for t in plan.tasks if t.source == "tiktok"]  # solo X está en la búsqueda
    for source in ("x",):
        queries = [t for t in plan.tasks if t.source == source]
        # 5 comunas (con Ñuñoa) x 2 delitos = 10 combinaciones, bajo el tope de 16: todas en una corrida
        assert len(queries) == 10
        assert all(len(t.combos) == 1 for t in queries)
        assert source not in plan.skipped_combos
    queries = [t for t in plan.tasks if t.source == "x"]
    data = query_input(config, queries[0])
    assert data.commune in {"Las Condes", "Vitacura", "Providencia", "Lo Barnechea"}
    assert data.query.startswith("(") and " OR " in data.query


def test_disabled_social_search_costs_nothing(config):
    config.searches[-1].enabled = False
    plan = build_plan(config, PlanState(), [*SOURCES, "x"], NOW)
    assert not [t for t in plan.tasks if t.source == "x"]


def test_query_batches_never_mix_communes(config):
    plan = build_plan(config, PlanState(), ["google_news"], NOW, force=True)
    queries = [t for t in plan.tasks if t.source == "google_news"]
    # Todas las comunas x todos los delitos en lotes de 4, sin mezclar comunas
    por_comuna = -(-len(config.crime_types) // 4)
    assert len(queries) == len(config.communes) * por_comuna
    assert len(queries) <= config.sources["google_news"].max_queries_per_run
    assert "google_news" not in plan.skipped_combos
    assert all(len({c.commune_id for c in t.combos}) == 1 for t in queries)
    assert {c.commune_id for t in queries[: 4 * por_comuna] for c in t.combos} == {
        "las-condes",
        "vitacura",
        "lo-barnechea",
        "providencia",
    }


def test_single_commune_batch_queries_keywords_and_commune(config):
    plan = build_plan(config, PlanState(), ["google_news"], NOW, force=True)
    task = next(t for t in plan.tasks if t.source == "google_news")
    data = query_input(config, task)
    assert data.commune in {"Las Condes", "Vitacura", "Lo Barnechea", "Providencia"}
    assert data.query.startswith("(") and "homicidio OR" in data.query
    # Usa los términos cortos de búsqueda, no todas las palabras clave
    assert "femicidio" in data.query and "asesinada" not in data.query
