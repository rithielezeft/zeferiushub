from fastapi import Depends, HTTPException, status

from . import supabase_admin as sb
from .auth import CurrentUser, get_current_user


async def get_role(tenant_id: str, user_id: str) -> str | None:
    rows = await sb.select(
        "memberships",
        {"select": "role", "tenant_id": f"eq.{tenant_id}", "user_id": f"eq.{user_id}"},
    )
    return rows[0]["role"] if rows else None


async def require_tenant_admin(tenant_id: str, user: CurrentUser) -> str:
    role = await get_role(tenant_id, user.id)
    if role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Apenas o dono ou administradores da empresa")
    return role


async def require_platform_admin(user: CurrentUser = Depends(get_current_user)) -> CurrentUser:
    rows = await sb.select("profiles", {"select": "is_platform_admin", "id": f"eq.{user.id}"})
    if not rows or not rows[0]["is_platform_admin"]:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Acesso restrito ao administrador da plataforma")
    return user
