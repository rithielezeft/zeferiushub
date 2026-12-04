"""Busca de dados de produto pelo código de barras (GTIN/EAN).

Ordem: Cosmos/Bluesoft (base brasileira, precisa de COSMOS_TOKEN no .env; tem a maioria dos produtos
vendidos no Brasil, com foto) → Open Food Facts / Open Products Facts / Open Beauty Facts (abertas, sem chave).
O sistema só sugere: o usuário confere e salva.
"""
import os
import re

import httpx
from fastapi import APIRouter, Depends, HTTPException

from . import runtime
from .auth import CurrentUser, get_current_user

router = APIRouter()

OPEN_BASES = [
    ("Open Food Facts", "https://world.openfoodfacts.org/api/v2/product/{code}.json"),
    ("Open Products Facts", "https://world.openproductsfacts.org/api/v2/product/{code}.json"),
    ("Open Beauty Facts", "https://world.openbeautyfacts.org/api/v2/product/{code}.json"),
]
HEADERS = {"User-Agent": "Gestao/1.0 (cadastro de produtos)"}


def _https(url: str | None) -> str | None:
    return url if url and url.startswith("https://") and len(url) <= 1000 else None


@router.get("/api/products/lookup")
async def lookup(code: str, user: CurrentUser = Depends(get_current_user)):
    code = re.sub(r"\D", "", code or "")
    if not 8 <= len(code) <= 14:
        raise HTTPException(422, "Código de barras inválido (use o EAN de 8 a 14 dígitos).")
    async with httpx.AsyncClient(timeout=8, headers=HEADERS) as http:
        token = await runtime.secret("cosmos_token")
        if token:
            try:
                r = await http.get(f"https://api.cosmos.bluesoft.com.br/gtins/{code}.json", headers={"X-Cosmos-Token": token})
                if r.status_code == 200:
                    d = r.json()
                    return {"found": True, "source": "Cosmos", "name": d.get("description"), "brand": (d.get("brand") or {}).get("name"),
                            "image_url": _https(d.get("thumbnail")), "category": (d.get("gpc") or {}).get("description")}
            except (httpx.HTTPError, ValueError):
                pass
        for source, url in OPEN_BASES:
            try:
                r = await http.get(url.format(code=code), params={"fields": "product_name,product_name_pt,brands,image_front_url,image_url,categories"})
                if r.status_code != 200:
                    continue
                d = r.json()
                if d.get("status") != 1:
                    continue
                p = d.get("product") or {}
                name = p.get("product_name_pt") or p.get("product_name")
                if not name:
                    continue
                cat = (p.get("categories") or "").split(",")[-1].strip() or None
                return {"found": True, "source": source, "name": name, "brand": (p.get("brands") or "").split(",")[0].strip() or None,
                        "image_url": _https(p.get("image_front_url") or p.get("image_url")), "category": cat}
            except (httpx.HTTPError, ValueError):
                continue
    return {"found": False}
