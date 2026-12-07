import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CashReport } from '../components/CashControl'
import { SoldItems } from '../components/SoldItems'
import { FinanceResult } from '../components/FinanceResult'
import { ArrowDownCircle, ArrowUpCircle, Check, ChevronLeft, ChevronRight, Plus, QrCode, Trash2, Undo2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { useClientOptions } from '../lib/hooks'
import { brl, cap, fmtDate, localDate, num } from '../lib/format'
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Spinner } from '../components/ui'
import { ChargeModal, useCanCharge } from '../components/Charges'

type Kind = 'receivable' | 'payable'
interface Entry {
  id: string
  tenant_id: string
  type: Kind
  description: string
  amount: number
  due_date: string
  paid_at: string | null
  client_id: string | null
  order_id: string | null
  category: string | null
}

const CATEGORIES = {
  receivable: ['Serviços', 'Produtos', 'Outros'],
  payable: ['Materiais', 'Combustível', 'Aluguel', 'Salários', 'Impostos', 'Ferramentas', 'Outros'],
}

const monthRange = (y: number, m: number) => {
  const p = (n: number) => String(n).padStart(2, '0')
  const last = new Date(y, m + 1, 0).getDate()
  return [`${y}-${p(m + 1)}-01`, `${y}-${p(m + 1)}-${p(last)}`] as const
}

type FinTab = 'contas' | 'resultado' | 'caixas' | 'vendidos'
function FinanceTabs({ tab, setTab, hasCash }: { tab: FinTab; setTab: (t: FinTab) => void; hasCash: boolean }) {
  return (
    <div className="mb-4 inline-flex max-w-full overflow-x-auto rounded-xl bg-slate-200/70 p-1" role="tablist">
      {([['contas', 'Contas a pagar e receber'], ['resultado', 'Resultado e lucro'], ...(hasCash ? [['caixas', 'Caixas'], ['vendidos', 'Produtos vendidos']] : [])] as [FinTab, string][]).map(([k, l]) => (
        <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-testid={`fin-tab-${k}`}
          className={`shrink-0 rounded-lg px-4 py-2 text-sm font-medium ${tab === k ? 'bg-white shadow-sm' : 'text-slate-600'}`}>{l}</button>
      ))}
    </div>
  )
}

