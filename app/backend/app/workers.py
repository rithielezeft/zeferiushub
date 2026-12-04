"""Tarefas em segundo plano do backend.

- WhatsApp: lê whatsapp_outbox e envia pela Cloud API da Meta com o token da própria empresa.
- Webhooks: lê webhook_deliveries e entrega nas URLs cadastradas, assinando com HMAC-SHA256.

Os tokens e segredos só são lidos aqui (secret key do Supabase), nunca vão para o navegador.
"""
import asyncio
import hashlib
import hmac
import ipaddress
import socket
import json
import logging
import time
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlparse

import httpx
import base64
import re

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field

from . import supabase_admin as sb
from .auth import CurrentUser, get_current_user

log = logging.getLogger("zeferius.workers")
GRAPH = "https://graph.facebook.com/v23.0"
router = APIRouter(tags=["webhooks"])

_http: httpx.AsyncClient | None = None


def http() -> httpx.AsyncClient:
    global _http
    if _http is None:
        _http = httpx.AsyncClient(timeout=15, follow_redirects=False)
    return _http


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# ------------------------------------------------------------------ WhatsApp
def wa_body(row: dict[str, Any], language: str) -> dict[str, Any]:
    if row.get("template"):
        params = [{"type": "text", "text": str(p)[:1000]} for p in (row.get("params") or [])]
        tpl: dict[str, Any] = {"name": row["template"], "language": {"code": language or "pt_BR"}}
        if params and row["template"] != "hello_world":
            tpl["components"] = [{"type": "body", "parameters": params}]
        return {"messaging_product": "whatsapp", "to": row["to_phone"], "type": "template", "template": tpl}
    return {"messaging_product": "whatsapp", "to": row["to_phone"], "type": "text",
            "text": {"preview_url": True, "body": row.get("text_body") or ""}}


async def _wa_batch() -> int:
    rows = await sb.select("whatsapp_outbox", {"select": "*", "status": "eq.queued", "order": "created_at.asc", "limit": "25"})
    sent = 0
    creds: dict[str, dict | None] = {}
    for row in rows:
        claimed = await sb.update("whatsapp_outbox", {"id": f"eq.{row['id']}", "status": "eq.queued"},
                                  {"status": "sending", "attempts": row["attempts"] + 1})
        if not claimed:
            continue
        tid = row["tenant_id"]
        if tid not in creds:
            r = await sb.select("tenant_integrations", {"select": "api_key,settings,enabled",
                                                        "tenant_id": f"eq.{tid}", "provider": "eq.whatsapp"})
            creds[tid] = r[0] if r and r[0]["enabled"] and r[0]["api_key"] else None
        c = creds[tid]
        if not c:
            await sb.update("whatsapp_outbox", {"id": f"eq.{row['id']}"}, {"status": "skipped", "error": "WhatsApp desconectado"})
            continue
        st = c.get("settings") or {}
        try:
            resp = await http().post(f"{GRAPH}/{st.get('phone_number_id')}/messages",
                                     headers={"Authorization": f"Bearer {c['api_key']}"}, json=wa_body(row, st.get("language")))
            data = resp.json() if resp.content else {}
        except (httpx.HTTPError, ValueError) as exc:
            retry = row["attempts"] + 1 < 3
            await sb.update("whatsapp_outbox", {"id": f"eq.{row['id']}"},
                            {"status": "queued" if retry else "failed", "error": f"Falha de rede: {exc.__class__.__name__}"})
            continue
        if resp.is_success:
            mid = ((data.get("messages") or [{}])[0]).get("id")
            await sb.update("whatsapp_outbox", {"id": f"eq.{row['id']}"}, {"status": "sent", "provider_id": mid, "sent_at": _now(), "error": None})
            if row.get("ref_table") == "chat_messages" and row.get("ref_id"):
                await sb.update("chat_messages", {"id": f"eq.{row['ref_id']}"}, {"status": "sent", "provider_id": mid, "error": None})
            sent += 1
        else:
            err = (data.get("error") or {})
            msg = f"{err.get('code', resp.status_code)}: {err.get('message', resp.text[:200])}"
            # 131047 = fora da janela de 24h (precisa de modelo aprovado); não adianta tentar de novo
            retry = resp.status_code >= 500 and row["attempts"] + 1 < 3
            await sb.update("whatsapp_outbox", {"id": f"eq.{row['id']}"}, {"status": "queued" if retry else "failed", "error": msg[:500]})
            if not retry and row.get("ref_table") == "chat_messages" and row.get("ref_id"):
                # 131047: fora da janela de 24h — a Meta só aceita modelo aprovado
                hint = " (passaram 24h da última mensagem do cliente: envie um modelo aprovado)" if "131047" in msg else ""
                await sb.update("chat_messages", {"id": f"eq.{row['ref_id']}"}, {"status": "failed", "error": (msg + hint)[:500]})
    return sent


