"""Cobranças para o cliente final, usando a conta de pagamento de cada empresa.

Provedores (o dinheiro cai direto na conta da empresa):
- Mercado Pago  · Pix via POST /v1/payments (payment_method_id=pix, header X-Idempotency-Key)
                  e link (Pix/cartão/boleto) via POST /checkout/preferences.
                  Webhook: /api/webhooks/mercadopago/{tenant_id} (assinatura x-signature, se o segredo for informado).
- InfinitePay   · link de checkout via POST https://api.checkout.infinitepay.io/links (handle = InfiniteTag).
                  Webhook sem assinatura: o pagamento é sempre confirmado em POST /payment_check.
- Asaas         · POST /v3/payments (PIX, BOLETO ou UNDEFINED = cliente escolhe), cliente criado em /v3/customers.
                  Webhook com token no header asaas-access-token.
- Pix direto    · BR Code gerado no banco (create_charge) com a chave Pix da empresa; baixa manual.

Em todo webhook o status é reconsultado na API do provedor antes de dar baixa (nunca confiamos só no corpo).
"""
import hashlib
import hmac
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any, Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from . import runtime
from . import supabase_admin as sb
from .auth import CurrentUser, get_current_user
from .config import get_settings

router = APIRouter()

MP_API = "https://api.mercadopago.com"
IP_API = "https://api.checkout.infinitepay.io"
ASAAS_API = {"producao": "https://api.asaas.com/v3", "sandbox": "https://api-sandbox.asaas.com/v3"}
ASAAS_PAID = {"RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"}


class ChargeIn(BaseModel):
    provider: Literal["mercadopago", "infinitepay", "asaas", "pix"]
    method: Literal["pix", "link", "boleto", "card"] = "pix"
    amount: float = Field(gt=0, le=1_000_000)
    description: str = Field(min_length=1, max_length=300)
    order_id: str | None = None
    client_id: str | None = None
    financial_entry_id: str | None = None
    due_date: date | None = None


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _digits(s: str | None) -> str:
    return re.sub(r"\D", "", s or "")


def _pick(d: Any, *paths: str) -> Any:
    for p in paths:
        cur = d
        for part in p.split("."):
            cur = cur.get(part) if isinstance(cur, dict) else None
        if cur not in (None, ""):
            return cur
    return None


def _err(body: Any, fallback: str) -> str:
    if isinstance(body, dict):
        errors = body.get("errors")
        if isinstance(errors, list) and errors:
            return "; ".join(str(e.get("description") or e.get("message") or e) for e in errors if e)[:300]
        msg = _pick(body, "message", "error.message", "error", "cause.0.description")
        if msg:
            return str(msg)[:300]
    return fallback


def _webhook_base() -> str:
    base = runtime.public_api_url()
    if not base.startswith("https://"):
        raise HTTPException(409, "O backend precisa de um endereço HTTPS público para receber as confirmações de pagamento. Cadastre em Admin → Ambiente (endereço da API).")
    return base


def _public_page(token: str) -> str:
    return f"{runtime.site_url()}/pagar/{token}"


async def _integration(tenant_id: str, provider: str) -> dict[str, Any]:
    rows = await sb.select("tenant_integrations", {
        "select": "api_key,environment,enabled,settings,webhook_secret",
        "tenant_id": f"eq.{tenant_id}", "provider": f"eq.{provider}"})
    if not rows or not rows[0]["enabled"]:
        raise HTTPException(409, "Essa forma de pagamento não está conectada. Veja Empresa → Recebimentos.")
    return rows[0]


async def _request(method: str, url: str, **kw: Any) -> tuple[int, Any]:
    try:
        async with httpx.AsyncClient(timeout=30) as http:
            resp = await http.request(method, url, **kw)
    except httpx.HTTPError:
        raise HTTPException(502, "Não foi possível falar com o provedor de pagamento. Tente novamente.")
    try:
        body = resp.json()
    except ValueError:
        body = {"message": resp.text[:300]}
    return resp.status_code, body


