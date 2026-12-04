"""Emissão de NFS-e pela Notaas, com a conta (chave de API) de cada empresa.

Docs: https://docs.notaas.com.br  ·  Endpoint: POST https://platform.notaas.com.br/api/v1/emitir
Auth: header X-API-Key (chave por projeto/ambiente). Idempotência: header Idempotency-Key.
Antes de ir para produção, valide o payload com dryRun (botão "Testar" na tela de integrações)
e confira os campos no OpenAPI da Notaas (https://docs.notaas.com.br/openapi).
"""
import hashlib
import hmac
import json
import re
from typing import Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, status

from . import supabase_admin as sb
from .auth import CurrentUser, get_current_user
from .permissions import get_role

NOTAAS_URL = "https://platform.notaas.com.br/api/v1/emitir"
router = APIRouter()


def _digits(s: str | None) -> str:
    return re.sub(r"\D", "", s or "")


async def _integration(tenant_id: str) -> dict[str, Any]:
    rows = await sb.select(
        "tenant_integrations",
        {"select": "api_key,environment,enabled,settings", "tenant_id": f"eq.{tenant_id}", "provider": "eq.notaas"},
    )
    if not rows or not rows[0]["api_key"]:
        raise HTTPException(409, "Conecte sua conta Notaas em Empresa → Integrações.")
    if not rows[0]["enabled"]:
        raise HTTPException(409, "A integração com a Notaas está desativada.")
    return rows[0]


async def _check_access(tenant_id: str, user: CurrentUser) -> None:
    role = await get_role(tenant_id, user.id)
    if role is None:
        raise HTTPException(403, "Sem acesso a esta empresa")
    tenant = await sb.select("tenants", {"select": "plan,status", "id": f"eq.{tenant_id}"})
    if not tenant or tenant[0]["plan"] == "gratis" or tenant[0]["status"] in ("suspended", "cancelled"):
        raise HTTPException(403, "Emissão de nota fiscal requer um plano ativo.")
    if role == "member":
        m = await sb.select("memberships", {"select": "permissions", "tenant_id": f"eq.{tenant_id}", "user_id": f"eq.{user.id}"})
        if (m[0]["permissions"] or {}).get("orders", "edit") != "edit":
            raise HTTPException(403, "Sem permissão para emitir notas.")


def _build_payload(order: dict, client: dict, settings: dict, total: float, dry_run: bool) -> dict:
    doc = _digits(client.get("document"))
    tomador: dict[str, Any] = {"nome": client["name"]}
    if len(doc) == 14:
        tomador["cnpj"] = doc
    elif len(doc) == 11:
        tomador["cpf"] = doc
    if client.get("email"):
        tomador["email"] = client["email"]
    endereco = {
        "logradouro": client.get("street"), "numero": client.get("street_number"), "complemento": client.get("complement"),
        "bairro": client.get("district"), "cidade": client.get("city"), "uf": client.get("state"), "cep": _digits(client.get("zip_code")),
    }
    endereco = {k: v for k, v in endereco.items() if v}
    if endereco:
        tomador["endereco"] = endereco

    descricao = " — ".join(x for x in [order.get("order_type"), order.get("title")] if x)
    if order.get("closing_notes"):
        descricao += f". {order['closing_notes']}"

    payload: dict[str, Any] = {
        "referencia": f"os-{order['id']}",
        "tomador": tomador,
        "servico": {"codigo": settings.get("service_code") or "", "descricao": descricao[:2000]},
        "valores": {"total": round(total, 2), "aliquotaIss": float(settings.get("iss_rate") or 0)},
    }
    if dry_run:
        payload["dryRun"] = True
    return payload


def _order_total(order: dict) -> float:
    service = float(order.get("amount") or 0)
    charged = sum(float(c.get("qty") or 0) * float(c.get("price") or 0) for c in (order.get("costs") or []))
    return service + charged


def _pick(d: Any, *paths: str) -> Any:
    for p in paths:
        cur = d
        for part in p.split("."):
            cur = cur.get(part) if isinstance(cur, dict) else None
        if cur not in (None, ""):
            return cur
    return None


