import asyncio

from app.classifiers import ClassifyInput, build_classifier
from app.classifiers.jev import DecisionModelClassifier, build_request, parse_response
from app.classifiers.rules import RulesClassifier, rule_floor
from app.pipeline.matcher import match_item
from app.pipeline.models import IngestItem, content_hash, make_item_id
from tests.conftest import NOW, make_item


def wrap(item):
    return IngestItem(
        item_id=make_item_id(item),
        run_id="r1",
        ingested_at=NOW,
        content_hash=content_hash(item),
        item=item,
    )


def test_matches_commune_and_crime_from_text(config):
    item = wrap(make_item("fiscalia", "Portonazo en Las Condes deja un herido"))
    matches = match_item(item, config, ["rm-violentos"])
    assert [(m.commune_id, m.crime_type_id) for m in matches] == [("las-condes", "robo-vehiculo")]


def test_declared_commune_and_coordinates(config):
    declared = wrap(make_item("x", "Choque múltiple", "colisión en avenida", commune="Maipu"))
    assert match_item(declared, config, ["rm-propiedad-vial"])[0].commune_id == "maipu"
    located = wrap(make_item("uoct", "Atropello", "atropello", latitude=-33.496, longitude=-70.715))
    assert match_item(located, config, ["rm-propiedad-vial"])[0].commune_id == "cerrillos"


def test_search_limits_crime_types(config):
    for search in config.searches:
        if search.id == "rm-violentos":
            search.crime_types = ["homicidio", "disparos", "robo-vehiculo", "robo-violento"]
    item = wrap(make_item("fiscalia", "Robo en casa en Cerrillos"))
    assert match_item(item, config, ["rm-violentos"]) == []
    assert match_item(item, config, ["rm-propiedad-vial"])[0].crime_type_id == "robo-domicilio"


def test_landmark_alias_and_present_tense(config):
    # Un post real: no nombra la comuna ni usa "robo". La UDD está en Las Condes.
    item = wrap(make_item("x_recientes", "Están robando en la UDD"))
    matches = match_item(item, config, ["rm-propiedad-vial"])
    assert [(m.commune_id, m.crime_type_id) for m in matches] == [("las-condes", "robo-otros")]


def test_landmark_across_communes(config):
    item = wrap(make_item("x_recientes", "Balacera en el Barrio Bellavista anoche"))
    communes = {m.commune_id for m in match_item(item, config, ["rm-propiedad-vial"])}
    assert communes == {"recoleta", "providencia"}


def test_no_commune_means_no_match(config):
    item = wrap(make_item("cmf", "Alerta de fraude financiero", "balacera"))
    assert match_item(item, config, ["rm-violentos"]) == []


def test_rules_use_base_severity_and_floor(config):
    crimes = {c.id: c for c in config.crime_types}
    plain = wrap(make_item("fiscalia", "Robo en casa en Providencia"))
    deadly = wrap(make_item("fiscalia", "Robo en casa termina con un fallecido"))
    rules = RulesClassifier(now=NOW)
    a, b = asyncio.run(
        rules.classify(
            [
                ClassifyInput(plain, [crimes["robo-domicilio"]], "Providencia"),
                ClassifyInput(deadly, [crimes["robo-domicilio"]]),
            ]
        )
    )
    assert (a.severity, a.category, a.rule_floor) == (3, "propiedad", None)
    assert a.requires_patrol == 0.8  # reciente y con comuna
    assert (b.severity, b.rule_floor) == (5, 5)
    assert rule_floor("Balacera en la noche") == 4


class FakeAi:
    def __init__(self, response=None, fail=False):
        self.response = response
        self.fail = fail
        self.calls = []

    async def run(self, model, payload):
        self.calls.append((model, payload))
        if self.fail:
            raise RuntimeError("503")
        return self.response


def test_jev_request_and_response(config):
    crimes = {c.id: c for c in config.crime_types}
    data = ClassifyInput(
        wrap(make_item("x", "Encerrona en Cerrillos")), [crimes["robo-vehiculo"]], "Cerrillos"
    )
    request = build_request(data)
    assert set(request["questions"]) == {"severity", "category", "requires_patrol"}
    assert request["questions"]["severity"]["type"] == "score"

    response = {
        "model": "jev-1.13.0",
        "answers": {
            "severity": {"score": 5, "confidence": 0.9, "probabilities": {"5": 0.9, "4": 0.1}},
            "category": {"choice": "violento", "confidence": 0.8},
            "requires_patrol": {"noul": 0.85},
        },
    }
    result = parse_response(data, response, "jev", "jev-1.13.0")
    assert (result.severity, result.category, result.requires_patrol) == (5, "violento", 0.85)
    assert result.severity_probs == {5: 0.9, 4: 0.1}

    # El modelo no puede bajar más de 1 nivel la gravedad base (4 -> mínimo 3)
    response["answers"]["severity"] = {"score": 1, "confidence": 0.6}
    assert parse_response(data, response, "jev", "v").severity == 3


def test_model_failure_falls_back_to_rules(config):
    crimes = {c.id: c for c in config.crime_types}
    data = ClassifyInput(wrap(make_item("x", "Balacera en Santiago")), [crimes["disparos"]])
    ai = FakeAi(fail=True)
    [result] = asyncio.run(DecisionModelClassifier(ai, "jev").classify([data]))
    assert ai.calls[0][0] == "typesafe/jev"
    assert result.classifier == "rules" and result.severity == 5


def test_build_classifier():
    assert build_classifier("rules", FakeAi()).name == "rules"
    assert build_classifier("jev", None).name == "rules"
    assert build_classifier("clef-flash", FakeAi()).version == "@cf/cloudflare/clef-flash"


def test_homonyms_are_not_the_commune(config):
    from app.pipeline.matcher import communes_for
    from app.pipeline.models import IngestItem

    def ids(title):
        item = IngestItem(
            item_id="x", run_id="r", ingested_at=NOW, content_hash="h", item=make_item("p", title)
        )
        return {c.id for c in communes_for(item, config.communes)}

    assert ids("Fatal atropello en San Pedro de la Paz") == set()
    assert ids("Balacera en San Pedro deja dos heridos") == {"san-pedro"}
    assert ids("Balacera en discoteca de Santiago de Chile") == set()
    # El nombre sigue contando si además aparece solo
    assert ids("Desde San Pedro de la Paz a San Pedro: robo de auto") == {"san-pedro"}


def test_foreign_places_are_not_matched(config):
    from tests.conftest import make_item

    ingest = lambda t: IngestItem(
        item_id=t, run_id="r", ingested_at=NOW, content_hash="h", item=make_item("x", t)
    )
    panama = ingest("Docente asesinada a balazos en Santiago, provincia de Veraguas")
    chile = ingest("Balacera en Santiago deja un herido en el centro")
    assert match_item(panama, config, ["rm-violentos"]) == []
    assert match_item(chile, config, ["rm-violentos"]) != []
