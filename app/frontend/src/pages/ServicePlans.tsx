import { useCallback, useEffect, useState } from 'react'
import { CalendarClock, Plus, Repeat, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { BILLING_CYCLE, brl, fmtDate, localDate, num } from '../lib/format'
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Spinner, Textarea } from '../components/ui'

export type PlanCycle = 'monthly' | 'quarterly' | 'yearly'
export interface ServicePlan { id: string; name: string; description: string | null; price: number; billing_cycle: PlanCycle; features: string[]; active: boolean }
export interface Subscription {
  id: string; client_id: string; plan_id: string; price: number; billing_cycle: PlanCycle; due_day: number
  start_date: string; end_date: string | null; status: 'active' | 'paused' | 'cancelled'; notes: string | null
}
export const SUB_STATUS = { active: { label: 'Ativo', tone: 'green' }, paused: { label: 'Pausado', tone: 'amber' }, cancelled: { label: 'Cancelado', tone: 'slate' } } as const
const CYCLES: PlanCycle[] = ['monthly', 'quarterly', 'yearly']

export function useServicePlans(activeOnly = false) {
  const { current } = useAuth()
  const [plans, setPlans] = useState<ServicePlan[] | null>(null)
  const reload = useCallback(async () => {
    if (!current) return
    let q = supabase.from('service_plans').select('*').eq('tenant_id', current.tenant.id).order('price')
    if (activeOnly) q = q.eq('active', true)
    const { data } = await q
    setPlans((data as ServicePlan[]) ?? [])
  }, [current, activeOnly])
  useEffect(() => { reload() }, [reload])
  return { plans, reload }
}

/** Empresa → Planos para clientes: catálogo de planos que a empresa vende (mensalidades). */
export default function ServicePlans() {
  const { current, access } = useAuth()
  const canEdit = access('contracts') === 'edit'
  const { plans, reload } = useServicePlans()
  const [subs, setSubs] = useState<{ plan_id: string; status: string; price: number }[]>([])
  const [editing, setEditing] = useState<ServicePlan | 'new' | null>(null)
  const [msg, setMsg] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const loadSubs = useCallback(async () => {
    if (!current) return
    const { data } = await supabase.from('client_subscriptions').select('plan_id, status, price').eq('tenant_id', current.tenant.id)
    setSubs((data as typeof subs) ?? [])
  }, [current])
  useEffect(() => { loadSubs() }, [loadSubs])

  async function generate() {
    if (!current) return
    setBusy(true)
    setMsg(null)
    const { data, error } = await supabase.rpc('generate_subscription_bills', { p_tenant: current.tenant.id })
    setBusy(false)
    if (error) return setMsg({ kind: 'error', text: error.message })
    const n = Number(data ?? 0)
    setMsg({ kind: n ? 'success' : 'info', text: n ? `${n} mensalidade(s) lançada(s) em Financeiro → A receber.` : 'Nenhuma mensalidade nova para lançar agora.' })
  }

  const active = subs.filter((s) => s.status === 'active')
  const monthly = (p: number, c?: PlanCycle) => (c === 'quarterly' ? p / 3 : c === 'yearly' ? p / 12 : p)
  const mrr = active.reduce((s, x) => s + monthly(Number(x.price), plans?.find((p) => p.id === x.plan_id)?.billing_cycle), 0)

  return (
    <>
      <PageHeader
        title="Planos para clientes"
        subtitle="Planos que você vende aos seus clientes, com mensalidade automática"
        action={canEdit && <Button onClick={() => setEditing('new')} className="w-full sm:w-auto"><Plus size={18} /> Novo plano</Button>}
      />
      {msg && <div className="mb-4"><Alert kind={msg.kind}>{msg.text}</Alert></div>}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-4"><p className="text-xs text-slate-500">Clientes com plano ativo</p><p className="text-lg font-semibold">{active.length}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Receita mensal recorrente</p><p className="text-lg font-semibold text-emerald-700">{brl(mrr)}</p></Card>
        <Card className="col-span-2 flex items-center justify-between gap-3 p-4">
          <p className="text-sm text-slate-600"><CalendarClock size={16} className="mr-1 inline text-brand-600" />As mensalidades entram sozinhas no Financeiro 7 dias antes do vencimento.</p>
          {canEdit && <Button variant="secondary" onClick={generate} loading={busy} className="shrink-0"><Repeat size={16} /> Lançar agora</Button>}
        </Card>
      </div>
      {!plans ? <Spinner /> : plans.length === 0 ? (
        <Empty title="Nenhum plano ainda" text="Crie planos como Básico, Premium ou Manutenção mensal. Depois, na ficha do cliente, escolha o plano dele no menu ⋯." />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {plans.map((p) => {
            const n = active.filter((s) => s.plan_id === p.id).length
            return (
              <Card key={p.id} className="flex flex-col p-0">
                <button onClick={() => setEditing(p)} className="flex flex-1 flex-col p-4 text-left" aria-label={`Plano ${p.name}`}>
                  <span className="flex items-center justify-between gap-2"><span className="font-semibold">{p.name}</span>{!p.active && <Badge>Inativo</Badge>}</span>
                  <span className="mt-1 text-xl font-bold">{brl(Number(p.price))}<span className="text-sm font-normal text-slate-500"> · {BILLING_CYCLE[p.billing_cycle].toLowerCase()}</span></span>
                  {p.description && <span className="mt-1 text-sm text-slate-500">{p.description}</span>}
                  {p.features.length > 0 && <ul className="mt-2 list-inside list-disc text-sm text-slate-600">{p.features.slice(0, 5).map((f) => <li key={f}>{f}</li>)}</ul>}
                  <span className="mt-3 text-xs text-slate-500">{n} cliente(s) ativo(s)</span>
                </button>
              </Card>
            )
          })}
        </div>
      )}
      {editing && <PlanEditor plan={editing === 'new' ? null : editing} readOnly={!canEdit} onClose={(c) => { setEditing(null); if (c) { reload(); loadSubs() } }} />}
    </>
  )
}

