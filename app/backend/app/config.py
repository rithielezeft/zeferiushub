import os
from functools import lru_cache

from dotenv import load_dotenv

load_dotenv()


def _required(name: str) -> str:
    value = os.getenv(name, "").strip()
    if not value:
        raise RuntimeError(f"Variável de ambiente obrigatória ausente: {name}")
    return value


class Settings:
    def __init__(self) -> None:
        self.supabase_url = _required("SUPABASE_URL").rstrip("/")
        self.supabase_secret_key = _required("SUPABASE_SECRET_KEY")
        self.supabase_jwks_url = os.getenv(
            "SUPABASE_JWKS_URL", f"{self.supabase_url}/auth/v1/.well-known/jwks.json"
        )
        # usada nas chamadas feitas "como o usuário" (RLS aplicada); sem ela, usa a secret key só como apikey
        self.supabase_publishable_key = os.getenv("SUPABASE_PUBLISHABLE_KEY", "").strip() or self.supabase_secret_key
        # endereço público deste backend (para os provedores de pagamento chamarem os webhooks)
        self.api_public_url = os.getenv("API_PUBLIC_URL", "").strip().rstrip("/")
        self.frontend_url = os.getenv("FRONTEND_URL", "http://localhost:5173").rstrip("/")
        self.cors_origins = [
            o.strip() for o in os.getenv("CORS_ORIGINS", self.frontend_url).split(",") if o.strip()
        ]

    @property
    def jwt_issuer(self) -> str:
        return f"{self.supabase_url}/auth/v1"


# Usuários permitidos por plano (proposta: Inicial → Empresarial)
PLAN_USER_LIMITS: dict[str, int] = {
    "gratis": 1,
    "inicial": 1,
    "profissional": 3,
    "negocios": 10,
    "empresarial": 30,
}


@lru_cache
def get_settings() -> Settings:
    return Settings()
