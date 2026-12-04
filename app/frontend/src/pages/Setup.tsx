import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CheckCircle2, Download, Globe, KeyRound, Server, XCircle } from 'lucide-react'
import { Alert, Button, Card, Field, Input } from '../components/ui'
import { BrandLogo } from '../lib/brand'
import { DEFAULT_NAME, clearLocal, configJson, getEnv, readLocal, saveLocal } from '../lib/env'

// Tela aberta quando o sistema roda num ambiente novo (outro domínio) sem configuração.
// Não usa o Supabase: é ela que descobre onde ele está.

type Check = { ok: boolean; text: string } | null

export function mountSetup() {
  createRoot(document.getElementById('root')!).render(<StrictMode><Setup /></StrictMode>)
}

function Setup() {
  const env = getEnv()
  const local = readLocal() ?? {}
  const origin = window.location.origin.startsWith('http') ? window.location.origin : ''
  const [f, setF] = useState({
    appName: local.appName || (env.appName !== DEFAULT_NAME ? env.appName : ''),
    supabaseUrl: local.supabaseUrl || env.supabaseUrl,
    supabaseKey: local.supabaseKey || env.supabaseKey,
    apiUrl: local.apiUrl || env.apiUrl,
    publicUrl: local.publicUrl || origin,
  })
  const [sbCheck, setSbCheck] = useState<Check>(null)
  const [apiCheck, setApiCheck] = useState<Check>(null)
  const [busy, setBusy] = useState(false)
  const lockedByHost = env.source === 'config'

  async function test(): Promise<boolean> {
    setBusy(true); setSbCheck(null); setApiCheck(null)
    const url = f.supabaseUrl.trim().replace(/\/+$/, '')
    let ok = false
    try {
      if (!/^https:\/\/[^\s/]+$/.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url)) throw new Error('Use o endereço do projeto, ex.: https://abcdefgh.supabase.co')
      const h = await fetch(`${url}/auth/v1/health`, { headers: { apikey: f.supabaseKey.trim() } })
      if (h.status === 401 || h.status === 403) throw new Error('A chave pública não foi aceita por esse projeto.')
      if (!h.ok) throw new Error(`O Supabase respondeu ${h.status}.`)
      // confirma que o banco tem as tabelas do sistema (migrações aplicadas)
      const r = await fetch(`${url}/rest/v1/rpc/get_platform_environment`, { method: 'POST', headers: { apikey: f.supabaseKey.trim(), 'Content-Type': 'application/json' }, body: '{}' })
      if (r.status === 404) throw new Error('Conectou, mas o banco ainda não tem as tabelas do sistema. Aplique as migrações da pasta supabase/migrations.')
      if (!r.ok) throw new Error(`Conectou, mas a verificação do banco falhou (${r.status}).`)
      const p = (await r.json()) as { brand_name?: string | null; api_url?: string | null } | null
      setSbCheck({ ok: true, text: `Conectado${p?.brand_name ? ` ao ambiente "${p.brand_name}"` : ''}.` })
      if (p?.api_url && !f.apiUrl) setF((x) => ({ ...x, apiUrl: p.api_url ?? '' }))
      ok = true
    } catch (e) {
      setSbCheck({ ok: false, text: e instanceof TypeError ? 'Não foi possível acessar esse endereço (confira o endereço e a internet).' : (e as Error).message })
    }
    if (ok && f.apiUrl.trim()) {
      try {
        const r = await fetch(`${f.apiUrl.trim().replace(/\/+$/, '')}/api/health`)
        setApiCheck(r.ok ? { ok: true, text: 'Servidor (API) respondendo.' } : { ok: false, text: `O servidor respondeu ${r.status}.` })
      } catch {
        setApiCheck({ ok: false, text: 'Servidor (API) não respondeu. Confira o endereço e se este domínio está liberado no CORS do backend. Você pode continuar e corrigir depois.' })
      }
    }
    setBusy(false)
    return ok
  }

  async function save() {
    if (!(await test())) return
    saveLocal({ ...f, supabaseUrl: f.supabaseUrl.trim(), supabaseKey: f.supabaseKey.trim(), apiUrl: f.apiUrl.trim(), publicUrl: f.publicUrl.trim(), appName: f.appName.trim() })
    window.location.replace(window.location.pathname)
  }

  function download() {
    const blob = new Blob([configJson(f)], { type: 'application/json' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'config.json'; a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  return (
    <div className="flex min-h-full items-center justify-center bg-slate-50 p-4">
      <Card className="w-full max-w-xl p-6">
        <div className="mb-5 flex items-center gap-3">
          <BrandLogo size={44} />
          <div>
            <h1 className="text-lg font-semibold">Configurar este ambiente</h1>
            <p className="text-sm text-slate-500">{origin ? `Primeiro acesso em ${origin}. ` : ''}Diga onde estão o banco e o servidor deste ambiente.</p>
          </div>
        </div>

        {lockedByHost && <div className="mb-4"><Alert kind="info">Este site já tem um config.json publicado pelo responsável. O que você salvar aqui vale só para este navegador.</Alert></div>}

        <div className="flex flex-col gap-4">
          <Field label="Nome do sistema neste ambiente (opcional)"><Input placeholder={DEFAULT_NAME} value={f.appName} onChange={(e) => setF({ ...f, appName: e.target.value })} data-testid="setup-name" /></Field>

          <div className="rounded-lg border border-slate-200 p-4">
            <p className="mb-3 flex items-center gap-2 text-sm font-medium"><KeyRound size={16} className="text-brand-600" /> Banco de dados (Supabase) *</p>
            <div className="flex flex-col gap-3">
              <Field label="URL do projeto"><Input placeholder="https://abcdefgh.supabase.co" value={f.supabaseUrl} onChange={(e) => setF({ ...f, supabaseUrl: e.target.value })} data-testid="setup-sb-url" /></Field>
              <Field label="Chave pública (publishable / anon)"><Input placeholder="sb_publishable_…" value={f.supabaseKey} onChange={(e) => setF({ ...f, supabaseKey: e.target.value })} data-testid="setup-sb-key" /></Field>
              <p className="text-xs text-slate-500">No painel do Supabase: Project Settings → API Keys. Use só a chave <b>pública</b>. A chave secreta nunca vai no site: ela fica no .env do servidor.</p>
              {sbCheck && <p className={`flex items-start gap-1.5 text-sm ${sbCheck.ok ? 'text-emerald-700' : 'text-red-600'}`}>{sbCheck.ok ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : <XCircle size={16} className="mt-0.5 shrink-0" />}<span data-testid="setup-sb-check">{sbCheck.text}</span></p>}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 p-4">
            <p className="mb-3 flex items-center gap-2 text-sm font-medium"><Server size={16} className="text-brand-600" /> Servidor (API) do sistema</p>
            <Field label="Endereço do backend"><Input placeholder="https://api.seudominio.com.br (vazio = mesmo domínio, em /api)" value={f.apiUrl} onChange={(e) => setF({ ...f, apiUrl: e.target.value })} /></Field>
            <p className="mt-2 text-xs text-slate-500">Usado para pagamentos, WhatsApp, convites e a API. Depois de entrar, o admin da plataforma também pode mudar em Admin → Ambiente.</p>
            {apiCheck && <p className={`mt-2 flex items-start gap-1.5 text-sm ${apiCheck.ok ? 'text-emerald-700' : 'text-amber-700'}`}>{apiCheck.ok ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : <XCircle size={16} className="mt-0.5 shrink-0" />}{apiCheck.text}</p>}
          </div>

          <Field label="Endereço público do site"><div className="relative"><Globe size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><Input className="pl-9" value={f.publicUrl} onChange={(e) => setF({ ...f, publicUrl: e.target.value })} /></div></Field>
          <p className="-mt-2 text-xs text-slate-500">Vai nos links enviados aos clientes (orçamento, pagamento, portal).</p>

          <div className="grid gap-2 sm:grid-cols-2">
            <Button variant="secondary" onClick={test} loading={busy}>Testar conexão</Button>
            <Button onClick={save} loading={busy} disabled={!f.supabaseUrl.trim() || !f.supabaseKey.trim()} data-testid="setup-save">Salvar e entrar</Button>
          </div>

          <details className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">
            <summary className="cursor-pointer font-medium">Configurar para todos os usuários deste domínio</summary>
            <p className="mt-2">Salvar aqui vale só para este navegador. Para todo mundo que acessar <b>{origin || 'este site'}</b> já entrar configurado, baixe o arquivo e publique-o na raiz do site como <code>/config.json</code> (ele só tem a chave pública).</p>
            <Button variant="secondary" className="mt-2" onClick={download} disabled={!f.supabaseUrl.trim() || !f.supabaseKey.trim()}><Download size={16} /> Baixar config.json</Button>
          </details>
          {readLocal() && <button className="text-xs text-slate-400 hover:text-slate-600" onClick={() => { clearLocal(); window.location.replace(window.location.pathname) }}>Apagar a configuração salva neste navegador</button>}
        </div>
      </Card>
    </div>
  )
}
