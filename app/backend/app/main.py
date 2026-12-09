import os
import asyncio
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, status
from pydantic import BaseModel, EmailStr, Field

from . import runtime
from . import supabase_admin as sb
from .auth import CurrentUser, get_current_user
from .config import PLAN_USER_LIMITS, get_settings
from .permissions import get_role, require_platform_admin, require_tenant_admin
from .nfse import router as nfse_router
from .payments import router as payments_router
from .card_machines import router as card_machines_router
from .products import router as products_router
from .public_api import router as public_api_router
from .ai import router as ai_router
from . import workers


@asynccontextmanager
async def lifespan(_: FastAPI):
    get_settings()  # falha cedo se faltar variável
    stop = asyncio.Event()
    task = asyncio.create_task(workers.run_forever(stop))  # WhatsApp e webhooks
    yield
    stop.set()
    await task
    await sb.close()


app = FastAPI(title=os.getenv("APP_NAME", "Zeferius Hub") + " API", version="0.2.0", lifespan=lifespan,
              description="API do sistema. A API pública fica em /v1 (plano Empresarial, autenticação por chave).")
app.add_middleware(runtime.DynamicCORS)  # domínios do .env + os cadastrados em Admin → Ambiente
app.include_router(nfse_router)
app.include_router(payments_router)
app.include_router(card_machines_router)
app.include_router(products_router)
app.include_router(public_api_router)
app.include_router(workers.router)
app.include_router(ai_router)


# ------------------------------------------------------------------ geral
@app.get("/api/health")
async def health():
    return {"status": "ok"}


@app.get("/api/me")
async def me(user: CurrentUser = Depends(get_current_user)):
    profile = await sb.select("profiles", {"select": "*", "id": f"eq.{user.id}"})
    memberships = await sb.select(
        "memberships",
        {"select": "role,tenant:tenants(id,name,plan,status)", "user_id": f"eq.{user.id}"},
    )
    return {"profile": profile[0] if profile else None, "memberships": memberships}


# ------------------------------------------------------- equipe da empresa
class InviteIn(BaseModel):
    email: EmailStr
    full_name: str | None = Field(default=None, max_length=120)
    role: Literal["admin", "member"] = "member"


class RoleIn(BaseModel):
    role: Literal["admin", "member"]


@app.post("/api/tenants/{tenant_id}/members", status_code=status.HTTP_201_CREATED)
async def invite_member(tenant_id: str, body: InviteIn, user: CurrentUser = Depends(get_current_user)):
    await require_tenant_admin(tenant_id, user)

    tenant = await sb.select("tenants", {"select": "plan,status", "id": f"eq.{tenant_id}"})
    if not tenant:
        raise HTTPException(404, "Empresa não encontrada")
    if tenant[0]["status"] in ("suspended", "cancelled"):
        raise HTTPException(403, "Empresa suspensa ou cancelada")

    # limite definido pelo admin em platform_plans (cai no padrão do código se não houver)
    pp = await sb.select("platform_plans", {"select": "user_limit", "plan": f"eq.{tenant[0]['plan']}"})
    limit = pp[0]["user_limit"] if pp else PLAN_USER_LIMITS.get(tenant[0]["plan"], 1)
    current = await sb.count("memberships", {"tenant_id": f"eq.{tenant_id}"})
    if current >= limit:
        raise HTTPException(409, f"Seu plano permite até {limit} usuário(s). Faça upgrade para adicionar mais.")

    email = body.email.lower()
    invited = await sb.invite_user(email, f"{runtime.site_url()}/definir-senha", body.full_name)
    if invited:
        target_id = invited["id"]
    else:
        existing = await sb.select("profiles", {"select": "id", "email": f"ilike.{email}"})
        if not existing:
            raise HTTPException(409, "Não foi possível convidar este e-mail")
        target_id = existing[0]["id"]

    if await get_role(tenant_id, target_id):
        raise HTTPException(409, "Este usuário já faz parte da empresa")

    await sb.insert("memberships", {"tenant_id": tenant_id, "user_id": target_id, "role": body.role})
    return {"user_id": target_id, "email": email, "role": body.role, "invited": bool(invited)}


@app.patch("/api/tenants/{tenant_id}/members/{member_id}")
async def change_role(tenant_id: str, member_id: str, body: RoleIn, user: CurrentUser = Depends(get_current_user)):
    await require_tenant_admin(tenant_id, user)
    if member_id == user.id:
        raise HTTPException(400, "Você não pode alterar o próprio papel")
    target = await get_role(tenant_id, member_id)
    if target is None:
        raise HTTPException(404, "Membro não encontrado")
    if target == "owner":
        raise HTTPException(403, "O papel do dono não pode ser alterado")
    rows = await sb.update(
        "memberships", {"tenant_id": f"eq.{tenant_id}", "user_id": f"eq.{member_id}"}, {"role": body.role}
    )
    return rows[0]