@router.get("/api/webhooks/whatsapp/{tenant_id}")
async def wa_verify(tenant_id: str, hub_mode: str = Query("", alias="hub.mode"),
                    hub_verify_token: str = Query("", alias="hub.verify_token"),
                    hub_challenge: str = Query("", alias="hub.challenge")):
    """Verificação do webhook no painel da Meta (cole a URL e o token de verificação que aparecem em Integrações)."""
    r = await sb.select("tenant_integrations", {"select": "webhook_secret", "tenant_id": f"eq.{tenant_id}", "provider": "eq.whatsapp"})
    if hub_mode == "subscribe" and r and r[0]["webhook_secret"] and hmac.compare_digest(hub_verify_token, r[0]["webhook_secret"]):
        return Response(hub_challenge, media_type="text/plain")
    raise HTTPException(403, "Token de verificação inválido")


@router.post("/api/webhooks/whatsapp/{tenant_id}")
async def wa_status(tenant_id: str, request: Request):
    """Recebe da Meta as mensagens dos clientes (vão para o chat) e o status das enviadas (entregue, lida, falhou)."""
    raw = await request.body()
    r = await sb.select("tenant_integrations", {"select": "app_secret", "tenant_id": f"eq.{tenant_id}", "provider": "eq.whatsapp"})
    secret = r[0]["app_secret"] if r else None
    if secret:
        sig = request.headers.get("x-hub-signature-256", "")
        good = "sha256=" + hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, good):
            raise HTTPException(401, "Assinatura inválida")
    try:
        payload = json.loads(raw or b"{}")
    except ValueError:
        raise HTTPException(400, "JSON inválido")
    order = {"sent": 1, "delivered": 2, "read": 3, "failed": 4}
    for entry in payload.get("entry", []):
        for ch in entry.get("changes", []):
            value = ch.get("value") or {}
            names = {c.get("wa_id"): (c.get("profile") or {}).get("name") for c in value.get("contacts", [])}
            # mensagens recebidas entram na central de atendimento
            for m in value.get("messages", []):
                kind = m.get("type")
                body, media = "", None
                if kind == "text":
                    body = (m.get("text") or {}).get("body", "")
                elif kind in ("image", "video", "audio", "document", "sticker"):
                    part = m.get(kind) or {}
                    body = part.get("caption") or {"image": "[imagem]", "video": "[vídeo]", "audio": "[áudio]", "document": "[documento]", "sticker": "[figurinha]"}[kind]
                    media = {"type": kind, "id": part.get("id"), "mime": part.get("mime_type"), "filename": part.get("filename")}
                elif kind == "location":
                    loc = m.get("location") or {}
                    body = f"[localização] https://maps.google.com/?q={loc.get('latitude')},{loc.get('longitude')}"
                elif kind in ("button", "interactive"):
                    body = (m.get("button") or {}).get("text") or str(((m.get("interactive") or {}).get("button_reply") or {}).get("title", "[resposta]"))
                else:
                    body = f"[{kind}]"
                try:
                    await sb.rpc("chat_ingest", {"p_tenant": tenant_id, "p_phone": m.get("from"), "p_name": names.get(m.get("from")),
                                                 "p_body": body[:4096], "p_provider_id": m.get("id"), "p_media": media})
                except Exception:  # noqa: BLE001 — uma mensagem com problema não derruba as outras
                    log.exception("Falha ao registrar mensagem recebida")
            for s in value.get("statuses", []):
                st, mid = s.get("status"), s.get("id")
                if st not in order or not mid:
                    continue
                values: dict[str, Any] = {"status": st}
                if st == "failed":
                    e = (s.get("errors") or [{}])[0]
                    values["error"] = f"{e.get('code')}: {e.get('title') or e.get('message')}"[:500]
                await sb.update("whatsapp_outbox", {"tenant_id": f"eq.{tenant_id}", "provider_id": f"eq.{mid}"}, values)
                await sb.update("chat_messages", {"tenant_id": f"eq.{tenant_id}", "provider_id": f"eq.{mid}"}, values)
    return {"ok": True}


