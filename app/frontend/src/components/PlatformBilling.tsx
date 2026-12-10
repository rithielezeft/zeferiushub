import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CreditCard, Save, Tag } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { brl, num } from '../lib/format'
import { usePlatformPlans, type PlatformPlan } from '../pages/Plans'
import { Alert, Badge, Button, Card, Field, Input, Select, Textarea } from './ui'
import { BRAND_NAME, BrandLogo, SEASONS, seasonFor, type Season } from '../lib/brand'

const PROVIDER_LABEL: Record<string, string> = { pix: 'Pix na chave', mercadopago: 'Mercado Pago', infinitepay: 'InfinitePay', asaas: 'Asaas' }

interface BillingOptions {
  billing_tenant_id: string | null; billing_provider: string; grace_days: number; tenant_name: string | null
  providers: string[]; my_tenants: { id: string; name: string }[]
}

/** Admin da plataforma: preços dos planos e onde a plataforma recebe as assinaturas. */
export function PlatformBilling() {
  const { plans, reload } = usePlatformPlans(true)
  const [opt, setOpt] = useState<BillingOptions | null>(null)
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [editing, setEditing] = useState<PlatformPlan | null>(null)

  async function loadOpt() {
    const { data } = await supabase.rpc('platform_billing_options')
    setOpt((data as BillingOptions) ?? null)
  }
  useEffect(() => { loadOpt() }, [])

  async function saveSettings(values: Partial<{ billing_tenant_id: string | null; billing_provider: string; grace_days: number; support_whatsapp: string | null; support_email: string | null }>) {
    setMsg(null)
    const { error } = await supabase.from('platform_settings').update({ ...values, updated_at: new Date().toISOString() }).eq('id', true)
    if (error) return setMsg({ kind: 'error', text: 'Não foi possível salvar.' })
    setMsg({ kind: 'success', text: 'Configuração de cobrança salva.' })
    loadOpt()
  }

  return (
    <div className="mb-5 grid gap-4 lg:grid-cols-2">
      <Card className="p-4" data-testid="platform-billing">
        <p className="mb-1 flex items-center gap-2 font-medium"><CreditCard size={18} className="text-brand-600" /> Onde a plataforma recebe</p>
        <p className="mb-3 text-sm text-slate-500">As assinaturas são cobradas com as formas de recebimento de uma empresa sua. O plano é liberado sozinho quando o pagamento é confirmado.</p>
        {msg && <div className="mb-3"><Alert kind={msg.kind}>{msg.text}</Alert></div>}
        {!opt ? <p className="text-sm text-slate-400">Carregando…</p> : (
          <div className="flex flex-col gap-3">
            <Field label="Empresa que recebe">
              <Select value={opt.billing_tenant_id ?? ''} onChange={(e) => saveSettings({ billing_tenant_id: e.target.value || null })}>
                <option value="">Nenhuma (pedidos ativados à mão)</option>
                {opt.my_tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </Select>
            </Field>
            <Field label="Forma de recebimento">
              <Select value={opt.billing_provider} onChange={(e) => saveSettings({ billing_provider: e.target.value })} disabled={!opt.billing_tenant_id}>
                {['pix', 'mercadopago', 'infinitepay', 'asaas'].map((p) => (
                  <option key={p} value={p}>{PROVIDER_LABEL[p]}{opt.providers.includes(p) ? '' : ' (não conectado)'}</option>
                ))}
              </Select>
            </Field>
            {opt.billing_tenant_id && !opt.providers.includes(opt.billing_provider) && (
              <Alert kind="info">
                {PROVIDER_LABEL[opt.billing_provider]} ainda não está conectado em {opt.tenant_name}. Enquanto isso, as contratações viram pedidos para você ativar.{' '}
                <Link to="/empresa/recebimentos?aba=formas" className="font-medium underline">Conectar agora</Link> (com {opt.tenant_name} selecionada).
              </Alert>
            )}
            <Field label="Dias de tolerância após o vencimento do plano">
              <Input type="number" min={0} max={60} defaultValue={opt.grace_days} onBlur={(e) => saveSettings({ grace_days: Math.max(0, Math.min(60, Math.round(num(e.target.value)))) })} />
            </Field>
            <p className="text-xs text-slate-500">Passada a tolerância sem pagamento, a empresa é bloqueada e vê a tela de planos para renovar. Empresas protegidas nunca são bloqueadas.</p>
            <SupportContact onSave={saveSettings} />
          </div>
        )}
      </Card>

      <Card className="p-4" data-testid="platform-plans">
        <p className="mb-3 flex items-center gap-2 font-medium"><Tag size={18} className="text-brand-600" /> Planos e preços</p>
        <div className="flex flex-col divide-y divide-slate-100">
          {(plans ?? []).map((p) => (
            <button key={p.plan} onClick={() => setEditing(p)} className="flex items-center justify-between gap-3 py-2.5 text-left hover:bg-slate-50" aria-label={`Editar plano ${p.name}`}>
              <span>
                <span className="flex items-center gap-2 font-medium">{p.name}{p.highlight && <Badge tone="blue">Destaque</Badge>}{!p.active && <Badge>Oculto</Badge>}{p.api_access && <Badge tone="green">API</Badge>}</span>
                <span className="text-xs text-slate-500">até {p.user_limit} usuário(s) · {p.who}</span>
              </span>
              <span className="text-right text-sm">
                <span className="block font-semibold">{brl(Number(p.price_monthly))}/mês</span>
                {p.price_yearly ? <span className="block text-xs text-slate-500">{brl(Number(p.price_yearly))}/ano</span> : null}
              </span>
            </button>
          ))}
        </div>
      </Card>
      <Card className="p-4 lg:col-span-2" data-testid="brand-seasons">
        <p className="mb-1 font-medium">Logos comemorativos (marca padrão {BRAND_NAME})</p>
        <p className="mb-3 text-sm text-slate-500">O logo troca sozinho em cada período e volta ao padrão depois. Hoje está aparecendo: <b>{SEASONS[seasonFor()].label}</b>.</p>
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
          {(Object.keys(SEASONS) as Season[]).map((k) => (
            <div key={k} className={`flex flex-col items-center gap-1 rounded-xl p-2 text-center ${seasonFor() === k ? 'bg-brand-50 ring-2 ring-brand-200' : ''}`}>
              <BrandLogo size={72} season={k} />
              <span className="text-xs font-medium">{SEASONS[k].label}</span>
              <span className="text-[10px] leading-tight text-slate-500">{SEASONS[k].period}</span>
            </div>
          ))}
        </div>
      </Card>
      {editing && <PlanEditor plan={editing} onClose={(c) => { setEditing(null); if (c) reload() }} />}
    </div>
  )
}

function PlanEditor({ plan, onClose }: { plan: PlatformPlan; onClose: (changed?: boolean) => void }) {
  const [f, setF] = useState({
    name: plan.name, who: plan.who, price_monthly: String(plan.price_monthly), price_yearly: plan.price_yearly ? String(plan.price_yearly) : '',
    user_limit: String(plan.user_limit), features: plan.features.join('\n'), highlight: plan.highlight, active: plan.active, api_access: !!plan.api_access,
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function save() {
    const monthly = num(f.price_monthly)
    if (!f.name.trim()) return setError('Informe o nome.')
    if (!(monthly > 0)) return setError('Informe o preço mensal.')
    setBusy(true)
    const { error } = await supabase.from('platform_plans').update({
      name: f.name.trim(), who: f.who.trim(), price_monthly: monthly, price_yearly: f.price_yearly.trim() ? num(f.price_yearly) : null,
      user_limit: Math.max(1, Math.round(num(f.user_limit)) || 1), features: f.features.split('\n').map((x) => x.trim()).filter(Boolean),
      highlight: f.highlight, active: f.active, api_access: f.api_access, updated_at: new Date().toISOString(),
    }).eq('plan', plan.plan)
    setBusy(false)
    if (error) return setError('Não foi possível salvar.')
    onClose(true)
  }
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-0 sm:items-center sm:p-4" onClick={() => onClose()}>
      <div role="dialog" aria-label={`Plano ${plan.name}`} className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <p className="mb-4 text-lg font-semibold">Plano {plan.name}</p>
        <div className="flex flex-col gap-3">
          {error && <Alert>{error}</Alert>}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nome"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="Para quem"><Input value={f.who} onChange={(e) => setF({ ...f, who: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Preço mensal (R$)"><Input money inputMode="decimal" value={f.price_monthly} onChange={(e) => setF({ ...f, price_monthly: e.target.value })} /></Field>
            <Field label="Preço anual (R$)"><Input money inputMode="decimal" placeholder="Opcional" value={f.price_yearly} onChange={(e) => setF({ ...f, price_yearly: e.target.value })} /></Field>
            <Field label="Usuários"><Input type="number" min={1} value={f.user_limit} onChange={(e) => setF({ ...f, user_limit: e.target.value })} /></Field>
          </div>
          <Field label="O que inclui (um item por linha)"><Textarea rows={5} value={f.features} onChange={(e) => setF({ ...f, features: e.target.value })} /></Field>
          <div className="flex gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.highlight} onChange={(e) => setF({ ...f, highlight: e.target.checked })} className="h-5 w-5" /> Destaque ("mais escolhido")</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} className="h-5 w-5" /> Visível para contratar</label>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.api_access} onChange={(e) => setF({ ...f, api_access: e.target.checked })} className="h-5 w-5" data-testid="plan-api" /> Inclui API, conexões com outras aplicações e webhooks</label>
          <p className="text-xs text-slate-500">Mudar o preço vale para as próximas contratações e renovações; quem já pagou mantém o período pago.</p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onClose()}>Cancelar</Button>
            <Button onClick={save} loading={busy}><Save size={16} /> Salvar plano</Button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Contato que aparece em Ajuda e suporte e para empresas suspensas ou bloqueadas. */
function SupportContact({ onSave: _onSave }: { onSave: (v: { support_whatsapp: string | null; support_email: string | null }) => void }) {
  const [v, setV] = useState<{ whatsapp: string; email: string; phone: string; message: string } | null>(null)
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  useEffect(() => { supabase.rpc('get_support_contact').then(({ data }) => { const d = (data ?? {}) as Record<string, string | null>; setV({ whatsapp: d.whatsapp ?? '', email: d.email ?? '', phone: d.phone ?? '', message: d.message ?? '' }) }) }, [])
  if (!v) return null
  const save = async () => {
    setMsg(null)
    const { error } = await supabase.rpc('admin_set_support', { p_whatsapp: v.whatsapp, p_email: v.email, p_phone: v.phone, p_message: v.message })
    setMsg(error ? { kind: 'error', text: error.message.replace(/^.*?ERROR:\s*/, '') } : { kind: 'success', text: 'Contato do suporte salvo.' })
  }
  return (
    <div className="mt-2 border-t border-slate-100 pt-3" data-testid="support-admin">
      <p className="mb-1 text-sm font-medium">Suporte da plataforma</p>
      <p className="mb-2 text-xs text-slate-500">Aparece em Ajuda e suporte e na tela das empresas suspensas, canceladas ou com plano vencido.</p>
      {msg && <div className="mb-2"><Alert kind={msg.kind}>{msg.text}</Alert></div>}
      <div className="grid gap-2 sm:grid-cols-3">
        <Field label="WhatsApp"><Input value={v.whatsapp} onChange={(e) => setV({ ...v, whatsapp: e.target.value })} placeholder="(11) 99999-9999" data-testid="support-wa-input" /></Field>
        <Field label="E-mail"><Input type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} data-testid="support-email-input" /></Field>
        <Field label="Telefone"><Input value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} placeholder="(11) 3333-4444" /></Field>
      </div>
      <Field label="Recado para quem está suspenso (opcional)"><Textarea rows={2} value={v.message} onChange={(e) => setV({ ...v, message: e.target.value })} placeholder="Ex.: Atendimento de segunda a sexta, das 9h às 18h." /></Field>
      <Button variant="secondary" className="mt-2" onClick={save} data-testid="support-save">Salvar contato do suporte</Button>
    </div>
  )
}