export default function Finance() {
  const { current, access } = useAuth()
  const { clients } = useClientOptions()
  const clientName = useMemo(() => new Map(clients.map((c) => [c.id, c.name])), [clients])
  const [params, setParams] = useSearchParams()
  const hasCash = access('sales') !== 'none' && access('sales') !== 'locked'
  const aba = params.get('aba')
  const tab: FinTab = aba === 'resultado' ? 'resultado' : hasCash && aba === 'caixas' ? 'caixas' : hasCash && aba === 'vendidos' ? 'vendidos' : 'contas'
  const setTab = (t: FinTab) => setParams(t === 'contas' ? {} : { aba: t }, { replace: true })
  const [kind, setKind] = useState<Kind>(params.get('tipo') === 'pagar' ? 'payable' : 'receivable')
  useEffect(() => { const t = params.get('tipo'); if (t) setKind(t === 'pagar' ? 'payable' : 'receivable') }, [params])
  const [ym, setYm] = useState(() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() } })
  const [filter, setFilter] = useState<'all' | 'open' | 'overdue' | 'paid'>('all')
  const [month, setMonth] = useState<Entry[] | null>(null)
  const [overdue, setOverdue] = useState<Entry[]>([])
  const [editing, setEditing] = useState<Entry | null | 'new'>(null)
  const [error, setError] = useState('')
  const tenantId = current?.tenant.id
  const today = localDate()
  const [from, to] = monthRange(ym.y, ym.m)

  const load = useCallback(async () => {
    if (!tenantId) return
    const [a, b] = await Promise.all([
      supabase.from('financial_entries').select('*').eq('tenant_id', tenantId).gte('due_date', from).lte('due_date', to).order('due_date'),
      supabase.from('financial_entries').select('*').eq('tenant_id', tenantId).is('paid_at', null).lt('due_date', today).order('due_date'),
    ])
    if (a.error) setError('Não foi possível carregar o financeiro.')
    setMonth((a.data as Entry[]) ?? [])
    setOverdue((b.data as Entry[]) ?? [])
  }, [tenantId, from, to, today])
  useEffect(() => { load() }, [load])

  const sum = (rows: Entry[]) => rows.reduce((s, r) => s + Number(r.amount), 0)
  const m = month ?? []
  const received = sum(m.filter((r) => r.type === 'receivable' && r.paid_at))
  const paid = sum(m.filter((r) => r.type === 'payable' && r.paid_at))
  const toReceive = sum(m.filter((r) => r.type === 'receivable' && !r.paid_at))
  const toPay = sum(m.filter((r) => r.type === 'payable' && !r.paid_at))

  const rows = (filter === 'overdue' ? overdue : m).filter((r) => {
    if (r.type !== kind) return false
    if (filter === 'open') return !r.paid_at
    if (filter === 'paid') return !!r.paid_at
    return true
  })

  const canCharge = useCanCharge(false)
  const [charging, setCharging] = useState<Entry | null>(null)

  if (tab === 'caixas') return (
    <>
      <PageHeader title="Financeiro" subtitle="Caixas abertos e fechados, falta e sobra" />
      <FinanceTabs tab={tab} setTab={setTab} hasCash={hasCash} />
      <CashReport />
    </>
  )
  if (tab === 'vendidos') return (
    <>
      <PageHeader title="Financeiro" subtitle="Todos os produtos vendidos no dia ou no período" />
      <FinanceTabs tab={tab} setTab={setTab} hasCash={hasCash} />
      <SoldItems />
    </>
  )
  if (tab === 'resultado') return (
    <>
      <PageHeader title="Financeiro" subtitle="Quanto entrou, quanto foi de taxa e custo, e o lucro real" />
      <FinanceTabs tab={tab} setTab={setTab} hasCash={hasCash} />
      <FinanceResult />
    </>
  )

  async function togglePaid(r: Entry) {
    setError('')
    const { error } = await supabase.from('financial_entries').update({ paid_at: r.paid_at ? null : new Date().toISOString() }).eq('id', r.id)
    if (error) return setError('Não foi possível atualizar.')
    load()
  }

  const label = new Date(ym.y, ym.m, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })
  const shift = (n: number) => setYm(({ y, m }) => { const d = new Date(y, m + n, 1); return { y: d.getFullYear(), m: d.getMonth() } })

  return (
    <>
      <PageHeader
        title="Financeiro"
        subtitle="Contas a receber e a pagar"
        action={access('finance') === 'edit' && <Button onClick={() => setEditing('new')} className="w-full sm:w-auto"><Plus size={18} /> Novo lançamento</Button>}
      />
      <FinanceTabs tab={tab} setTab={setTab} hasCash={hasCash} />
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}

      <div className="mb-3 flex items-center justify-between">
        <button onClick={() => shift(-1)} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Mês anterior"><ChevronLeft size={20} /></button>
        <p className="font-medium">{cap(label)}</p>
        <button onClick={() => shift(1)} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Próximo mês"><ChevronRight size={20} /></button>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-4"><p className="text-xs text-slate-500">Recebido</p><p className="text-lg font-semibold text-emerald-700">{brl(received)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">A receber</p><p className="text-lg font-semibold">{brl(toReceive)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Pago</p><p className="text-lg font-semibold text-red-700">{brl(paid)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Saldo do mês</p><p className={`text-lg font-semibold ${received - paid < 0 ? 'text-red-700' : ''}`}>{brl(received - paid)}</p></Card>
      </div>
      {toPay > 0 && <p className="-mt-2 mb-4 text-sm text-slate-500">Ainda a pagar neste mês: <b>{brl(toPay)}</b></p>}

      <div className="mb-3 grid grid-cols-2 rounded-lg bg-slate-200/70 p-1">
        {(['receivable', 'payable'] as Kind[]).map((k) => (
          <button key={k} onClick={() => setKind(k)} className={`flex items-center justify-center gap-2 rounded-md py-2 text-sm font-medium ${kind === k ? 'bg-white shadow-sm' : 'text-slate-600'}`}>
            {k === 'receivable' ? <ArrowDownCircle size={16} className="text-emerald-600" /> : <ArrowUpCircle size={16} className="text-red-600" />}
            {k === 'receivable' ? 'A receber' : 'A pagar'}
          </button>
        ))}
      </div>
      <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
        {([['all', 'Do mês'], ['open', 'Em aberto'], ['overdue', `Vencidos${overdue.filter((o) => o.type === kind).length ? ` (${overdue.filter((o) => o.type === kind).length})` : ''}`], ['paid', kind === 'receivable' ? 'Recebidos' : 'Pagos']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setFilter(k)} className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium ${filter === k ? 'bg-brand-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>{l}</button>
        ))}
      </div>

      {month === null ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <Empty title="Nenhum lançamento aqui" text={filter === 'overdue' ? 'Nada vencido. Ótimo!' : 'Lance uma conta ou gere cobranças a partir das ordens de serviço concluídas.'} />
      ) : (
        <Card className="divide-y divide-slate-100">
          {rows.map((r) => {
            const late = !r.paid_at && r.due_date < today
            const dueToday = !r.paid_at && r.due_date === today
            return (
              <div key={r.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
                <button onClick={() => setEditing(r)} className="min-w-0 text-left">
                  <p className="truncate font-medium">{r.description}</p>
                  <p className="truncate text-sm text-slate-500">
                    {[`Vence ${fmtDate(r.due_date)}`, r.client_id && clientName.get(r.client_id), r.category].filter(Boolean).join(' · ')}
                  </p>
                </button>
                <div className="flex items-center justify-between gap-3">
                  <div className="text-right">
                    <p className={`font-semibold ${r.type === 'receivable' ? 'text-emerald-700' : 'text-red-700'}`}>{brl(Number(r.amount))}</p>
                    {r.paid_at ? <Badge tone="green">{r.type === 'receivable' ? 'Recebido' : 'Pago'}</Badge> : late ? <Badge tone="red">Vencido</Badge> : dueToday ? <Badge tone="amber">Vence hoje</Badge> : <Badge>Em aberto</Badge>}
                  </div>
                  {canCharge && !r.paid_at && r.type === 'receivable' && (
                    <Button variant="secondary" onClick={() => setCharging(r)} className="px-3" aria-label="Cobrar cliente">
                      <QrCode size={16} /><span className="hidden sm:inline">Cobrar</span>
                    </Button>
                  )}
                  <Button variant={r.paid_at ? 'ghost' : 'secondary'} onClick={() => togglePaid(r)} className="px-3" aria-label={r.paid_at ? 'Desfazer pagamento' : 'Marcar como pago'}>
                    {r.paid_at ? <Undo2 size={16} /> : <Check size={16} />}
                    <span className="hidden sm:inline">{r.paid_at ? 'Desfazer' : r.type === 'receivable' ? 'Recebi' : 'Paguei'}</span>
                  </Button>
                </div>
              </div>
            )
          })}
        </Card>
      )}

      {charging && (
        <ChargeModal amount={Number(charging.amount)} description={charging.description} entryId={charging.id} clientId={charging.client_id} orderId={charging.order_id}
          clientPhone={clients.find((c) => c.id === charging.client_id)?.phone}
          onClose={(c) => { setCharging(null); if (c) load() }} />
      )}
      {editing && (
        <EntryEditor entry={editing === 'new' ? null : editing} defaultKind={kind} clients={clients} onClose={(c) => { setEditing(null); if (c) load() }} />
      )}
    </>
  )
}

