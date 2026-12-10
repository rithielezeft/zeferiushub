import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download, Package, Pencil, Search } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { brl, fmtDateTime, fmtTime, num } from '../lib/format'
import { saveFile } from '../lib/download'
import { useClientOptions, useMembers } from '../lib/hooks'
import { usePeriod } from './PeriodPicker'
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, Select, Spinner, Textarea } from './ui'

const METHOD_LABEL: Record<string, string> = { dinheiro: 'Dinheiro', pix: 'Pix', credito: 'Crédito', debito: 'Débito', fiado: 'A prazo', vale: 'Vale-compra', outro: 'Outro' }
const EDITABLE = ['dinheiro', 'pix', 'credito', 'debito', 'outro']

interface Item {
  id: string; sale_id: string; product_id: string | null; description: string; qty: number; returned_qty: number; unit_price: number
  discount: number; total: number; unit_cost: number | null; sale_number: number; created_at: string; status: 'completed' | 'cancelled'
  seller_id: string | null; client_id: string | null; session_id: string | null; notes: string | null; category: string | null; brand: string | null
  barcode: string | null; variant_label: string | null; seller_name: string | null; client_name: string | null; session_number: number | null; methods: string | null
}
interface SalePay { method: string; amount: number; code?: string; card_payment_id?: string; machine_name?: string; edited_from?: string }
interface SaleRow {
  id: string; number: number; status: string; total: number; subtotal: number; discount: number; change_amount: number; payments: SalePay[]
  seller_id: string | null; client_id: string | null; notes: string | null; created_at: string; session_status: string | null
}
interface Data { admin: boolean; items: Item[]; sales: SaleRow[]; truncated: boolean }

const net = (i: Item) => Number(i.qty) - Number(i.returned_qty)
/** valor que ficou (sem a parte devolvida) */
const kept = (i: Item) => (Number(i.qty) ? Math.round((Number(i.total) / Number(i.qty)) * net(i) * 100) / 100 : 0)
const qtyFmt = (v: number) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 })

