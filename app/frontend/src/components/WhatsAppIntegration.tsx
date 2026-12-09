import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiBaseForDocs } from '../lib/env'
import { CheckCircle2, Copy, ExternalLink, KeyRound, Lock, MessageCircle, Send } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { fmtDateTime } from '../lib/format'
import { Alert, Badge, Button, Card, Field, Input, Select } from './ui'
import type { Integration } from '../pages/Integrations'

/** Mensagens automáticas: nome do modelo aprovado na Meta + o que entra em cada {{n}}. */
export const WA_AUTOMATIONS = [
  { key: 'order_done', label: 'Serviço concluído', when: 'Quando uma ordem de serviço é concluída', vars: ['nome do cliente', 'nº da OS', 'título', 'nome da empresa'] },
  { key: 'charge_created', label: 'Cobrança gerada', when: 'Quando você gera uma cobrança Pix ou link para o cliente', vars: ['nome do cliente', 'valor', 'descrição', 'código do link de pagamento', 'nome da empresa'] },
  { key: 'appointment_reminder', label: 'Lembrete de horário', when: 'Um dia antes do agendamento ou da OS marcada, às 9h', vars: ['nome do cliente', 'data e hora', 'título', 'nome da empresa'] },
  { key: 'sale_receipt', label: 'Comprovante de venda', when: 'Quando uma venda da frente de caixa tem cliente', vars: ['nome do cliente', 'nº da venda', 'total', 'nome da empresa'] },
] as const

interface WaSettings { phone_number_id?: string; waba_id?: string; display_phone?: string; language?: string; templates?: Record<string, string>; automations?: Record<string, boolean> }
interface OutboxRow { id: string; kind: string; to_phone: string; template: string | null; status: string; error: string | null; created_at: string }

const STATUS: Record<string, { label: string; tone: 'slate' | 'green' | 'amber' | 'red' | 'blue' }> = {
  queued: { label: 'Na fila', tone: 'slate' }, sending: { label: 'Enviando', tone: 'blue' }, sent: { label: 'Enviada', tone: 'blue' },
  delivered: { label: 'Entregue', tone: 'green' }, read: { label: 'Lida', tone: 'green' }, failed: { label: 'Falhou', tone: 'red' }, skipped: { label: 'Ignorada', tone: 'amber' },
}

/** WhatsApp oficial: só nos planos Negócios e Empresarial. */
export const waPlanAllowed = (plan?: string | null) => plan === 'negocios' || plan === 'empresarial'

