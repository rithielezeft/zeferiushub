"""Configuração que muda por ambiente sem reiniciar o backend.

Ordem de preferência: variável do .env → valor salvo pelo admin da plataforma dentro do site (banco).
Assim o mesmo backend roda em qualquer domínio: os endereços do site e as chaves de serviços externos
são cadastrados em Admin → Ambiente, e só o .env precisa das credenciais do Supabase.
"""
import os
import time
from contextvars import ContextVar
from typing import Any

from fastapi import Request
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import Response

from . import supabase_admin as sb
from .config import get_settings

_TTL = 60.0
_cache: dict[str, tuple[float, Any]] = {}

ENV_NAMES = {"cosmos_token": "COSMOS_TOKEN", "anthropic_api_key": "ANTHROPIC_API_KEY", "anthropic_model": "ANTHROPIC_MODEL"}


async def _cached(key: str, loader):
    hit = _cache.get(key)
    if hit and time.monotonic() - hit[0] < _TTL:
        return hit[1]
    try:
        value = await loader()
    except Exception:  # noqa: BLE001 — banco fora do ar: usa o último valor conhecido
        return hit[1] if hit else None
    _cache[key] = (time.monotonic(), value)
    return value


def clear_cache() -> None:
    _cache.clear()


async def secret(name: str) -> str:
    """Chave de serviço externo: .env primeiro, depois a salva no site."""
    env = os.getenv(ENV_NAMES.get(name, name.upper()), "").strip()
    if env:
        return env

    async def load():
        rows = await sb.select("platform_secrets", {"select": "name,value"})
        return {r["name"]: r["value"] for r in rows}

    values = await _cached("secrets", load) or {}
    return (values.get(name) or "").strip()


async def platform_env() -> dict[str, Any]:
    async def load():
        rows = await sb.select("platform_settings", {"select": "brand_name,public_url,api_url,app_urls", "id": "eq.true"})
        return rows[0] if rows else {}
    return await _cached("platform", load) or {}


async def allowed_origins() -> set[str]:
    s = get_settings()
    env = await platform_env()
    out = {o.rstrip("/").lower() for o in s.cors_origins}
    out.update(o.rstrip("/").lower() for o in (env.get("app_urls") or []))
    if env.get("public_url"):
        out.add(env["public_url"].rstrip("/").lower())
    return out


async def frontend_base(request: Request | None = None) -> str:
    """Endereço do site para montar links (pagamento, convite). Usa o domínio de quem chamou, se for um domínio liberado."""
    if request is not None:
        origin = (request.headers.get("origin") or "").rstrip("/").lower()
        if origin and origin in await allowed_origins():
            return origin
    env = await platform_env()
    return (env.get("public_url") or get_settings().frontend_url).rstrip("/")


def api_base(request: Request | None = None) -> str:
    """Endereço público deste backend (webhooks). Sem API_PUBLIC_URL, deduz do próprio pedido (respeitando o proxy)."""
    configured = get_settings().api_public_url
    if configured or request is None:
        return configured
    proto = request.headers.get("x-forwarded-proto", request.url.scheme).split(",")[0].strip()
    host = request.headers.get("x-forwarded-host", request.headers.get("host", request.url.netloc)).split(",")[0].strip()
    return f"{proto}://{host}".rstrip("/")


# pedido atual + domínios liberados, para as funções síncronas abaixo
_ctx: ContextVar[tuple[Request, set[str], dict[str, Any]] | None] = ContextVar("zh_ctx", default=None)


def site_url() -> str:
    """Endereço do site para links (pagamento, convite, retorno). Usa o domínio de quem chamou, se liberado."""
    ctx = _ctx.get()
    if ctx:
        req, origins, env = ctx
        origin = (req.headers.get("origin") or "").rstrip("/").lower()
        if origin in origins:
            return origin
        if env.get("public_url"):
            return env["public_url"].rstrip("/")
    return get_settings().frontend_url


def public_api_url() -> str:
    """Endereço público do backend: .env, depois o cadastrado no site, depois o do próprio pedido."""
    configured = get_settings().api_public_url
    if configured:
        return configured
    ctx = _ctx.get()
    if ctx and ctx[2].get("api_url"):
        return ctx[2]["api_url"].rstrip("/")
    return api_base(ctx[0] if ctx else None)


class DynamicCORS(BaseHTTPMiddleware):
    """CORS com a lista de domínios do .env + os cadastrados no site (sem reiniciar)."""

    async def dispatch(self, request: Request, call_next):
        origins = await allowed_origins()
        _ctx.set((request, origins, await platform_env()))
        origin = request.headers.get("origin")
        # a API pública /v1 é chamada por servidores de terceiros; webhooks não precisam de CORS
        public = request.url.path.startswith("/v1/")
        ok = bool(origin) and (public or origin.rstrip("/").lower() in origins)
        if request.method == "OPTIONS" and origin and request.headers.get("access-control-request-method"):
            if not ok:
                return Response(status_code=403)
            return Response(status_code=204, headers={
                "Access-Control-Allow-Origin": origin, "Vary": "Origin",
                "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
                "Access-Control-Allow-Headers": request.headers.get("access-control-request-headers", "*"),
                "Access-Control-Allow-Credentials": "false" if public else "true", "Access-Control-Max-Age": "600"})
        response = await call_next(request)
        if ok:
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Vary"] = "Origin"
            if not public:
                response.headers["Access-Control-Allow-Credentials"] = "true"
        return response
