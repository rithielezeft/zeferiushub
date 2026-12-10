import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Ban, Calendar, CheckCircle2, Eye, FileText, Hash, MessageCircle, Pencil, Plus, Printer, QrCode, Receipt, RotateCcw, Search, StickyNote, Trash2, User, Wallet } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { useClientOptions, useMembers, useOrderTypes, useTeams } from '../lib/hooks'
import DynamicFields from '../components/DynamicFields'
import { ORDER_STATUS, brl, fmtDateTime, fromLocalInput, localDate, num, toLocalInput, whatsapp } from '../lib/format'
import NfseSection from '../components/Nfse'
import { ChargeModal, ChargesSection, useCanCharge, usePaymentProviders } from '../components/Charges'
import { CloseOrderModal, ReceiptEditModal, ReceiptModal, orderTotals, type CostLine } from '../components/OrderClose'
import { OrderView } from '../components/OrderView'
import { examplesOf } from '../lib/segments'
import { ActionMenu, Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Spinner, Textarea } from '../components/ui'

type Status = keyof typeof ORDER_STATUS
export interface Order {
  id: string
  tenant_id: string
  client_id: string
  quote_id: string | null
  number: number
  title: string
  description: string | null
  status: Status
  assigned_to: string | null
  scheduled_at: string | null
  finished_at: string | null
  amount: number | null
  materials: string | null
  signature: string | null
  signed_by: string | null
  signed_at: string | null
  created_at: string
  order_type: string | null
  asset_id: string | null
  team_id: string | null
  custom: Record<string, string> | null
  service_type: string | null
  costs: CostLine[] | null
  closing_notes: string | null
  protocol?: string
  receipt_issued_at?: string | null
  receipt_payer?: string | null
  receipt_method?: string | null
  receipt_notes?: string | null
  receipt_sent_at?: string | null
}

const FILTERS = [
  { key: 'active', label: 'Em aberto', match: (s: Status) => ['open', 'scheduled', 'in_progress'].includes(s) },
  { key: 'done', label: 'Concluídas', match: (s: Status) => s === 'done' },
  { key: 'cancelled', label: 'Canceladas', match: (s: Status) => s === 'cancelled' },
  { key: 'all', label: 'Todas', match: () => true },
] as const

