"""Assistente de IA do sistema (usa a API da Anthropic com a chave guardada no servidor).

Configure ANTHROPIC_API_KEY (e, se quiser, ANTHROPIC_MODEL) no .env do backend.
Sem a chave, a rota responde 503 e o assistente mostra um aviso.
"""
import os
import time
from collections import defaultdict, deque

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from . import runtime
from .auth import CurrentUser, get_current_user

router = APIRouter(prefix="/api/ai", tags=["assistente"])

SYSTEM = (
    "Você é o assistente deste sistema, de gestão para empresas de serviços e lojas no Brasil. "
    "Responda em português do Brasil, de forma curta, prática e gentil. Quando pedirem um texto para enviar a um cliente, "
    "escreva pronto para copiar. Nunca invente números da empresa: use só os dados do contexto. "
    "Se não souber, diga em qual tela do sistema a pessoa encontra a informação."
)

# limite simples por usuário (por processo): 30 perguntas a cada 10 minutos
_hits: dict[str, deque] = defaultdict(deque)


def _rate_limit(user_id: str) -> None:
    now = time.time()
    q = _hits[user_id]
    while q and now - q[0] > 600:
        q.popleft()
    if len(q) >= 30:
        raise HTTPException(429, "Muitas perguntas seguidas. Aguarde alguns minutos.")
    q.append(now)


class AskIn(BaseModel):
    question: str = Field(min_length=2, max_length=4000)
    context: str = Field(default="", max_length=8000)


@router.get("/status")
async def status(user: CurrentUser = Depends(get_current_user)):
    """O assistente só aparece quando a chave da IA está cadastrada."""
    return {"enabled": bool(await runtime.secret("anthropic_api_key"))}


@router.post("")
async def ask(body: AskIn, user: CurrentUser = Depends(get_current_user)):
    key = await runtime.secret("anthropic_api_key")
    if not key:
        raise HTTPException(503, "O assistente de IA ainda não foi configurado. O admin da plataforma cadastra a chave em Admin → Ambiente.")
    _rate_limit(user.id)
    content = (f"Contexto da empresa (dados reais):\n{body.context}\n\n" if body.context else "") + f"Pergunta: {body.question}"
    async with httpx.AsyncClient(timeout=60) as c:
        resp = await c.post(
            "https://api.anthropic.com/v1/messages",
            headers={"x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"},
            json={"model": (await runtime.secret("anthropic_model")) or "claude-haiku-5-5", "max_tokens": 1200, "system": SYSTEM,
                  "messages": [{"role": "user", "content": content}]},
        )
    if resp.is_error:
        raise HTTPException(502, "O assistente não respondeu agora. Tente de novo em instantes.")
    data = resp.json()
    text = "".join(b.get("text", "") for b in data.get("content", []) if b.get("type") == "text")
    return {"text": text.strip()}
