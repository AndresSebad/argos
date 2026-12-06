from app.classifiers.base import ClassifyInput, SeverityClassifier
from app.classifiers.jev import MODELS, DecisionModelClassifier
from app.classifiers.none import NoneClassifier
from app.classifiers.rules import RulesClassifier
from app.platform.ports import AiRunner


def build_classifier(model: str, ai: AiRunner | None) -> SeverityClassifier:
    """SEVERITY_MODEL -> clasificador. "none" deja la gravedad en null; sin Workers AI, reglas."""
    if model == "none":
        return NoneClassifier()
    if model in MODELS and ai is not None:
        return DecisionModelClassifier(ai, model)
    return RulesClassifier()


__all__ = ["ClassifyInput", "SeverityClassifier", "build_classifier"]
