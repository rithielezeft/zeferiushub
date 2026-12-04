"""API pública /v1 (plano Empresarial).

Autenticação: header `Authorization: Bearer zh_...` (ou `X-API-Key`).
A chave é validada no banco (só o hash fica guardado) e cada rota exige um escopo.
Toda consulta é filtrada pela empresa dona da chave — nunca pelo que vem na requisição.
"""
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from pydantic import BaseModel, Field

from . import supabase_admin as sb

router = APIRouter(prefix="/v1", tags=["API pública"])

ALL_SCOPES = [
    "clients:read", "clients:write", "orders:read", "orders:write", "products:read", "products:write",
    "sales:read", "finance:read", "contracts:read", "quotes:read",
]


class ApiCaller(BaseModel):
    key_id: str
    tenant_id: str
    scopes: list[str]
    name: str


def _client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for", "")
    return (fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else ""))[:60]


async def api_caller(request: Request, authorization: str | None = Header(default=None),
                     x_api_key: str | None = Header(default=None)) -> ApiCaller:
    key = x_api_key or (authorization[7:].strip() if authorization and authorization.lower().startswith("bearer ") else None)
    if not key or not key.startswith("zh_") or len(key) > 100:
        raise HTTPException(401, "Envie a chave de API no header Authorization: Bearer zh_...")
    res = await sb.rpc("api_authenticate", {"p_key": key, "p_ip": _client_ip(request)})
    if not res:
        raise HTTPException(401, "Chave de API inválida, revogada ou vencida")
    if res.get("error") == "plan":
        raise HTTPException(403, "O plano da empresa não inclui acesso à API")
    if res.get("error") == "ip":
        raise HTTPException(403, "Este IP não está liberado para esta chave")
    return ApiCaller(**res)


def need(scope: str):
    async def dep(caller: ApiCaller = Depends(api_caller)) -> ApiCaller:
        if scope not in caller.scopes:
            raise HTTPException(403, f"Esta chave não tem a permissão {scope}")
        return caller
    return dep


def _page(limit: int, offset: int) -> dict[str, str]:
    return {"limit": str(limit), "offset": str(offset), "order": "created_at.desc"}


def _since(updated_since: str | None, col: str = "created_at") -> dict[str, str]:
    return {col: f"gte.{updated_since}"} if updated_since else {}


Limit = Query(50, ge=1, le=200)
Offset = Query(0, ge=0, le=100000)

CLIENT_COLS = "id,number,name,person_type,document,email,phone,phone2,zip_code,street,street_number,complement,district,city,state,notes,created_at"
ORDER_COLS = "id,number,client_id,title,description,status,scheduled_at,finished_at,amount,costs,assigned_to,checkin_at,checkout_at,created_at"
PRODUCT_COLS = "id,number,name,barcode,sku,category,brand,unit,cost,price,stock_qty,min_stock,active,attributes,created_at,updated_at"


@router.get("/me")
async def me(caller: ApiCaller = Depends(api_caller)):
    t = await sb.select("tenants", {"select": "id,name,plan,segment", "id": f"eq.{caller.tenant_id}"})
    return {"company": t[0] if t else None, "key": caller.name, "scopes": caller.scopes}


# ------------------------------------------------------------------ clientes
@router.get("/clients")
async def list_clients(caller: ApiCaller = Depends(need("clients:read")), limit: int = Limit, offset: int = Offset,
                       search: str | None = Query(None, max_length=80), since: str | None = None):
    params = {"select": CLIENT_COLS, "tenant_id": f"eq.{caller.tenant_id}", **_page(limit, offset), **_since(since)}
    if search:
        s = search.replace(",", " ").replace("(", " ").replace(")", " ").strip()
        params["or"] = f"(name.ilike.*{s}*,document.ilike.*{s}*,email.ilike.*{s}*,phone.ilike.*{s}*)"
    return {"data": await sb.select("clients", params), "limit": limit, "offset": offset}


@router.get("/clients/{client_id}")
async def get_client(client_id: str, caller: ApiCaller = Depends(need("clients:read"))):
    rows = await sb.select("clients", {"select": CLIENT_COLS, "tenant_id": f"eq.{caller.tenant_id}", "id": f"eq.{client_id}"})
    if not rows:
        raise HTTPException(404, "Cliente não encontrado")
    return rows[0]


class ClientIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    document: str | None = Field(None, max_length=20)
    email: str | None = Field(None, max_length=160)
    phone: str | None = Field(None, max_length=30)
    phone2: str | None = Field(None, max_length=30)
    person_type: str | None = Field(None, pattern="^(pf|pj)$")
    zip_code: str | None = Field(None, max_length=10)
    street: str | None = Field(None, max_length=160)
    street_number: str | None = Field(None, max_length=20)
    complement: str | None = Field(None, max_length=80)
    district: str | None = Field(None, max_length=80)
    city: str | None = Field(None, max_length=80)
    state: str | None = Field(None, max_length=2)
    notes: str | None = Field(None, max_length=2000)


