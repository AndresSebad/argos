import httpx
from fastapi import Request

from app.clients.r2_client import R2Client
from app.core.config import Settings, settings


def get_settings() -> Settings:
    return settings


def get_http_client(request: Request) -> httpx.AsyncClient:
    return request.app.state.http_client


def get_r2_client(request: Request) -> R2Client:
    return R2Client(get_http_client(request), get_settings())
