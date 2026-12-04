import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Copy, Download, Printer } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { useMembers } from '../lib/hooks'
import { BILLING_CYCLE, brl, localDate } from '../lib/format'
import { orderTotals, type CostLine } from '../components/OrderClose'
import { Button, Card, Field, Input, PageHeader, Select, Spinner } from '../components/ui'
import { saveFile } from '../lib/download'

type ReportKey = 'overview' | 'technicians' | 'types' | 'top_clients' | 'clients' | 'finance' | 'contracts' | 'charges'
type Cell = string | number
interface Table { head: string[]; rows: Cell[][]; foot?: Cell[] }

interface Order {
  id: string; client_id: string; status: string; created_at: string; finished_at: string | null; scheduled_at: string | null
  amount: number | null; costs: CostLine[] | null; assigned_to: string | null; order_type: string | null; service_type: string | null
}
interface Client { id: string; name: string; number: number; client_group: string | null; origin: string | null; city: string | null; state: string | null; created_at: string }
interface Entry { type: 'receivable' | 'payable'; amount: number; due_date: string; paid_at: string | null; category: string | null }
interface Contract { status: string; value: number; billing_cycle: keyof typeof BILLING_CYCLE; template_id: string | null; start_date: string; title: string }
interface Charge { status: string; provider: string; method: string; amount: number; paid_amount: number | null; created_at: string; paid_at: string | null }

const PERIODS = [
  { key: 'month', label: 'Este mês' }, { key: 'last_month', label: 'Mês passado' }, { key: '3m', label: 'Últimos 3 meses' },
  { key: '6m', label: 'Últimos 6 meses' }, { key: '12m', label: 'Últimos 12 meses' }, { key: 'year', label: 'Este ano' }, { key: 'custom', label: 'Personalizado' },
] as const
type Period = (typeof PERIODS)[number]['key']

