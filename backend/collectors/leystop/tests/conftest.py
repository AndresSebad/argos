import json
from collections.abc import Callable
from pathlib import Path

import httpx
import pytest

from leystop.client import BASE_URL, LeyStopClient

FIXTURES = Path(__file__).parent / "fixtures"

# Copia de la página que devolvió el WAF (con HTTP 200) al bloquear la IP.
CAPTCHA_HTML = (
    '<html><body><title>Validation request</title><h3 align="center">User validation required '
    'to continue..</h3><form name="input" action="/captcha_resp" method="POST"></form>'
    "<em>error code : <b>421</b></em></body></html>"
)


@pytest.fixture
def estadistica() -> dict:
    return json.loads((FIXTURES / "estadistica_nacional.json").read_text(encoding="utf-8"))


@pytest.fixture
def make_client() -> Callable[[Callable[[httpx.Request], httpx.Response]], LeyStopClient]:
    def factory(handler, **kwargs) -> LeyStopClient:
        http = httpx.AsyncClient(base_url=BASE_URL, transport=httpx.MockTransport(handler))
        kwargs.setdefault("min_interval", 0)
        kwargs.setdefault("backoff_base", 0)
        kwargs.setdefault("rate_limit_wait", 0)
        kwargs.setdefault("forbidden_wait", 0)
        return LeyStopClient(http, **kwargs)

    return factory