function PlanEditor({ plan, readOnly, onClose }: { plan: ServicePlan | null; readOnly: boolean; onClose: (changed?: boolean) => void }) {
  const { current } = useAuth()
  const [f, setF] = useState({ name: plan?.name ?? '', description: plan?.description ?? '', price: plan ? String(plan.price) : '', billing_cycle: (plan?.billing_cycle ?? 'monthly') as PlanCycle, features: plan?.features.join('\n') ?? '', active: plan?.active ?? true })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function save() {
    if (!current) return
    if (!f.name.trim()) return setError('Dê um nome ao plano.')
    setBusy(true)
    const p = { name: f.name.trim(), description: f.description.trim() || null, price: num(f.price), billing_cycle: f.billing_cycle, features: f.features.split('\n').map((x) => x.trim()).filter(Boolean), active: f.active }
    const { error } = plan ? await supabase.from('service_plans').update(p).eq('id', plan.id) : await supabase.from('service_plans').insert({ ...p, tenant_id: current.tenant.id })
    setBusy(false)
    if (error) return setError(error.message.includes('unique') || error.message.includes('duplicate') ? 'Já existe um plano com esse nome.' : 'Não foi possível salvar.')
    onClose(true)
  }
  async function remove() {
    if (!plan || !confirm(`Excluir o plano "${plan.name}"?`)) return
    const { error } = await supabase.from('service_plans').delete().eq('id', plan.id)
    if (error) return setError('Há clientes neste plano. Desative-o em vez de excluir.')
    onClose(true)
  }
  return (
    <Modal open title={plan ? `Plano ${plan.name}` : 'Novo plano para clientes'} onClose={() => onClose()}>
      <div className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <fieldset disabled={readOnly} className="flex flex-col gap-4">
          <Field label="Nome *"><Input placeholder="Ex.: Plano Premium" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Preço (R$)"><Input money inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
            <Field label="Cobrança">
              <Select value={f.billing_cycle} onChange={(e) => setF({ ...f, billing_cycle: e.target.value as PlanCycle })}>
                {CYCLES.map((c) => <option key={c} value={c}>{BILLING_CYCLE[c]}</option>)}
              </Select>
            </Field>
          </div>
          <Field label="Descrição"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <Field label="O que inclui (um item por linha)"><Textarea rows={4} placeholder={'2 visitas por mês\nAtendimento prioritário'} value={f.features} onChange={(e) => setF({ ...f, features: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} className="h-5 w-5" /> Ativo (disponível para novos clientes)</label>
        </fieldset>
        {!readOnly && (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            {plan ? <Button variant="ghost" onClick={remove} className="text-red-600"><Trash2 size={16} /> Excluir</Button> : <span />}
            <Button onClick={save} loading={busy}>Salvar plano</Button>
          </div>
        )}
      </div>
    </Modal>
  )
}

/** Plano do cliente (na ficha): escolher plano, valor, vencimento e situação. */
export function SubscriptionModal({ clientId, clientName, sub, onClose }: { clientId: string; clientName: string; sub: Subscription | null; onClose: (changed?: boolean) => void }) {
  const { current } = useAuth()
  const { plans } = useServicePlans(true)
  const [f, setF] = useState({
    plan_id: sub?.plan_id ?? '', price: sub ? String(sub.price) : '', billing_cycle: (sub?.billing_cycle ?? 'monthly') as PlanCycle,
    due_day: String(sub?.due_day ?? 10), start_date: sub?.start_date ?? localDate(), end_date: sub?.end_date ?? '', status: sub?.status ?? 'active', notes: sub?.notes ?? '',
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  function pick(id: string) {
    const p = plans?.find((x) => x.id === id)
    setF((x) => ({ ...x, plan_id: id, price: p ? String(p.price) : x.price, billing_cycle: p?.billing_cycle ?? x.billing_cycle }))
  }
  async function save() {
    if (!current) return
    if (!f.plan_id) return setError('Escolha o plano.')
    setBusy(true)
    const p = {
      plan_id: f.plan_id, price: num(f.price), billing_cycle: f.billing_cycle, due_day: Math.min(28, Math.max(1, Math.round(num(f.due_day)) || 10)),
      start_date: f.start_date, end_date: f.end_date || null, status: f.status, notes: f.notes.trim() || null,
    }
    const { error } = sub ? await supabase.from('client_subscriptions').update(p).eq('id', sub.id) : await supabase.from('client_subscriptions').insert({ ...p, tenant_id: current.tenant.id, client_id: clientId })
    if (!error && p.status === 'active') await supabase.rpc('generate_subscription_bills', { p_tenant: current.tenant.id })
    setBusy(false)
    if (error) return setError('Não foi possível salvar o plano do cliente.')
    onClose(true)
  }
  return (
    <Modal open title={`Plano de ${clientName}`} onClose={() => onClose()}>
      <div className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        {plans && plans.length === 0 ? (
          <Alert kind="info">Crie primeiro os planos em Empresa → Planos para clientes.</Alert>
        ) : (
          <>
            <Field label="Plano *">
              <Select value={f.plan_id} onChange={(e) => pick(e.target.value)}>
                <option value="">Selecione…</option>
                {(plans ?? []).map((p) => <option key={p.id} value={p.id}>{p.name} — {brl(Number(p.price))} {BILLING_CYCLE[p.billing_cycle].toLowerCase()}</option>)}
              </Select>
            </Field>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Valor (R$)"><Input money inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
              <Field label="Cobrança">
                <Select value={f.billing_cycle} onChange={(e) => setF({ ...f, billing_cycle: e.target.value as PlanCycle })}>
                  {CYCLES.map((c) => <option key={c} value={c}>{BILLING_CYCLE[c]}</option>)}
                </Select>
              </Field>
              <Field label="Dia venc."><Input type="number" min={1} max={28} value={f.due_day} onChange={(e) => setF({ ...f, due_day: e.target.value })} /></Field>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Início"><Input type="date" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></Field>
              <Field label="Término"><Input type="date" value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} /></Field>
              <Field label="Situação">
                <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Subscription['status'] })}>
                  {(Object.keys(SUB_STATUS) as Subscription['status'][]).map((k) => <option key={k} value={k}>{SUB_STATUS[k].label}</option>)}
                </Select>
              </Field>
            </div>
            <Field label="Observações"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
            <p className="text-xs text-slate-500">A mensalidade entra em Financeiro → A receber 7 dias antes de cada vencimento{sub ? '' : ' (a primeira já é lançada agora, se vencer nos próximos dias)'}. Dá para cobrar por Pix ou link direto do lançamento.</p>
            <Button onClick={save} loading={busy}>Salvar plano do cliente</Button>
          </>
        )}
      </div>
    </Modal>
  )
}

