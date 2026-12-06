"""Arma una corrida del job sobre una plataforma (Cloudflare o local)."""

from typing import Any

from app.classifiers import build_classifier
from app.core.config import settings
from app.pipeline.extractor import LlmExtractor
from app.pipeline.geo import Geocoder
from app.pipeline.workflow import IngestRun
from app.platform.ports import Platform, StepRunner
from app.repositories.r2_store import IngestStore


async def run_ingest(
    platform: Platform, step: StepRunner, params: dict[str, Any], run_id: str
) -> dict[str, Any]:
    return await IngestRun(
        step,
        IngestStore(platform.store),
        platform.sink,
        build_classifier(settings.severity_model, platform.ai),
        run_id=run_id,
        params=params,
        hechos=platform.hechos,
        extractor_factory=LlmExtractor if settings.llm_enabled else None,
        geocoder_factory=(
            (lambda client: Geocoder(client, settings.geocoder_url, settings.geocoder_key))
            if settings.geocoder_url
            else None
        ),
    ).run()
