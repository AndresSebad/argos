"""Sin clasificador: la gravedad queda vacía (null) hasta integrar Jev."""

from app.classifiers.base import ClassifyInput
from app.pipeline.models import SeverityResult


class NoneClassifier:
    name = "none"
    version = "0"

    async def classify(self, inputs: list[ClassifyInput]) -> list[SeverityResult]:
        return [
            SeverityResult(
                item_id=data.item.item_id,
                severity=None,
                category=data.crime_types[0].category if data.crime_types else "otro",
                requires_patrol=None,
                confidence=None,
                classifier=self.name,
                classifier_version=self.version,
            )
            for data in inputs
        ]