# ---------------------------------------------------------------------
# Mercado Pago
# ---------------------------------------------------------------------
def _mp_headers(integ: dict, idem: str | None = None) -> dict[str, str]:
    h = {"Authorization": f"Bearer {integ['api_key']}", "Content-Type": "application/json"}
    if idem:
        h["X-Idempotency-Key"] = idem
    return h


async def _mp_create(charge: dict, integ: dict, client: dict | None, tenant: dict, tenant_id: str) -> dict:
    notify = f"{_webhook_base()}/api/webhooks/mercadopago/{tenant_id}"
    if charge["method"] == "pix":
        email = (client or {}).get("email") or tenant.get("email")
        if not email:
            raise HTTPException(422, "O Mercado Pago exige um e-mail do pagador: cadastre o e-mail do cliente (ou da empresa).")
        payer: dict[str, Any] = {"email": email, "first_name": ((client or {}).get("name") or "Cliente")[:60]}
        doc = _digits((client or {}).get("document"))
        if len(doc) in (11, 14):
            payer["identification"] = {"type": "CPF" if len(doc) == 11 else "CNPJ", "number": doc}
        body = {
            "transaction_amount": float(charge["amount"]), "description": charge["description"][:250],
            "payment_method_id": "pix", "payer": payer, "external_reference": charge["id"], "notification_url": notify,
        }
        st, res = await _request("POST", f"{MP_API}/v1/payments", json=body, headers=_mp_headers(integ, charge["id"]))
        if st >= 300:
            raise ValueError(_err(res, f"Mercado Pago recusou (HTTP {st})"))
        td = _pick(res, "point_of_interaction.transaction_data") or {}
        return {"provider_id": str(res.get("id")), "pix_code": td.get("qr_code"), "pix_qr_base64": td.get("qr_code_base64"),
                "payment_url": td.get("ticket_url")}
    body = {
        "items": [{"title": charge["description"][:250], "quantity": 1, "unit_price": float(charge["amount"]), "currency_id": "BRL"}],
        "external_reference": charge["id"], "notification_url": notify,
        "back_urls": {"success": _public_page(charge["public_token"])}, "statement_descriptor": tenant["name"][:22],
    }
    st, res = await _request("POST", f"{MP_API}/checkout/preferences", json=body, headers=_mp_headers(integ, charge["id"]))
    if st >= 300:
        raise ValueError(_err(res, f"Mercado Pago recusou (HTTP {st})"))
    test = integ["api_key"].startswith("TEST-")
    return {"provider_id": f"pref:{res.get('id')}", "payment_url": res.get("sandbox_init_point" if test else "init_point") or res.get("init_point")}


async def _mp_status(charge: dict, integ: dict) -> tuple[bool, float | None]:
    pid = charge.get("provider_id") or ""
    if pid and not pid.startswith("pref:"):
        st, res = await _request("GET", f"{MP_API}/v1/payments/{pid}", headers=_mp_headers(integ))
        return (st < 300 and res.get("status") == "approved", res.get("transaction_amount"))
    st, res = await _request("GET", f"{MP_API}/v1/payments/search", params={"external_reference": charge["id"]}, headers=_mp_headers(integ))
    for p in (res.get("results") or []) if st < 300 else []:
        if p.get("status") == "approved":
            return True, p.get("transaction_amount")
    return False, None


# ---------------------------------------------------------------------
# InfinitePay
# ---------------------------------------------------------------------
async def _ip_create(charge: dict, integ: dict, client: dict | None, tenant_id: str) -> dict:
    body: dict[str, Any] = {
        "handle": integ["settings"]["handle"],
        "items": [{"quantity": 1, "price": int(round(float(charge["amount"]) * 100)), "description": charge["description"][:200]}],
        "order_nsu": charge["id"],
        "redirect_url": _public_page(charge["public_token"]),
        "webhook_url": f"{_webhook_base()}/api/webhooks/infinitepay/{tenant_id}/{charge['id']}",
    }
    customer = {k: v for k, v in {
        "name": (client or {}).get("name"), "email": (client or {}).get("email"),
        "phone_number": ("+55" + _digits((client or {}).get("phone"))) if len(_digits((client or {}).get("phone"))) in (10, 11) else None,
    }.items() if v}
    if customer:
        body["customer"] = customer
    st, res = await _request("POST", f"{IP_API}/links", json=body)
    url = _pick(res, "url", "link", "checkout_url", "data.url")
    if st >= 300 or not url:
        raise ValueError(_err(res, f"InfinitePay recusou (HTTP {st})"))
    return {"payment_url": url}


