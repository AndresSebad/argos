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
    """Combinaciones únicas, primero las comunas de mayor prioridad y agrupadas por comuna."""
    order = {c.id: n for n, c in enumerate(config.communes)}
    priority = {c.id: c.priority for c in config.communes}
    seen: set[tuple[str, str]] = set()
    combos: list[Combo] = []
    for search in searches:
        for commune in config.communes_of(search):
            for crime in config.crime_types_of(search):
                if (commune.id, crime.id) in seen:
                    continue
                seen.add((commune.id, crime.id))
                combos.append(
                    Combo(search_id=search.id, commune_id=commune.id, crime_type_id=crime.id)
                )
    # Orden estable: dentro de una comuna se mantiene el orden de búsquedas y delitos
    combos.sort(key=lambda c: (priority[c.commune_id], order[c.commune_id]))
    return combos


def _batches(combos: list[Combo], size: int) -> list[list[Combo]]:
    """Lotes de hasta `size` combinaciones que nunca mezclan comunas.

    Así cada consulta lleva una sola comuna y las palabras clave de sus delitos con OR, que es
    como mejor responden los buscadores (Google News, redes).
    """
    batches: list[list[Combo]] = []
    for combo in combos:
        last = batches[-1] if batches else None
        if last and len(last) < size and last[0].commune_id == combo.commune_id:
            last.append(combo)
        else:
            batches.append([combo])
    return batches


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
        batches = _batches(_combos(config, searches), policy.combos_per_query)
        budget = policy.max_queries_per_run
        if len(batches) > budget:
            # Rota: cada corrida parte donde quedó la anterior, así todas se cubren
            start = rotation.get(source, 0) % len(batches)
            ordered = batches[start:] + batches[:start]
            skipped[source] = sum(len(b) for b in ordered[budget:])
            rotation[source] = (start + budget) % len(batches)
            batches = ordered[:budget]
        else:
            rotation[source] = 0
        for index, batch in enumerate(batches):
            tasks.append(
                Task(
                    kind="query",
                    source=source,
                    index=index,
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
    keywords = sorted({k for combo in combos for k in crimes[combo.crime_type_id].query_terms})
    places = sorted({communes[combo.commune_id].name for combo in combos})

    def group(terms: list[str]) -> str:
        quoted = [f'"{t}"' if " " in t else t for t in terms]
        return "(" + " OR ".join(quoted) + ")"

    return f"{group(keywords)} {group(places)}"


def _or(terms: list[str]) -> str:
    quoted = [f'"{t}"' if " " in t else t for t in dict.fromkeys(terms)]
    return quoted[0] if len(quoted) == 1 else "(" + " OR ".join(quoted) + ")"


def query_input(config: SearchConfig, task: Task) -> SourceInput:
    """SourceInput para una fuente con buscador.

    Si el lote es de una sola comuna (lo normal: los lotes no mezclan comunas) va `query` con
    las palabras clave de sus delitos unidas con OR y `commune` aparte: las fuentes agregan la
    comuna al texto. Con varias comunas, todo va en `query` con build_query.
    """
    communes = {combo.commune_id for combo in task.combos}
    if len(communes) == 1:
        crimes = {c.id: c for c in config.crime_types}
        commune = next(c for c in config.communes if c.id in communes)
        keywords = [k for combo in task.combos for k in crimes[combo.crime_type_id].query_terms]
        return SourceInput(query=_or(keywords), commune=commune.name)
    return SourceInput(query=build_query(config, task.combos))