@router.post("/api/tenants/{tenant_id}/orders/{order_id}/nfse")
async def emit_nfse(tenant_id: str, order_id: str, dry_run: bool = False, user: CurrentUser = Depends(get_current_user)):
    await _check_access(tenant_id, user)
    integ = await _integration(tenant_id)
    orders = await sb.select("service_orders", {"select": "*", "id": f"eq.{order_id}", "tenant_id": f"eq.{tenant_id}"})
    if not orders:
        raise HTTPException(404, "Ordem de serviço não encontrada")
    order = orders[0]
    if order["status"] != "done" and not dry_run:
        raise HTTPException(409, "Feche a ordem de serviço antes de emitir a nota.")
    total = _order_total(order)
    if total <= 0:
        raise HTTPException(409, "Informe o valor ao fechar a OS antes de emitir a nota.")
    client = (await sb.select("clients", {"select": "*", "id": f"eq.{order['client_id']}"}))[0]
    if not (integ["settings"] or {}).get("service_code"):
        raise HTTPException(409, "Informe o código de serviço (item da lista LC 116) em Empresa → Integrações.")

    payload = _build_payload(order, client, integ["settings"] or {}, total, dry_run)
    headers = {"X-API-Key": integ["api_key"], "Content-Type": "application/json", "Idempotency-Key": f"os-{order_id}"[:255]}
    if dry_run:
        headers.pop("Idempotency-Key")
    try:
        async with httpx.AsyncClient(timeout=30) as http:
            resp = await http.post(NOTAAS_URL, json=payload, headers=headers)
    except httpx.HTTPError:
        raise HTTPException(502, "Não foi possível falar com a Notaas. Tente novamente.")

    try:
        body = resp.json()
    except ValueError:
        body = {"raw": resp.text[:500]}

    if dry_run:
        if resp.is_success:
            return {"ok": True, "message": "Dados validados pela Notaas. Pronto para emitir.", "payload": payload}
        raise HTTPException(422, _pick(body, "message", "error.message", "error", "detail") or f"Notaas recusou os dados (HTTP {resp.status_code}).")

    ok = resp.is_success
    row = {
        "tenant_id": tenant_id, "order_id": order_id, "provider": "notaas", "environment": integ["environment"],
        "status": ("issued" if str(_pick(body, "status") or "").lower() in ("autorizada", "issued", "emitida", "authorized") else "processing") if ok else "error",
        "number": _pick(body, "numero", "data.numero"),
        "provider_id": _pick(body, "id", "data.id"),
        "pdf_url": _pick(body, "links.pdf", "data.links.pdf"),
        "xml_url": _pick(body, "links.xml", "data.links.xml"),
        "amount": round(total, 2),
        "error": None if ok else (_pick(body, "message", "error.message", "error", "detail") or f"HTTP {resp.status_code}"),
        "created_by": user.id,
    }
    if row["number"] is not None:
        row["number"] = str(row["number"])
    if row["provider_id"] is not None:
        row["provider_id"] = str(row["provider_id"])
    saved = await sb.insert("invoices", row)
    if not ok:
        raise HTTPException(422, f"A Notaas recusou a emissão: {row['error']}")
    return saved[0]


@router.post("/api/webhooks/notaas/{tenant_id}", status_code=status.HTTP_204_NO_CONTENT)
async def notaas_webhook(tenant_id: str, request: Request):
    raw = await request.body()
    rows = await sb.select("tenant_integrations", {"select": "settings,webhook_secret", "tenant_id": f"eq.{tenant_id}", "provider": "eq.notaas"})
    secret = (rows[0].get("webhook_secret") or (rows[0]["settings"] or {}).get("webhook_secret") if rows else None) or ""
    sig = (request.headers.get("x-notaas-signature") or "").removeprefix("sha256=")
    expected = hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
    if not secret or not hmac.compare_digest(sig, expected):
        raise HTTPException(401, "Assinatura inválida")
    try:
        event = json.loads(raw)
    except ValueError:
        raise HTTPException(400, "JSON inválido")

    ref = str(_pick(event, "referencia", "data.referencia") or "")
    provider_id = _pick(event, "id", "data.id")
    kind = str(_pick(event, "event", "type", "evento") or "").lower()
    values: dict[str, Any] = {
        "number": _pick(event, "numero", "data.numero"),
        "pdf_url": _pick(event, "links.pdf", "data.links.pdf"),
        "xml_url": _pick(event, "links.xml", "data.links.xml"),
    }
    values = {k: (str(v) if k == "number" else v) for k, v in values.items() if v is not None}
    if "cancel" in kind:
        values["status"] = "cancelled"
    elif "issued" in kind or "authorized" in kind or "autoriz" in kind:
        values["status"] = "issued"
    elif "error" in kind or "rejeit" in kind:
        values["status"] = "error"
        values["error"] = str(_pick(event, "message", "data.message", "motivo") or "Rejeitada")

    filters = {"tenant_id": f"eq.{tenant_id}"}
    if provider_id:
        filters["provider_id"] = f"eq.{provider_id}"
    elif ref.startswith("os-"):
        filters["order_id"] = f"eq.{ref[3:]}"
    else:
        return
    if values:
        from datetime import datetime, timezone
        await sb.update("invoices", filters, {**values, "updated_at": datetime.now(timezone.utc).isoformat()})
