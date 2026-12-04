import { supabase } from './supabase'
import { apiBase } from './env'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** Chama o backend FastAPI enviando o token da sessão do Supabase. */
export async function api<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  const res = await fetch(`${apiBase()}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  })
  if (res.status === 204) return undefined as T
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const msg = typeof body?.detail === 'string' ? body.detail : 'Erro ao comunicar com o servidor'
    throw new ApiError(res.status, msg)
  }
  return body as T
}
