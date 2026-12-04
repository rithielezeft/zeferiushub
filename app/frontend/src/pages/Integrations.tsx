import { useEffect, useState } from 'react'
import { apiBaseForDocs } from '../lib/env'
import { Link } from 'react-router-dom'
import { CheckCircle2, ExternalLink, KeyRound, Receipt } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { fmtDateTime } from '../lib/format'
import { Alert, Badge, Button, Card, Field, Input, PageHeader, Select } from '../components/ui'
import { WhatsAppIntegration } from '../components/WhatsAppIntegration'

export interface Integration {
  provider: string
  environment: 'sandbox' | 'producao'
  enabled: boolean
  has_key: boolean
  key_hint: string | null
  has_webhook_secret?: boolean
  webhook_secret?: string | null
  settings: { service_code?: string; iss_rate?: number; [k: string]: unknown }
  updated_at: string
}

export function useNfseIntegration() {
  const { current } = useAuth()
  const [integ, setInteg] = useState<Integration | null | undefined>(undefined)
  useEffect(() => {
    if (!current) return
    supabase.rpc('get_integration', { p_tenant: current.tenant.id, p_provider: 'notaas' }).then(({ data }) => setInteg((data as Integration | null) ?? null))
  }, [current])
  return integ
}

export default function Integrations() {
  const { current, hasPaidPlan } = useAuth()
  const [integ, setInteg] = useState<Integration | null | undefined>(undefined)
  const [form, setForm] = useState({ api_key: '', environment: 'sandbox', enabled: true, service_code: '', iss_rate: '', webhook_secret: '' })
  const [msg, setMsg] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  async function load() {
    if (!current) return
    const { data } = await supabase.rpc('get_integration', { p_tenant: current.tenant.id, p_provider: 'notaas' })
    const i = (data as Integration | null) ?? null
    setInteg(i)
    if (i) setForm((f) => ({ ...f, api_key: '', environment: i.environment, enabled: i.enabled, service_code: i.settings.service_code ?? '', iss_rate: i.settings.iss_rate != null ? String(i.settings.iss_rate) : '', webhook_secret: i.webhook_secret ?? '' }))
  }
  useEffect(() => { load() }, [current])

  async function save() {
    if (!current) return
    if (!integ?.has_key && !form.api_key.trim()) return setMsg({ kind: 'error', text: 'Cole a chave de API da sua conta Notaas.' })
    setBusy(true)
    setMsg(null)
    const { error } = await supabase.rpc('save_integration', {
      p_tenant: current.tenant.id, p_provider: 'notaas', p_api_key: form.api_key.trim() || null, p_environment: form.environment, p_enabled: form.enabled,
      p_settings: { service_code: form.service_code.trim(), iss_rate: Number(form.iss_rate.replace(',', '.')) || 0, webhook_secret: form.webhook_secret.trim() || undefined },
    })
    setBusy(false)
    if (error) return setMsg({ kind: 'error', text: error.message || 'Não foi possível salvar.' })
    setMsg({ kind: 'success', text: 'Integração salva. A chave fica guardada com segurança e não pode ser lida de volta, nem por você.' })
    load()
  }

  async function disconnect() {
    if (!current || !confirm('Desconectar a Notaas? A chave será apagada.')) return
    await supabase.rpc('remove_integration', { p_tenant: current.tenant.id, p_provider: 'notaas' })
    setForm({ api_key: '', environment: 'sandbox', enabled: true, service_code: '', iss_rate: '', webhook_secret: '' })
    load()
  }

  const apiBase = apiBaseForDocs()

  return (
    <>
      <PageHeader title="Integrações" subtitle="Conecte serviços da sua própria conta" />
      <p className="mb-4 text-sm text-slate-500">Formas de receber dos clientes ficam em <Link to="/empresa/recebimentos" className="text-brand-600 hover:underline">Empresa → Recebimentos</Link>. Chaves de API, conexões com outros sistemas e webhooks ficam em <Link to="/empresa/api" className="text-brand-600 hover:underline">Empresa → API e conexões</Link>.</p>
      <div className="mb-4"><WhatsAppIntegration /></div>
      <Card className="p-5">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><Receipt size={22} /></span>
            <div>
              <p className="font-semibold">Notaas · Nota fiscal de serviço (NFS-e)</p>
              <p className="text-sm text-slate-500">Emita a NFS-e direto da ordem de serviço fechada. A conta Notaas é sua: você contrata, e as notas saem no seu CNPJ.</p>
            </div>
          </div>
          {integ?.has_key ? <Badge tone={integ.enabled ? 'green' : 'slate'}>{integ.enabled ? 'Conectada' : 'Desativada'}</Badge> : <Badge>Não conectada</Badge>}
        </div>

        {!hasPaidPlan && <div className="mb-4"><Alert kind="info">A emissão de nota fiscal faz parte dos planos pagos.</Alert></div>}

        <ol className="mb-5 grid gap-2 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
          <li><b>1.</b> Crie sua conta em <a href="https://www.notaas.com.br" target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-brand-600 hover:underline">notaas.com.br <ExternalLink size={12} /></a>. Segundo o site deles, o plano gratuito tem 20 notas por mês para 1 CNPJ.</li>
          <li><b>2.</b> No painel da Notaas, cadastre seu certificado digital A1 e gere a <b>chave de API</b> (use a de homologação para testar).</li>
          <li><b>3.</b> Cole a chave abaixo, informe o código do serviço e a alíquota de ISS e clique em Salvar.</li>
          <li><b>4.</b> Feche uma OS e use <b>Emitir NFS-e</b>. Comece em homologação; passe para produção quando a primeira nota de teste sair certa.</li>
        </ol>

        {msg && <div className="mb-4"><Alert kind={msg.kind}>{msg.text}</Alert></div>}

        <div className="flex flex-col gap-4">
          <Field label={integ?.has_key ? `Chave de API (atual: ${integ.key_hint}) — deixe em branco para manter` : 'Chave de API *'}>
            <div className="relative">
              <KeyRound size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <Input type="password" autoComplete="off" placeholder="ntaas_…" value={form.api_key} onChange={(e) => setForm({ ...form, api_key: e.target.value })} className="pl-9" />
            </div>
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Ambiente">
              <Select value={form.environment} onChange={(e) => setForm({ ...form, environment: e.target.value })}>
                <option value="sandbox">Homologação (teste)</option>
                <option value="producao">Produção (nota válida)</option>
              </Select>
            </Field>
            <Field label="Código do serviço (LC 116) *"><Input placeholder="Ex.: 010501" value={form.service_code} onChange={(e) => setForm({ ...form, service_code: e.target.value })} /></Field>
            <Field label="Alíquota de ISS (%)"><Input inputMode="decimal" placeholder="Ex.: 2" value={form.iss_rate} onChange={(e) => setForm({ ...form, iss_rate: e.target.value })} /></Field>
          </div>
          <Field label="Segredo do webhook (opcional)">
            <Input type="password" autoComplete="off" value={form.webhook_secret} onChange={(e) => setForm({ ...form, webhook_secret: e.target.value })} placeholder="Para confirmar automaticamente quando a nota for autorizada" />
          </Field>
          {current && (
            <p className="-mt-2 break-all text-xs text-slate-500">URL do webhook para cadastrar na Notaas: <code>{apiBase}/api/webhooks/notaas/{current.tenant.id}</code></p>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} className="h-5 w-5" />
            Integração ativa
          </label>
          <p className="text-xs text-slate-500">O código do serviço e a alíquota dependem do seu município e da sua atividade. Confirme com seu contador.</p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            {integ?.has_key ? <Button variant="ghost" onClick={disconnect} className="text-red-600">Desconectar</Button> : <span />}
            <Button onClick={save} loading={busy}><CheckCircle2 size={16} /> Salvar integração</Button>
          </div>
          {integ?.updated_at && <p className="text-right text-xs text-slate-400">Atualizada em {fmtDateTime(integ.updated_at)}</p>}
        </div>
      </Card>
    </>
  )
}
