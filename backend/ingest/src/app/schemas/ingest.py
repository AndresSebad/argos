from pydantic import BaseModel, Field


class RunRequest(BaseModel):
    sources: list[str] | None = None  # None = todas las de la config


class RunResponse(BaseModel):
    run_id: str


class PreviewTask(BaseModel):
    step: str
    source: str
    kind: str
    search_ids: list[str]
    combos: int
    query: str | None = None


class PreviewResponse(BaseModel):
    due_search_ids: list[str]
    tasks: list[PreviewTask]
    queries_by_source: dict[str, int] = Field(default_factory=dict)
    skipped_combos: dict[str, int] = Field(default_factory=dict)


class CommuneSummary(BaseModel):
    commune_id: str
    items: int
    severity_sum: float
    severity_max: int
    patrol_score: float
    last_occurred_at: str | None = None
