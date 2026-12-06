from datetime import UTC, datetime

from app.core.domain_errors import NotFoundError, ValidationDomainError
from app.pipeline.config_schema import SearchConfig
from app.pipeline.planner import PlanState, build_plan, query_input
from app.repositories.r2_store import IngestStore
from app.schemas.ingest import PreviewResponse, PreviewTask
from app.services.sources import known_source_names, source_names


async def get_config(store: IngestStore) -> SearchConfig:
    config = await store.get_config()
    if config is None:
        raise NotFoundError("Todavía no hay config de búsqueda")
    return config


def validate_sources(config: SearchConfig) -> None:
    try:
        config.check_sources(known_source_names())
    except ValueError as exc:
        raise ValidationDomainError(str(exc)) from exc


async def put_config(store: IngestStore, config: SearchConfig) -> SearchConfig:
    validate_sources(config)
    return await store.put_config(config)


def preview(config: SearchConfig) -> PreviewResponse:
    """Qué haría una corrida manual con esta config, sin llamar a ninguna fuente."""
    validate_sources(config)
    plan = build_plan(config, PlanState(), source_names(), datetime.now(UTC), force=True)
    queries: dict[str, int] = {}
    tasks = []
    for task in plan.tasks:
        if task.kind == "query":
            queries[task.source] = queries.get(task.source, 0) + 1
        tasks.append(
            PreviewTask(
                step=task.step_name,
                source=task.source,
                kind=task.kind,
                search_ids=task.search_ids,
                combos=len(task.combos),
                query=_describe(query_input(config, task)) if task.combos else None,
            )
        )
    return PreviewResponse(
        due_search_ids=plan.due_search_ids,
        tasks=tasks,
        queries_by_source=queries,
        skipped_combos=plan.skipped_combos,
    )


def _describe(data) -> str:
    return " ".join(part for part in (data.query, data.commune) if part)