@router.get("/api/chat/media/{message_id}")
async def chat_media(message_id: str, user: CurrentUser = Depends(get_current_user)):
    """Baixa da Meta a foto/áudio/documento de uma mensagem recebida (só para quem enxerga o atendimento)."""
    rows = await sb.select_as_user("chat_messages", {"select": "tenant_id,media", "id": f"eq.{message_id}"}, user.token)
    if not rows or not (rows[0].get("media") or {}).get("id"):
        raise HTTPException(404, "Arquivo não encontrado")
    tenant_id, media = rows[0]["tenant_id"], rows[0]["media"]
    cred = await sb.select("tenant_integrations", {"select": "api_key", "tenant_id": f"eq.{tenant_id}", "provider": "eq.whatsapp"})
    if not cred or not cred[0].get("api_key"):
        raise HTTPException(409, "WhatsApp desconectado")
    auth = {"Authorization": f"Bearer {cred[0]['api_key']}"}
    try:
        meta = await http().get(f"{GRAPH}/{media['id']}", headers=auth)
        url = meta.json().get("url") if meta.is_success else None
        if not url or not urlparse(url).hostname or not urlparse(url).hostname.endswith((".fbsbx.com", ".facebook.com", ".whatsapp.net")):
            raise HTTPException(502, "A Meta não devolveu o arquivo (ele expira depois de alguns dias)")
        file = await http().get(url, headers=auth)
    except httpx.HTTPError:
        raise HTTPException(502, "Falha ao baixar o arquivo da Meta")
    if not file.is_success:
        raise HTTPException(502, "A Meta não devolveu o arquivo")
    mime = media.get("mime") or file.headers.get("content-type", "application/octet-stream")
    name = (media.get("filename") or f"arquivo-{message_id[:8]}").replace('"', "")
    return Response(file.content, media_type=mime, headers={"Cache-Control": "private, max-age=3600", "Content-Disposition": f'inline; filename="{name}"'})


class ReceiptPdfIn(BaseModel):
    pdf_base64: str = Field(max_length=6_000_000)
    filename: str = Field(default="Recibo.pdf", max_length=120)
    caption: str | None = Field(default=None, max_length=900)


def _wa_phone(raw: str | None) -> str | None:
    d = re.sub(r"\D", "", raw or "")
    if len(d) in (10, 11):
        d = "55" + d
    return d if 12 <= len(d) <= 15 else None


@router.post("/api/orders/{order_id}/receipt/whatsapp")
async def send_receipt_pdf(order_id: str, body: ReceiptPdfIn, user: CurrentUser = Depends(get_current_user)):
    """Envia o PDF do recibo, do jeito que foi gerado, como documento no WhatsApp do cliente (número da própria empresa)."""
    rows = await sb.select_as_user("service_orders", {"select": "id,tenant_id,client_id,number", "id": f"eq.{order_id}"}, user.token)
    if not rows:
        raise HTTPException(404, "OS não encontrada")
    o = rows[0]
    if not await sb.rpc("can_edit", {"p_tenant": o["tenant_id"], "p_module": "orders"}, user.token):
        raise HTTPException(403, "Sem permissão nas ordens de serviço")
    try:
        pdf = base64.b64decode(body.pdf_base64, validate=True)
    except ValueError:
        raise HTTPException(422, "PDF inválido")
    if not pdf.startswith(b"%PDF") or len(pdf) > 4_000_000:
        raise HTTPException(422, "PDF inválido ou grande demais")
    cl = await sb.select("clients", {"select": "phone,phone2", "tenant_id": f"eq.{o['tenant_id']}", "id": f"eq.{o['client_id']}"})
    to = _wa_phone((cl[0].get("phone") or cl[0].get("phone2")) if cl else None)
    if not to:
        raise HTTPException(422, "O cliente não tem telefone de WhatsApp cadastrado")
    cred = await sb.select("tenant_integrations", {"select": "api_key,settings,enabled", "tenant_id": f"eq.{o['tenant_id']}", "provider": "eq.whatsapp"})
    if not cred or not cred[0].get("enabled") or not cred[0].get("api_key"):
        raise HTTPException(409, "Conecte o WhatsApp em Empresa → Integrações")
    st = cred[0].get("settings") or {}
    phone_id = st.get("phone_number_id")
    if not phone_id:
        raise HTTPException(409, "Falta o ID do número do WhatsApp em Integrações")
    auth = {"Authorization": f"Bearer {cred[0]['api_key']}"}
    name = re.sub(r"[^\w .()-]", "", body.filename)[:100] or "Recibo.pdf"
    try:
        up = await http().post(f"{GRAPH}/{phone_id}/media", headers=auth,
                               data={"messaging_product": "whatsapp", "type": "application/pdf"},
                               files={"file": (name, pdf, "application/pdf")})
        try:
            up_body = up.json()
        except ValueError:
            up_body = {}
        media_id = up_body.get("id") if up.is_success else None
        if not media_id:
            raise HTTPException(502, f"A Meta recusou o arquivo: {(up_body.get('error') or {}).get('message', up.text[:200])}")
        doc: dict[str, Any] = {"id": media_id, "filename": name}
        if body.caption:
            doc["caption"] = body.caption
        msg = await http().post(f"{GRAPH}/{phone_id}/messages", headers=auth,
                                json={"messaging_product": "whatsapp", "to": to, "type": "document", "document": doc})
    except httpx.HTTPError:
        raise HTTPException(502, "Falha ao falar com o WhatsApp")
    if not msg.is_success:
        err = (msg.json().get("error") or {}) if msg.headers.get("content-type", "").startswith("application/json") else {}
        if err.get("code") == 131047:
            raise HTTPException(409, "Passaram 24h desde a última mensagem do cliente: a Meta só aceita modelo aprovado. Use “Compartilhar PDF”.")
        raise HTTPException(502, f"O WhatsApp não aceitou o envio: {err.get('message', msg.text[:200])}")
    await sb.update("service_orders", {"id": f"eq.{order_id}"}, {"receipt_sent_at": _now()})
    return {"sent": True, "to": to[-4:]}


