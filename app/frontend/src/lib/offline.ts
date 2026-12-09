// Modo sem internet do Zeferius Hub.
// • Leituras do banco (listas, telas) ficam guardadas neste aparelho: sem internet, o app mostra a última versão.
// • Alterações feitas sem internet (cadastros, edições, vendas…) entram numa fila neste aparelho e são
//   enviadas sozinhas, na mesma ordem, assim que a conexão volta.
// Funciona por dentro do cliente do Supabase (fetch próprio), então vale para todas as telas.

type Queued = { id?: number; url: string; method: string; headers: Record<string, string>; body: string | null; label: string; at: number }
export type Failed = { label: string; at: number; error: string }
type State = { online: boolean; pending: number; syncing: boolean; failed: Failed[]; lastSync: number | null }

const listeners = new Set<(s: State) => void>()
export const offlineState: State = { online: typeof navigator === 'undefined' ? true : navigator.onLine, pending: 0, syncing: false, failed: [], lastSync: null }
const emit = () => { for (const l of listeners) l({ ...offlineState }) }
export function onOffline(fn: (s: State) => void) { listeners.add(fn); fn({ ...offlineState }); return () => { listeners.delete(fn) } }

try { offlineState.failed = JSON.parse(localStorage.getItem('zh.offline.failed') || '[]') } catch { /* sem localStorage */ }
const saveFailed = () => { try { localStorage.setItem('zh.offline.failed', JSON.stringify(offlineState.failed.slice(-100))) } catch { /* cheio */ } }
export function clearFailed() { offlineState.failed = []; saveFailed(); emit() }

// ---------------------------------------------------------------- fila (IndexedDB)
function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open('zh-offline', 1)
    r.onupgradeneeded = () => { r.result.createObjectStore('queue', { keyPath: 'id', autoIncrement: true }) }
    r.onsuccess = () => res(r.result)
    r.onerror = () => rej(r.error)
  })
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db()
  return new Promise((res, rej) => { const t = d.transaction('queue', mode); const q = fn(t.objectStore('queue')); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error) })
}
const qAll = () => tx<Queued[]>('readonly', (s) => s.getAll() as IDBRequest<Queued[]>)
const qAdd = (v: Queued) => tx('readwrite', (s) => s.add(v))
const qDel = (id: number) => tx('readwrite', (s) => s.delete(id))
async function refreshCount() { try { offlineState.pending = (await qAll()).length } catch { offlineState.pending = 0 } emit() }

// ---------------------------------------------------------------- o que é alteração
/** RPCs que gravam (o resto é leitura e pode vir da cópia guardada) */
const WRITE_RPC = /^(create|save|set|delete|update|upsert|receive|stock_move|product_initial|bulk|import|mark|team_(send|create|open|mark)|delivery_set|market_|generate|replace|cancel|close|open_|edit|add|remove|approve|reject|buy|pay|register|record|apply|toggle|move|transfer|assign|send|finish|start|confirm|return|refund|adjust|request|accept|archive|restore|reorder|link|unlink)/
const NEVER_QUEUE = /^(touch_last_seen)$/
function kindOf(url: URL, method: string): 'read' | 'write' | 'skip' {
  if (!url.pathname.includes('/rest/v1/')) return 'skip' // login, arquivos, funções do servidor
  const rpc = url.pathname.match(/\/rest\/v1\/rpc\/([a-z0-9_]+)/)?.[1]
  if (rpc) return NEVER_QUEUE.test(rpc) ? 'skip' : WRITE_RPC.test(rpc) ? 'write' : 'read'
  return method === 'GET' || method === 'HEAD' ? 'read' : 'write'
}
const labelOf = (url: URL, method: string) => {
  const rpc = url.pathname.match(/\/rest\/v1\/rpc\/([a-z0-9_]+)/)?.[1]
  const table = url.pathname.split('/rest/v1/')[1]?.split('?')[0]
  return rpc ? rpc.replace(/_/g, ' ') : `${method === 'POST' ? 'novo' : method === 'DELETE' ? 'excluir' : 'editar'} · ${table}`
}

// ---------------------------------------------------------------- cópia das leituras (por usuário)
function userOf(h: Headers) {
  try { const t = (h.get('Authorization') || '').split('.')[1]; return t ? JSON.parse(atob(t.replace(/-/g, '+').replace(/_/g, '/'))).sub as string : 'anon' } catch { return 'anon' }
}
async function cacheKey(url: URL, method: string, body: string | null) {
  if (method === 'GET') return url.toString()
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body ?? ''))
  const h = [...new Uint8Array(buf)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('')
  return `${url.toString()}${url.search ? '&' : '?'}__body=${h}`
}
export async function clearOfflineData() {
  try { for (const k of await caches.keys()) if (k.startsWith('zh-data-')) await caches.delete(k) } catch { /* sem cache */ }
}