async def _ip_check(integ: dict, order_nsu: str, transaction_nsu: str, slug: str) -> tuple[bool, float | None]:
    st, res = await _request("POST", f"{IP_API}/payment_check", json={
        "handle": integ["settings"]["handle"], "order_nsu": order_nsu, "transaction_nsu": transaction_nsu, "slug": slug})
    if st >= 300 or not res.get("success") or not res.get("paid"):
        return False, None
    paid = res.get("paid_amount") or res.get("amount")
    return True, (paid / 100 if isinstance(paid, (int, float)) else None)


# ---------------------------------------------------------------------
# Asaas
# ---------------------------------------------------------------------
def _asaas(integ: dict) -> tuple[str, dict[str, str]]:
    return ASAAS_API.get(integ["environment"], ASAAS_API["sandbox"]), {
        "access_token": integ["api_key"], "Content-Type": "application/json", "User-Agent": "Gestao/1.0"}


async def _asaas_customer(integ: dict, client: dict | None, tenant_id: str) -> str:
    if not client:
        raise ValueError("Escolha o cliente para gerar a cobrança no Asaas.")
    base, h = _asaas(integ)
    st, res = await _request("GET", f"{base}/customers", params={"externalReference": client["id"], "limit": 1}, headers=h)
    if st < 300 and res.get("data"):
        return res["data"][0]["id"]
    doc = _digits(client.get("document"))
    if len(doc) not in (11, 14):
        raise ValueError("O Asaas exige CPF ou CNPJ do cliente: complete o cadastro dele.")
    body = {"name": client["name"], "cpfCnpj": doc, "email": client.get("email") or None,
            "mobilePhone": _digits(client.get("phone")) or None, "externalReference": client["id"],
            "postalCode": _digits(client.get("zip_code")) or None, "addressNumber": client.get("street_number") or None,
            "notificationDisabled": True}
    st, res = await _request("POST", f"{base}/customers", json={k: v for k, v in body.items() if v is not None}, headers=h)
    if st >= 300:
        raise ValueError(_err(res, f"Asaas recusou o cliente (HTTP {st})"))
    return res["id"]


async def _asaas_create(charge: dict, integ: dict, client: dict | None, tenant_id: str) -> dict:
    base, h = _asaas(integ)
    customer = await _asaas_customer(integ, client, tenant_id)
    billing = {"pix": "PIX", "boleto": "BOLETO", "card": "CREDIT_CARD", "link": "UNDEFINED"}[charge["method"]]
    due = charge.get("due_date") or (date.today() + timedelta(days=3)).isoformat()
    body = {"customer": customer, "billingType": billing, "value": float(charge["amount"]), "dueDate": due,
            "description": charge["description"][:500], "externalReference": charge["id"],
            "callback": {"successUrl": _public_page(charge["public_token"]), "autoRedirect": False}}
    if not runtime.site_url().startswith("https://"):
        body.pop("callback")
    st, res = await _request("POST", f"{base}/payments", json=body, headers=h)
    if st >= 300:
        raise ValueError(_err(res, f"Asaas recusou a cobrança (HTTP {st})"))
    out: dict[str, Any] = {"provider_id": res["id"], "payment_url": res.get("invoiceUrl") or res.get("bankSlipUrl")}
    if billing == "PIX":
        st2, qr = await _request("GET", f"{base}/payments/{res['id']}/pixQrCode", headers=h)
        if st2 < 300:
            out["pix_code"] = qr.get("payload")
            out["pix_qr_base64"] = qr.get("encodedImage")
    return out