export function WhatsAppIntegration() {
  const { current } = useAuth()
  const waAllowed = waPlanAllowed(current?.tenant.plan)
  const [integ, setInteg] = useState<(Integration & { has_app_secret?: boolean }) | null | undefined>(undefined)
  const [f, setF] = useState({ token: '', phone_number_id: '', waba_id: '', display_phone: '', language: 'pt_BR', app_secret: '', enabled: true })
  const [tpl, setTpl] = useState<Record<string, string>>({})
  const [auto, setAuto] = useState<Record<string, boolean>>({})
  const [msg, setMsg] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [log, setLog] = useState<OutboxRow[]>([])
  const [testTo, setTestTo] = useState('')

  const load = useCallback(async () => {
    if (!current) return
    const { data } = await supabase.rpc('get_integration', { p_tenant: current.tenant.id, p_provider: 'whatsapp' })
    const i = (data as (Integration & { has_app_secret?: boolean }) | null) ?? null
    setInteg(i)
    if (i) {
      const s = i.settings as WaSettings
      setF((x) => ({ ...x, token: '', app_secret: '', phone_number_id: s.phone_number_id ?? '', waba_id: s.waba_id ?? '', display_phone: s.display_phone ?? '', language: s.language ?? 'pt_BR', enabled: i.enabled }))
      setTpl(s.templates ?? {}); setAuto(s.automations ?? {})
    }
    const { data: rows } = await supabase.from('whatsapp_outbox').select('id, kind, to_phone, template, status, error, created_at')
      .eq('tenant_id', current.tenant.id).order('created_at', { ascending: false }).limit(20)
    setLog((rows as OutboxRow[]) ?? [])
  }, [current])
  useEffect(() => { load() }, [load])

  async function save() {
    if (!current) return
    if (!integ?.has_key && !f.token.trim()) return setMsg({ kind: 'error', text: 'Cole o token de acesso permanente da sua conta Meta.' })
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc('save_integration', {
      p_tenant: current.tenant.id, p_provider: 'whatsapp', p_api_key: f.token.trim() || null, p_environment: 'producao', p_enabled: f.enabled,
      p_settings: { phone_number_id: f.phone_number_id.trim(), waba_id: f.waba_id.trim(), display_phone: f.display_phone.trim(), language: f.language,
        templates: Object.fromEntries(Object.entries(tpl).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v)), automations: auto,
        app_secret: f.app_secret.trim() || undefined },
    })
    setBusy(false)
    if (error) return setMsg({ kind: 'error', text: error.message })
    setMsg({ kind: 'success', text: 'WhatsApp salvo. O token e o segredo do app ficam guardados com segurança e não podem ser lidos de volta.' })
    load()
  }

  async function test() {
    if (!current) return
    const { error } = await supabase.rpc('wa_send', { p_tenant: current.tenant.id, p_phone: testTo, p_text: null, p_template: 'hello_world', p_params: [] })
    if (error) return setMsg({ kind: 'error', text: error.message })
    setMsg({ kind: 'info', text: 'Mensagem de teste (modelo hello_world, em inglês) colocada na fila. Ela sai em alguns segundos.' })
    load()
  }

  async function disconnect() {
    if (!current || !confirm('Desconectar o WhatsApp? O token será apagado.')) return
    await supabase.rpc('remove_integration', { p_tenant: current.tenant.id, p_provider: 'whatsapp' })
    load()
  }

  const apiBase = apiBaseForDocs()
  const hookUrl = current ? `${apiBase}/api/webhooks/whatsapp/${current.tenant.id}` : ''
  const copy = (t: string) => navigator.clipboard?.writeText(t).catch(() => undefined)

  return (
    <Card className="p-5" data-testid="wa-card">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-green-50 text-green-700"><MessageCircle size={22} /></span>
          <div>
            <p className="font-semibold">WhatsApp (API oficial da Meta)</p>
            <p className="text-sm text-slate-500">As mensagens saem do número da sua empresa, pela sua conta Meta. Os custos de conversa são cobrados pela Meta direto de você.</p>
          </div>
        </div>
        {integ?.has_key ? <Badge tone={integ.enabled ? 'green' : 'slate'}>{integ.enabled ? 'Conectado' : 'Desativado'}</Badge> : <Badge>Não conectado</Badge>}
      </div>

      {!waAllowed ? (
        <div className="rounded-xl bg-gradient-to-br from-green-50 to-emerald-50 p-5 ring-1 ring-green-100" data-testid="wa-locked">
          <div className="flex items-start gap-3">
            <Lock size={20} className="mt-0.5 shrink-0 text-green-700" />
            <div>
              <p className="font-semibold text-slate-800">Disponível nos planos Negócios e Empresarial</p>
              <p className="mt-1 text-sm text-slate-600">Conecte o número oficial da sua empresa e envie avisos automáticos de serviço concluído, cobranças com link de pagamento, lembretes de horário e comprovantes de venda. Converse com os clientes pelo Atendimento.</p>
              <Link to="/empresa/planos" className="mt-3 inline-flex items-center gap-1 rounded-lg bg-green-700 px-4 py-2 text-sm font-medium text-white hover:bg-green-800" data-testid="wa-upgrade">Ver planos</Link>
              {integ?.has_key && <button onClick={disconnect} className="ml-3 text-sm text-red-600 hover:underline">Desconectar o WhatsApp salvo</button>}
            </div>
          </div>
        </div>
      ) : (<>

      <ol className="mb-5 grid gap-2 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
        <li><b>1.</b> Em <a href="https://developers.facebook.com/apps" target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-brand-600 hover:underline">developers.facebook.com <ExternalLink size={12} /></a>, crie um app do tipo Empresa e adicione o produto <b>WhatsApp</b>.</li>
        <li><b>2.</b> Em WhatsApp → Configuração da API, copie o <b>ID do número de telefone</b> e o <b>ID da conta do WhatsApp Business</b>.</li>
        <li><b>3.</b> No Gerenciador de Negócios, crie um <b>usuário do sistema</b> e gere um <b>token permanente</b> com as permissões <code>whatsapp_business_messaging</code> e <code>whatsapp_business_management</code>.</li>
        <li><b>4.</b> Crie e aprove os <b>modelos de mensagem</b> (templates) no WhatsApp Manager. Fora da janela de 24h, a Meta só entrega mensagens com modelo aprovado.</li>
        <li><b>5.</b> Em Webhooks, cole a URL e o token de verificação abaixo e assine o campo <b>messages</b> para ver entregue/lida.</li>
      </ol>

      {msg && <div className="mb-4"><Alert kind={msg.kind}>{msg.text}</Alert></div>}

      <div className="flex flex-col gap-4">
        <Field label={integ?.has_key ? `Token de acesso (atual: ${integ.key_hint}) — deixe em branco para manter` : 'Token de acesso permanente *'}>
          <div className="relative">
            <KeyRound size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input type="password" autoComplete="off" placeholder="EAAG…" value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} className="pl-9" data-testid="wa-token" />
          </div>
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="ID do número de telefone *"><Input inputMode="numeric" value={f.phone_number_id} onChange={(e) => setF({ ...f, phone_number_id: e.target.value })} data-testid="wa-phone-id" /></Field>
          <Field label="ID da conta WhatsApp Business"><Input inputMode="numeric" value={f.waba_id} onChange={(e) => setF({ ...f, waba_id: e.target.value })} /></Field>
          <Field label="Número exibido"><Input placeholder="+55 11 99999-9999" value={f.display_phone} onChange={(e) => setF({ ...f, display_phone: e.target.value })} /></Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Idioma dos modelos">
            <Select value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })}>
              <option value="pt_BR">Português (Brasil) — pt_BR</option><option value="en_US">Inglês — en_US</option><option value="es">Espanhol — es</option>
            </Select>
          </Field>
          <Field label={integ?.has_app_secret ? 'Chave secreta do app (guardada) — em branco para manter' : 'Chave secreta do app (para validar o webhook)'}>
            <Input type="password" autoComplete="off" value={f.app_secret} onChange={(e) => setF({ ...f, app_secret: e.target.value })} />
          </Field>
        </div>

        {integ?.webhook_secret && (
          <div className="rounded-lg border border-slate-200 p-3 text-xs text-slate-600">
            <div className="flex items-center justify-between gap-2"><span className="break-all">URL do webhook: <code>{hookUrl}</code></span><button onClick={() => copy(hookUrl)} aria-label="Copiar URL"><Copy size={14} /></button></div>
            <div className="mt-1 flex items-center justify-between gap-2"><span className="break-all">Token de verificação: <code>{integ.webhook_secret}</code></span><button onClick={() => copy(integ.webhook_secret ?? '')} aria-label="Copiar token"><Copy size={14} /></button></div>
          </div>
        )}

        <div>
          <p className="mb-2 text-sm font-medium">Mensagens automáticas</p>
          <div className="flex flex-col gap-3">
            {WA_AUTOMATIONS.map((a) => (
              <div key={a.key} className="rounded-lg border border-slate-200 p-3">
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5 h-5 w-5" checked={!!auto[a.key]} onChange={(e) => setAuto({ ...auto, [a.key]: e.target.checked })} data-testid={`wa-auto-${a.key}`} />
                  <span><b>{a.label}</b><span className="block text-xs text-slate-500">{a.when}</span></span>
                </label>
                {auto[a.key] && (
                  <div className="mt-2">
                    <Input placeholder="Nome do modelo aprovado na Meta (ex.: servico_concluido)" value={tpl[a.key] ?? ''} onChange={(e) => setTpl({ ...tpl, [a.key]: e.target.value })} data-testid={`wa-tpl-${a.key}`} />
                    <p className="mt-1 text-xs text-slate-500">Variáveis enviadas na ordem: {a.vars.map((v, i) => `{{${i + 1}}} ${v}`).join(' · ')}</p>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} className="h-5 w-5" /> WhatsApp ativo
        </label>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          {integ?.has_key ? <Button variant="ghost" onClick={disconnect} className="text-red-600">Desconectar</Button> : <span />}
          <Button onClick={save} loading={busy} data-testid="wa-save"><CheckCircle2 size={16} /> Salvar WhatsApp</Button>
        </div>

        {integ?.has_key && (
          <div className="flex flex-col gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:items-end">
            <Field label="Enviar teste para"><Input placeholder="(11) 99999-9999" value={testTo} onChange={(e) => setTestTo(e.target.value)} /></Field>
            <Button variant="secondary" onClick={test} disabled={!testTo.trim()}><Send size={16} /> Enviar teste</Button>
          </div>
        )}

        {log.length > 0 && (
          <div className="border-t border-slate-100 pt-4">
            <p className="mb-2 text-sm font-medium">Últimas mensagens</p>
            <ul className="divide-y divide-slate-100 text-sm">
              {log.map((r) => (
                <li key={r.id} className="flex items-start justify-between gap-2 py-2">
                  <span className="min-w-0">
                    <span className="block">{WA_AUTOMATIONS.find((a) => a.key === r.kind)?.label ?? (r.kind === 'test' ? 'Teste' : 'Manual')} → +{r.to_phone}</span>
                    <span className="block text-xs text-slate-500">{fmtDateTime(r.created_at)}{r.template ? ` · modelo ${r.template}` : ''}</span>
                    {r.error && <span className="block break-words text-xs text-red-600">{r.error}</span>}
                  </span>
                  <Badge tone={STATUS[r.status]?.tone ?? 'slate'}>{STATUS[r.status]?.label ?? r.status}</Badge>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      </>)}
    </Card>
  )
}