class ClientPatch(ClientIn):
    name: str | None = Field(None, min_length=1, max_length=160)


@router.post("/clients", status_code=201)
async def create_client(body: ClientIn, caller: ApiCaller = Depends(need("clients:write"))):
    row = await sb.insert("clients", {**body.model_dump(exclude_none=True), "tenant_id": caller.tenant_id})
    return {k: row[0].get(k) for k in CLIENT_COLS.split(",")}


@router.patch("/clients/{client_id}")
async def update_client(client_id: str, body: ClientPatch, caller: ApiCaller = Depends(need("clients:write"))):
    values = body.model_dump(exclude_none=True)
    if not values:
        raise HTTPException(422, "Nada para atualizar")
    rows = await sb.update("clients", {"tenant_id": f"eq.{caller.tenant_id}", "id": f"eq.{client_id}"}, values)
    if not rows:
        raise HTTPException(404, "Cliente não encontrado")
    return {k: rows[0].get(k) for k in CLIENT_COLS.split(",")}


# ------------------------------------------------------------ ordens de serviço
@router.get("/orders")
async def list_orders(caller: ApiCaller = Depends(need("orders:read")), limit: int = Limit, offset: int = Offset,
                      status: str | None = Query(None, pattern="^(open|scheduled|in_progress|done|cancelled)$"),
                      client_id: str | None = None, since: str | None = None):
    params = {"select": ORDER_COLS, "tenant_id": f"eq.{caller.tenant_id}", **_page(limit, offset), **_since(since)}
    if status:
        params["status"] = f"eq.{status}"
    if client_id:
        params["client_id"] = f"eq.{client_id}"
    return {"data": await sb.select("service_orders", params), "limit": limit, "offset": offset}


@router.get("/orders/{order_id}")
async def get_order(order_id: str, caller: ApiCaller = Depends(need("orders:read"))):
    rows = await sb.select("service_orders", {"select": ORDER_COLS, "tenant_id": f"eq.{caller.tenant_id}", "id": f"eq.{order_id}"})
    if not rows:
        raise HTTPException(404, "Ordem de serviço não encontrada")
    return rows[0]


class OrderIn(BaseModel):
    client_id: str
    title: str = Field(min_length=1, max_length=160)
    description: str | None = Field(None, max_length=5000)
    scheduled_at: str | None = None
    amount: float | None = Field(None, ge=0)


@router.post("/orders", status_code=201)
async def create_order(body: OrderIn, caller: ApiCaller = Depends(need("orders:write"))):
    ok = await sb.select("clients", {"select": "id", "tenant_id": f"eq.{caller.tenant_id}", "id": f"eq.{body.client_id}"})
    if not ok:
        raise HTTPException(422, "Cliente não encontrado nesta empresa")
    row = await sb.insert("service_orders", {**body.model_dump(exclude_none=True), "tenant_id": caller.tenant_id,
                                             "status": "scheduled" if body.scheduled_at else "open"})
    return {k: row[0].get(k) for k in ORDER_COLS.split(",")}


class OrderStatusIn(BaseModel):
    status: str = Field(pattern="^(open|scheduled|in_progress|done|cancelled)$")


@router.patch("/orders/{order_id}/status")
async def set_order_status(order_id: str, body: OrderStatusIn, caller: ApiCaller = Depends(need("orders:write"))):
    values: dict[str, Any] = {"status": body.status}
    rows = await sb.update("service_orders", {"tenant_id": f"eq.{caller.tenant_id}", "id": f"eq.{order_id}"}, values)
    if not rows:
        raise HTTPException(404, "Ordem de serviço não encontrada")
    return {k: rows[0].get(k) for k in ORDER_COLS.split(",")}


# ------------------------------------------------------------------ produtos
@router.get("/products")
async def list_products(caller: ApiCaller = Depends(need("products:read")), limit: int = Limit, offset: int = Offset,
                        barcode: str | None = Query(None, max_length=40), since: str | None = None):
    params = {"select": PRODUCT_COLS, "tenant_id": f"eq.{caller.tenant_id}", **_page(limit, offset), **_since(since, "updated_at")}
    if barcode:
        params["barcode"] = f"eq.{barcode}"
    return {"data": await sb.select("products", params), "limit": limit, "offset": offset}


class PriceIn(BaseModel):
    price: float | None = Field(None, ge=0)
    cost: float | None = Field(None, ge=0)
    active: bool | None = None


@router.patch("/products/{product_id}")
async def update_product(product_id: str, body: PriceIn, caller: ApiCaller = Depends(need("products:write"))):
    values = body.model_dump(exclude_none=True)
    if not values:
        raise HTTPException(422, "Nada para atualizar")
    rows = await sb.update("products", {"tenant_id": f"eq.{caller.tenant_id}", "id": f"eq.{product_id}"}, values)
    if not rows:
        raise HTTPException(404, "Produto não encontrado")
    return {k: rows[0].get(k) for k in PRODUCT_COLS.split(",")}


