from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from app.clients.r2_client import R2Client, sign_headers
from app.core.config import settings

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 16
AUTH = {"Authorization": "Bearer secreto"}


@pytest.fixture
def uploads(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    for name in ("r2_endpoint", "r2_access_key_id", "r2_secret_access_key", "r2_bucket"):
        monkeypatch.setattr(settings, name, "x")
    monkeypatch.setattr(settings, "upload_token", "secreto")
    saved: list[str] = []

    async def fake_put(self: R2Client, key: str, body: bytes, content_type: str) -> None:
        saved.append(key)

    monkeypatch.setattr(R2Client, "put_object", fake_put)
    return saved


def post(client: TestClient, headers: dict, body: bytes = PNG, kind: str = "image/png"):
    return client.post("/api/files", headers=headers, files={"file": ("a.png", body, kind)})


def test_upload(client: TestClient, uploads: list[str]) -> None:
    response = post(client, AUTH)

    assert response.status_code == 201
    assert uploads == [response.json()["key"]]


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer otro"}])
def test_upload_requires_token(client: TestClient, uploads: list[str], headers: dict) -> None:
    assert post(client, headers).status_code == 401
    assert uploads == []


@pytest.mark.parametrize(
    ("body", "kind"),
    [(PNG, "text/html"), (b"<html>", "image/png"), (PNG + b"0" * 5 * 1024 * 1024, "image/png")],
)
def test_upload_rejects_invalid(
    client: TestClient, uploads: list[str], body: bytes, kind: str
) -> None:
    assert post(client, AUTH, body, kind).status_code == 422
    assert uploads == []


def test_upload_disabled(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "upload_token", "")

    assert post(client, AUTH).status_code == 503


def test_signature_headers() -> None:
    # Comprueba la forma de la firma; la validez se prueba contra R2
    headers = sign_headers(
        "GET",
        "https://examplebucket.s3.amazonaws.com/test.txt",
        b"",
        "AKIAIOSFODNN7EXAMPLE",
        "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        datetime(2013, 5, 24, tzinfo=UTC),
        region="us-east-1",
    )

    assert "SignedHeaders=host;x-amz-content-sha256;x-amz-date" in headers["Authorization"]