const isNetErr = (e: unknown) => e instanceof TypeError || (e instanceof DOMException && e.name !== 'AbortError')
const headersObj = (h: Headers) => { const o: Record<string, string> = {}; h.forEach((v, k) => { if (k.toLowerCase() !== 'authorization') o[k] = v }); return o }

/** fetch usado pelo cliente do Supabase */
export async function offlineFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const req = new Request(input, init)
  const url = new URL(req.url)
  const method = req.method.toUpperCase()
  const kind = kindOf(url, method)
  if (kind === 'skip' || typeof caches === 'undefined') return fetch(req)
  const body = method === 'GET' || method === 'HEAD' ? null : await req.clone().text()

  if (kind === 'read') {
    const cname = `zh-data-${userOf(req.headers)}`
    const key = await cacheKey(url, method, body)
    try {
      const res = await fetch(req)
      if (res.ok) { const copy = res.clone(); caches.open(cname).then((c) => c.put(key, copy)).catch(() => undefined) }
      if (!offlineState.online) { offlineState.online = true; emit(); syncQueue() }
      return res
    } catch (e) {
      if (!isNetErr(e)) throw e
      offlineState.online = false; emit()
      const hit = await caches.open(cname).then((c) => c.match(key)).catch(() => undefined)
      if (hit) return hit
      throw e
    }
  }

  // alteração: tenta enviar; sem internet, guarda na fila e responde como se tivesse dado certo
  const queue = async () => {
    await qAdd({ url: req.url, method, headers: headersObj(req.headers), body, label: labelOf(url, method), at: Date.now() })
    offlineState.online = false
    await refreshCount()
    const wantsObject = (req.headers.get('Accept') || '').includes('vnd.pgrst.object')
    let echo = 'null'
    if (!url.pathname.includes('/rpc/') && method !== 'DELETE' && body) {
      try { const b = JSON.parse(body); echo = JSON.stringify(wantsObject ? (Array.isArray(b) ? b[0] : b) : Array.isArray(b) ? b : [b]) } catch { echo = '[]' }
    } else if (method === 'DELETE') echo = wantsObject ? 'null' : '[]'
    return new Response(echo, { status: 200, headers: { 'Content-Type': 'application/json', 'X-Zh-Offline': '1' } })
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) return queue()
  try {
    const res = await fetch(req)
    if (!offlineState.online) { offlineState.online = true; emit(); syncQueue() }
    return res
  } catch (e) {
    if (!isNetErr(e)) throw e
    return queue()
  }
}

// ---------------------------------------------------------------- envio da fila
let getToken: () => Promise<string | null> = async () => null
export function setTokenProvider(fn: () => Promise<string | null>) { getToken = fn }
let running = false
export async function syncQueue() {
  if (running || (typeof navigator !== 'undefined' && !navigator.onLine)) return
  running = true
  try {
    const items = await qAll()
    if (!items.length) return
    offlineState.syncing = true; emit()
    const token = await getToken()
    for (const it of items) {
      let res: Response
      try {
        res = await fetch(it.url, { method: it.method, headers: { ...it.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: it.body })
      } catch { offlineState.online = false; break } // caiu de novo: tenta depois
      offlineState.online = true
      if (!res.ok) {
        let msg = `Erro ${res.status}`
        try { const j = await res.json(); msg = (j.message || j.error || msg).replace(/^.*?ERROR:\s*/, '') } catch { /* sem corpo */ }
        offlineState.failed.push({ label: it.label, at: it.at, error: msg }); saveFailed()
      }
      await qDel(it.id!)
      await refreshCount()
    }
    offlineState.lastSync = Date.now()
  } finally {
    running = false; offlineState.syncing = false; await refreshCount()
    if (offlineState.pending === 0 && typeof window !== 'undefined') window.dispatchEvent(new Event('zh-synced'))
  }
}

export function startOffline() {
  if (typeof window === 'undefined') return
  window.addEventListener('online', () => { offlineState.online = true; emit(); syncQueue() })
  window.addEventListener('offline', () => { offlineState.online = false; emit() })
  refreshCount().then(() => syncQueue())
  // de tempos em tempos, caso o evento "online" não chegue
  window.setInterval(() => { if (offlineState.pending > 0) syncQueue() }, 30_000)
}
