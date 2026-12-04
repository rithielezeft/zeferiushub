import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { useOrderTypes, usePeople } from '../lib/hooks'
import { ORDER_STATUS, brl, localDate } from '../lib/format'
import { orderTotals, type CostLine } from '../components/OrderClose'
import { Card, Input, PageHeader, Select, Spinner } from '../components/ui'

interface Row { id: string; status: keyof typeof ORDER_STATUS; order_type: string | null; service_type: string | null; assigned_to: string | null; created_at: string; finished_at: string | null; amount: number | null; costs: CostLine[] | null }

const PERIODS = [
  { key: 'month', label: 'Este mês' },
  { key: '30', label: 'Últimos 30 dias' },
  { key: '90', label: 'Últimos 90 dias' },
  { key: 'year', label: 'Este ano' },
  { key: 'custom', label: 'Personalizado' },
] as const

function periodRange(key: string, from: string, to: string): [string, string] {
  const now = new Date()
  const end = localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
  if (key === 'month') return [localDate(new Date(now.getFullYear(), now.getMonth(), 1)), end]
  if (key === 'year') return [`${now.getFullYear()}-01-01`, end]
  if (key === 'custom') return [from || end, to ? localDate(new Date(new Date(`${to}T12:00:00`).getTime() + 86400000)) : end]
  return [localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - Number(key))), end]
}

export default function OrdersDashboard() {
  const { current, segment } = useAuth()
  const { people } = usePeople()
  const types = useOrderTypes()
  const [period, setPeriod] = useState<string>('month')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [tech, setTech] = useState('')
  const [svc, setSvc] = useState('')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [start, end] = periodRange(period, from, to)

  useEffect(() => {
    if (!current) return
    setRows(null)
    supabase.from('service_orders').select('id, status, order_type, service_type, assigned_to, created_at, finished_at, amount, costs')
      .eq('tenant_id', current.tenant.id).gte('created_at', new Date(`${start}T00:00:00`).toISOString()).lt('created_at', new Date(`${end}T00:00:00`).toISOString())
      .order('created_at').limit(5000)
      .then(({ data }) => setRows((data as Row[]) ?? []))
  }, [current, start, end])

  const filtered = useMemo(() => (rows ?? []).filter((r) => (!tech || r.assigned_to === tech) && (!svc || r.service_type === svc)), [rows, tech, svc])
  const done = filtered.filter((r) => r.status === 'done')
  const money = done.reduce((acc, r) => { const t = orderTotals(r); return { total: acc.total + t.total, cost: acc.cost + t.cost } }, { total: 0, cost: 0 })
  const group = (key: (r: Row) => string) => {
    const m = new Map<string, number>()
    filtered.forEach((r) => m.set(key(r), (m.get(key(r)) ?? 0) + 1))
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }
  const byType = group((r) => r.order_type || 'Sem tipo')
  const byTech = group((r) => people.find((p) => p.id === r.assigned_to)?.name ?? 'Sem responsável')
  const byStatus = group((r) => ORDER_STATUS[r.status].label)
  const techs = people.filter((p) => p.is_technician).length ? people.filter((p) => p.is_technician) : people

  return (
    <>
      <PageHeader title="Dashboard" subtitle={`${segment.orderPlural} por tipo de atendimento, técnico e período`} />
      <Card className="mb-4 grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4">
        <Select value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Período">{PERIODS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</Select>
        {period === 'custom' && (
          <div className="grid grid-cols-2 gap-2 lg:col-span-1">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="De" />
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Até" />
          </div>
        )}
        <Select value={tech} onChange={(e) => setTech(e.target.value)} aria-label="Técnico">
          <option value="">Todos os técnicos</option>
          {techs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
        {types.service.length > 0 && (
          <Select value={svc} onChange={(e) => setSvc(e.target.value)} aria-label="Tipo de serviço">
            <option value="">Todos os serviços</option>
            {types.service.map((t) => <option key={t} value={t}>{t}</option>)}
          </Select>
        )}
      </Card>

      {!rows ? <Spinner /> : (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {[
              ['Abertas no período', String(filtered.length)],
              ['Concluídas', String(done.length)],
              ['Faturado (concluídas)', brl(money.total)],
              ['Custos', brl(money.cost)],
              ['Margem', brl(money.total - money.cost)],
            ].map(([l, v]) => (
              <Card key={l} className="p-4"><p className="text-xl font-semibold sm:text-2xl">{v}</p><p className="text-xs text-slate-500">{l}</p></Card>
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <Bars title="Por tipo de atendimento" data={byType} colorOf={(k) => types.colorOf(k) ?? '#7c3aed'} />
            <Bars title="Por técnico" data={byTech} colorOf={(k) => people.find((p) => p.name === k)?.color ?? '#2f6fed'} />
            <Bars title="Por situação" data={byStatus} colorOf={() => '#0d9488'} />
          </div>
        </div>
      )}
    </>
  )
}

function Bars({ title, data, colorOf }: { title: string; data: [string, number][]; colorOf: (k: string) => string }) {
  const max = Math.max(1, ...data.map(([, v]) => v))
  return (
    <Card className="p-4">
      <p className="mb-3 font-medium">{title}</p>
      {data.length === 0 ? <p className="py-6 text-center text-sm text-slate-400">Sem dados no período.</p> : (
        <ul className="flex flex-col gap-2">
          {data.map(([k, v]) => (
            <li key={k} className="text-sm">
              <div className="mb-0.5 flex justify-between gap-2"><span className="truncate">{k}</span><span className="font-semibold tabular-nums">{v}</span></div>
              <div className="h-2.5 rounded-full bg-slate-100"><div className="h-2.5 rounded-full" style={{ width: `${(v / max) * 100}%`, background: colorOf(k) }} /></div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