class StockIn(BaseModel):
    kind: str = Field(pattern="^(in|out|adjust)$")
    qty: float = Field(gt=0)
    unit_cost: float | None = Field(None, ge=0)
    reason: str | None = Field(None, max_length=200)


@router.post("/products/{product_id}/stock")
async def move_stock(product_id: str, body: StockIn, caller: ApiCaller = Depends(need("products:write"))):
    ok = await sb.select("products", {"select": "id", "tenant_id": f"eq.{caller.tenant_id}", "id": f"eq.{product_id}"})
    if not ok:
        raise HTTPException(404, "Produto não encontrado")
    qty = body.qty if body.kind != "out" else -body.qty
    if body.kind == "adjust":
        cur = await sb.select("products", {"select": "stock_qty", "id": f"eq.{product_id}"})
        qty = body.qty - float(cur[0]["stock_qty"])
    bal = await sb.rpc("apply_stock_move", {"p_tenant": caller.tenant_id, "p_product": product_id, "p_kind": body.kind,
                                            "p_qty": qty, "p_unit_cost": body.unit_cost,
                                            "p_reason": body.reason or f"API: {caller.name}", "p_order": None})
    return {"stock_qty": bal}


# ------------------------------------------------- vendas, financeiro, contratos
@router.get("/sales")
async def list_sales(caller: ApiCaller = Depends(need("sales:read")), limit: int = Limit, offset: int = Offset, since: str | None = None):
    params = {"select": "id,number,client_id,seller_id,subtotal,discount,total,payments,change_amount,status,created_at,items:sale_items(description,qty,unit_price,discount,total,product_id)",
              "tenant_id": f"eq.{caller.tenant_id}", **_page(limit, offset), **_since(since)}
    return {"data": await sb.select("sales", params), "limit": limit, "offset": offset}


@router.get("/finance")
async def list_finance(caller: ApiCaller = Depends(need("finance:read")), limit: int = Limit, offset: int = Offset,
                       type: str | None = Query(None, pattern="^(receivable|payable)$"),
                       due_from: str | None = None, due_to: str | None = None):
    params = {"select": "id,type,description,amount,due_date,paid_at,category,client_id,order_id,sale_id,created_at",
              "tenant_id": f"eq.{caller.tenant_id}", **_page(limit, offset)}
    if type:
        params["type"] = f"eq.{type}"
    if due_from and due_to:
        params["and"] = f"(due_date.gte.{due_from},due_date.lte.{due_to})"
    elif due_from:
        params["due_date"] = f"gte.{due_from}"
    elif due_to:
        params["due_date"] = f"lte.{due_to}"
    return {"data": await sb.select("financial_entries", params), "limit": limit, "offset": offset}


@router.get("/contracts")
async def list_contracts(caller: ApiCaller = Depends(need("contracts:read")), limit: int = Limit, offset: int = Offset):
    params = {"select": "id,number,client_id,title,status,value,billing_cycle,start_date,end_date,signed_at,created_at",
              "tenant_id": f"eq.{caller.tenant_id}", **_page(limit, offset)}
    return {"data": await sb.select("contracts", params), "limit": limit, "offset": offset}


@router.get("/quotes")
async def list_quotes(caller: ApiCaller = Depends(need("quotes:read")), limit: int = Limit, offset: int = Offset):
    params = {"select": "id,number,client_id,title,status,total,valid_until,created_at",
              "tenant_id": f"eq.{caller.tenant_id}", **_page(limit, offset)}
    return {"data": await sb.select("quotes", params), "limit": limit, "offset": offset}


# --------------------------------------------- conexão de outras aplicações
class ConnectIn(BaseModel):
    connect_code: str = Field(min_length=6, max_length=20)
    app_name: str = Field(min_length=2, max_length=80)
    app_url: str | None = Field(None, max_length=300, pattern="^https://")
    contact_email: str | None = Field(None, max_length=160)
    scopes: list[str] = Field(min_length=1, max_length=20)


@router.post("/connect/requests", status_code=201)
async def connect_request(body: ConnectIn, request: Request):
    """Outra aplicação pede acesso aos dados da empresa usando o código de conexão que a empresa passou.
    A resposta traz request_id e poll_secret: guarde os dois e consulte o status até o dono aprovar."""
    bad = [s for s in body.scopes if s not in ALL_SCOPES]
    if bad:
        raise HTTPException(422, f"Permissões desconhecidas: {', '.join(bad)}")
    return await sb.rpc("api_connection_request", {
        "p_code": body.connect_code, "p_app_name": body.app_name, "p_app_url": body.app_url,
        "p_email": body.contact_email, "p_scopes": body.scopes, "p_ip": _client_ip(request)})


@router.get("/connect/requests/{request_id}")
async def connect_poll(request_id: str, x_poll_secret: str = Header(..., max_length=100)):
    """Status do pedido. Quando aprovado, a chave de API vem em `api_key` uma única vez."""
    return await sb.rpc("api_connection_poll", {"p_id": request_id, "p_secret": x_poll_secret})


@router.get("/scopes")
async def scopes():
    return {"scopes": ALL_SCOPES}
