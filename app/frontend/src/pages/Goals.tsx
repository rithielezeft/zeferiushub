import { useCallback, useEffect, useState } from 'react'
import { Percent, Target, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { brl, num } from '../lib/format'
import { Alert, Button, Card, Field, Input, Modal, PageHeader, Select, Spinner } from '../components/ui'

type Metric = 'revenue' | 'orders' | 'sales'
const METRIC: Record<Metric, { label: string; money: boolean; hint: string }> = {
  revenue: { label: 'Recebido no mês', money: true, hint: 'Tudo que entrou no financeiro (contas recebidas)' },
  orders: { label: 'Ordens concluídas', money: false, hint: 'Quantidade de OS concluídas' },
  sales: { label: 'Vendas no caixa', money: true, hint: 'Total vendido na frente de caixa' },
}
interface Person { user_id: string; name: string; commission_rate: number; orders: number; orders_total: number; sales_total: number }
interface Goal { id: string; metric: Metric; target: number; user_id: string | null }
interface Progress { company: Record<Metric, number> | null; people: Person[]; goals: Goal[] }

const thisMonth = () => new Date().toISOString().slice(0, 7)
const fmt = (m: Metric, v: number) => (METRIC[m].money ? brl(v) : String(Math.round(v)))
const personValue = (p: Person, m: Metric) => (m === 'orders' ? Number(p.orders) : m === 'sales' ? Number(p.sales_total) : Number(p.orders_total) + Number(p.sales_total))

export default function Goals() {
  const { current, perm } = useAuth()
  const admin = perm('goals') === 'edit'
  const [period, setPeriod] = useState(thisMonth())
  const [d, setD] = useState<Progress | null>(null)
  const [editGoal, setEditGoal] = useState(false)
  const [rate, setRate] = useState<Person | null>(null)

  const load = useCallback(async () => {
    if (!current) return
    const { data } = await supabase.rpc('goal_progress', { p_tenant: current.tenant.id, p_period: period })
    setD(data as Progress)
  }, [current, period])
  useEffect(() => { load() }, [load])

  async function removeGoal(g: Goal) {
    await supabase.from('goals').delete().eq('id', g.id)
    load()
  }

  if (!d) return <Spinner />
  const companyGoals = d.goals.filter((g) => !g.user_id)

  return (
    <>
      <PageHeader title="Metas e comissões" subtitle="Acompanhe o mês da empresa e de cada pessoa"
        action={<div className="flex gap-2"><Input type="month" value={period} onChange={(e) => setPeriod(e.target.value || thisMonth())} aria-label="Mês" />{admin && <Button onClick={() => setEditGoal(true)} data-testid="goal-new"><Target size={16} /> Nova meta</Button>}</div>} />

      {d.company && (
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          {(Object.keys(METRIC) as Metric[]).map((m) => {
            const g = companyGoals.find((x) => x.metric === m)
            const v = Number(d.company![m] ?? 0)
            const pct = g ? Math.min(100, Math.round((v / Number(g.target)) * 100)) : null
            return (
              <Card className="p-4" key={m}>
                <div className="flex items-start justify-between"><div className="text-sm text-slate-500">{METRIC[m].label}</div>{g && admin && <button onClick={() => removeGoal(g)} className="text-slate-300 hover:text-red-600" aria-label="Apagar meta"><Trash2 size={14} /></button>}</div>
                <div className="text-2xl font-bold">{fmt(m, v)}</div>
                {g ? (
                  <>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${pct! >= 100 ? 'bg-emerald-500' : 'bg-brand-600'}`} style={{ width: `${pct}%` }} /></div>
                    <div className="mt-1 text-xs text-slate-500">{pct}% da meta de {fmt(m, Number(g.target))}</div>
                  </>
                ) : <div className="mt-2 text-xs text-slate-400">Sem meta da empresa</div>}
              </Card>
            )
          })}
        </div>
      )}

      <Card className="p-0">
        <div className="border-b border-slate-100 p-4 font-semibold">Equipe</div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr><th className="p-3">Pessoa</th><th className="p-3 text-right">OS concluídas</th><th className="p-3 text-right">Valor das OS</th><th className="p-3 text-right">Vendas</th><th className="p-3 text-right">Comissão</th><th className="p-3">Metas</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {d.people.map((p) => {
                const base = Number(p.orders_total) + Number(p.sales_total)
                const goals = d.goals.filter((g) => g.user_id === p.user_id)
                return (
                  <tr key={p.user_id}>
                    <td className="p-3 font-medium">{p.name}</td>
                    <td className="p-3 text-right">{p.orders}</td>
                    <td className="p-3 text-right">{brl(Number(p.orders_total))}</td>
                    <td className="p-3 text-right">{brl(Number(p.sales_total))}</td>
                    <td className="p-3 text-right">
                      <span className="font-semibold">{brl(base * Number(p.commission_rate) / 100)}</span>
                      <button className="ml-1 text-xs text-brand-600 disabled:text-slate-400" disabled={!admin} onClick={() => setRate(p)}>({Number(p.commission_rate)}%)</button>
                    </td>
                    <td className="p-3">
                      {goals.length === 0 ? <span className="text-xs text-slate-400">—</span> : goals.map((g) => {
                        const pct = Math.min(100, Math.round((personValue(p, g.metric) / Number(g.target)) * 100))
                        return (
                          <div key={g.id} className="mb-1 flex items-center gap-2">
                            <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100"><div className={`h-full ${pct >= 100 ? 'bg-emerald-500' : 'bg-brand-600'}`} style={{ width: `${pct}%` }} /></div>
                            <span className="text-xs text-slate-500">{pct}% de {fmt(g.metric, Number(g.target))}</span>
                            {admin && <button onClick={() => removeGoal(g)} className="text-slate-300 hover:text-red-600" aria-label="Apagar meta"><Trash2 size={12} /></button>}
                          </div>
                        )
                      })}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="p-3 text-xs text-slate-500">Comissão = % da pessoa × (valor das OS concluídas em que ela é a responsável + vendas feitas por ela no caixa). Metas individuais de "Recebido" usam essa mesma soma.</p>
      </Card>

      {editGoal && <GoalModal period={period} people={d.people} onClose={(c) => { setEditGoal(false); if (c) load() }} />}
      {rate && <RateModal person={rate} onClose={(c) => { setRate(null); if (c) load() }} />}
    </>
  )
}

function GoalModal({ period, people, onClose }: { period: string; people: Person[]; onClose: (changed?: boolean) => void }) {
  const { current } = useAuth()
  const [f, setF] = useState({ metric: 'revenue' as Metric, target: '', user_id: '' })
  const [err, setErr] = useState('')
  async function save() {
    if (!current) return
    const values = { tenant_id: current.tenant.id, period, metric: f.metric, target: num(f.target), user_id: f.user_id || null }
    let q = supabase.from('goals').delete().eq('tenant_id', current.tenant.id).eq('period', period).eq('metric', f.metric)
    q = f.user_id ? q.eq('user_id', f.user_id) : q.is('user_id', null)
    await q
    const { error } = await supabase.from('goals').insert({ id: crypto.randomUUID(), ...values })
    if (error) return setErr(error.message)
    onClose(true)
  }
  return (
    <Modal open title={`Meta de ${period.split('-').reverse().join('/')}`} onClose={() => onClose()}>
      <div className="flex flex-col gap-3">
        <Field label="Para quem"><Select value={f.user_id} onChange={(e) => setF({ ...f, user_id: e.target.value })}><option value="">Empresa toda</option>{people.map((p) => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}</Select></Field>
        <Field label="Indicador"><Select value={f.metric} onChange={(e) => setF({ ...f, metric: e.target.value as Metric })}>{(Object.keys(METRIC) as Metric[]).map((m) => <option key={m} value={m}>{METRIC[m].label}</option>)}</Select></Field>
        <p className="-mt-2 text-xs text-slate-500">{METRIC[f.metric].hint}</p>
        <Field label={METRIC[f.metric].money ? 'Meta (R$)' : 'Meta (quantidade)'}><Input inputMode="decimal" value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} data-testid="goal-target" /></Field>
        {err && <Alert>{err}</Alert>}
        <Button disabled={num(f.target) <= 0} onClick={save} data-testid="goal-save">Salvar meta</Button>
      </div>
    </Modal>
  )
}

function RateModal({ person, onClose }: { person: Person; onClose: (changed?: boolean) => void }) {
  const { current } = useAuth()
  const [v, setV] = useState(String(person.commission_rate))
  const [err, setErr] = useState('')
  async function save() {
    if (!current) return
    const { error } = await supabase.rpc('set_member_commission', { p_tenant: current.tenant.id, p_user: person.user_id, p_rate: num(v) })
    if (error) return setErr(error.message)
    onClose(true)
  }
  return (
    <Modal open title={`Comissão de ${person.name}`} onClose={() => onClose()}>
      <div className="flex flex-col gap-3">
        <Field label="Percentual"><div className="relative"><Input inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} /><Percent size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" /></div></Field>
        {err && <Alert>{err}</Alert>}
        <Button onClick={save}>Salvar</Button>
      </div>
    </Modal>
  )
}
