import { refreshAiStatus } from '../lib/ai'
import { useCallback, useEffect, useState } from 'react'
import { Globe, ImagePlus, KeyRound, Server, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { applyPlatform, DEFAULT_NAME, getEnv } from '../lib/env'
import { resizeImage } from '../lib/image'
import { fmtDateTime } from '../lib/format'
import { Alert, Badge, Button, Card, Field, Input } from './ui'

interface Env { brand_name: string | null; brand_logo: string | null; public_url: string | null; api_url: string | null; app_urls: string[] }
interface SecretRow { name: string; hint: string; updated_at: string }

const SECRETS: { name: string; label: string; help: string; placeholder: string }[] = [
  { name: 'anthropic_api_key', label: 'Chave da Anthropic (assistente de IA)', help: 'console.anthropic.com → API Keys', placeholder: 'sk-ant-…' },
  { name: 'anthropic_model', label: 'Modelo da IA (opcional)', help: 'Em branco usa o padrão do sistema', placeholder: 'claude-haiku-5-5' },
  { name: 'cosmos_token', label: 'Token Cosmos/Bluesoft (busca de produto por código de barras)', help: 'cosmos.bluesoft.com.br → API', placeholder: 'token' },
]

/** Admin → Ambiente: nome, logo, domínios e chaves do servidor deste ambiente. */
export function EnvironmentSettings() {
  const [env, setEnv] = useState<Env | null>(null)
  const [f, setF] = useState({ brand_name: '', brand_logo: '', public_url: '', api_url: '' })
  const [secrets, setSecrets] = useState<SecretRow[]>([])
  const [vals, setVals] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const origin = window.location.origin.startsWith('http') ? window.location.origin : ''

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([supabase.rpc('admin_get_environment'), supabase.rpc('admin_list_secrets')])
    const e = a.data as Env | null
    if (e) { setEnv(e); setF({ brand_name: e.brand_name ?? '', brand_logo: e.brand_logo ?? '', public_url: e.public_url ?? '', api_url: e.api_url ?? '' }) }
    setSecrets((b.data as SecretRow[]) ?? [])
  }, [])
  useEffect(() => { load() }, [load])

  async function save() {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('admin_set_environment', { p_brand_name: f.brand_name, p_brand_logo: f.brand_logo, p_public_url: f.public_url, p_api_url: f.api_url })
    setBusy(false)
    if (error) return setMsg({ kind: 'error', text: error.message })
    setEnv(data as Env)
    applyPlatform({ brand_name: f.brand_name || DEFAULT_NAME, brand_logo: f.brand_logo || null, api_url: f.api_url || null, public_url: f.public_url || null })
    if (!f.brand_logo) getEnv().logoUrl = ''
    setMsg({ kind: 'success', text: 'Ambiente salvo. O servidor passa a usar os novos endereços em até 1 minuto.' })
  }
  async function logo(file: File | undefined) {
    if (!file) return
    try { setF({ ...f, brand_logo: await resizeImage(file, 256, 200_000) }) } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }) }
  }
  async function addOrigin(u: string) {
    const { data, error } = await supabase.rpc('register_app_url', { p_url: u })
    if (error) return setMsg({ kind: 'error', text: error.message })
    setEnv((e) => (e ? { ...e, app_urls: data as string[] } : e))
  }
  async function removeOrigin(u: string) {
    const { data } = await supabase.rpc('remove_app_url', { p_url: u })
    setEnv((e) => (e ? { ...e, app_urls: (data as string[]) ?? [] } : e))
  }
  async function saveSecret(name: string, clear = false) {
    const { data, error } = await supabase.rpc('admin_set_secret', { p_name: name, p_value: clear ? '' : (vals[name] ?? '') })
    if (error) return setMsg({ kind: 'error', text: error.message })
    setSecrets((data as SecretRow[]) ?? []); setVals({ ...vals, [name]: '' })
    setMsg({ kind: 'success', text: clear ? 'Chave removida.' : 'Chave salva. Ela fica só no servidor e não aparece de novo aqui.' })
    if (name === 'anthropic_api_key') {
      // o servidor guarda as chaves em cache por até 1 minuto
      setMsg({ kind: 'success', text: clear ? 'Chave da IA removida. O assistente some para as empresas em até 1 minuto.' : 'Chave da IA salva. O assistente aparece para as empresas em até 1 minuto.' })
      refreshAiStatus(); setTimeout(refreshAiStatus, 65_000)
    }
  }

  if (!env) return null
  const [newOrigin, setNewOrigin] = [vals.__origin ?? '', (v: string) => setVals({ ...vals, __origin: v })]
  return (
    <Card className="p-5" data-testid="env-settings">
      <p className="mb-1 flex items-center gap-2 font-semibold"><Globe size={18} className="text-brand-600" /> Ambiente</p>
      <p className="mb-4 text-sm text-slate-500">Use o mesmo sistema em outro domínio e com outro nome. Tudo aqui vale para todas as empresas deste ambiente.</p>
      {msg && <div className="mb-4"><Alert kind={msg.kind}>{msg.text}</Alert></div>}

      <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
        <Field label="Nome do sistema"><Input placeholder={DEFAULT_NAME} value={f.brand_name} onChange={(e) => setF({ ...f, brand_name: e.target.value })} data-testid="env-name" /></Field>
        <div className="flex items-end gap-2">
          {f.brand_logo ? <img src={f.brand_logo} alt="Logo" className="h-11 w-11 rounded-lg border border-slate-200 object-contain" /> : <span className="flex h-11 w-11 items-center justify-center rounded-lg border border-dashed border-slate-300 text-slate-400"><ImagePlus size={18} /></span>}
          <label className="cursor-pointer rounded-lg border border-slate-300 px-3 py-2.5 text-sm hover:bg-slate-50">Logo<input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => logo(e.target.files?.[0])} /></label>
          {f.brand_logo && <button className="p-2 text-slate-400 hover:text-red-600" onClick={() => setF({ ...f, brand_logo: '' })} aria-label="Remover logo"><Trash2 size={16} /></button>}
        </div>
      </div>
      <p className="mt-1 text-xs text-slate-500">Sem logo próprio, ficam os logos do {DEFAULT_NAME}, que mudam nas datas comemorativas.</p>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="Endereço do site"><Input placeholder={origin || 'https://app.seudominio.com.br'} value={f.public_url} onChange={(e) => setF({ ...f, public_url: e.target.value })} data-testid="env-public" /></Field>
        <Field label="Endereço do servidor (API)"><Input placeholder="https://api.seudominio.com.br" value={f.api_url} onChange={(e) => setF({ ...f, api_url: e.target.value })} data-testid="env-api" /></Field>
      </div>
      <p className="mt-1 text-xs text-slate-500">O endereço do site vai nos links para clientes e convites. O do servidor é usado pelo site e pelos provedores de pagamento (webhooks).</p>
      <Button className="mt-3" onClick={save} loading={busy} data-testid="env-save">Salvar ambiente</Button>

      <div className="mt-6 border-t border-slate-100 pt-4">
        <p className="mb-1 flex items-center gap-2 text-sm font-medium"><Server size={16} /> Domínios onde o sistema roda</p>
        <p className="mb-2 text-xs text-slate-500">O servidor só aceita chamadas desses endereços. Quando você entra como admin num domínio novo, ele é adicionado sozinho.</p>
        <ul className="mb-2 flex flex-wrap gap-2">
          {env.app_urls.map((u) => (
            <li key={u} className="flex items-center gap-1 rounded-full bg-slate-100 py-1 pl-3 pr-1 text-sm">
              {u}{u === origin && <Badge tone="green">este</Badge>}
              <button className="rounded-full p-1 text-slate-400 hover:text-red-600" onClick={() => removeOrigin(u)} aria-label={`Remover ${u}`}><Trash2 size={12} /></button>
            </li>
          ))}
          {env.app_urls.length === 0 && <li className="text-sm text-slate-400">Nenhum ainda.</li>}
        </ul>
        <div className="flex gap-2">
          <Input placeholder="https://outro.dominio.com.br" value={newOrigin} onChange={(e) => setNewOrigin(e.target.value)} />
          <Button variant="secondary" onClick={() => { addOrigin(newOrigin); setNewOrigin('') }} disabled={!newOrigin.trim()}>Adicionar</Button>
        </div>
      </div>

      <div className="mt-6 border-t border-slate-100 pt-4">
        <p className="mb-1 flex items-center gap-2 text-sm font-medium"><KeyRound size={16} /> Chaves de serviços externos</p>
        <p className="mb-3 text-xs text-slate-500">Ficam guardadas só para o servidor: ninguém consegue ler de volta pelo site. Se a mesma chave estiver no .env do servidor, a do .env vale.</p>
        <div className="flex flex-col gap-3">
          {SECRETS.map((s) => {
            const cur = secrets.find((x) => x.name === s.name)
            return (
              <div key={s.name}>
                <Field label={s.label}>
                  <div className="flex gap-2">
                    <Input type={s.name === 'anthropic_model' ? 'text' : 'password'} autoComplete="off" placeholder={cur ? `Atual: ${cur.hint}` : s.placeholder} value={vals[s.name] ?? ''} onChange={(e) => setVals({ ...vals, [s.name]: e.target.value })} data-testid={`secret-${s.name}`} />
                    <Button variant="secondary" onClick={() => saveSecret(s.name)} disabled={!(vals[s.name] ?? '').trim()}>Salvar</Button>
                    {cur && <Button variant="ghost" className="text-red-600" onClick={() => saveSecret(s.name, true)}>Remover</Button>}
                  </div>
                </Field>
                <p className="mt-1 text-xs text-slate-400">{s.help}{cur ? ` · salva em ${fmtDateTime(cur.updated_at)}` : ''}</p>
              </div>
            )
          })}
        </div>
        <p className="mt-4 text-xs text-slate-500">As credenciais do próprio Supabase (URL e chave secreta) ficam só no .env do servidor, por segurança. Para trocar o banco que este navegador usa, abra <a className="text-brand-600" href="?configurar">Configurar este ambiente</a>.</p>
      </div>
    </Card>
  )
}