# ------------------------------------------------------------------ webhooks
async def _public_host(url: str) -> bool:
    """Evita que um webhook aponte para a rede interna do servidor (SSRF)."""
    host = urlparse(url).hostname or ""
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except OSError:
        return False
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            return False
    return bool(infos)


def sign(secret: str, ts: str, body: bytes) -> str:
    return hmac.new(secret.encode(), ts.encode() + b"." + body, hashlib.sha256).hexdigest()


async def _webhook_batch() -> int:
    rows = await sb.select("webhook_deliveries", {"select": "*,endpoint:webhook_endpoints(url,secret,enabled,failures)",
                                                  "status": "eq.queued", "next_at": f"lte.{_now()}", "order": "next_at.asc", "limit": "25"})
    done = 0
    for row in rows:
        ep = row.get("endpoint")
        claimed = await sb.update("webhook_deliveries", {"id": f"eq.{row['id']}", "status": "eq.queued"}, {"status": "sending"})
        if not claimed:
            continue
        if not ep or not ep["enabled"]:
            await sb.update("webhook_deliveries", {"id": f"eq.{row['id']}"}, {"status": "failed", "error": "Webhook desativado"})
            continue
        body = json.dumps({"id": row["id"], **row["payload"]}, ensure_ascii=False, default=str).encode()
        ts = str(int(time.time()))
        headers = {"Content-Type": "application/json", "User-Agent": "ZeferiusHub-Webhooks/1",
                   "X-Zeferius-Event": row["event"], "X-Zeferius-Delivery": str(row["id"]),
                   "X-Zeferius-Timestamp": ts, "X-Zeferius-Signature": "sha256=" + sign(ep["secret"], ts, body)}
        attempts = row["attempts"] + 1
        if not await _public_host(ep["url"]):
            await sb.update("webhook_deliveries", {"id": f"eq.{row['id']}"}, {"status": "failed", "attempts": attempts, "error": "Endereço não é público"})
            continue
        try:
            resp = await http().post(ep["url"], content=body, headers=headers)
            code, ok, err = resp.status_code, resp.is_success, None if resp.is_success else resp.text[:300]
        except httpx.HTTPError as exc:
            code, ok, err = None, False, exc.__class__.__name__
        if ok:
            await sb.update("webhook_deliveries", {"id": f"eq.{row['id']}"}, {"status": "sent", "attempts": attempts, "response": code, "error": None})
            await sb.update("webhook_endpoints", {"id": f"eq.{row['endpoint_id']}"}, {"failures": 0, "last_status": code, "last_at": _now()})
            done += 1
        else:
            # novas tentativas: 1 min, 5 min, 30 min, 2 h, 12 h
            delays = [1, 5, 30, 120, 720]
            final = attempts > len(delays)
            nxt = None if final else (datetime.now(timezone.utc) + timedelta(minutes=delays[attempts - 1])).isoformat()
            await sb.update("webhook_deliveries", {"id": f"eq.{row['id']}"},
                            {"status": "failed" if final else "queued", "attempts": attempts, "response": code, "error": err,
                             **({"next_at": nxt} if nxt else {})})
            fails = (ep.get("failures") or 0) + 1
            # depois de 50 falhas seguidas o webhook é desligado (a empresa religa em Integrações)
            await sb.update("webhook_endpoints", {"id": f"eq.{row['endpoint_id']}"},
                            {"failures": fails, "last_status": code, "last_at": _now(), **({"enabled": False} if fails >= 50 else {})})
    return done


# ------------------------------------------------------------------ loop
async def run_forever(stop: asyncio.Event) -> None:
    while not stop.is_set():
        try:
            await _wa_batch()
            await _webhook_batch()
        except Exception:  # noqa: BLE001 — o loop não pode morrer por um erro isolado
            log.exception("Erro no processamento em segundo plano")
        try:
            await asyncio.wait_for(stop.wait(), timeout=5)
        except asyncio.TimeoutError:
            pass
    if _http is not None:
        await _http.aclose()
