"""Expande la config de búsqueda en tareas para una corrida, respetando el presupuesto."""

from datetime import datetime, timedelta

from pydantic import BaseModel, Field

from app.pipeline.config_schema import CrimeType, Search, SearchConfig
from app.pipeline.models import Combo, Task
from app.sources.base import SourceInput


class SearchState(BaseModel):
    last_run_at: datetime | None = None


class PlanState(BaseModel):
    """`state/searches.json` + cursores de rotación por fuente query."""

    searches: dict[str, SearchState] = Field(default_factory=dict)
    rotation: dict[str, int] = Field(default_factory=dict)


class Plan(BaseModel):
    due_search_ids: list[str]
    tasks: list[Task]
    rotation: dict[str, int]
    skipped_combos: dict[str, int] = Field(default_factory=dict)

    @property
    def query_count(self) -> int:
        return sum(1 for t in self.tasks if t.kind == "query")


# Holgura para que un cron cada 15 min no se salte una búsqueda de 15 min por segundos
_TOLERANCE = timedelta(minutes=1)


def due_searches(
    config: SearchConfig, state: PlanState, now: datetime, force: bool
) -> list[Search]:
    due = []
    for search in config.searches:
        if not search.enabled:
            continue
        last = state.searches.get(search.id, SearchState()).last_run_at
        if (
            force
            or last is None
            or now - last >= timedelta(minutes=search.every_minutes) - _TOLERANCE
        ):
            due.append(search)
    return due


def _combos(config: SearchConfig, searches: list[Search]) -> list[Combo]:
    """Combinaciones únicas, primero las comunas de mayor prioridad."""
    seen: set[tuple[str, str]] = set()
    combos: list[tuple[int, Combo]] = []
    for search in searches:
        for commune in config.communes_of(search):
            for crime in config.crime_types_of(search):
                if (commune.id, crime.id) in seen:
                    continue
                seen.add((commune.id, crime.id))
                combo = Combo(search_id=search.id, commune_id=commune.id, crime_type_id=crime.id)
                combos.append((commune.priority, combo))
    combos.sort(key=lambda pair: pair[0])
    return [combo for _, combo in combos]


def build_plan(
    config: SearchConfig,
    state: PlanState,
    available_sources: list[str],
    now: datetime,
    *,
    force: bool = False,
    only_sources: list[str] | None = None,
) -> Plan:
    due = due_searches(config, state, now, force)
    sources = [s for s in available_sources if not only_sources or s in only_sources]

    by_source: dict[str, list[Search]] = {}
    for search in due:
        for source in config.sources_of(search, sources):
            by_source.setdefault(source, []).append(search)

    tasks: list[Task] = []
    rotation = dict(state.rotation)
    skipped: dict[str, int] = {}
    for source, searches in by_source.items():
        policy = config.policy(source)
        if policy.mode == "feed":
            tasks.append(Task(kind="feed", source=source, search_ids=[s.id for s in searches]))
            continue
        combos = _combos(config, searches)
        budget = policy.max_queries_per_run * policy.combos_per_query
        if len(combos) > budget:
            # Rota: cada corrida parte donde quedó la anterior, así todas se cubren
            start = rotation.get(source, 0) % len(combos)
            ordered = combos[start:] + combos[:start]
            skipped[source] = len(combos) - budget
            rotation[source] = (start + budget) % len(combos)
            combos = ordered[:budget]
        else:
            rotation[source] = 0
        for index in range(0, len(combos), policy.combos_per_query):
            batch = combos[index : index + policy.combos_per_query]
            tasks.append(
                Task(
                    kind="query",
                    source=source,
                    index=index // policy.combos_per_query,
                    search_ids=sorted({c.search_id for c in batch}),
                    combos=batch,
                )
            )
    return Plan(
        due_search_ids=[s.id for s in due],
        tasks=tasks,
        rotation=rotation,
        skipped_combos=skipped,
    )


def build_query(config: SearchConfig, combos: list[Combo]) -> str:
    """Consulta para fuentes con buscador: (palabras clave) (comunas), unidas con OR."""
    crimes: dict[str, CrimeType] = {c.id: c for c in config.crime_types}
    communes = {c.id: c for c in config.communes}
    keywords = sorted({k for combo in combos for k in crimes[combo.crime_type_id].keywords})
    places = sorted({communes[combo.commune_id].name for combo in combos})

    def group(terms: list[str]) -> str:
        quoted = [f'"{t}"' if " " in t else t for t in terms]
        return "(" + " OR ".join(quoted) + ")"

    return f"{group(keywords)} {group(places)}"


def query_input(config: SearchConfig, task: Task) -> SourceInput:
    """SourceInput para una fuente con buscador.

    Con una sola combinación (lo normal en redes sociales) va `query` con las palabras clave
    unidas con OR y `commune` aparte: las fuentes sociales agregan la comuna al texto.
    Con varias, todo va en `query` con build_query.
    """
    if len(task.combos) == 1:
        combo = task.combos[0]
        crime = next(c for c in config.crime_types if c.id == combo.crime_type_id)
        commune = next(c for c in config.communes if c.id == combo.commune_id)
        terms = [f'"{k}"' if " " in k else k for k in crime.keywords]
        query = terms[0] if len(terms) == 1 else "(" + " OR ".join(terms) + ")"
        return SourceInput(query=query, commune=commune.name)
    return SourceInput(query=build_query(config, task.combos))