async def _asaas_status(charge: dict, integ: dict) -> tuple[bool, float | None]:
    base, h = _asaas(integ)
    st, res = await _request("GET", f"{base}/payments/{charge['provider_id']}", headers=h)
    return (st < 300 and res.get("status") in ASAAS_PAID, res.get("value"))


# ---------------------------------------------------------------------
# Endpoints autenticados
# ---------------------------------------------------------------------
async def _charge_for_user(tenant_id: str, charge_id: str, user: CurrentUser) -> dict:
    rows = await sb.select_as_user("payment_charges", {"select": "*", "id": f"eq.{charge_id}", "tenant_id": f"eq.{tenant_id}"}, user.token)
    if not rows:
        raise HTTPException(404, "Cobrança não encontrada")
    return rows[0]


@router.post("/api/tenants/{tenant_id}/charges")
async def create_charge(tenant_id: str, body: ChargeIn, user: CurrentUser = Depends(get_current_user)):
    if body.provider != "pix":
        _webhook_base()  # falha cedo, antes de criar a cobrança, se o backend não tiver URL pública
    charge = await sb.rpc("create_charge", {
        "p_tenant": tenant_id, "p_provider": body.provider, "p_method": body.method, "p_amount": round(body.amount, 2),
        "p_description": body.description, "p_order": body.order_id, "p_client": body.client_id,
        "p_entry": body.financial_entry_id, "p_due": body.due_date.isoformat() if body.due_date else None,
    }, user_token=user.token)
    if body.provider == "pix":
        return charge

    integ = await _integration(tenant_id, body.provider)
    client = None
    if charge.get("client_id"):
        rows = await sb.select("clients", {"select": "*", "id": f"eq.{charge['client_id']}", "tenant_id": f"eq.{tenant_id}"})
        client = rows[0] if rows else None
    tenant = (await sb.select("tenants", {"select": "name,email", "id": f"eq.{tenant_id}"}))[0]
    try:
        if body.provider == "mercadopago":
            data = await _mp_create(charge, integ, client, tenant, tenant_id)
        elif body.provider == "infinitepay":
            data = await _ip_create(charge, integ, client, tenant_id)
        else:
            data = await _asaas_create(charge, integ, client, tenant_id)
    except ValueError as e:
        await sb.update("payment_charges", {"id": f"eq.{charge['id']}"}, {"status": "error", "error": str(e)})
        raise HTTPException(422, str(e))
    saved = await sb.update("payment_charges", {"id": f"eq.{charge['id']}"}, {**data, "updated_at": _now()})
    return saved[0]


@router.post("/api/tenants/{tenant_id}/charges/{charge_id}/refresh")
async def refresh_charge(tenant_id: str, charge_id: str, user: CurrentUser = Depends(get_current_user)):
    charge = await _charge_for_user(tenant_id, charge_id, user)
    if charge["status"] != "pending" or charge["provider"] == "pix":
        return charge
    integ = await _integration(tenant_id, charge["provider"])
    paid, amount = False, None
    if charge["provider"] == "mercadopago":
        paid, amount = await _mp_status(charge, integ)
    elif charge["provider"] == "asaas" and charge.get("provider_id"):
        paid, amount = await _asaas_status(charge, integ)
    elif charge["provider"] == "infinitepay" and (charge.get("provider_id") or "").count("|") == 1:
        tx, slug = charge["provider_id"].split("|")
        paid, amount = await _ip_check(integ, charge["id"], tx, slug)
    if paid:
        return await sb.rpc("settle_charge", {"p_charge": charge["id"], "p_paid_amount": amount, "p_via": charge["provider"]})
    return charge