@app.delete("/api/tenants/{tenant_id}/members/{member_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_member(tenant_id: str, member_id: str, user: CurrentUser = Depends(get_current_user)):
    my_role = await require_tenant_admin(tenant_id, user)
    target = await get_role(tenant_id, member_id)
    if target is None:
        raise HTTPException(404, "Membro não encontrado")
    if target == "owner":
        raise HTTPException(403, "O dono não pode ser removido")
    if target == "admin" and my_role != "owner":
        raise HTTPException(403, "Só o dono pode remover administradores")
    await sb.delete("memberships", {"tenant_id": f"eq.{tenant_id}", "user_id": f"eq.{member_id}"})


# ------------------------------------------------- admin da plataforma
class TenantAdminIn(BaseModel):
    plan: Literal["gratis", "inicial", "profissional", "negocios", "empresarial"] | None = None
    status: Literal["trial", "active", "suspended", "cancelled"] | None = None
    protected: bool | None = None
    extend_days: int | None = Field(default=None, ge=1, le=60)
    # vencimento do plano pago (definido à mão pelo admin da plataforma)
    billing_cycle: Literal["monthly", "yearly"] | None = None
    paid_until: date | None = None
    renew: Literal["month", "year"] | None = None
    no_expiry: bool | None = None


@app.get("/api/admin/stats")
async def admin_stats(_: CurrentUser = Depends(require_platform_admin)):
    return {
        "tenants": await sb.count("tenants", {}),
        "tenants_active": await sb.count("tenants", {"status": "eq.active"}),
        "tenants_trial": await sb.count("tenants", {"status": "eq.trial"}),
        "tenants_free": await sb.count("tenants", {"plan": "eq.gratis"}),
        "requests_pending": await sb.count("plan_requests", {"status": "eq.pending"}),
        "users": await sb.count("profiles", {}),
    }


@app.get("/api/admin/tenants")
async def admin_list_tenants(q: str | None = None, _: CurrentUser = Depends(require_platform_admin)):
    params = {
        "select": "id,name,document,phone,segment,extra_segments,plan,status,trial_ends_at,plan_paid_until,billing_cycle,protected,created_at,memberships(count)",
        "order": "created_at.desc",
        "limit": "1000",
    }
    if q:
        safe = q.replace(",", " ").replace("(", " ").replace(")", " ").replace("*", " ").strip()
        if safe:
            params["name"] = f"ilike.*{safe}*"
    rows = await sb.select("tenants", params)
    for r in rows:
        members = r.pop("memberships", None) or [{"count": 0}]
        r["members_count"] = members[0]["count"]
    return rows


@app.patch("/api/admin/tenants/{tenant_id}")
async def admin_update_tenant(tenant_id: str, body: TenantAdminIn, _: CurrentUser = Depends(require_platform_admin)):
    values = body.model_dump(exclude_none=True)
    days = values.pop("extend_days", None)
    paid_until = values.pop("paid_until", None)
    renew = values.pop("renew", None)
    no_expiry = values.pop("no_expiry", None)
    current_rows = await sb.select("tenants", {"select": "plan,plan_paid_until,billing_cycle,status", "id": f"eq.{tenant_id}"})
    if not current_rows:
        raise HTTPException(404, "Empresa não encontrada")
    cur = current_rows[0]
    today = datetime.now(timezone.utc).date()

    def add_period(base: date, period: str) -> date:
        if period == "year":
            try:
                return base.replace(year=base.year + 1)
            except ValueError:  # 29/02
                return base.replace(year=base.year + 1, day=28)
        month = base.month % 12 + 1
        year = base.year + (1 if base.month == 12 else 0)
        last = [31, 29 if year % 4 == 0 and (year % 100 != 0 or year % 400 == 0) else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
        return date(year, month, min(base.day, last))

    new_plan = values.get("plan", cur["plan"])
    if new_plan == "gratis":
        if "plan" in values:
            values["plan_paid_until"] = None
    elif no_expiry:
        values["plan_paid_until"] = None
    elif paid_until:
        values["plan_paid_until"] = paid_until.isoformat()
    elif renew:
        base = max(date.fromisoformat(cur["plan_paid_until"]), today) if cur.get("plan_paid_until") else today
        values["plan_paid_until"] = add_period(base, renew).isoformat()
        values["billing_cycle"] = "yearly" if renew == "year" else "monthly"
        values.setdefault("status", "active")
    elif "plan" in values and (cur["plan"] == "gratis" or cur.get("status") == "trial") and not cur.get("plan_paid_until"):
        # saiu do grátis (ou do teste grátis do Profissional) para um plano pago: começa um ciclo a partir de hoje
        cycle = values.get("billing_cycle", cur.get("billing_cycle") or "monthly")
        values["plan_paid_until"] = add_period(today, "year" if cycle == "yearly" else "month").isoformat()
        if cur.get("status") == "trial":
            values.setdefault("status", "active")
    if days:
        current = await sb.select("tenants", {"select": "trial_ends_at", "id": f"eq.{tenant_id}"})
        if not current:
            raise HTTPException(404, "Empresa não encontrada")
        base = current[0]["trial_ends_at"]
        start = max(datetime.fromisoformat(base), datetime.now(timezone.utc)) if base else datetime.now(timezone.utc)
        values["trial_ends_at"] = (start + timedelta(days=days)).isoformat()
    if not values:
        raise HTTPException(400, "Nada para atualizar")
    rows = await sb.update("tenants", {"id": f"eq.{tenant_id}"}, values)
    if not rows:
        raise HTTPException(404, "Empresa não encontrada")
    return rows[0]