export default function Orders() {
  const { current, session, access, segment, can } = useAuth()
  const [params, setParams] = useSearchParams()
  const [closingOrder, setClosingOrder] = useState<Order | null>(null)
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null)
  const [chargingOrder, setChargingOrder] = useState<Order | null>(null)
  const [receiptEdit, setReceiptEdit] = useState<Order | null>(null)
  const [viewing, setViewing] = useState<string | null>(params.get('os'))
  useEffect(() => { const os = params.get('os'); if (os) setViewing(os) }, [params])
  const [backToView, setBackToView] = useState<string | null>(null)
  const [noteCount, setNoteCount] = useState<Map<string, number>>(new Map())
  const canChargeOrders = useCanCharge(true)
  const payProviders = usePaymentProviders()
  const { clients } = useClientOptions()
  const members = useMembers()
  const clientName = useMemo(() => new Map(clients.map((c) => [c.id, c.name])), [clients])
  const memberName = useMemo(() => new Map(members.map((m) => [m.id, m.name])), [members])
  const [assetTitle, setAssetTitle] = useState<Map<string, string>>(new Map())
  const [items, setItems] = useState<Order[] | null>(null)
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('active')
  const [mine, setMine] = useState(false)
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Order | null | 'new'>(params.get('novo') ? 'new' : null)
  const tenantId = current?.tenant.id

  const load = useCallback(async () => {
    if (!tenantId) return
    const { data } = await supabase.from('service_orders').select('*').eq('tenant_id', tenantId).order('number', { ascending: false }).limit(300)
    setItems((data as Order[]) ?? [])
    const { data: ns } = await supabase.from('order_notes').select('order_id').eq('tenant_id', tenantId).limit(2000)
    const cnt = new Map<string, number>()
    ;((ns ?? []) as { order_id: string }[]).forEach((n) => cnt.set(n.order_id, (cnt.get(n.order_id) ?? 0) + 1))
    setNoteCount(cnt)
    const ids = [...new Set(((data ?? []) as Order[]).map((o) => o.asset_id).filter(Boolean))] as string[]
    if (ids.length) {
      const { data: as } = await supabase.from('client_assets').select('id, title').in('id', ids)
      setAssetTitle(new Map(((as ?? []) as { id: string; title: string }[]).map((a) => [a.id, a.title])))
    }
  }, [tenantId])
  useEffect(() => { load() }, [load])
  // vindo do app do técnico: ?fechar=<id> abre o fechamento da OS
  useEffect(() => {
    const id = params.get('fechar')
    if (!id || !items) return
    const o = items.find((x) => x.id === id)
    if (o) setClosingOrder(o)
    setParams({}, { replace: true })
  }, [items, params, setParams])

  const f = FILTERS.find((x) => x.key === filter)!
  const visible = (items ?? []).filter((o) => {
    if (!f.match(o.status)) return false
    if (mine && o.assigned_to !== session?.user.id) return false
    const t = q.trim().toLowerCase()
    return !t || o.title.toLowerCase().includes(t) || (clientName.get(o.client_id) ?? '').toLowerCase().includes(t) || String(o.number) === t || (o.protocol ?? '').includes(t)
  })

  const canEditOrders = access('orders') === 'edit'
  async function setStatus(o: Order, status: Status) {
    if (status === 'cancelled' && !confirm(`Cancelar a OS nº ${o.number}?`)) return
    await supabase.from('service_orders').update({ status, ...(status !== 'done' ? { finished_at: null } : {}) }).eq('id', o.id)
    load()
  }
  async function removeOrder(o: Order) {
    if (!confirm(`Excluir a OS nº ${o.number}?`)) return
    await supabase.from('service_orders').delete().eq('id', o.id)
    load()
  }

  function close(changed?: boolean) {
    setEditing(null)
    if (params.get('novo')) setParams({}, { replace: true })
    if (changed) load()
    if (backToView) { setViewing(backToView); setBackToView(null) }
  }

  return (
    <>
      <PageHeader
        title={segment.orderPlural}
        subtitle="Do agendamento à assinatura do cliente"
        action={access('orders') === 'edit' && <Button onClick={() => setEditing('new')} className="w-full sm:w-auto"><Plus size={18} /> Nova OS</Button>}
      />

      <div className="mb-3 flex gap-2 overflow-x-auto pb-1">
        {FILTERS.map((x) => (
          <button key={x.key} onClick={() => setFilter(x.key)} className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium ${filter === x.key ? 'bg-brand-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>
            {x.label}
          </button>
        ))}
        <button onClick={() => setMine(!mine)} className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium ${mine ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>
          Só as minhas
        </button>
      </div>
      <div className="relative mb-4">
        <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <Input placeholder="Buscar por título, cliente, número ou protocolo" value={q} onChange={(e) => setQ(e.target.value)} className="pl-10" />
      </div>

      {!items ? (
        <Spinner />
      ) : visible.length === 0 ? (
        <Empty
          title={items.length ? 'Nada neste filtro' : `Nenhum registro em ${segment.orderPlural} ainda`}
          text={items.length ? undefined : 'Abra uma OS para um cliente, ou gere a partir de um orçamento aprovado.'}
          action={!items.length && <Button onClick={() => setEditing('new')}><Plus size={18} /> Abrir OS</Button>}
        />
      ) : (
        <div className="grid gap-2">
          {visible.map((o) => (
            <Card key={o.id} className="flex items-start gap-2 p-4 transition hover:border-brand-500">
              <button onClick={() => setViewing(o.id)} data-testid="order-card" className="flex min-w-0 flex-1 flex-col gap-2 text-left sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
                    <span>Nº {o.number}{o.order_type ? ` · ${o.order_type}` : ''}</span>
                    {o.protocol && <span className="inline-flex items-center gap-0.5 font-mono"><Hash size={10} />{o.protocol}</span>}
                    {(noteCount.get(o.id) ?? 0) > 0 && <span className="inline-flex items-center gap-0.5 text-amber-600"><StickyNote size={11} />{noteCount.get(o.id)}</span>}
                    {o.receipt_issued_at && <span className="inline-flex items-center gap-0.5 text-emerald-600"><Receipt size={11} />recibo</span>}
                  </p>
                  <p className="truncate font-medium">{o.title}</p>
                  <p className="truncate text-sm text-slate-500">{clientName.get(o.client_id) ?? '—'}{o.asset_id && assetTitle.get(o.asset_id) ? ` · ${assetTitle.get(o.asset_id)}` : ''}</p>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500">
                    {o.scheduled_at && <span className="flex items-center gap-1"><Calendar size={13} /> {fmtDateTime(o.scheduled_at)}</span>}
                    {o.assigned_to && <span className="flex items-center gap-1"><User size={13} /> {memberName.get(o.assigned_to) ?? '—'}</span>}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-end">
                  {o.amount != null && <span className="font-semibold">{brl(Number(o.amount))}</span>}
                  <Badge tone={ORDER_STATUS[o.status].tone}>{ORDER_STATUS[o.status].label}</Badge>
                </div>
              </button>
              <ActionMenu
                label={`Ações da OS ${o.number}`}
                items={[
                  { label: 'Ver detalhes', icon: <Eye size={16} />, onClick: () => setViewing(o.id) },
                  { label: 'Editar', icon: <Pencil size={16} />, onClick: () => setEditing(o), hidden: !canEditOrders },
                  { label: 'Fechar e informar custos', icon: <CheckCircle2 size={16} />, onClick: () => setClosingOrder(o), hidden: !canEditOrders || ['done', 'cancelled'].includes(o.status) },
                  { label: o.receipt_issued_at ? 'Ver recibo' : 'Gerar recibo', icon: <Printer size={16} />, onClick: () => setReceiptOrder(o), hidden: o.status !== 'done' },
                  { label: 'Editar recibo', icon: <Receipt size={16} />, onClick: () => setReceiptEdit(o), hidden: o.status !== 'done' || !canEditOrders },
                  { label: 'Enviar recibo por WhatsApp', icon: <MessageCircle size={16} />, onClick: () => setReceiptOrder(o), hidden: o.status !== 'done' },
                  { label: 'Gerar pagamento (Pix / link)', icon: <QrCode size={16} />, onClick: () => setChargingOrder(o), hidden: !canChargeOrders || o.status === 'cancelled' },
                  { label: 'Gerar nota fiscal', icon: <FileText size={16} />, onClick: () => setViewing(o.id), hidden: o.status !== 'done' },
                  { label: 'Reabrir', icon: <RotateCcw size={16} />, onClick: () => setStatus(o, 'in_progress'), hidden: !can('owner', 'admin') || o.status !== 'done' },
                  { label: 'Cancelar', icon: <Ban size={16} />, onClick: () => setStatus(o, 'cancelled'), hidden: !canEditOrders || ['done', 'cancelled'].includes(o.status) },
                  { label: 'Excluir', icon: <Trash2 size={16} />, onClick: () => removeOrder(o), danger: true, hidden: !can('owner', 'admin') },
                ]}
              />
            </Card>
          ))}
        </div>
      )}

      {editing && <OrderEditor order={editing === 'new' ? null : editing} clients={clients} members={members} onClose={close} />}
      {viewing && !editing && (
        <OrderView orderId={viewing} onClose={(c) => { setViewing(null); if (params.get('os')) setParams({}, { replace: true }); if (c) load() }}
          onEdit={(o) => { setBackToView(o.id); setViewing(null); setEditing(o) }} />
      )}
      {receiptEdit && <ReceiptEditModal order={receiptEdit} clientName={clientName.get(receiptEdit.client_id)} onClose={(c) => { setReceiptEdit(null); if (c) load() }} />}
      {closingOrder && (
        <CloseOrderModal
          order={closingOrder}
          clientName={clientName.get(closingOrder.client_id)}
          onClose={async (c, paid) => {
            const id = closingOrder.id
            setClosingOrder(null)
            if (!c) return
            load()
            if (!paid && canChargeOrders && payProviders?.length) {
              const { data } = await supabase.from('service_orders').select('*').eq('id', id).maybeSingle()
              if (data && orderTotals(data as Order).total > 0) setChargingOrder(data as Order)
            }
          }}
        />
      )}
      {chargingOrder && (
        <ChargeModal
          amount={orderTotals(chargingOrder).total || undefined}
          description={`OS nº ${chargingOrder.number} · ${chargingOrder.title}`}
          orderId={chargingOrder.id}
          clientId={chargingOrder.client_id}
          clientPhone={clients.find((c) => c.id === chargingOrder.client_id)?.phone}
          onClose={() => setChargingOrder(null)}
        />
      )}
      {receiptOrder && <ReceiptModal order={receiptOrder} onClose={() => setReceiptOrder(null)} onChanged={load} />}
    </>
  )
}

export function OrderEditor({
  order, clients, members, presetClientId, presetScheduledAt, onClose,
}: {
  order: Order | null
  clients: { id: string; name: string; phone?: string | null }[]
  members: { id: string; name: string }[]
  presetClientId?: string
  presetScheduledAt?: string
  onClose: (changed?: boolean) => void
}) {
  const { current, can, access, segment } = useAuth()
  const { teams } = useTeams()
  const types = useOrderTypes()
  const [saved, setSaved] = useState<Order | null>(order)
  const [assets, setAssets] = useState<{ id: string; title: string }[]>([])
  const [form, setForm] = useState({
    client_id: order?.client_id ?? presetClientId ?? '',
    title: order?.title ?? '',
    description: order?.description ?? '',
    assigned_to: order?.assigned_to ?? '',
    scheduled_at: toLocalInput(order?.scheduled_at) || presetScheduledAt || '',
    status: (order?.status ?? 'open') as Status,
    amount: order?.amount != null ? String(order.amount) : '',
    materials: order?.materials ?? '',
    order_type: order?.order_type ?? '',
    asset_id: order?.asset_id ?? '',
    team_id: order?.team_id ?? '',
    service_type: order?.service_type ?? '',
  })
  const [custom, setCustom] = useState<Record<string, string>>(order?.custom ?? {})
  const [closing, setClosing] = useState(false)
  const [receipt, setReceipt] = useState(false)
  const [billing, setBilling] = useState(false)
  const [dueDate, setDueDate] = useState(localDate())
  const [billed, setBilled] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  const [changed, setChanged] = useState(false)
  const [autoCharge, setAutoCharge] = useState(false)
  const [chargesKey, setChargesKey] = useState(0)
  const canChargeOrder = useCanCharge(true)
  const payProviders = usePaymentProviders()

  const client = clients.find((c) => c.id === form.client_id)
  const isAdmin = can('owner', 'admin')

  useEffect(() => {
    if (!segment.asset || !form.client_id) return setAssets([])
    supabase.from('client_assets').select('id, title').eq('client_id', form.client_id).order('created_at').then(({ data }) => setAssets((data as { id: string; title: string }[]) ?? []))
  }, [form.client_id, segment.asset])
  const canBill = access('finance') === 'edit'

  useEffect(() => {
    if (!saved || !canBill) return
    supabase.from('financial_entries').select('id').eq('order_id', saved.id).limit(1).then(({ data }) => setBilled(!!data?.length))
  }, [saved, canBill])

  async function reload(id: string) {
    const { data } = await supabase.from('service_orders').select('*').eq('id', id).maybeSingle()
    if (data) setSaved(data as Order)
  }

  function payload() {
    let status = form.status
    if (status === 'open' && form.scheduled_at) status = 'scheduled'
    return {
      client_id: form.client_id,
      title: form.title.trim(),
      description: form.description.trim() || null,
      assigned_to: form.assigned_to || null,
      scheduled_at: fromLocalInput(form.scheduled_at),
      status,
      amount: form.amount.trim() ? num(form.amount) : null,
      materials: form.materials.trim() || null,
      order_type: form.order_type || null,
      asset_id: form.asset_id || null,
      team_id: form.team_id || null,
      service_type: form.service_type || null,
      custom: Object.fromEntries(Object.entries(custom).filter(([, v]) => (v ?? '').toString().trim() !== '')),
    }
  }

  async function save(e?: FormEvent) {
    e?.preventDefault()
    if (!current) return
    setError('')
    setNotice('')
    if (!form.client_id) return setError('Escolha o cliente.')
    if (!form.title.trim()) return setError('Informe o título do serviço.')
    setBusy('save')
    const p = payload()
    if (saved) {
      const { error } = await supabase.from('service_orders').update(p).eq('id', saved.id)
      setBusy('')
      if (error) return setError('Não foi possível salvar.')
      await reload(saved.id)
      setForm((f) => ({ ...f, status: p.status }))
      setNotice('Alterações salvas.')
    } else {
      const { error } = await supabase.from('service_orders').insert({ ...p, tenant_id: current.tenant.id })
      setBusy('')
      if (error) return setError('Não foi possível criar a OS.')
      setChanged(true)
      return onClose(true)
    }
    setChanged(true)
  }

  async function bill() {
    if (!saved || !current) return
    const amount = orderTotals(saved).total
    if (amount <= 0) return setError('Informe o valor ao fechar a OS antes de gerar a cobrança.')
    setBusy('bill')
    const { error } = await supabase.from('financial_entries').insert({
      tenant_id: current.tenant.id, type: 'receivable', description: `OS nº ${saved.number} — ${saved.title}`,
      amount, due_date: dueDate, client_id: saved.client_id, order_id: saved.id, category: 'Serviços',
    })
    setBusy('')
    if (error) return setError('Não foi possível gerar a cobrança.')
    setBilled(true)
    setBilling(false)
    setNotice('Cobrança lançada no Financeiro.')
  }

  async function remove() {
    if (!saved || !confirm(`Excluir a OS nº ${saved.number}?`)) return
    const { error } = await supabase.from('service_orders').delete().eq('id', saved.id)
    if (error) return setError('Não foi possível excluir.')
    onClose(true)
  }

  const done = saved?.status === 'done'

  return (
    <Modal open title={saved ? `${segment.orderLabel} nº ${saved.number}` : `Abrir ${segment.orderLabel.toLowerCase()}`} onClose={() => onClose(changed)}>
      <form onSubmit={save} className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        {notice && <Alert kind="success">{notice}</Alert>}

        <Field label="Cliente *">
          <Select value={form.client_id} onChange={(e) => setForm({ ...form, client_id: e.target.value, asset_id: '' })}>
            <option value="">Selecione…</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        {segment.asset && form.client_id && (
          <Field label={segment.asset.label}>
            <Select value={form.asset_id} onChange={(e) => setForm({ ...form, asset_id: e.target.value })}>
              <option value="">{assets.length ? 'Selecione…' : `Nenhum(a) ${segment.asset.label.toLowerCase()} cadastrado(a) para este cliente`}</option>
              {assets.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Tipo de atendimento">
          <Select value={form.order_type} onChange={(e) => setForm({ ...form, order_type: e.target.value })}>
            <option value="">Selecione…</option>
            {types.attendance.map((t) => <option key={t} value={t}>{t}</option>)}
            {form.order_type && !types.attendance.includes(form.order_type) && <option value={form.order_type}>{form.order_type}</option>}
          </Select>
        </Field>
        {types.service.length > 0 && (
          <Field label="Tipo de serviço">
            <Select value={form.service_type} onChange={(e) => setForm({ ...form, service_type: e.target.value })}>
              <option value="">Selecione…</option>
              {types.service.map((t) => <option key={t} value={t}>{t}</option>)}
              {form.service_type && !types.service.includes(form.service_type) && <option value={form.service_type}>{form.service_type}</option>}
            </Select>
          </Field>
        )}
        <Field label="Serviço *">
          <Input placeholder={`Ex.: ${examplesOf(segment).service}`} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </Field>
        <Field label="Descrição">
          <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Responsável">
            <Select value={form.assigned_to} onChange={(e) => setForm({ ...form, assigned_to: e.target.value })}>
              <option value="">Ninguém ainda</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          </Field>
          <Field label="Equipe">
            <Select value={form.team_id} onChange={(e) => setForm({ ...form, team_id: e.target.value })}>
              <option value="">Nenhuma</option>
              {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          </Field>
          <Field label="Data e hora">
            <Input type="datetime-local" value={form.scheduled_at} onChange={(e) => setForm({ ...form, scheduled_at: e.target.value })} />
          </Field>
          <Field label="Situação">
            <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as Status })} disabled={done}>
              {(Object.keys(ORDER_STATUS) as Status[]).filter((s) => s !== 'done' || done).map((s) => <option key={s} value={s}>{ORDER_STATUS[s].label}</option>)}
            </Select>
          </Field>
          <Field label="Valor (R$)">
            <Input money type="number" inputMode="decimal" min="0" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </Field>
        </div>
        {segment.orderFields.length > 0 && (
          <div className="rounded-lg border border-slate-200 p-3">
            <p className="mb-3 text-sm font-medium">Dados de {segment.label.split(' /')[0].toLowerCase()}</p>
            <DynamicFields fields={segment.orderFields} value={custom} onChange={setCustom} />
          </div>
        )}
        <Field label="Materiais utilizados">
          <Textarea placeholder={`Ex.: ${examplesOf(segment).materials}`} value={form.materials} onChange={(e) => setForm({ ...form, materials: e.target.value })} />
        </Field>

        {saved?.signature && (
          <Card className="p-3">
            <p className="text-sm font-medium">Assinatura do cliente</p>
            <img src={saved.signature.startsWith('data:image/') ? saved.signature : ''} alt="Assinatura do cliente" className="sig-img mt-2 h-24 rounded border border-slate-200 bg-white object-contain" />
            <p className="mt-1 text-xs text-slate-500">{saved.signed_by} · {fmtDateTime(saved.signed_at)}</p>
          </Card>
        )}

        {billing && (
          <Card className="flex flex-col gap-3 p-3">
            <p className="text-sm font-medium">Lançar cobrança de {saved ? brl(orderTotals(saved).total) : ''}</p>
            <Field label="Vencimento"><Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="secondary" onClick={() => setBilling(false)}>Voltar</Button>
              <Button type="button" onClick={bill} loading={busy === 'bill'}>Lançar</Button>
            </div>
          </Card>
        )}

        <div className="flex flex-col gap-2 border-t border-slate-100 pt-4">
          <Button type="submit" variant={saved ? 'secondary' : 'primary'} loading={busy === 'save'}>{saved ? 'Salvar alterações' : `Abrir ${segment.orderLabel.toLowerCase()}`}</Button>
          {saved && !done && saved.status !== 'cancelled' && (
            <Button type="button" onClick={() => { setError(''); setClosing(true) }} className="bg-emerald-600 hover:bg-emerald-700"><CheckCircle2 size={18} /> Fechar e informar custos</Button>
          )}
          {saved && done && (
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="secondary" onClick={() => setClosing(true)}>Editar fechamento</Button>
              <Button type="button" variant="secondary" onClick={() => setReceipt(true)}><Printer size={16} /> Recibo</Button>
            </div>
          )}
          {saved && saved.status !== 'cancelled' && (
            <ChargesSection
              key={chargesKey}
              orderId={saved.id}
              amount={orderTotals(saved).total || undefined}
              description={`OS nº ${saved.number} · ${saved.title}`}
              clientPhone={client?.phone}
              title="Pagamento do cliente"
            />
          )}
          {saved && <NfseSection orderId={saved.id} done={done} />}
          {saved && done && (
            <p className="text-center text-xs text-slate-500">
              Cobrado {brl(orderTotals(saved).total)} · custos {brl(orderTotals(saved).cost)} · margem {brl(orderTotals(saved).margin)}
            </p>
          )}
          {saved && done && canBill && !billed && !billing && (
            <Button type="button" onClick={() => setBilling(true)}><Wallet size={18} /> Lançar no Financeiro</Button>
          )}
          {saved && done && canBill && billed && <p className="text-center text-sm text-emerald-700">Cobrança já lançada no Financeiro.</p>}
          {client?.phone && (
            <a href={whatsapp(client.phone)} target="_blank" rel="noreferrer" className="flex min-h-[44px] items-center justify-center gap-2 rounded-lg text-sm font-medium text-emerald-700 hover:bg-emerald-50">
              <MessageCircle size={18} /> Falar com o cliente
            </a>
          )}
          {saved && isAdmin && (
            <Button type="button" variant="ghost" onClick={remove} className="text-red-600"><Trash2 size={16} /> Excluir OS</Button>
          )}
        </div>
      </form>
      {closing && saved && (
        <CloseOrderModal order={saved} clientName={client?.name} onClose={async (c, paid) => { setClosing(false); if (c) { await reload(saved.id); setForm((f) => ({ ...f, status: 'done' })); setChanged(true); setNotice(paid ? 'Fechada e recebida. Gere o recibo.' : 'Fechada com sucesso. Gere o recibo ou a cobrança.'); if (!paid && canChargeOrder && payProviders?.length) setAutoCharge(true) } }} />
      )}
      {autoCharge && saved && orderTotals(saved).total > 0 && (
        <ChargeModal
          amount={orderTotals(saved).total}
          description={`OS nº ${saved.number} · ${saved.title}`}
          orderId={saved.id}
          clientId={saved.client_id}
          clientPhone={client?.phone}
          onClose={() => { setAutoCharge(false); setChargesKey((k) => k + 1) }}
        />
      )}
      {receipt && saved && <ReceiptModal order={saved} onClose={() => setReceipt(false)} />}
    </Modal>
  )
}