/** Todos os produtos vendidos num dia (ou período), com filtros, totais e correção pelo admin. */
export function SoldItems() {
  const { current, can } = useAuth()
  const isAdmin = can('owner', 'admin')
  const period = usePeriod('sold-period', { day: true })
  const [data, setData] = useState<Data | null>(null)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [seller, setSeller] = useState('')
  const [method, setMethod] = useState('')
  const [status, setStatus] = useState<'ok' | 'cancelled' | 'returned' | 'all'>('ok')
  const [view, setView] = useState<'items' | 'products'>('items')
  const [editing, setEditing] = useState<string | null>(null)
  const tenantId = current?.tenant.id

  const load = useCallback(async () => {
    if (!tenantId || !period.valid) return
    setData(null); setErr('')
    const { data: d, error } = await supabase.rpc('sold_items', { p_tenant: tenantId, p_from: period.from, p_to: period.to })
    if (error) { setErr(error.message); setData({ admin: false, items: [], sales: [], truncated: false }); return }
    setData(d as Data)
  }, [tenantId, period.from, period.to, period.valid])
  useEffect(() => { load() }, [load])

  const sellers = useMemo(() => {
    const m = new Map<string, string>()
    for (const i of data?.items ?? []) if (i.seller_id) m.set(i.seller_id, i.seller_name || 'Sem nome')
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [data])

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase()
    return (data?.items ?? []).filter((i) => {
      if (status === 'ok' && (i.status !== 'completed' || net(i) <= 0)) return false
      if (status === 'cancelled' && i.status !== 'cancelled') return false
      if (status === 'returned' && !(Number(i.returned_qty) > 0)) return false
      if (seller && i.seller_id !== seller) return false
      if (method && !(i.methods ?? '').split(',').includes(method)) return false
      if (t && !(`${i.description} ${i.barcode ?? ''} ${i.brand ?? ''} ${i.category ?? ''} ${i.client_name ?? ''} ${i.sale_number}`.toLowerCase().includes(t))) return false
      return true
    })
  }, [data, q, seller, method, status])

  const active = rows.filter((i) => i.status === 'completed')
  const totals = {
    qty: active.reduce((s, i) => s + net(i), 0),
    value: active.reduce((s, i) => s + kept(i), 0),
    sales: new Set(active.map((i) => i.sale_id)).size,
    cost: active.reduce((s, i) => s + (i.unit_cost == null ? 0 : Number(i.unit_cost) * net(i)), 0),
  }
  const showCost = !!data?.admin

  const byProduct = useMemo(() => {
    const m = new Map<string, { key: string; description: string; brand: string | null; qty: number; value: number; cost: number; sales: Set<string> }>()
    for (const i of active) {
      const key = i.product_id ?? `avulso:${i.description}`
      const r = m.get(key) ?? { key, description: i.description, brand: i.brand, qty: 0, value: 0, cost: 0, sales: new Set<string>() }
      r.qty += net(i); r.value += kept(i); r.cost += i.unit_cost == null ? 0 : Number(i.unit_cost) * net(i); r.sales.add(i.sale_id)
      m.set(key, r)
    }
    return [...m.values()].sort((a, b) => b.value - a.value)
  }, [active])

  async function exportCsv() {
    const n = (v: number | null) => (v == null ? '' : Number(v).toFixed(2).replace('.', ','))
    const clean = (s: string | null) => (s ?? '').replace(/[\r\n;]+/g, ' ')
    const head = ['Data e hora', 'Venda', 'Produto', 'Código', 'Marca', 'Qtd', 'Devolvido', 'Preço un.', 'Desconto', 'Total', 'Pagamento', 'Vendedor', 'Cliente', 'Caixa', 'Situação', ...(showCost ? ['Custo un.', 'Lucro'] : [])]
    const lines = rows.map((i) => [
      fmtDateTime(i.created_at), i.sale_number, clean(i.description), clean(i.barcode), clean(i.brand), qtyFmt(i.qty), qtyFmt(i.returned_qty), n(i.unit_price), n(i.discount), n(kept(i)),
      (i.methods ?? '').split(',').filter(Boolean).map((m) => METHOD_LABEL[m] ?? m).join(' + '), clean(i.seller_name), clean(i.client_name), i.session_number ?? '',
      i.status === 'cancelled' ? 'Cancelada' : Number(i.returned_qty) > 0 ? 'Com devolução' : 'Vendido',
      ...(showCost ? [n(i.unit_cost), n(i.unit_cost == null ? null : kept(i) - Number(i.unit_cost) * net(i))] : []),
    ].join(';'))
    const csv = '﻿' + [head.join(';'), ...lines].join('\n')
    await saveFile(`produtos-vendidos-${period.from}${period.to !== period.from ? `-a-${period.to}` : ''}.csv`, new Blob([csv], { type: 'text/csv;charset=utf-8' })).catch((e) => setErr((e as Error).message))
  }

  const sameDay = period.from === period.to
  return (
    <div className="flex flex-col gap-4" data-testid="sold-items">
      <div className="flex flex-wrap items-center gap-2">
        {period.node}
        <Button variant="secondary" className="sm:ml-auto" onClick={exportCsv} disabled={!rows.length} data-testid="sold-csv"><Download size={16} /> Planilha</Button>
      </div>
      {err && <Alert>{err}</Alert>}

      <div className={`grid grid-cols-2 gap-3 ${showCost ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>
        <Kpi label="Itens vendidos" value={qtyFmt(totals.qty)} testid="sold-qty" />
        <Kpi label="Valor dos itens" value={brl(totals.value)} testid="sold-value" />
        <Kpi label="Vendas" value={String(totals.sales)} testid="sold-sales" />
        <Kpi label="Ticket médio" value={brl(totals.sales ? totals.value / totals.sales : 0)} />
        {showCost && <Kpi label="Lucro bruto (valor − custo)" value={brl(totals.value - totals.cost)} testid="sold-profit" tone={totals.value - totals.cost >= 0 ? 'good' : 'bad'} />}
      </div>

      <Card className="p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input className="pl-9" placeholder="Produto, código, marca, cliente ou nº da venda" value={q} onChange={(e) => setQ(e.target.value)} data-testid="sold-search" />
          </div>
          <Select value={seller} onChange={(e) => setSeller(e.target.value)} className="sm:w-48" aria-label="Vendedor" data-testid="sold-seller">
            <option value="">Todos os vendedores</option>
            {sellers.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
          </Select>
          <Select value={method} onChange={(e) => setMethod(e.target.value)} className="sm:w-44" aria-label="Forma de pagamento" data-testid="sold-method">
            <option value="">Todas as formas</option>
            {Object.entries(METHOD_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
          <Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="sm:w-44" aria-label="Situação" data-testid="sold-status">
            <option value="ok">Vendidos</option>
            <option value="returned">Com devolução</option>
            <option value="cancelled">Vendas canceladas</option>
            <option value="all">Tudo</option>
          </Select>
          <div className="inline-flex rounded-xl bg-slate-200/70 p-1">
            {([['items', 'Item a item'], ['products', 'Por produto']] as const).map(([k, l]) => (
              <button key={k} onClick={() => setView(k)} data-testid={`sold-view-${k}`} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${view === k ? 'bg-white shadow-sm' : 'text-slate-600'}`}>{l}</button>
            ))}
          </div>
        </div>
      </Card>

      {!data ? <div className="py-10"><Spinner /></div> : rows.length === 0 ? (
        <Card><Empty title={sameDay ? 'Nenhum produto vendido neste dia' : 'Nenhum produto vendido no período'} text="Mude a data ou os filtros para ver outras vendas." /></Card>
      ) : view === 'products' ? (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm" data-testid="sold-products">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
              <tr><th className="px-3 py-2">Produto</th><th className="px-3 py-2 text-right">Qtd</th><th className="px-3 py-2 text-right">Vendas</th><th className="px-3 py-2 text-right">Valor</th>{showCost && <th className="px-3 py-2 text-right">Lucro</th>}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {byProduct.map((r) => (
                <tr key={r.key}>
                  <td className="px-3 py-2"><span className="font-medium">{r.description}</span>{r.brand && <span className="ml-1 text-xs text-slate-500">· {r.brand}</span>}</td>
                  <td className="px-3 py-2 text-right font-semibold">{qtyFmt(r.qty)}</td>
                  <td className="px-3 py-2 text-right text-slate-500">{r.sales.size}</td>
                  <td className="px-3 py-2 text-right">{brl(r.value)}</td>
                  {showCost && <td className={`px-3 py-2 text-right ${r.value - r.cost < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{brl(r.value - r.cost)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm" data-testid="sold-table">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">{sameDay ? 'Hora' : 'Data'}</th><th className="px-3 py-2">Venda</th><th className="px-3 py-2">Produto</th>
                <th className="px-3 py-2 text-right">Qtd</th><th className="px-3 py-2 text-right">Preço</th><th className="px-3 py-2 text-right">Total</th>
                <th className="px-3 py-2">Pagamento</th><th className="px-3 py-2">Vendedor</th>{isAdmin && <th className="px-3 py-2" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((i) => (
                <tr key={i.id} className={i.status === 'cancelled' ? 'bg-red-50/40 text-slate-400' : ''} data-testid="sold-row">
                  <td className="whitespace-nowrap px-3 py-2">{sameDay ? fmtTime(i.created_at) : fmtDateTime(i.created_at)}</td>
                  <td className="px-3 py-2">nº {i.sale_number}{i.session_number ? <span className="block text-xs text-slate-400">caixa {i.session_number}</span> : null}</td>
                  <td className="px-3 py-2">
                    <span className={`font-medium ${i.status === 'cancelled' ? 'line-through' : ''}`}>{i.description}</span>
                    <span className="block text-xs text-slate-500">{[i.barcode, i.brand, i.client_name].filter(Boolean).join(' · ')}</span>
                    {i.status === 'cancelled' && <Badge tone="red">Cancelada</Badge>}
                    {Number(i.returned_qty) > 0 && <Badge tone="amber">Devolvido {qtyFmt(i.returned_qty)}</Badge>}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold">{qtyFmt(i.qty)}</td>
                  <td className="px-3 py-2 text-right">{brl(Number(i.unit_price))}{Number(i.discount) > 0 && <span className="block text-xs text-slate-500">− {brl(Number(i.discount))}</span>}</td>
                  <td className="px-3 py-2 text-right font-semibold">{brl(kept(i))}</td>
                  <td className="px-3 py-2 text-xs">{(i.methods ?? '').split(',').filter(Boolean).map((m) => METHOD_LABEL[m] ?? m).join(' + ')}</td>
                  <td className="px-3 py-2 text-xs">{i.seller_name ?? '—'}</td>
                  {isAdmin && <td className="px-2 py-2"><button onClick={() => setEditing(i.sale_id)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-brand-600" aria-label={`Corrigir venda nº ${i.sale_number}`} data-testid="sold-edit"><Pencil size={15} /></button></td>}
                </tr>
              ))}
            </tbody>
          </table>
          {data.truncated && <p className="p-3 text-xs text-amber-700">Mostrando os 5.000 itens mais recentes. Escolha um período menor para ver todos.</p>}
        </Card>
      )}

      {editing && data && (
        <EditSaleModal sale={data.sales.find((s) => s.id === editing)!} items={data.items.filter((i) => i.sale_id === editing)}
          onClose={(changed) => { setEditing(null); if (changed) load() }} />
      )}
    </div>
  )
}

function Kpi({ label, value, testid, tone }: { label: string; value: string; testid?: string; tone?: 'good' | 'bad' }) {
  return (
    <Card className="p-4">
      <p className="text-xs text-slate-500">{label}</p>
      <p className={`mt-1 text-xl font-bold ${tone === 'good' ? 'text-emerald-700' : tone === 'bad' ? 'text-red-600' : ''}`} data-testid={testid}>{value}</p>
    </Card>
  )
}

/** Correção de venda pelo dono/administrador: tudo fica registrado na auditoria. */
function EditSaleModal({ sale, items, onClose }: { sale: SaleRow; items: Item[]; onClose: (changed?: boolean) => void }) {
  const members = useMembers()
  const { clients } = useClientOptions()
  const [seller, setSeller] = useState(sale.seller_id ?? '')
  const [client, setClient] = useState(sale.client_id ?? '')
  const [notes, setNotes] = useState(sale.notes ?? '')
  const [pays, setPays] = useState(sale.payments.map((p) => p.method))
  const [its, setIts] = useState(items.map((i) => ({ id: i.id, description: i.description, cost: i.unit_cost == null ? '' : String(Number(i.unit_cost).toFixed(2)).replace('.', ',') })))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const cancelled = sale.status !== 'completed'

  async function save() {
    const changes: Record<string, unknown> = {}
    if (!cancelled) {
      if (seller && seller !== (sale.seller_id ?? '')) changes.seller_id = seller
      if (client !== (sale.client_id ?? '')) changes.client_id = client || null
      const pc = pays.map((m, index) => ({ index, method: m })).filter((p) => p.method !== sale.payments[p.index].method)
      if (pc.length) changes.payments = pc
      const ic = its.map((x, k) => {
        const o = items[k], c: Record<string, unknown> = { id: x.id }
        if (x.description.trim() !== o.description) c.description = x.description.trim()
        if (o.unit_cost != null && x.cost !== '' && Math.abs(num(x.cost) - Number(o.unit_cost)) > 0.001) c.unit_cost = num(x.cost)
        return c
      }).filter((c) => Object.keys(c).length > 1)
      if (ic.length) changes.items = ic
    }
    if (notes.trim() !== (sale.notes ?? '')) changes.notes = notes
    if (!Object.keys(changes).length) return onClose()
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('edit_sale', { p_sale: sale.id, p_changes: changes })
    setBusy(false)
    if (error) return setErr(error.message)
    onClose(true)
  }

  const cashTouched = pays.some((m, k) => m !== sale.payments[k].method && (m === 'dinheiro' || sale.payments[k].method === 'dinheiro'))
  return (
    <Modal open title={`Corrigir venda nº ${sale.number}`} onClose={() => onClose()} wide>
      <div className="flex flex-col gap-4" data-testid="sale-edit">
        <p className="text-sm text-slate-500">{fmtDateTime(sale.created_at)} · total {brl(Number(sale.total))}. Valores e quantidades não mudam aqui: para isso use devolução ou cancelamento. Toda correção fica na auditoria.</p>
        {cancelled && <Alert kind="info">Venda cancelada: só a observação pode ser alterada.</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Vendedor">
            <Select value={seller} onChange={(e) => setSeller(e.target.value)} disabled={cancelled} data-testid="sale-edit-seller">
              {!seller && <option value="">—</option>}
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          </Field>
          <Field label="Cliente">
            <Select value={client} onChange={(e) => setClient(e.target.value)} disabled={cancelled} data-testid="sale-edit-client">
              <option value="">Consumidor</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
        </div>

        <div>
          <p className="mb-1.5 text-sm font-medium">Forma de pagamento</p>
          <div className="flex flex-col gap-2">
            {sale.payments.map((p, k) => {
              const locked = cancelled || !EDITABLE.includes(p.method) || !!p.card_payment_id || (p.method === 'dinheiro' && Number(sale.change_amount) > 0)
              const why = !EDITABLE.includes(p.method) ? 'vale e a prazo não mudam aqui' : p.card_payment_id ? 'pago na maquininha integrada' : p.method === 'dinheiro' && Number(sale.change_amount) > 0 ? 'venda com troco' : ''
              return (
                <div key={k} className="flex flex-wrap items-center gap-2">
                  <Select value={pays[k]} disabled={locked} onChange={(e) => setPays((ps) => ps.map((m, j) => (j === k ? e.target.value : m)))} className="sm:w-48" aria-label={`Forma do pagamento ${k + 1}`} data-testid={`sale-edit-pay-${k}`}>
                    {(locked ? [p.method] : EDITABLE).map((m) => <option key={m} value={m}>{METHOD_LABEL[m] ?? m}</option>)}
                  </Select>
                  <span className="font-semibold">{brl(Number(p.amount))}</span>
                  {p.edited_from && <span className="text-xs text-slate-400">(era {METHOD_LABEL[p.edited_from] ?? p.edited_from})</span>}
                  {locked && why && <span className="text-xs text-slate-400">{why}</span>}
                </div>
              )
            })}
          </div>
          {cashTouched && <p className="mt-1.5 text-xs text-amber-700" data-testid="sale-edit-cash-note">Isto muda o dinheiro esperado na gaveta{sale.session_status === 'closed' ? ': a falta ou sobra do caixa fechado será recalculada.' : '.'}</p>}
        </div>

        <div>
          <p className="mb-1.5 text-sm font-medium">Itens</p>
          <div className="flex flex-col gap-2">
            {its.map((x, k) => (
              <div key={x.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 p-2">
                <Package size={16} className="text-slate-400" />
                <Input value={x.description} disabled={cancelled} onChange={(e) => setIts((a) => a.map((y, j) => (j === k ? { ...y, description: e.target.value } : y)))} className="min-w-[180px] flex-1" aria-label="Descrição" data-testid="sale-edit-desc" />
                <span className="text-xs text-slate-500">{qtyFmt(items[k].qty)} × {brl(Number(items[k].unit_price))}</span>
                {items[k].unit_cost != null && (
                  <label className="flex items-center gap-1 text-xs text-slate-500">custo un.
                    <Input money value={x.cost} disabled={cancelled} inputMode="decimal" onChange={(e) => setIts((a) => a.map((y, j) => (j === k ? { ...y, cost: e.target.value } : y)))} className="w-24 text-right" data-testid="sale-edit-cost" />
                  </label>
                )}
              </div>
            ))}
          </div>
        </div>

        <Field label="Observação"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} data-testid="sale-edit-notes" /></Field>
        {err && <Alert>{err}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => onClose()}>Fechar</Button>
          <Button onClick={save} loading={busy} data-testid="sale-edit-save">Salvar correção</Button>
        </div>
      </div>
    </Modal>
  )
}