function range(p: Period, from: string, to: string): [string, string] {
  const d = new Date(); const y = d.getFullYear(); const m = d.getMonth()
  const iso = (x: Date) => localDate(x)
  switch (p) {
    case 'month': return [iso(new Date(y, m, 1)), iso(new Date(y, m + 1, 0))]
    case 'last_month': return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))]
    case '3m': return [iso(new Date(y, m - 2, 1)), iso(new Date(y, m + 1, 0))]
    case '6m': return [iso(new Date(y, m - 5, 1)), iso(new Date(y, m + 1, 0))]
    case '12m': return [iso(new Date(y, m - 11, 1)), iso(new Date(y, m + 1, 0))]
    case 'year': return [iso(new Date(y, 0, 1)), iso(new Date(y, 11, 31))]
    default: return [from, to]
  }
}
const months = (a: string, b: string) => {
  const out: string[] = []; const d = new Date(`${a.slice(0, 7)}-01T12:00:00`); const end = b.slice(0, 7)
  while (d.toISOString().slice(0, 7) <= end && out.length < 60) { out.push(d.toISOString().slice(0, 7)); d.setMonth(d.getMonth() + 1) }
  return out
}
const monthLabel = (k: string) => new Date(`${k}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' })
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—')
const PROVIDER = { pix: 'Pix direto', mercadopago: 'Mercado Pago', infinitepay: 'InfinitePay', asaas: 'Asaas' } as Record<string, string>
const CHARGE_ST = { pending: 'Aguardando', paid: 'Pago', cancelled: 'Cancelada', expired: 'Expirada', error: 'Erro' } as Record<string, string>

export default function Reports() {
  const { current, access, perm } = useAuth()
  const ok = (m: Parameters<typeof access>[0]) => ['view', 'edit'].includes(access(m))
  const members = useMembers()
  const memberName = useMemo(() => new Map(members.map((m) => [m.id, m.name])), [members])
  const [report, setReport] = useState<ReportKey>('overview')
  const [period, setPeriod] = useState<Period>('6m')
  const [custom, setCustom] = useState({ from: localDate(new Date(new Date().getFullYear(), 0, 1)), to: localDate() })
  const [tech, setTech] = useState('')
  const [type, setType] = useState('')
  const [data, setData] = useState<{ orders: Order[]; clients: Client[]; entries: Entry[]; contracts: Contract[]; charges: Charge[]; templates: Map<string, string> } | null>(null)
  const [copied, setCopied] = useState(false)
  const [from, to] = range(period, custom.from, custom.to)

  useEffect(() => {
    if (!current) return
    const t = current.tenant.id
    setData(null)
    const empty = Promise.resolve({ data: [] as never[] })
    Promise.all([
      ok('orders') ? supabase.from('service_orders').select('id, client_id, status, created_at, finished_at, scheduled_at, amount, costs, assigned_to, order_type, service_type').eq('tenant_id', t).limit(20000) : empty,
      ok('clients') ? supabase.from('clients').select('id, name, number, client_group, origin, city, state, created_at').eq('tenant_id', t).limit(20000) : empty,
      ok('finance') ? supabase.from('financial_entries').select('type, amount, due_date, paid_at, category').eq('tenant_id', t).limit(20000) : empty,
      ok('contracts') ? supabase.from('contracts').select('status, value, billing_cycle, template_id, start_date, title').eq('tenant_id', t).limit(5000) : empty,
      ok('finance') ? supabase.from('payment_charges').select('status, provider, method, amount, paid_amount, created_at, paid_at').eq('tenant_id', t).limit(20000) : empty,
      ok('contracts') ? supabase.from('contract_templates').select('id, name').eq('tenant_id', t) : empty,
    ]).then(([o, c, f, k, ch, tp]) => setData({
      orders: (o.data as Order[]) ?? [], clients: (c.data as Client[]) ?? [], entries: (f.data as Entry[]) ?? [],
      contracts: (k.data as Contract[]) ?? [], charges: (ch.data as Charge[]) ?? [],
      templates: new Map(((tp.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name])),
    }))
  }, [current])

  const REPORTS: { key: ReportKey; label: string; show: boolean }[] = [
    { key: 'overview', label: 'Visão geral do período', show: true },
    { key: 'technicians', label: 'Por técnico / responsável', show: ok('orders') },
    { key: 'types', label: 'Por tipo de atendimento e serviço', show: ok('orders') },
    { key: 'top_clients', label: 'Clientes que mais compraram', show: ok('orders') && ok('clients') },
    { key: 'clients', label: 'Clientes: novos, grupo, origem e cidade', show: ok('clients') },
    { key: 'finance', label: 'Financeiro: recebido, a receber e pago', show: ok('finance') },
    { key: 'contracts', label: 'Contratos e receita recorrente', show: ok('contracts') },
    { key: 'charges', label: 'Cobranças por forma de pagamento', show: ok('finance') },
  ]

  const view = useMemo(() => {
    if (!data) return null
    const inRange = (d: string | null | undefined) => !!d && d.slice(0, 10) >= from && d.slice(0, 10) <= to
    const orders = data.orders.filter((o) => (!tech || o.assigned_to === tech) && (!type || o.order_type === type))
    const done = orders.filter((o) => o.status === 'done' && inRange(o.finished_at ?? o.created_at))
    const opened = orders.filter((o) => inRange(o.created_at))
    const sum = (xs: Order[], k: 'total' | 'cost' | 'margin') => xs.reduce((s, o) => s + orderTotals(o)[k], 0)
    const billed = sum(done, 'total'); const cost = sum(done, 'cost')
    const received = data.entries.filter((e) => e.type === 'receivable' && inRange(e.paid_at)).reduce((s, e) => s + Number(e.amount), 0)
    const newClients = data.clients.filter((c) => inRange(c.created_at)).length
    const kpis: { label: string; value: string; sub?: string; tone?: string }[] = [
      ...(ok('orders') ? [
        { label: 'Faturado (OS concluídas)', value: brl(billed), tone: 'text-emerald-700' },
        { label: 'Margem', value: brl(billed - cost), sub: `${pct(billed - cost, billed)} do faturado · custos ${brl(cost)}` },
        { label: 'OS concluídas', value: String(done.length), sub: `${opened.length} abertas no período` },
        { label: 'Ticket médio', value: brl(done.length ? billed / done.length : 0) },
      ] : []),
      ...(ok('finance') ? [{ label: 'Recebido no período', value: brl(received), tone: 'text-emerald-700' }] : []),
      ...(ok('clients') ? [{ label: 'Clientes novos', value: String(newClients), sub: `${data.clients.length} no total` }] : []),
    ]

    let table: Table = { head: [], rows: [] }
    let chart: { label: string; a: number; b?: number }[] = []
    let chartLegend: [string, string?] = ['']
    const ms = months(from, to)

    if (report === 'overview') {
      const m = new Map(ms.map((k) => [k, { open: 0, done: 0, total: 0, cost: 0 }]))
      opened.forEach((o) => { const x = m.get(o.created_at.slice(0, 7)); if (x) x.open++ })
      done.forEach((o) => { const x = m.get((o.finished_at ?? o.created_at).slice(0, 7)); if (x) { const t = orderTotals(o); x.done++; x.total += t.total; x.cost += t.cost } })
      table = { head: ['Mês', 'Abertas', 'Concluídas', 'Faturado', 'Custos', 'Margem', 'Margem %'],
        rows: [...m.entries()].map(([k, v]) => [monthLabel(k), v.open, v.done, brl(v.total), brl(v.cost), brl(v.total - v.cost), pct(v.total - v.cost, v.total)]),
        foot: ['Total', opened.length, done.length, brl(billed), brl(cost), brl(billed - cost), pct(billed - cost, billed)] }
      chart = [...m.entries()].map(([k, v]) => ({ label: monthLabel(k), a: v.total, b: v.cost })); chartLegend = ['Faturado', 'Custos']
    } else if (report === 'technicians') {
      const m = new Map<string, { n: number; total: number; cost: number; days: number }>()
      done.forEach((o) => {
        const k = o.assigned_to ?? ''; const x = m.get(k) ?? { n: 0, total: 0, cost: 0, days: 0 }; const t = orderTotals(o)
        x.n++; x.total += t.total; x.cost += t.cost; x.days += Math.max(0, (new Date(o.finished_at ?? o.created_at).getTime() - new Date(o.created_at).getTime()) / 86400000); m.set(k, x)
      })
      const rows = [...m.entries()].sort((a, b) => b[1].total - a[1].total)
      table = { head: ['Técnico / responsável', 'OS concluídas', 'Faturado', 'Margem', 'Ticket médio', 'Dias até fechar (média)'],
        rows: rows.map(([k, v]) => [memberName.get(k) ?? (k ? '—' : 'Sem responsável'), v.n, brl(v.total), brl(v.total - v.cost), brl(v.total / v.n), (v.days / v.n).toFixed(1).replace('.', ',')]) }
      chart = rows.map(([k, v]) => ({ label: memberName.get(k) ?? 'Sem responsável', a: v.total })); chartLegend = ['Faturado']
    } else if (report === 'types') {
      const group = (key: 'order_type' | 'service_type') => {
        const m = new Map<string, { n: number; total: number }>()
        done.forEach((o) => { const k = o[key] || 'Não informado'; const x = m.get(k) ?? { n: 0, total: 0 }; x.n++; x.total += orderTotals(o).total; m.set(k, x) })
        return [...m.entries()].sort((a, b) => b[1].n - a[1].n)
      }
      const att = group('order_type'); const svc = group('service_type')
      table = { head: ['Agrupamento', 'Tipo', 'OS concluídas', '% das OS', 'Faturado'],
        rows: [...att.map(([k, v]) => ['Atendimento', k, v.n, pct(v.n, done.length), brl(v.total)]), ...svc.map(([k, v]) => ['Serviço', k, v.n, pct(v.n, done.length), brl(v.total)])] }
      chart = att.map(([k, v]) => ({ label: k, a: v.n })); chartLegend = ['OS por tipo de atendimento']
    } else if (report === 'top_clients') {
      const m = new Map<string, { n: number; total: number; last: string }>()
      done.forEach((o) => { const x = m.get(o.client_id) ?? { n: 0, total: 0, last: '' }; x.n++; x.total += orderTotals(o).total; const f = (o.finished_at ?? o.created_at).slice(0, 10); if (f > x.last) x.last = f; m.set(o.client_id, x) })
      const rows = [...m.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 50)
      table = { head: ['Código', 'Cliente', 'Serviços', 'Total', '% do faturado', 'Último serviço'],
        rows: rows.map(([id, v]) => { const c = data.clients.find((x) => x.id === id); return [c ? `#${String(c.number).padStart(6, '0')}` : '', c?.name ?? '—', v.n, brl(v.total), pct(v.total, billed), v.last.split('-').reverse().join('/')] }) }
      chart = rows.slice(0, 10).map(([id, v]) => ({ label: data.clients.find((x) => x.id === id)?.name ?? '—', a: v.total })); chartLegend = ['Total comprado']
    } else if (report === 'clients') {
      const byMonth = new Map(ms.map((k) => [k, 0]))
      data.clients.forEach((c) => { const k = c.created_at.slice(0, 7); if (byMonth.has(k)) byMonth.set(k, byMonth.get(k)! + 1) })
      const groupBy = (f: (c: Client) => string | null, label: string) => {
        const m = new Map<string, number>(); data.clients.forEach((c) => { const k = f(c) || 'Não informado'; m.set(k, (m.get(k) ?? 0) + 1) })
        return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => [label, k, v, pct(v, data.clients.length)] as Cell[])
      }
      table = { head: ['Agrupamento', 'Valor', 'Clientes', '%'], rows: [
        ...groupBy((c) => c.client_group, 'Grupo'), ...groupBy((c) => c.origin, 'Origem'),
        ...groupBy((c) => (c.city ? `${c.city}${c.state ? `/${c.state}` : ''}` : null), 'Cidade'),
      ] }
      chart = [...byMonth.entries()].map(([k, v]) => ({ label: monthLabel(k), a: v })); chartLegend = ['Clientes novos por mês']
    } else if (report === 'finance') {
      const m = new Map(ms.map((k) => [k, { rec: 0, open: 0, paid: 0, topay: 0 }]))
      data.entries.forEach((e) => {
        const v = Number(e.amount)
        if (e.paid_at) { const x = m.get(e.paid_at.slice(0, 7)); if (x) { if (e.type === 'receivable') x.rec += v; else x.paid += v } }
        else { const x = m.get(e.due_date.slice(0, 7)); if (x) { if (e.type === 'receivable') x.open += v; else x.topay += v } }
      })
      const tot = [...m.values()].reduce((a, v) => ({ rec: a.rec + v.rec, open: a.open + v.open, paid: a.paid + v.paid, topay: a.topay + v.topay }), { rec: 0, open: 0, paid: 0, topay: 0 })
      table = { head: ['Mês', 'Recebido', 'A receber (em aberto)', 'Pago', 'A pagar', 'Saldo (recebido − pago)'],
        rows: [...m.entries()].map(([k, v]) => [monthLabel(k), brl(v.rec), brl(v.open), brl(v.paid), brl(v.topay), brl(v.rec - v.paid)]),
        foot: ['Total', brl(tot.rec), brl(tot.open), brl(tot.paid), brl(tot.topay), brl(tot.rec - tot.paid)] }
      chart = [...m.entries()].map(([k, v]) => ({ label: monthLabel(k), a: v.rec, b: v.paid })); chartLegend = ['Recebido', 'Pago']
    } else if (report === 'contracts') {
      const monthly = (c: Contract) => { const v = Number(c.value); return c.billing_cycle === 'monthly' ? v : c.billing_cycle === 'quarterly' ? v / 3 : c.billing_cycle === 'yearly' ? v / 12 : 0 }
      const m = new Map<string, { active: number; total: number; mrr: number }>()
      data.contracts.forEach((c) => {
        const k = (c.template_id && data.templates.get(c.template_id)) || 'Sem modelo'
        const x = m.get(k) ?? { active: 0, total: 0, mrr: 0 }; x.total++; if (c.status === 'active') { x.active++; x.mrr += monthly(c) } m.set(k, x)
      })
      const rows = [...m.entries()].sort((a, b) => b[1].mrr - a[1].mrr)
      const mrr = rows.reduce((s, [, v]) => s + v.mrr, 0)
      table = { head: ['Tipo de contrato (modelo)', 'Contratos', 'Ativos', 'Receita mensal (ativos)', '% da receita'],
        rows: rows.map(([k, v]) => [k, v.total, v.active, brl(v.mrr), pct(v.mrr, mrr)]),
        foot: ['Total', data.contracts.length, data.contracts.filter((c) => c.status === 'active').length, brl(mrr), mrr ? '100%' : '—'] }
      chart = rows.map(([k, v]) => ({ label: k, a: v.mrr })); chartLegend = ['Receita mensal']
    } else if (report === 'charges') {
      const list = data.charges.filter((c) => inRange(c.created_at))
      const m = new Map<string, { n: number; paid: number; paidV: number; pend: number }>()
      list.forEach((c) => {
        const k = PROVIDER[c.provider] ?? c.provider; const x = m.get(k) ?? { n: 0, paid: 0, paidV: 0, pend: 0 }; x.n++
        if (c.status === 'paid') { x.paid++; x.paidV += Number(c.paid_amount ?? c.amount) } else if (c.status === 'pending') x.pend += Number(c.amount)
        m.set(k, x)
      })
      const st = new Map<string, number>(); list.forEach((c) => st.set(CHARGE_ST[c.status] ?? c.status, (st.get(CHARGE_ST[c.status] ?? c.status) ?? 0) + 1))
      table = { head: ['Forma de recebimento', 'Cobranças', 'Pagas', 'Taxa de pagamento', 'Recebido', 'Aguardando'],
        rows: [...m.entries()].map(([k, v]) => [k, v.n, v.paid, pct(v.paid, v.n), brl(v.paidV), brl(v.pend)]) }
      chart = [...st.entries()].map(([k, v]) => ({ label: k, a: v })); chartLegend = ['Cobranças por situação']
    }
    return { kpis, table, chart, chartLegend, isMoney: !['types', 'clients', 'charges'].includes(report) }
  }, [data, report, from, to, tech, type, memberName])

  const types = useMemo(() => [...new Set((data?.orders ?? []).map((o) => o.order_type).filter(Boolean) as string[])].sort(), [data])
  const csv = () => {
    if (!view) return ''
    const esc = (v: Cell) => `"${String(v).replace(/"/g, '""')}"`
    return [view.table.head, ...view.table.rows, ...(view.table.foot ? [view.table.foot] : [])].map((r) => r.map(esc).join(';')).join('\n')
  }
  async function copyCsv() {
    try { await navigator.clipboard.writeText(csv()); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* bloqueado */ }
  }
  function downloadCsv() {
    saveFile(`relatorio-${report}-${from}-a-${to}.csv`, new Blob(['\ufeff' + csv()], { type: 'text/csv;charset=utf-8' })).catch(() => {})
  }

  if (perm('reports') === 'none') return null

  return (
    <>
      <PageHeader
        title="Relatórios"
        subtitle={`${from.split('-').reverse().join('/')} a ${to.split('-').reverse().join('/')}`}
        action={
          <div className="grid grid-cols-3 gap-2 sm:flex">
            <Button variant="secondary" onClick={copyCsv}><Copy size={16} /> {copied ? 'Copiado!' : 'Copiar'}</Button>
            <Button variant="secondary" onClick={downloadCsv}><Download size={16} /> CSV</Button>
            <Button variant="secondary" onClick={() => window.print()}><Printer size={16} /> Imprimir</Button>
          </div>
        }
      />
      <Card className="mb-4 p-4 print:hidden">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Relatório">
            <Select value={report} onChange={(e) => setReport(e.target.value as ReportKey)} aria-label="Relatório">
              {REPORTS.filter((r) => r.show).map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
            </Select>
          </Field>
          <Field label="Período">
            <Select value={period} onChange={(e) => setPeriod(e.target.value as Period)} aria-label="Período">
              {PERIODS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
            </Select>
          </Field>
          {ok('orders') && (
            <Field label="Técnico / responsável">
              <Select value={tech} onChange={(e) => setTech(e.target.value)}>
                <option value="">Todos</option>
                {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            </Field>
          )}
          {ok('orders') && (
            <Field label="Tipo de atendimento">
              <Select value={type} onChange={(e) => setType(e.target.value)}>
                <option value="">Todos</option>
                {types.map((t) => <option key={t} value={t}>{t}</option>)}
              </Select>
            </Field>
          )}
        </div>
        {period === 'custom' && (
          <div className="mt-3 grid grid-cols-2 gap-3 sm:w-96">
            <Field label="De"><Input type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} /></Field>
            <Field label="Até"><Input type="date" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} /></Field>
          </div>
        )}
      </Card>

      {!view ? <Spinner /> : (
        <div className="print-area flex flex-col gap-4">
          {report === 'overview' && view.kpis.length > 0 && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6" data-testid="report-kpis">
              {view.kpis.map((k) => (
                <Card key={k.label} className="p-4">
                  <p className="text-xs text-slate-500">{k.label}</p>
                  <p className={`text-lg font-semibold ${k.tone ?? ''}`}>{k.value}</p>
                  {k.sub && <p className="text-[11px] text-slate-400">{k.sub}</p>}
                </Card>
              ))}
            </div>
          )}
          {view.chart.length > 0 && view.chart.some((c) => c.a || c.b) && (
            <Card className="p-4">
              <Bars data={view.chart} legend={view.chartLegend} money={view.isMoney} />
            </Card>
          )}
          <Card className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="report-table">
              <thead className="bg-slate-50 text-left text-slate-500"><tr>{view.table.head.map((h, i) => <th key={h} className={`whitespace-nowrap px-4 py-3 font-medium ${i > 0 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">
                {view.table.rows.length === 0 ? <tr><td colSpan={view.table.head.length} className="px-4 py-8 text-center text-slate-400">Sem dados no período.</td></tr> : view.table.rows.map((r, i) => (
                  <tr key={i}>{r.map((v, j) => <td key={j} className={`whitespace-nowrap px-4 py-2.5 ${j > 0 ? 'text-right tabular-nums' : ''}`}>{v}</td>)}</tr>
                ))}
              </tbody>
              {view.table.foot && view.table.rows.length > 0 && (
                <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-semibold">
                  <tr>{view.table.foot.map((v, j) => <td key={j} className={`whitespace-nowrap px-4 py-2.5 ${j > 0 ? 'text-right tabular-nums' : ''}`}>{v}</td>)}</tr>
                </tfoot>
              )}
            </table>
          </Card>
        </div>
      )}
    </>
  )
}

/** Gráfico de barras simples (horizontal), uma ou duas séries. */
function Bars({ data, legend, money }: { data: { label: string; a: number; b?: number }[]; legend: [string, string?]; money: boolean }) {
  const max = Math.max(1, ...data.flatMap((d) => [d.a, d.b ?? 0]))
  const fmt = (v: number) => (money ? brl(v) : String(v))
  const two = data.some((d) => d.b != null)
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-4 text-xs text-slate-500">
        <Legend color="bg-brand-500">{legend[0]}</Legend>
        {two && legend[1] && <Legend color="bg-amber-400">{legend[1]}</Legend>}
      </div>
      <div className="flex flex-col gap-2">
        {data.map((d) => (
          <div key={d.label} className="grid grid-cols-[minmax(0,7rem)_1fr] items-center gap-3 sm:grid-cols-[minmax(0,10rem)_1fr]">
            <span className="truncate text-xs text-slate-600" title={d.label}>{d.label}</span>
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center gap-2"><div className="h-3 rounded bg-brand-500" style={{ width: `${(d.a / max) * 100}%`, minWidth: d.a ? 2 : 0 }} /><span className="shrink-0 text-[11px] tabular-nums text-slate-500">{fmt(d.a)}</span></div>
              {two && <div className="flex items-center gap-2"><div className="h-3 rounded bg-amber-400" style={{ width: `${((d.b ?? 0) / max) * 100}%`, minWidth: d.b ? 2 : 0 }} /><span className="shrink-0 text-[11px] tabular-nums text-slate-500">{fmt(d.b ?? 0)}</span></div>}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
function Legend({ color, children }: { color: string; children: ReactNode }) {
  return <span className="inline-flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-sm ${color}`} />{children}</span>
}