@router.post("/api/tenants/{tenant_id}/charges/{charge_id}/cancel")
async def cancel_charge(tenant_id: str, charge_id: str, user: CurrentUser = Depends(get_current_user)):
    charge = await _charge_for_user(tenant_id, charge_id, user)
    if charge["status"] == "pending" and charge.get("provider_id"):
        integ = await _integration(tenant_id, charge["provider"])
        if charge["provider"] == "asaas":
            base, h = _asaas(integ)
            await _request("DELETE", f"{base}/payments/{charge['provider_id']}", headers=h)
        elif charge["provider"] == "mercadopago" and not charge["provider_id"].startswith("pref:"):
            await _request("PUT", f"{MP_API}/v1/payments/{charge['provider_id']}", json={"status": "cancelled"}, headers=_mp_headers(integ))
    return await sb.rpc("cancel_charge", {"p_charge": charge_id}, user_token=user.token)


# ---------------------------------------------------------------------
# Webhooks (públicos; sempre reconsultam o provedor)
# ---------------------------------------------------------------------
async def _charge_by_id(tenant_id: str, charge_id: str | None) -> dict | None:
    if not charge_id or not re.fullmatch(r"[0-9a-f-]{36}", str(charge_id)):
        return None
    rows = await sb.select("payment_charges", {"select": "*", "id": f"eq.{charge_id}", "tenant_id": f"eq.{tenant_id}"})
    return rows[0] if rows else None


@router.post("/api/webhooks/mercadopago/{tenant_id}")
async def mercadopago_webhook(tenant_id: str, request: Request):
    params = request.query_params
    try:
        body = await request.json()
    except ValueError:
        body = {}
    data_id = str(params.get("data.id") or _pick(body, "data.id") or params.get("id") or "")
    kind = str(params.get("type") or body.get("type") or params.get("topic") or "")
    integ = await _integration(tenant_id, "mercadopago")

    secret = integ.get("webhook_secret")
    if secret:
        parts = dict(p.split("=", 1) for p in (request.headers.get("x-signature") or "").split(",") if "=" in p)
        ts, v1 = parts.get("ts", "").strip(), parts.get("v1", "").strip()
        manifest = f"id:{data_id.lower() if data_id.isalnum() else data_id};request-id:{request.headers.get('x-request-id', '')};ts:{ts};"
        expected = hmac.new(secret.encode(), manifest.encode(), hashlib.sha256).hexdigest()
        if not v1 or not hmac.compare_digest(v1, expected):
            raise HTTPException(401, "Assinatura inválida")

    if kind != "payment" or not data_id.isdigit():
        return {"ok": True}
    st, pay = await _request("GET", f"{MP_API}/v1/payments/{data_id}", headers=_mp_headers(integ))
    if st >= 300:
        return {"ok": True}
    charge = await _charge_by_id(tenant_id, pay.get("external_reference"))
    if not charge:
        return {"ok": True}
    if pay.get("status") == "approved":
        await sb.rpc("settle_charge", {"p_charge": charge["id"], "p_paid_amount": pay.get("transaction_amount"), "p_via": "mercadopago"})
    elif charge["status"] == "pending":
        values: dict[str, Any] = {"provider_id": str(pay["id"]), "updated_at": _now()}
        if pay.get("status") in ("cancelled", "rejected"):
            values["status"] = "expired" if pay.get("status_detail") == "expired" else "cancelled"
        await sb.update("payment_charges", {"id": f"eq.{charge['id']}"}, values)
    return {"ok": True}


@router.post("/api/webhooks/infinitepay/{tenant_id}/{charge_id}")
async def infinitepay_webhook(tenant_id: str, charge_id: str, request: Request):
    try:
        body = await request.json()
    except ValueError:
        raise HTTPException(400, "JSON inválido")
    charge = await _charge_by_id(tenant_id, charge_id)
    if not charge or str(body.get("order_nsu") or "") != charge["id"]:
        raise HTTPException(400, "Pedido desconhecido")
    tx, slug = str(body.get("transaction_nsu") or ""), str(body.get("invoice_slug") or body.get("slug") or "")
    if not tx or not slug:
        return {"ok": True}
    if charge["status"] == "paid":
        return {"ok": True}  # entrega repetida
    integ = await _integration(tenant_id, "infinitepay")
    await sb.update("payment_charges", {"id": f"eq.{charge['id']}"}, {"provider_id": f"{tx}|{slug}", "updated_at": _now()})
    paid, amount = await _ip_check(integ, charge["id"], tx, slug)
    if paid:
        await sb.rpc("settle_charge", {"p_charge": charge["id"], "p_paid_amount": amount, "p_via": "infinitepay"})
    return {"ok": True}


