"""Cliente mínimo para o Supabase usando a SECRET KEY (ignora RLS).

Use só depois de checar a autorização do usuário no backend.
"""
from typing import Any

import httpx
from fastapi import HTTPException

from .config import get_settings

_client: httpx.AsyncClient | None = None


def client() -> httpx.AsyncClient:
    global _client
    if _client is None:
        s = get_settings()
        _client = httpx.AsyncClient(
            base_url=s.supabase_url,
            headers={
                "apikey": s.supabase_secret_key,
                "Authorization": f"Bearer {s.supabase_secret_key}",
            },
            timeout=15,
        )
    return _client


async def close() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None


def _raise(resp: httpx.Response) -> None:
    if resp.is_error:
        try:
            detail = resp.json()
        except ValueError:
            detail = resp.text
        raise HTTPException(status_code=502, detail={"supabase_error": detail, "status": resp.status_code})


# ---------- PostgREST ----------
async def select(table: str, params: dict[str, str]) -> list[dict[str, Any]]:
    resp = await client().get(f"/rest/v1/{table}", params=params)
    _raise(resp)
    return resp.json()


async def insert(table: str, row: dict[str, Any], upsert: bool = False) -> list[dict[str, Any]]:
    prefer = "return=representation"
    if upsert:
        prefer += ",resolution=merge-duplicates"
    resp = await client().post(f"/rest/v1/{table}", json=row, headers={"Prefer": prefer})
    _raise(resp)
    return resp.json()


async def update(table: str, filters: dict[str, str], values: dict[str, Any]) -> list[dict[str, Any]]:
    resp = await client().patch(
        f"/rest/v1/{table}", params=filters, json=values, headers={"Prefer": "return=representation"}
    )
    _raise(resp)
    return resp.json()


async def delete(table: str, filters: dict[str, str]) -> None:
    resp = await client().delete(f"/rest/v1/{table}", params=filters)
    _raise(resp)


async def count(table: str, filters: dict[str, str]) -> int:
    resp = await client().head(
        f"/rest/v1/{table}", params={**filters, "select": "*"}, headers={"Prefer": "count=exact"}
    )
    _raise(resp)
    # content-range: 0-9/42  ou  */0
    return int(resp.headers.get("content-range", "*/0").split("/")[-1])


# ---------- Auth admin ----------
async def invite_user(email: str, redirect_to: str, full_name: str | None = None) -> dict[str, Any] | None:
    """Envia convite. Retorna o usuário, ou None se o e-mail já tiver conta."""
    resp = await client().post(
        "/auth/v1/invite",
        params={"redirect_to": redirect_to},
        json={"email": email, "data": {"full_name": full_name} if full_name else {}},
    )
    if resp.status_code in (400, 422) and "already" in resp.text.lower():
        return None
    _raise(resp)
    return resp.json()


# ---------- RPC ----------
async def rpc(fn: str, params: dict[str, Any], user_token: str | None = None) -> Any:
    """Chama uma função do banco. Com user_token, roda como o usuário (RLS e auth.uid() valem)."""
    headers = {}
    if user_token:
        s = get_settings()
        headers = {"apikey": s.supabase_publishable_key, "Authorization": f"Bearer {user_token}"}
    resp = await client().post(f"/rest/v1/rpc/{fn}", json=params, headers=headers)
    if resp.is_error:
        try:
            body = resp.json()
        except ValueError:
            body = {"message": resp.text[:300]}
        code = 403 if body.get("code") == "42501" else 404 if body.get("code") == "P0002" else 422
        raise HTTPException(code, body.get("message") or "Erro no banco de dados")
    return resp.json()


async def select_as_user(table: str, params: dict[str, str], user_token: str) -> list[dict[str, Any]]:
    s = get_settings()
    resp = await client().get(f"/rest/v1/{table}", params=params,
                              headers={"apikey": s.supabase_publishable_key, "Authorization": f"Bearer {user_token}"})
    _raise(resp)
    return resp.json()