/** Resumo do plano na ficha do cliente. */
export function ClientPlanCard({ clientId, clientName, canEdit, refreshKey }: { clientId: string; clientName: string; canEdit: boolean; refreshKey?: number }) {
  const [subs, setSubs] = useState<Subscription[] | null>(null)
  const [editing, setEditing] = useState<Subscription | 'new' | null>(null)
  const { plans } = useServicePlans()
  const load = useCallback(async () => {
    const { data } = await supabase.from('client_subscriptions').select('*').eq('client_id', clientId).order('created_at', { ascending: false })
    setSubs((data as typeof subs) ?? [])
  }, [clientId])
  useEffect(() => { load() }, [load, refreshKey])
  if (!subs) return null
  return (
    <Card className="p-4" data-testid="client-plan">
      <div className="mb-2 flex items-center justify-between">
        <p className="flex items-center gap-2 text-sm font-medium"><Repeat size={16} className="text-brand-600" /> Plano do cliente</p>
        {canEdit && <Button variant="secondary" onClick={() => setEditing('new')} className="min-h-[36px] px-3 py-1.5 text-sm"><Plus size={15} /> {subs.length ? 'Outro plano' : 'Adicionar plano'}</Button>}
      </div>
      {subs.length === 0 ? <p className="text-sm text-slate-500">Sem plano. Venda um plano com mensalidade automática.</p> : (
        <ul className="divide-y divide-slate-100">
          {subs.map((s) => (
            <li key={s.id}>
              <button onClick={() => canEdit && setEditing(s)} className="flex w-full items-center justify-between gap-3 py-2 text-left">
                <span>
                  <span className="block text-sm font-medium">{plans?.find((p) => p.id === s.plan_id)?.name ?? 'Plano'} · {brl(Number(s.price))} {BILLING_CYCLE[s.billing_cycle].toLowerCase()}</span>
                  <span className="block text-xs text-slate-500">Vence todo dia {s.due_day} · desde {fmtDate(s.start_date)}</span>
                </span>
                <Badge tone={SUB_STATUS[s.status].tone}>{SUB_STATUS[s.status].label}</Badge>
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing && <SubscriptionModal clientId={clientId} clientName={clientName} sub={editing === 'new' ? null : editing} onClose={(c) => { setEditing(null); if (c) load() }} />}
    </Card>
  )
}