@router.post("/api/webhooks/asaas/{tenant_id}")
async def asaas_webhook(tenant_id: str, request: Request):
    integ = await _integration(tenant_id, "asaas")
    token = request.headers.get("asaas-access-token") or ""
    if not integ.get("webhook_secret") or not hmac.compare_digest(token, integ["webhook_secret"]):
        raise HTTPException(401, "Token inválido")
    try:
        body = await request.json()
    except ValueError:
        raise HTTPException(400, "JSON inválido")
    payment = body.get("payment") or {}
    charge = await _charge_by_id(tenant_id, payment.get("externalReference"))
    if not charge or not payment.get("id"):
        return {"received": True}
    charge = {**charge, "provider_id": payment["id"]}
    event = str(body.get("event") or "")
    if event in ("PAYMENT_RECEIVED", "PAYMENT_CONFIRMED"):
        paid, amount = await _asaas_status(charge, integ)
        if paid:
            await sb.rpc("settle_charge", {"p_charge": charge["id"], "p_paid_amount": amount, "p_via": "asaas"})
    elif event in ("PAYMENT_DELETED", "PAYMENT_OVERDUE") and charge["status"] == "pending":
        await sb.update("payment_charges", {"id": f"eq.{charge['id']}"},
                        {"status": "cancelled" if event == "PAYMENT_DELETED" else "expired", "updated_at": _now()})
    return {"received": True}


# ---------------------------------------------------------------------
# Assinatura da plataforma: cobrança do plano no provedor da empresa que recebe (admin)
# ---------------------------------------------------------------------
@router.post("/api/tenants/{tenant_id}/plan-checkout/{charge_id}")
async def plan_checkout(tenant_id: str, charge_id: str, user: CurrentUser = Depends(get_current_user)):
    # quem compra precisa ser dono/admin da empresa compradora
    ok = await sb.rpc("has_role", {"p_tenant": tenant_id, "p_roles": ["owner", "admin"]}, user_token=user.token)
    if not ok:
        raise HTTPException(403, "Apenas o dono ou administradores da empresa")
    rows = await sb.select("payment_charges", {"select": "*", "id": f"eq.{charge_id}", "buyer_tenant_id": f"eq.{tenant_id}"})
    if not rows:
        raise HTTPException(404, "Cobrança não encontrada")
    charge = rows[0]
    if charge["status"] != "pending" or charge.get("payment_url") or charge["provider"] == "pix":
        return charge
    billing_tenant = charge["tenant_id"]
    integ = await _integration(billing_tenant, charge["provider"])
    buyer = (await sb.select("tenants", {"select": "id,name,document,email,phone", "id": f"eq.{tenant_id}"}))[0]
    owner = await sb.select("profiles", {"select": "email,full_name", "id": f"eq.{user.id}"})
    payer = {"id": buyer["id"], "name": buyer["name"], "document": buyer.get("document"),
             "email": buyer.get("email") or (owner[0]["email"] if owner else None), "phone": buyer.get("phone")}
    seller = (await sb.select("tenants", {"select": "name,email", "id": f"eq.{billing_tenant}"}))[0]
    try:
        if charge["provider"] == "mercadopago":
            data = await _mp_create(charge, integ, payer, seller, billing_tenant)
        elif charge["provider"] == "infinitepay":
            data = await _ip_create(charge, integ, payer, billing_tenant)
        else:
            data = await _asaas_create(charge, integ, payer, billing_tenant)
    except ValueError as e:
        await sb.update("payment_charges", {"id": f"eq.{charge_id}"}, {"status": "error", "error": str(e)})
        raise HTTPException(422, str(e))
    saved = await sb.update("payment_charges", {"id": f"eq.{charge_id}"}, {**data, "updated_at": _now()})
    return saved[0]
