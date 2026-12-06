from fastapi.testclient import TestClient

URL = "/api/autoseguro/verifications"


def test_records_manual_result(client: TestClient) -> None:
    response = client.post(
        URL,
        json={
            "plate": "bbcl-23",
            "result": "con_encargo",
            "checked_at": "2026-12-05T20:30:00-03:00",
            "note": "Encargo vigente según Autoseguro",
            "evidence_key": "uploads/" + "a" * 32 + ".png",
        },
    )

    assert response.status_code == 201
    body = response.json()
    assert body["source"] == "autoseguro"
    assert body["category"] == "con_encargo"
    assert body["plates"] == ["BBCL23"]
    assert body["content"] == "Encargo vigente según Autoseguro"
    assert body["published_at"].startswith("2026-12-05T20:30:00")
    assert body["media_urls"] == ["uploads/" + "a" * 32 + ".png"]


def test_checked_at_defaults_to_now(client: TestClient) -> None:
    response = client.post(URL, json={"plate": "AB1234", "result": "sin_encargo"})

    assert response.status_code == 201
    assert response.json()["published_at"] == response.json()["retrieved_at"]


def test_rejects_invalid_input(client: TestClient) -> None:
    cases = [
        {"plate": "123", "result": "sin_encargo"},
        {"plate": "BBCL23", "result": "quizas"},
        {"plate": "BBCL23", "result": "sin_encargo", "checked_at": "2999-01-01T00:00:00Z"},
        {"plate": "BBCL23", "result": "sin_encargo", "checked_at": "2026-12-05T20:30:00"},
        {"plate": "BBCL23", "result": "sin_encargo", "evidence_key": "https://x.cl/a.png"},
    ]
    for case in cases:
        assert client.post(URL, json=case).status_code == 422, case
