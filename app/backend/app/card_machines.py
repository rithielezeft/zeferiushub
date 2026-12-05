"""Maquininha integrada: Mercado Pago Point (API de Orders).

Fluxo no caixa: o navegador pede a cobrança → o banco cria o registro (card_payment_start, como o usuário,
validando caixa aberto e permissão) → aqui criamos a order no Mercado Pago com a chave da empresa, que fica
só no servidor → o navegador consulta a situação até "processed" e só então a venda pode usar o pagamento
(create_sale confere status, valor, forma e se ainda não foi usado).

Mercado Pago:
- GET  /terminals/v1/list                    lista as maquininhas da conta
- PATCH /terminals/v1/setup                  coloca a maquininha no modo PDV (necessário para receber orders)
- POST /v1/orders  (type=point)              envia a cobrança para a maquininha (X-Idempotency-Key obrigatório)
- GET  /v1/orders/{id}                       situação: created → at_terminal → processed | failed | canceled | expired | action_required
- POST /v1/orders/{id}/cancel                cancela (em at_terminal precisa do header x-allow-cancelable-status)
"""
import uuid
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from . import supabase_admin as sb
from .auth import CurrentUser, get_current_user
from .payments import MP_API, _err, _integration, _now, _pick, _request
from .permissions import require_tenant_admin

router = APIRouter()
FINAL = {"processed", "canceled", "failed", "expired", "refunded", "action_required", "error"}


class CardPaymentIn(BaseModel):
    session_id: str
    machine_id: str = Field(min_length=1, max_length=40)
    amount: float = Field(gt=0, le=1_000_000)
    method: Literal["credit_card", "debit_card", "qr"]
    installments: int = Field(default=1, ge=1, le=24)


def _headers(integ: dict, idem: str | None = None, extra: dict[str, str] | None = None) -> dict[str, str]:
    h = {"Authorization": f"Bearer {integ['api_key']}", "Content-Type": "application/json"}
    if idem:
        h["X-Idempotency-Key"] = idem
    if extra:
        h.update(extra)
    return h


async def _mp(tenant_id: str) -> dict:
    integ = await _integration(tenant_id, "mercadopago")
    if not integ.get("api_key"):
        raise HTTPException(409, "Conecte a conta do Mercado Pago em Empresa → Recebimentos para usar a maquininha Point.")
    return integ


def _details(order: dict) -> dict[str, Any]:
    """Situação e dados do cartão a partir da order do Mercado Pago."""
    pay = (_pick(order, "transactions.payments") or [{}])
    pay = pay[0] if isinstance(pay, list) and pay else {}
    status = order.get("status") or "created"
    return {
        "status": status if status in FINAL | {"created", "at_terminal"} else "error",
        "payment_id": str(pay.get("id") or "") or None,
        "card_brand": _pick(pay, "payment_method.id", "payment_method.brand"),
        "card_last4": _pick(pay, "payment_method.card.last_four_digits", "card.last_four_digits", "payment_method.last_four_digits"),
        "authorization_code": _pick(pay, "authorization_code", "reference.authorization_code", "reference_id"),
        "error": (pay.get("status_detail") or order.get("status_detail")) if status in ("failed", "action_required") else None,
    }


async def _row_for_user(tenant_id: str, payment_id: str, user: CurrentUser) -> dict:
    rows = await sb.select_as_user("card_payments", {"select": "*", "id": f"eq.{payment_id}", "tenant_id": f"eq.{tenant_id}"}, user.token)
    if not rows:
        raise HTTPException(404, "Pagamento não encontrado")
    return rows[0]


@router.get("/api/tenants/{tenant_id}/pos/terminals")
async def list_terminals(tenant_id: str, user: CurrentUser = Depends(get_current_user)):
    await require_tenant_admin(tenant_id, user)
    integ = await _mp(tenant_id)
    code, body = await _request("GET", f"{MP_API}/terminals/v1/list", params={"limit": 50, "offset": 0}, headers=_headers(integ))
    if code >= 400:
        raise HTTPException(422, _err(body, "Não foi possível listar as maquininhas do Mercado Pago."))
    terms = _pick(body, "data.terminals") or []
    return [{"id": t.get("id"), "operating_mode": t.get("operating_mode"), "pos_id": t.get("pos_id"), "store_id": t.get("store_id")} for t in terms if t.get("id")]


