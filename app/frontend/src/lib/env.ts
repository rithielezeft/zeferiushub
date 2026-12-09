// Ambiente em que o sistema está rodando. O mesmo build funciona em qualquer domínio:
//  1) /config.json no próprio site (vale para todos os usuários daquele domínio)
//  2) configuração feita na tela "Configurar este ambiente" (fica salva neste navegador)
//  3) variáveis VITE_* do build (desenvolvimento)
// Depois do login, nome, logo e endereço da API vêm do banco (Admin → Ambiente).

export const DEFAULT_NAME = 'Zeferius Hub'
const LOCAL_KEY = 'zh.env'

export interface AppEnv {
  supabaseUrl: string
  supabaseKey: string
  apiUrl: string
  publicUrl: string
  appName: string
  logoUrl: string
  source: 'config' | 'local' | 'build' | 'none'
}
type Partial_ = Partial<Omit<AppEnv, 'source'>>

const clean = (s: unknown) => (typeof s === 'string' ? s.trim().replace(/\/+$/, '') : '')
const fromObj = (o: Record<string, unknown> | null | undefined): Partial_ => (o ? {
  supabaseUrl: clean(o.supabaseUrl ?? o.supabase_url), supabaseKey: clean(o.supabaseKey ?? o.supabase_key ?? o.supabasePublishableKey),
  apiUrl: clean(o.apiUrl ?? o.api_url), publicUrl: clean(o.publicUrl ?? o.public_url), appName: typeof o.appName === 'string' ? o.appName.trim() : typeof o.app_name === 'string' ? (o.app_name as string).trim() : '',
  logoUrl: clean(o.logoUrl ?? o.logo_url),
} : {})

const env: AppEnv = { supabaseUrl: '', supabaseKey: '', apiUrl: '', publicUrl: '', appName: DEFAULT_NAME, logoUrl: '', source: 'none' }
const listeners = new Set<() => void>()

export const getEnv = (): AppEnv => env
export const isConfigured = () => !!(env.supabaseUrl && env.supabaseKey)
export const onEnvChange = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb) } }
// título da aba: a página pode definir o próprio (ex.: "Criar conta grátis | Nome"); sem isso, só o nome do sistema
let pageTitle: ((name: string) => string) | null = null
const refreshTitle = () => { if (typeof document !== 'undefined') document.title = pageTitle ? pageTitle(env.appName) : env.appName }
export function setPageTitle(fn: ((name: string) => string) | null) { pageTitle = fn; refreshTitle() }
const notify = () => { refreshTitle(); listeners.forEach((cb) => cb()) }

const origin = () => (typeof window !== 'undefined' && window.location.origin.startsWith('http') ? window.location.origin : '')
/** Endereço do site para links enviados a clientes (orçamento, pagamento, portal). */
export const publicBase = () => (env.publicUrl || origin()).replace(/\/$/, '')
/** Endereço do backend. Vazio = mesmo domínio do site (proxy /api). */
export const apiBase = () => env.apiUrl.replace(/\/$/, '')
/** Para mostrar em telas de instrução quando ainda não há endereço. */
export const apiBaseForDocs = () => apiBase() || origin() || 'https://api.seudominio.com.br'
export const appName = () => env.appName || DEFAULT_NAME

export function readLocal(): Partial_ | null {
  try { const raw = localStorage.getItem(LOCAL_KEY); return raw ? fromObj(JSON.parse(raw)) : null } catch { return null }
}
export function saveLocal(v: Partial_) {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(v)) } catch { /* sem armazenamento */ }
}
export function clearLocal() { try { localStorage.removeItem(LOCAL_KEY) } catch { /* nada */ } }

function apply(p: Partial_, source: AppEnv['source']) {
  for (const [k, v] of Object.entries(p)) if (v) (env as unknown as Record<string, string>)[k] = v
  if (p.supabaseUrl && p.supabaseKey) env.source = source
}

/** Lê a configuração antes de o app abrir. */
export async function loadEnv(): Promise<AppEnv> {
  apply(fromObj({
    supabaseUrl: import.meta.env.VITE_SUPABASE_URL, supabaseKey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    apiUrl: import.meta.env.VITE_API_URL, publicUrl: import.meta.env.VITE_PUBLIC_URL, appName: import.meta.env.VITE_APP_NAME,
  }), 'build')
  const local = readLocal()
  if (local) apply(local, 'local')
  if (origin()) {
    try {
      const r = await fetch('/config.json', { cache: 'no-store' })
      const ct = r.headers.get('content-type') || ''
      if (r.ok && ct.includes('json')) apply(fromObj(await r.json()), 'config')
    } catch { /* sem config.json */ }
  }
  refreshTitle()
  return env
}

/** Dados do ambiente salvos no banco pelo admin da plataforma (nome, logo, API). */
export function applyPlatform(p: { brand_name?: string | null; brand_logo?: string | null; api_url?: string | null; public_url?: string | null } | null) {
  if (!p) return
  const local = readLocal() ?? {}
  if (p.brand_name) env.appName = p.brand_name
  if (p.brand_logo) env.logoUrl = p.brand_logo
  // o que foi definido no config.json/neste navegador tem prioridade
  if (p.api_url && !(env.source === 'config' && env.apiUrl) && !local.apiUrl) env.apiUrl = p.api_url
  if (p.public_url && !env.publicUrl) env.publicUrl = p.public_url
  notify()
}

export function configJson(v: Partial_) {
  return JSON.stringify({ appName: v.appName || undefined, supabaseUrl: v.supabaseUrl, supabaseKey: v.supabaseKey, apiUrl: v.apiUrl || undefined, publicUrl: v.publicUrl || undefined }, null, 2)
}