function EntryEditor({
  entry, defaultKind, clients, onClose,
}: {
  entry: Entry | null
  defaultKind: Kind
  clients: { id: string; name: string }[]
  onClose: (changed?: boolean) => void
}) {
  const { current } = useAuth()
  const [form, setForm] = useState({
    type: entry?.type ?? defaultKind,
    description: entry?.description ?? '',
    amount: entry ? String(entry.amount) : '',
    due_date: entry?.due_date ?? localDate(),
    category: entry?.category ?? '',
    client_id: entry?.client_id ?? '',
    paid: !!entry?.paid_at,
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!current) return
    if (!form.description.trim()) return setError('Informe a descrição.')
    if (num(form.amount) <= 0) return setError('Informe um valor maior que zero.')
    setBusy(true)
    const p = {
      type: form.type,
      description: form.description.trim(),
      amount: num(form.amount),
      due_date: form.due_date,
      category: form.category || null,
      client_id: form.client_id || null,
      paid_at: form.paid ? entry?.paid_at ?? new Date().toISOString() : null,
    }
    const { error } = entry
      ? await supabase.from('financial_entries').update(p).eq('id', entry.id)
      : await supabase.from('financial_entries').insert({ ...p, tenant_id: current.tenant.id })
    setBusy(false)
    if (error) return setError('Não foi possível salvar.')
    onClose(true)
  }

  async function remove() {
    if (!entry || !confirm('Excluir este lançamento?')) return
    await supabase.from('financial_entries').delete().eq('id', entry.id)
    onClose(true)
  }

  return (
    <Modal open title={entry ? 'Editar lançamento' : 'Novo lançamento'} onClose={() => onClose()}>
      <form onSubmit={save} className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <div className="grid grid-cols-2 rounded-lg bg-slate-200/70 p-1">
          {(['receivable', 'payable'] as Kind[]).map((k) => (
            <button type="button" key={k} onClick={() => setForm({ ...form, type: k, category: '' })} className={`rounded-md py-2 text-sm font-medium ${form.type === k ? 'bg-white shadow-sm' : 'text-slate-600'}`}>
              {k === 'receivable' ? 'A receber' : 'A pagar'}
            </button>
          ))}
        </div>
        <Field label="Descrição *"><Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder={form.type === 'receivable' ? 'Ex.: Instalação — Condomínio' : 'Ex.: Compra de cabos'} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Valor (R$) *"><Input type="number" inputMode="decimal" min="0" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Field>
          <Field label="Vencimento"><Input type="date" value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} /></Field>
        </div>
        <Field label="Categoria">
          <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
            <option value="">Sem categoria</option>
            {CATEGORIES[form.type].map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        </Field>
        {form.type === 'receivable' && (
          <Field label="Cliente">
            <Select value={form.client_id} onChange={(e) => setForm({ ...form, client_id: e.target.value })}>
              <option value="">Sem cliente</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.paid} onChange={(e) => setForm({ ...form, paid: e.target.checked })} className="h-5 w-5" />
          {form.type === 'receivable' ? 'Já recebido' : 'Já pago'}
        </label>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          {entry ? <Button type="button" variant="ghost" onClick={remove} className="text-red-600"><Trash2 size={16} /> Excluir</Button> : <span />}
          <Button type="submit" loading={busy}>Salvar</Button>
        </div>
      </form>
    </Modal>
  )
}