@router.post("/api/tenants/{tenant_id}/pos/terminals/pdv")
async def set_pdv_mode(tenant_id: str, body: dict, user: CurrentUser = Depends(get_current_user)):
    await require_tenant_admin(tenant_id, user)
    terminal = str(body.get("terminal_id") or "").strip()
    if not terminal or len(terminal) > 80:
        raise HTTPException(400, "Informe a maquininha")
    integ = await _mp(tenant_id)
    code, resp = await _request("PATCH", f"{MP_API}/terminals/v1/setup", json={"terminals": [{"id": terminal, "operating_mode": "PDV"}]}, headers=_headers(integ))
    if code >= 400:
        raise HTTPException(422, _err(resp, "Não foi possível colocar a maquininha no modo PDV."))
    return {"ok": True, "message": "Maquininha em modo PDV. Se ela estava ligada, reinicie para aplicar."}


@router.post("/api/tenants/{tenant_id}/pos/card-payments")
async def start_card_payment(tenant_id: str, body: CardPaymentIn, user: CurrentUser = Depends(get_current_user)):
    integ = await _mp(tenant_id)
    started = await sb.rpc("card_payment_start", {
        "p_tenant": tenant_id, "p_session": body.session_id, "p_machine": body.machine_id, "p_amount": round(body.amount, 2),
        "p_method": body.method, "p_installments": body.installments,
    }, user_token=user.token)
    row, print_ticket = started["payment"], started.get("print_on_terminal")
    payment_method: dict[str, Any] = {"default_type": row["method"]}
    if row["method"] == "credit_card" and int(row["installments"]) > 1:
        payment_method.update({"default_installments": int(row["installments"]), "installments_cost": "seller"})
    order = {
        "type": "point",
        "external_reference": row["external_reference"],
        "expiration_time": "PT10M",
        "transactions": {"payments": [{"amount": f"{float(row['amount']):.2f}"}]},
        "config": {"point": {"terminal_id": row["terminal_id"], "print_on_terminal": "seller_ticket" if print_ticket else "no_ticket"},
                   "payment_method": payment_method},
        "description": "Venda no caixa",
    }
    code, resp = await _request("POST", f"{MP_API}/v1/orders", json=order, headers=_headers(integ, idem=str(uuid.uuid4())))
    if code >= 400:
        msg = _err(resp, "O Mercado Pago recusou a cobrança.")
        if code == 409:
            msg = "A maquininha já tem uma cobrança esperando. Finalize ou cancele na maquininha e tente de novo."
        await sb.update("card_payments", {"id": f"eq.{row['id']}"}, {"status": "error", "error": msg[:300], "updated_at": _now()})
        raise HTTPException(422, msg)
    saved = await sb.update("card_payments", {"id": f"eq.{row['id']}"}, {"order_id": resp.get("id"), **_details(resp), "updated_at": _now()})
    return saved[0]


@router.get("/api/tenants/{tenant_id}/pos/card-payments/{payment_id}")
async def card_payment_status(tenant_id: str, payment_id: str, user: CurrentUser = Depends(get_current_user)):
    row = await _row_for_user(tenant_id, payment_id, user)
    if row["status"] in FINAL or not row.get("order_id"):
        return row
    integ = await _mp(tenant_id)
    code, order = await _request("GET", f"{MP_API}/v1/orders/{row['order_id']}", headers=_headers(integ))
    if code >= 400:
        return row  # tenta de novo na próxima consulta
    saved = await sb.update("card_payments", {"id": f"eq.{row['id']}"}, {**_details(order), "updated_at": _now()})
    return saved[0]


@router.post("/api/tenants/{tenant_id}/pos/card-payments/{payment_id}/cancel")
async def cancel_card_payment(tenant_id: str, payment_id: str, user: CurrentUser = Depends(get_current_user)):
    row = await _row_for_user(tenant_id, payment_id, user)
    if row["status"] in FINAL:
        return row
    if row.get("order_id"):
        integ = await _mp(tenant_id)
        extra = {"x-allow-cancelable-status": "at_terminal"} if row["status"] == "at_terminal" else None
        code, resp = await _request("POST", f"{MP_API}/v1/orders/{row['order_id']}/cancel", headers=_headers(integ, idem=str(uuid.uuid4()), extra=extra))
        if code >= 400 and code != 409:
            raise HTTPException(422, _err(resp, "Não foi possível cancelar na maquininha. Cancele direto nela."))
        if code == 409:
            raise HTTPException(409, "A maquininha já está processando. Cancele direto nela ou aguarde o resultado.")
        if row["status"] == "at_terminal":
            return row  # cancelamento pedido; a situação final vem na próxima consulta
    saved = await sb.update("card_payments", {"id": f"eq.{row['id']}"}, {"status": "canceled", "updated_at": _now()})
    return saved[0]
