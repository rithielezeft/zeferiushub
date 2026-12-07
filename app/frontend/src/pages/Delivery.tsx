import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowLeft, Bike, Check, ChefHat, CircleDollarSign, Clock, Leaf, Minus, Package, PackageCheck, Pencil, Plus, Printer, Receipt, Settings2,
  ShoppingBasket, SlidersHorizontal, Store, Trash2, TrendingUp, Utensils, X,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { brl, fmtDate, fmtTime, num } from '../lib/format'
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Spinner } from '../components/ui'
import { MoveModal, useProducts, type Product } from './Stock'

// ---------------------------------------------------------------------------------------------
// configuração do delivery
// ---------------------------------------------------------------------------------------------
export interface Channel { id: string; name: string; fee: number; active: boolean }
export interface DeliverySettings { channels: Channel[]; delivery_fee: number; tax: number; margin: number; repasse_days: number; late_minutes: number; couriers: string[] }
export const DEFAULT_CHANNELS: Channel[] = [
  { id: 'balcao', name: 'Balcão / retirada', fee: 0, active: true },
  { id: 'whatsapp', name: 'WhatsApp', fee: 0, active: true },
  { id: 'telefone', name: 'Telefone', fee: 0, active: true },
  { id: 'ifood', name: 'iFood', fee: 15.2, active: true },
  { id: '99food', name: '99Food', fee: 0, active: false },
  { id: 'rappi', name: 'Rappi', fee: 15, active: false },
  { id: 'site', name: 'Site / cardápio digital', fee: 0, active: false },
]
const DEFAULTS: DeliverySettings = { channels: DEFAULT_CHANNELS, delivery_fee: 5, tax: 0, margin: 30, repasse_days: 7, late_minutes: 40, couriers: [] }
const CH_COLOR: Record<string, string> = { ifood: 'bg-red-600', whatsapp: 'bg-emerald-600', balcao: 'bg-slate-600', telefone: 'bg-sky-600', '99food': 'bg-amber-500', rappi: 'bg-orange-500', site: 'bg-violet-600' }
const chColor = (id: string) => CH_COLOR[id] ?? 'bg-brand-600'

export function useDeliverySettings() {
  const { current } = useAuth()
  const [s, setS] = useState<DeliverySettings | null>(null)
  const reload = useCallback(async () => {
    if (!current) return
    const { data } = await supabase.from('tenants').select('delivery_settings').eq('id', current.tenant.id).maybeSingle()
    const d = ((data as { delivery_settings?: Partial<DeliverySettings> } | null)?.delivery_settings ?? {}) as Partial<DeliverySettings>
    setS({ ...DEFAULTS, ...d, channels: d.channels?.length ? d.channels : DEFAULT_CHANNELS, couriers: d.couriers ?? [] })
  }, [current])
  useEffect(() => { reload() }, [reload])
  return { settings: s, reload }
}

/** preço que cobre o custo, as taxas do canal e impostos, e deixa o lucro desejado */
export const priceFor = (cost: number, feePct: number, taxPct: number, marginPct: number) => {
  const t = feePct + taxPct + marginPct
  return cost > 0 && t < 100 ? Math.round((cost / (1 - t / 100)) * 100) / 100 : 0
}
const pct = (n: number) => `${(Math.round(n * 10) / 10).toString().replace('.', ',')}%`
const money = (n: number) => (n ? (Math.round(n * 100) / 100).toFixed(2).replace('.', ',') : '')
const qtyFmt = (n: number) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 })

// ---------------------------------------------------------------------------------------------
// unidades dos insumos
// ---------------------------------------------------------------------------------------------
export const ING_UNITS: [string, string][] = [['kg', 'KG — quilo'], ['l', 'L — litro'], ['un', 'UN — unidade'], ['dz', 'DZ — dúzia'], ['pct', 'PCT — pacote'], ['cx', 'CX — caixa']]
/** unidades que a pessoa pode digitar na receita/compra para um insumo, com o fator para a unidade do insumo */
export const subUnits = (unit: string): [string, number][] => (unit === 'kg' ? [['g', 0.001], ['kg', 1]] : unit === 'l' ? [['ml', 0.001], ['l', 1]] : [[unit, 1]])
const factorOf = (unit: string, sub: string) => subUnits(unit).find(([u]) => u === sub)?.[1] ?? 1
const ING_CATS = ['Hortifrúti', 'Carnes e frios', 'Laticínios', 'Mercearia', 'Pães e massas', 'Bebidas', 'Molhos e temperos', 'Embalagens', 'Descartáveis', 'Limpeza']

// ---------------------------------------------------------------------------------------------
// pedidos
// ---------------------------------------------------------------------------------------------
type Status = 'novo' | 'preparo' | 'pronto' | 'saiu' | 'entregue' | 'cancelado'
interface OItem { product_id: string | null; name: string; qty: number; price: number; notes?: string }
interface DOrder {
  id: string; number: number; channel: string; channel_ref: string | null; mode: 'entrega' | 'retirada' | 'mesa'; status: Status
  customer_name: string | null; customer_phone: string | null; address: string | null; items: OItem[]
  subtotal: number; delivery_fee: number; discount: number; total: number; payment: 'online' | 'dinheiro' | 'pix' | 'credito' | 'debito'
  change_for: number | null; paid: boolean; fee_pct: number; courier: string | null; notes: string | null; cancel_reason: string | null
  status_at: Record<string, string>; sale_id: string | null; created_at: string
}
const COLS: { k: Status; label: string; tone: string; icon: typeof Clock }[] = [
  { k: 'novo', label: 'Novos', tone: 'border-t-sky-500', icon: Receipt },
  { k: 'preparo', label: 'Em preparo', tone: 'border-t-amber-500', icon: ChefHat },
  { k: 'pronto', label: 'Prontos', tone: 'border-t-violet-500', icon: PackageCheck },
  { k: 'saiu', label: 'Saiu para entrega', tone: 'border-t-emerald-500', icon: Bike },
]
const PAY: Record<DOrder['payment'], string> = { online: 'Pago no app', dinheiro: 'Dinheiro', pix: 'Pix', credito: 'Crédito', debito: 'Débito' }
const MODE: Record<DOrder['mode'], string> = { entrega: 'Entrega', retirada: 'Retirada', mesa: 'No local' }
function nextOf(o: DOrder): { to: Status; label: string } | null {
  if (o.status === 'novo') return { to: 'preparo', label: 'Aceitar e preparar' }
  if (o.status === 'preparo') return { to: 'pronto', label: 'Pronto' }
  if (o.status === 'pronto') return o.mode === 'entrega' ? { to: 'saiu', label: 'Saiu para entrega' } : { to: 'entregue', label: 'Entregue' }
  if (o.status === 'saiu') return { to: 'entregue', label: 'Entregue' }
  return null
}
const minutesSince = (iso: string) => Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))

export default function DeliveryBoard() {
  const { current, access, can } = useAuth()
  const canEdit = access('sales') === 'edit'
  const { settings, reload: reloadSettings } = useDeliverySettings()
  const { list: products } = useProducts()
  const [orders, setOrders] = useState<DOrder[] | null>(null)
  const [editing, setEditing] = useState<DOrder | 'new' | null>(null)
  const [cfg, setCfg] = useState(false)
  const [cancelling, setCancelling] = useState<DOrder | null>(null)
  const [error, setError] = useState('')
  const [chFilter, setChFilter] = useState('')
  const [, tick] = useState(0)

  const load = useCallback(async () => {
    if (!current) return
    const start = new Date(); start.setHours(0, 0, 0, 0)
    const [a, b] = await Promise.all([
      supabase.from('delivery_orders').select('*').eq('tenant_id', current.tenant.id).in('status', ['novo', 'preparo', 'pronto', 'saiu']).order('created_at').limit(300),
      supabase.from('delivery_orders').select('*').eq('tenant_id', current.tenant.id).gte('created_at', start.toISOString()).order('created_at', { ascending: false }).limit(500),
    ])
    const m = new Map<string, DOrder>()
    for (const o of [...((a.data as DOrder[]) ?? []), ...((b.data as DOrder[]) ?? [])]) m.set(o.id, o)
    setOrders([...m.values()])
  }, [current])
  useEffect(() => { load() }, [load])
  // atualiza sozinho (pedidos feitos em outro computador e o tempo de cada pedido)
  useEffect(() => { const t = setInterval(() => { load(); tick((x) => x + 1) }, 20000); return () => clearInterval(t) }, [load])

  const chName = (id: string) => settings?.channels.find((c) => c.id === id)?.name ?? id
  const start = new Date(); start.setHours(0, 0, 0, 0)
  const today = (orders ?? []).filter((o) => new Date(o.created_at) >= start)
  const done = today.filter((o) => o.status === 'entregue')
  const revenue = done.reduce((t, o) => t + Number(o.total), 0)
  const fees = done.reduce((t, o) => t + Math.round(Number(o.subtotal) * Number(o.fee_pct)) / 100, 0)
  const active = (orders ?? []).filter((o) => !['entregue', 'cancelado'].includes(o.status) && (!chFilter || o.channel === chFilter))
  const byChannel = useMemo(() => {
    const m = new Map<string, { n: number; total: number }>()
    for (const o of done) { const x = m.get(o.channel) ?? { n: 0, total: 0 }; x.n++; x.total += Number(o.total); m.set(o.channel, x) }
    return [...m.entries()].sort((a, b) => b[1].total - a[1].total)
  }, [done])

  async function move(o: DOrder, to: Status, reason?: string) {
    setError('')
    const { error } = await supabase.rpc('delivery_set_status', { p_order: o.id, p_status: to, p_reason: reason ?? null })
    if (error) return setError(error.message.replace(/^.*?ERROR:\s*/, ''))
    load()
  }

  if (!settings) return <Spinner />
  return (
    <>
      <PageHeader title="Delivery" subtitle="Pedidos do iFood, WhatsApp, telefone e balcão em um só lugar"
        action={<div className="flex gap-2">
          {can('owner', 'admin') && <Button variant="secondary" onClick={() => setCfg(true)} data-testid="dl-settings"><Settings2 size={16} /> <span className="hidden sm:inline">Canais e taxas</span></Button>}
          {canEdit && <Button onClick={() => setEditing('new')} data-testid="dl-new"><Plus size={16} /> Novo pedido</Button>}
        </div>} />
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5" data-testid="dl-kpis">
        <Kpi icon={Clock} tone="from-sky-500 to-sky-700" label="Em andamento" value={String((orders ?? []).filter((o) => !['entregue', 'cancelado'].includes(o.status)).length)} />
        <Kpi icon={PackageCheck} tone="from-emerald-500 to-emerald-700" label="Entregues hoje" value={String(done.length)} testid="dl-done" />
        <Kpi icon={CircleDollarSign} tone="from-violet-500 to-violet-700" label="Faturamento hoje" value={brl(revenue)} testid="dl-revenue" />
        <Kpi icon={TrendingUp} tone="from-amber-500 to-amber-700" label="Ticket médio" value={brl(done.length ? revenue / done.length : 0)} />
        <Kpi icon={Store} tone="from-red-500 to-red-700" label="Taxas dos apps" value={brl(fees)} sub={revenue ? `${pct((fees / revenue) * 100)} do faturamento` : undefined} testid="dl-fees" />
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={() => setChFilter('')} className={`rounded-full px-3 py-1 text-xs font-semibold ${!chFilter ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>Todos os canais</button>
        {settings.channels.filter((c) => c.active).map((c) => (
          <button key={c.id} type="button" onClick={() => setChFilter(c.id)} className={`rounded-full px-3 py-1 text-xs font-semibold ${chFilter === c.id ? `${chColor(c.id)} text-white` : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>{c.name}</button>
        ))}
        {byChannel.length > 0 && <span className="ml-auto text-xs text-slate-500" data-testid="dl-by-channel">{byChannel.map(([id, x]) => `${chName(id)}: ${x.n} · ${brl(x.total)}`).join('  |  ')}</span>}
      </div>

      {!orders ? <Spinner /> : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4" data-testid="dl-board">
          {COLS.map((c) => {
            const list = active.filter((o) => o.status === c.k)
            return (
              <div key={c.k} className={`flex min-h-[160px] flex-col gap-2 rounded-2xl border-t-4 bg-slate-50 p-2 ring-1 ring-slate-200 ${c.tone}`} data-testid={`dl-col-${c.k}`}>
                <p className="flex items-center gap-1.5 px-1 pt-1 text-sm font-semibold text-slate-700"><c.icon size={16} /> {c.label} <span className="ml-auto rounded-full bg-white px-2 text-xs ring-1 ring-slate-200">{list.length}</span></p>
                {list.length === 0 && <p className="px-1 py-6 text-center text-xs text-slate-400">Nenhum pedido</p>}
                {list.map((o) => {
                  const mins = minutesSince(o.created_at), late = mins >= settings.late_minutes, nx = nextOf(o)
                  return (
                    <div key={o.id} className={`rounded-xl bg-white p-3 shadow-sm ring-1 ${late ? 'ring-red-300' : 'ring-slate-200'}`} data-testid="dl-card">
                      <div className="flex items-center gap-2">
                        <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold text-white ${chColor(o.channel)}`}>{chName(o.channel)}</span>
                        <b className="text-sm">#{o.number}</b>
                        {o.channel_ref && <span className="truncate text-[11px] text-slate-400">{o.channel_ref}</span>}
                        <span className={`ml-auto flex items-center gap-1 text-xs font-semibold ${late ? 'text-red-600' : 'text-slate-500'}`} title="Tempo desde o pedido"><Clock size={12} />{mins} min</span>
                      </div>
                      <p className="mt-1 truncate text-sm font-medium">{o.customer_name || 'Cliente'} <span className="text-xs font-normal text-slate-500">· {MODE[o.mode]}</span></p>
                      {o.mode === 'entrega' && o.address && <p className="truncate text-xs text-slate-500">{o.address}</p>}
                      <ul className="mt-1.5 text-xs text-slate-700">
                        {o.items.slice(0, 5).map((i, k) => <li key={k} className="truncate"><b>{qtyFmt(i.qty)}×</b> {i.name}{i.notes ? <span className="text-amber-700"> ({i.notes})</span> : null}</li>)}
                        {o.items.length > 5 && <li className="text-slate-400">+{o.items.length - 5} itens</li>}
                      </ul>
                      <div className="mt-2 flex items-center justify-between text-xs">
                        <span className="text-slate-500">{PAY[o.payment]}{o.payment === 'dinheiro' && o.change_for ? ` · troco p/ ${brl(Number(o.change_for))}` : ''}{o.courier ? ` · ${o.courier}` : ''}</span>
                        <b className="text-sm">{brl(Number(o.total))}</b>
                      </div>
                      {canEdit && (
                        <div className="mt-2 flex flex-col gap-1">
                          {nx && <Button onClick={() => move(o, nx.to)} className={`w-full px-2 py-1.5 text-xs ${nx.to === 'entregue' ? 'bg-emerald-600 hover:bg-emerald-700' : ''}`} data-testid="dl-next"><Check size={14} /> {nx.label}</Button>}
                          <div className="grid grid-cols-3 gap-1">
                            <Button variant="secondary" onClick={() => setEditing(o)} className="px-1 py-1" aria-label="Editar pedido" title="Editar" data-testid="dl-edit"><Pencil size={14} /></Button>
                            <Button variant="secondary" onClick={() => printTicket(o, chName(o.channel), current?.tenant.name ?? '')} className="px-1 py-1" aria-label="Imprimir comanda" title="Imprimir comanda"><Printer size={14} /></Button>
                            <Button variant="secondary" onClick={() => setCancelling(o)} className="px-1 py-1 text-red-600" aria-label="Cancelar pedido" title="Cancelar" data-testid="dl-cancel"><X size={14} /></Button>
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      )}

      {today.some((o) => ['entregue', 'cancelado'].includes(o.status)) && (
        <Card className="mt-4 p-0">
          <p className="border-b border-slate-100 px-4 py-2.5 text-sm font-semibold">Finalizados hoje</p>
          <ul className="divide-y divide-slate-100 text-sm" data-testid="dl-finished">
            {today.filter((o) => ['entregue', 'cancelado'].includes(o.status)).map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-2 px-4 py-2">
                <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold text-white ${chColor(o.channel)}`}>{chName(o.channel)}</span>
                <b>#{o.number}</b><span className="min-w-0 flex-1 truncate text-slate-600">{o.customer_name || 'Cliente'} · {o.items.map((i) => `${qtyFmt(i.qty)}× ${i.name}`).join(', ')}</span>
                <span className="text-xs text-slate-500">{fmtTime(o.status_at?.[o.status] ?? o.created_at)}</span>
                {o.status === 'entregue' ? <Badge tone="green">Entregue · {brl(Number(o.total))}</Badge> : <Badge tone="red">Cancelado{o.cancel_reason ? `: ${o.cancel_reason}` : ''}</Badge>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {editing && current && <OrderModal order={editing === 'new' ? null : editing} settings={settings} products={products ?? []} tenantId={current.tenant.id}
        onClose={(c) => { setEditing(null); if (c) load() }} />}
      {cfg && current && <SettingsModal settings={settings} tenantId={current.tenant.id} onClose={(c) => { setCfg(false); if (c) reloadSettings() }} />}
      {cancelling && <CancelModal order={cancelling} onClose={async (reason) => { const o = cancelling; setCancelling(null); if (reason !== null) await move(o, 'cancelado', reason) }} />}
    </>
  )
}

function Kpi({ icon: Icon, tone, label, value, sub, testid }: { icon: typeof Clock; tone: string; label: string; value: string; sub?: string; testid?: string }) {
  return (
    <div className="rounded-2xl bg-white p-3 ring-1 ring-slate-200" data-testid={testid}>
      <span className={`mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow ${tone}`}><Icon size={18} /></span>
      <p className="text-xs text-slate-500">{label}</p>
      <p className="text-lg font-bold text-slate-900">{value}</p>
      {sub && <p className="text-[11px] text-slate-500">{sub}</p>}
    </div>
  )
}

function printTicket(o: DOrder, channel: string, company: string) {
  const w = window.open('', '_blank', 'width=380,height=640')
  if (!w) return
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
  w.document.write(`<html><head><title>Pedido ${o.number}</title><style>body{font-family:monospace;font-size:13px;width:280px;margin:8px}h1{font-size:18px;margin:4px 0}hr{border:0;border-top:1px dashed #000}.r{display:flex;justify-content:space-between}</style></head><body>
    <div>${esc(company)}</div><h1>#${o.number} · ${esc(channel)}</h1><div>${MODE[o.mode]} · ${new Date(o.created_at).toLocaleString('pt-BR')}</div>${o.channel_ref ? `<div>Pedido no app: ${esc(o.channel_ref)}</div>` : ''}<hr>
    <div><b>${esc(o.customer_name ?? '')}</b> ${esc(o.customer_phone ?? '')}</div>${o.mode === 'entrega' ? `<div>${esc(o.address ?? '')}</div>` : ''}<hr>
    ${o.items.map((i) => `<div class="r"><span>${qtyFmt(i.qty)}x ${esc(i.name)}</span><span>${brl(i.qty * i.price)}</span></div>${i.notes ? `<div>&nbsp;&nbsp;* ${esc(i.notes)}</div>` : ''}`).join('')}<hr>
    ${Number(o.delivery_fee) ? `<div class="r"><span>Entrega</span><span>${brl(Number(o.delivery_fee))}</span></div>` : ''}${Number(o.discount) ? `<div class="r"><span>Desconto</span><span>-${brl(Number(o.discount))}</span></div>` : ''}
    <div class="r"><b>TOTAL</b><b>${brl(Number(o.total))}</b></div><div>${PAY[o.payment]}${o.change_for ? ` · troco para ${brl(Number(o.change_for))}` : ''}</div>${o.notes ? `<hr><div>Obs.: ${esc(o.notes)}</div>` : ''}
    <script>window.onload=()=>{window.print()}</script></body></html>`)
  w.document.close()
}

function OrderModal({ order, settings, products, tenantId, onClose }: { order: DOrder | null; settings: DeliverySettings; products: Product[]; tenantId: string; onClose: (changed?: boolean) => void }) {
  const chans = settings.channels.filter((c) => c.active || c.id === order?.channel)
  const [channel, setChannel] = useState(order?.channel ?? chans.find((c) => c.id === 'whatsapp')?.id ?? chans[0]?.id ?? 'whatsapp')
  const [ref, setRef] = useState(order?.channel_ref ?? '')
  const [mode, setMode] = useState<DOrder['mode']>(order?.mode ?? 'entrega')
  const [name, setName] = useState(order?.customer_name ?? '')
  const [phone, setPhone] = useState(order?.customer_phone ?? '')
  const [address, setAddress] = useState(order?.address ?? '')
  const [items, setItems] = useState<OItem[]>(order?.items ?? [])
  const [fee, setFee] = useState(order ? money(Number(order.delivery_fee)) : money(settings.delivery_fee))
  const [discount, setDiscount] = useState(order ? money(Number(order.discount)) : '')
  const [payment, setPayment] = useState<DOrder['payment']>(order?.payment ?? 'pix')
  const [changeFor, setChangeFor] = useState(order?.change_for ? money(Number(order.change_for)) : '')
  const [paid, setPaid] = useState(order?.paid ?? false)
  const [courier, setCourier] = useState(order?.courier ?? '')
  const [notes, setNotes] = useState(order?.notes ?? '')
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ch = settings.channels.find((c) => c.id === channel)
  const isApp = (ch?.fee ?? 0) > 0
  useEffect(() => { if (!order && isApp) setPayment('online') }, [channel]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!order && mode !== 'entrega') setFee('') }, [mode]) // eslint-disable-line react-hooks/exhaustive-deps
  const priceOf = (p: Product) => Number(p.channel_prices?.[channel] ?? 0) || Number(p.price)
  const sellable = products.filter((p) => p.active && !products.some((c) => c.parent_id === p.id))
  const found = q.trim() ? sellable.filter((p) => `${p.name} ${p.barcode ?? ''} ${p.category ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8) : []
  const subtotal = items.reduce((t, i) => t + i.qty * i.price, 0)
  const total = Math.max(0, Math.round((subtotal + num(fee) - num(discount)) * 100) / 100)
  const appFee = Math.round(subtotal * (ch?.fee ?? 0)) / 100

  function add(p: Product) {
    setItems((l) => { const k = l.findIndex((i) => i.product_id === p.id && !i.notes); if (k >= 0) return l.map((x, j) => (j === k ? { ...x, qty: x.qty + 1 } : x)); return [...l, { product_id: p.id, name: p.name, qty: 1, price: priceOf(p) }] })
    setQ('')
  }
  async function save() {
    if (!items.length) return setError('Adicione os itens do pedido.')
    if (mode === 'entrega' && !address.trim()) return setError('Informe o endereço de entrega.')
    setBusy(true); setError('')
    const row = {
      channel, channel_ref: ref.trim() || null, mode, customer_name: name.trim() || null, customer_phone: phone.trim() || null, address: mode === 'entrega' ? address.trim() || null : null,
      items: items.map((i) => ({ ...i, notes: i.notes?.trim() || undefined })), subtotal: Math.round(subtotal * 100) / 100, delivery_fee: num(fee), discount: num(discount), total,
      payment, change_for: payment === 'dinheiro' && changeFor ? num(changeFor) : null, paid: payment === 'online' ? true : paid, fee_pct: ch?.fee ?? 0, courier: courier.trim() || null, notes: notes.trim() || null,
      updated_at: new Date().toISOString(),
    }
    const { error } = order ? await supabase.from('delivery_orders').update(row).eq('id', order.id) : await supabase.from('delivery_orders').insert({ ...row, tenant_id: tenantId })
    setBusy(false)
    if (error) return setError('Não foi possível salvar o pedido.')
    onClose(true)
  }

  return (
    <Modal open title={order ? `Pedido #${order.number}` : 'Novo pedido'} onClose={() => onClose()} wide>
      <div className="flex flex-col gap-4" data-testid="dl-order-modal">
        {error && <Alert>{error}</Alert>}
        <div>
          <p className="mb-1.5 text-sm font-medium text-slate-700">Canal</p>
          <div className="flex flex-wrap gap-1.5">
            {chans.map((c) => (
              <button key={c.id} type="button" onClick={() => setChannel(c.id)} data-testid={`dl-ch-${c.id}`}
                className={`rounded-full px-3 py-1.5 text-sm font-semibold ${channel === c.id ? `${chColor(c.id)} text-white` : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>{c.name}{c.fee ? <span className="ml-1 text-[11px] opacity-80">{pct(c.fee)}</span> : null}</button>
            ))}
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Tipo"><Select value={mode} onChange={(e) => setMode(e.target.value as DOrder['mode'])} data-testid="dl-mode"><option value="entrega">Entrega</option><option value="retirada">Retirada no balcão</option><option value="mesa">Consumo no local</option></Select></Field>
          <Field label="Nome do cliente"><Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="Como chamar" data-testid="dl-name" /></Field>
          <Field label="Telefone"><Input value={phone} maxLength={40} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="(11) 99999-0000" /></Field>
        </div>
        {mode === 'entrega' && <Field label="Endereço de entrega"><Input value={address} maxLength={500} onChange={(e) => setAddress(e.target.value)} placeholder="Rua, número, bairro, referência" data-testid="dl-address" /></Field>}
        {isApp && <Field label={`Código do pedido no ${ch?.name}`}><Input value={ref} maxLength={60} onChange={(e) => setRef(e.target.value)} placeholder="Ex.: 4521" /></Field>}

        <div className="rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200">
          <p className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold"><Utensils size={15} /> Itens</p>
          <div className="relative">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar no cardápio pelo nome ou código" data-testid="dl-search"
              onKeyDown={(e) => { if (e.key === 'Enter' && found[0]) { e.preventDefault(); add(found[0]) } }} />
            {found.length > 0 && (
              <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-xl bg-white shadow-xl ring-1 ring-slate-200">
                {found.map((p) => <li key={p.id}><button type="button" onClick={() => add(p)} className="flex w-full justify-between px-3 py-2 text-left text-sm hover:bg-slate-50" data-testid="dl-found"><span>{p.name}</span><b>{brl(priceOf(p))}</b></button></li>)}
              </ul>
            )}
          </div>
          {items.length === 0 ? <p className="py-4 text-center text-xs text-slate-500">Busque os itens do cardápio acima.</p> : (
            <ul className="mt-2 flex flex-col gap-1.5" data-testid="dl-items">
              {items.map((i, k) => (
                <li key={k} className="rounded-xl bg-white p-2 ring-1 ring-slate-200">
                  <div className="flex items-center gap-2">
                    <div className="flex items-center rounded-lg ring-1 ring-slate-200">
                      <button type="button" className="p-1.5" onClick={() => setItems((l) => l.map((x, j) => (j === k ? { ...x, qty: Math.max(1, x.qty - 1) } : x)))} aria-label="Menos"><Minus size={13} /></button>
                      <span className="w-6 text-center text-sm font-semibold" data-testid="dl-qty">{i.qty}</span>
                      <button type="button" className="p-1.5" onClick={() => setItems((l) => l.map((x, j) => (j === k ? { ...x, qty: x.qty + 1 } : x)))} aria-label="Mais" data-testid="dl-plus"><Plus size={13} /></button>
                    </div>
                    <span className="min-w-0 flex-1 truncate text-sm">{i.name}</span>
                    <Input inputMode="decimal" value={money(i.price)} onChange={(e) => setItems((l) => l.map((x, j) => (j === k ? { ...x, price: num(e.target.value) } : x)))} className="h-8 w-24 py-1 text-right text-sm" aria-label="Preço" />
                    <b className="w-20 text-right text-sm">{brl(i.qty * i.price)}</b>
                    <button type="button" onClick={() => setItems((l) => l.filter((_, j) => j !== k))} className="p-1 text-slate-400 hover:text-red-600" aria-label="Remover item"><Trash2 size={15} /></button>
                  </div>
                  <Input value={i.notes ?? ''} maxLength={120} onChange={(e) => setItems((l) => l.map((x, j) => (j === k ? { ...x, notes: e.target.value } : x)))} placeholder="Observação: sem cebola, ponto da carne…" className="mt-1.5 h-8 py-1 text-xs" />
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Taxa de entrega"><Input inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="0,00" data-testid="dl-fee" /></Field>
          <Field label="Desconto"><Input inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0,00" /></Field>
          <Field label="Pagamento"><Select value={payment} onChange={(e) => setPayment(e.target.value as DOrder['payment'])} data-testid="dl-payment">{Object.entries(PAY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
          {payment === 'dinheiro' ? <Field label="Troco para"><Input inputMode="decimal" value={changeFor} onChange={(e) => setChangeFor(e.target.value)} placeholder="Ex.: 100,00" /></Field>
            : payment !== 'online' ? <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} /> Já está pago</label> : <span />}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {mode === 'entrega' && <Field label="Entregador"><Input list="dl-couriers" value={courier} maxLength={80} onChange={(e) => setCourier(e.target.value)} placeholder="Quem vai levar" /><datalist id="dl-couriers">{settings.couriers.map((c) => <option key={c} value={c} />)}</datalist></Field>}
          <Field label="Observações do pedido"><Input value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} placeholder="Interfone, ponto de referência…" /></Field>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-slate-900 px-4 py-3 text-white">
          <div className="text-xs text-slate-300">Itens {brl(subtotal)}{num(fee) ? ` + entrega ${brl(num(fee))}` : ''}{num(discount) ? ` − desconto ${brl(num(discount))}` : ''}{appFee ? <> · taxa {ch?.name} {brl(appFee)} · você recebe <b className="text-white">{brl(total - appFee)}</b></> : null}</div>
          <div className="text-2xl font-bold" data-testid="dl-total">{brl(total)}</div>
        </div>
        <Button onClick={save} loading={busy} data-testid="dl-save"><Check size={16} /> {order ? 'Salvar pedido' : 'Lançar pedido'}</Button>
      </div>
    </Modal>
  )
}

function CancelModal({ order, onClose }: { order: DOrder; onClose: (reason: string | null) => void }) {
  const [reason, setReason] = useState('')
  return (
    <Modal open title={`Cancelar pedido #${order.number}?`} onClose={() => onClose(null)}>
      <div className="flex flex-col gap-3">
        <Field label="Motivo"><Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="Cliente desistiu, item em falta…" data-testid="dl-cancel-reason" /></Field>
        <Button onClick={() => onClose(reason)} className="bg-red-600 hover:bg-red-700" data-testid="dl-cancel-confirm"><X size={16} /> Cancelar pedido</Button>
      </div>
    </Modal>
  )
}

function SettingsModal({ settings, tenantId, onClose }: { settings: DeliverySettings; tenantId: string; onClose: (changed?: boolean) => void }) {
  const [chs, setChs] = useState(settings.channels.map((c) => ({ ...c, feeText: money(c.fee) })))
  const [fee, setFee] = useState(money(settings.delivery_fee))
  const [tax, setTax] = useState(money(settings.tax))
  const [margin, setMargin] = useState(String(settings.margin || ''))
  const [days, setDays] = useState(String(settings.repasse_days))
  const [late, setLate] = useState(String(settings.late_minutes))
  const [couriers, setCouriers] = useState(settings.couriers.join(', '))
  const [newCh, setNewCh] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save() {
    setBusy(true); setError('')
    const { error } = await supabase.rpc('set_delivery_settings', { p_tenant: tenantId, p_settings: {
      channels: chs.map((c) => ({ id: c.id, name: c.name, fee: num(c.feeText), active: c.active })), delivery_fee: num(fee), tax: num(tax), margin: num(margin),
      repasse_days: Math.round(num(days)), late_minutes: Math.round(num(late)), couriers: couriers.split(',').map((x) => x.trim()).filter(Boolean),
    } })
    setBusy(false)
    if (error) return setError(error.message.replace(/^.*?ERROR:\s*/, ''))
    onClose(true)
  }
  return (
    <Modal open title="Canais, taxas e entrega" onClose={() => onClose()} wide>
      <div className="flex flex-col gap-4" data-testid="dl-settings-modal">
        {error && <Alert>{error}</Alert>}
        <div>
          <p className="mb-1 text-sm font-semibold">Canais de venda e comissão</p>
          <p className="mb-2 text-xs text-slate-500">A comissão é cobrada sobre os itens e lançada em Contas a pagar a cada pedido entregue. Confira no contrato do seu app: no iFood, o plano básico cobra 12% + 3,2% do pagamento online e o plano entrega, 23% + 3,2%.</p>
          <div className="flex flex-col gap-1.5">
            {chs.map((c, k) => (
              <div key={c.id} className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 ring-1 ring-slate-200" data-testid="dl-ch-row">
                <input type="checkbox" checked={c.active} onChange={(e) => setChs((l) => l.map((x, j) => (j === k ? { ...x, active: e.target.checked } : x)))} aria-label={`Usar ${c.name}`} />
                <span className={`h-2.5 w-2.5 rounded-full ${chColor(c.id)}`} />
                <Input value={c.name} maxLength={40} onChange={(e) => setChs((l) => l.map((x, j) => (j === k ? { ...x, name: e.target.value } : x)))} className="h-8 min-w-0 flex-1 py-1 text-sm" />
                <Input inputMode="decimal" value={c.feeText} onChange={(e) => setChs((l) => l.map((x, j) => (j === k ? { ...x, feeText: e.target.value } : x)))} className="h-8 w-20 py-1 text-right text-sm" aria-label={`Comissão ${c.name}`} data-testid="dl-ch-fee" />
                <span className="text-xs text-slate-500">%</span>
              </div>
            ))}
          </div>
          <div className="mt-2 flex gap-2">
            <Input value={newCh} maxLength={40} onChange={(e) => setNewCh(e.target.value)} placeholder="Outro canal (ex.: Aiqfome)" />
            <Button variant="secondary" disabled={!newCh.trim()} onClick={() => {
              const id = newCh.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || 'canal'
              if (!chs.some((c) => c.id === id)) setChs((l) => [...l, { id: id.length < 2 ? `${id}_c` : id, name: newCh.trim(), fee: 0, feeText: '', active: true }])
              setNewCh('')
            }}><Plus size={15} /> Adicionar</Button>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Taxa de entrega padrão (R$)"><Input inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} data-testid="dl-cfg-fee" /></Field>
          <Field label="Impostos (%)"><Input inputMode="decimal" value={tax} onChange={(e) => setTax(e.target.value)} placeholder="Ex.: 6 (Simples)" /></Field>
          <Field label="Lucro desejado nos pratos (%)"><Input inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} data-testid="dl-cfg-margin" /></Field>
          <Field label="Repasse do app (dias)"><Input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></Field>
          <Field label="Pedido atrasado após (min)"><Input inputMode="numeric" value={late} onChange={(e) => setLate(e.target.value)} /></Field>
          <Field label="Entregadores"><Input value={couriers} onChange={(e) => setCouriers(e.target.value)} placeholder="João, Maria" /></Field>
        </div>
        <Button onClick={save} loading={busy} data-testid="dl-cfg-save"><Check size={16} /> Salvar</Button>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------------------------
// insumos
// ---------------------------------------------------------------------------------------------
interface RecipeItem { id: string; product_id: string; ingredient_id: string; qty: number; display_qty: number | null; display_unit: string | null; position: number }
function useRecipeItems() {
  const { current } = useAuth()
  const [list, setList] = useState<RecipeItem[] | null>(null)
  const reload = useCallback(async () => {
    if (!current) return
    const { data } = await supabase.from('recipe_items').select('*').eq('tenant_id', current.tenant.id).order('position').limit(10000)
    setList((data as RecipeItem[]) ?? [])
  }, [current])
  useEffect(() => { reload() }, [reload])
  return { list, reload }
}

function BackToStock() {
  return <Link to="/estoque" className="mb-2 inline-flex items-center gap-1 text-sm text-slate-600"><ArrowLeft size={14} /> Estoque</Link>
}

export function Ingredients() {
  const { access } = useAuth()
  const canEdit = access('stock') === 'edit'
  const navigate = useNavigate()
  const { list, reload } = useProducts('ingredients')
  const { list: rec } = useRecipeItems()
  const [editing, setEditing] = useState<Product | 'new' | null>(null)
  const [moving, setMoving] = useState<Product | null>(null)
  const [q, setQ] = useState('')
  const used = useMemo(() => { const m = new Map<string, number>(); for (const r of rec ?? []) m.set(r.ingredient_id, (m.get(r.ingredient_id) ?? 0) + 1); return m }, [rec])
  const shown = (list ?? []).filter((p) => !q.trim() || `${p.name} ${p.category ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
  const low = (list ?? []).filter((p) => p.active && Number(p.min_stock) > 0 && Number(p.stock_qty) <= Number(p.min_stock))
  const value = (list ?? []).reduce((t, p) => t + Math.max(0, Number(p.stock_qty)) * Number(p.cost), 0)
  return (
    <>
      <BackToStock />
      <PageHeader title="Insumos" subtitle="Ingredientes e embalagens que você compra e usa nas receitas"
        action={canEdit && <div className="flex gap-2"><Button variant="secondary" onClick={() => navigate('/estoque/mercado')} data-testid="ing-buy"><ShoppingBasket size={16} /> <span className="hidden sm:inline">Compra no mercado</span></Button><Button onClick={() => setEditing('new')} data-testid="ing-new"><Plus size={16} /> Novo insumo</Button></div>} />
      <div className="mb-3 grid grid-cols-3 gap-3">
        <Kpi icon={Leaf} tone="from-emerald-500 to-emerald-700" label="Insumos" value={String(list?.length ?? 0)} />
        <Kpi icon={CircleDollarSign} tone="from-violet-500 to-violet-700" label="Valor em estoque" value={brl(value)} />
        <Kpi icon={Package} tone={low.length ? 'from-red-500 to-red-700' : 'from-slate-400 to-slate-600'} label="Acabando" value={String(low.length)} sub={low.slice(0, 3).map((p) => p.name).join(', ') || undefined} testid="ing-low" />
      </div>
      <div className="mb-3"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar insumo" /></div>
      {!list ? <Spinner /> : list.length === 0 ? <Empty title="Nenhum insumo" text="Cadastre os ingredientes e embalagens (farinha em kg, leite em litro, ovo em unidade…). Na compra do mercado, o estoque e o custo entram sozinhos." /> : (
        <Card className="p-0">
          <ul className="divide-y divide-slate-100" data-testid="ing-list">
            {shown.map((p) => {
              const isLow = Number(p.min_stock) > 0 && Number(p.stock_qty) <= Number(p.min_stock)
              return (
                <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5" data-testid="ing-row">
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700"><Leaf size={17} /></span>
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => canEdit && setEditing(p)}>
                    <span className="block truncate font-medium">{p.name}</span>
                    <span className="block text-xs text-slate-500">{[p.category, `${brl(Number(p.cost))} / ${p.unit}`, used.get(p.id) ? `em ${used.get(p.id)} receita(s)` : 'sem receita'].filter(Boolean).join(' · ')}</span>
                  </button>
                  <span className={`text-sm font-semibold ${isLow ? 'text-red-600' : ''}`} data-testid="ing-stock">{qtyFmt(Number(p.stock_qty))} {p.unit}</span>
                  {isLow && <Badge tone="red">acabando</Badge>}
                  {canEdit && <Button variant="secondary" onClick={() => setMoving(p)} className="px-2.5 py-1.5" aria-label={`Ajustar ${p.name}`}><SlidersHorizontal size={15} /></Button>}
                </li>
              )
            })}
          </ul>
        </Card>
      )}
      {editing && <IngredientModal ing={editing === 'new' ? null : editing} onClose={(c) => { setEditing(null); if (c) reload() }} />}
      {moving && <MoveModal product={moving} kind="adjust" onClose={(c) => { setMoving(null); if (c) reload() }} />}
    </>
  )
}

function IngredientModal({ ing, onClose, presetName }: { ing: Product | null; onClose: (changed?: boolean, created?: Product) => void; presetName?: string }) {
  const { current } = useAuth()
  const [name, setName] = useState(ing?.name ?? presetName ?? '')
  const [unit, setUnit] = useState(ing?.unit ?? 'kg')
  const [category, setCategory] = useState(ing?.category ?? '')
  const [cost, setCost] = useState(ing ? money(Number(ing.cost)) : '')
  const [min, setMin] = useState(ing && Number(ing.min_stock) ? String(ing.min_stock).replace('.', ',') : '')
  const [initial, setInitial] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save() {
    if (!current) return
    if (!name.trim()) return setError('Informe o nome do insumo.')
    setBusy(true); setError('')
    const row = { name: name.trim(), unit, category: category.trim() || null, cost: num(cost), min_stock: num(min), updated_at: new Date().toISOString() }
    const id = ing?.id ?? crypto.randomUUID()
    const { error } = ing ? await supabase.from('products').update(row).eq('id', ing.id) : await supabase.from('products').insert({ ...row, id, tenant_id: current.tenant.id, price: 0, kind: 'ingredient', active: true })
    if (!error && !ing && num(initial) > 0) await supabase.rpc('product_initial_stock', { p_tenant: current.tenant.id, p_product: id, p_qty: num(initial) })
    setBusy(false)
    if (error) return setError('Não foi possível salvar o insumo.')
    onClose(true, { ...(row as unknown as Product), id, kind: 'ingredient', stock_qty: num(initial), price: 0, active: true } as Product)
  }
  return (
    <Modal open title={ing ? ing.name : 'Novo insumo'} onClose={() => onClose()}>
      <div className="flex flex-col gap-3" data-testid="ing-modal">
        {error && <Alert>{error}</Alert>}
        <Field label="Nome"><Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Farinha de trigo, Queijo muçarela, Caixa de pizza" autoFocus data-testid="ing-name" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Unidade de controle"><Select value={unit} onChange={(e) => setUnit(e.target.value)} data-testid="ing-unit">{ING_UNITS.map(([u, l]) => <option key={u} value={u}>{l}</option>)}</Select></Field>
          <Field label={`Custo por ${unit} (R$)`}><Input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="Atualiza na compra" data-testid="ing-cost" /></Field>
          <Field label="Categoria"><Input list="ing-cats" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Selecione ou digite" /><datalist id="ing-cats">{ING_CATS.map((c) => <option key={c} value={c} />)}</datalist></Field>
          <Field label={`Alerta abaixo de (${unit})`}><Input inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} placeholder="0" data-testid="ing-min" /></Field>
          {!ing && <Field label={`Tenho hoje (${unit})`}><Input inputMode="decimal" value={initial} onChange={(e) => setInitial(e.target.value)} placeholder="0" data-testid="ing-initial" /></Field>}
        </div>
        <p className="text-xs text-slate-500">Dica: controle em <b>kg</b> ou <b>litro</b>; na receita você pode digitar em gramas ou ml que o sistema converte.</p>
        <Button onClick={save} loading={busy} data-testid="ing-save"><Check size={16} /> Salvar insumo</Button>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------------------------
// compra no mercado
// ---------------------------------------------------------------------------------------------
interface BuyLine { key: string; product_id: string; packs: string; content: string; contentUnit: string; price: string }
const rid = () => Math.random().toString(36).slice(2)
export function MarketPurchase() {
  const { current, access } = useAuth()
  const canEdit = access('stock') === 'edit'
  const { list: ings, reload } = useProducts('ingredients')
  const [place, setPlace] = useState('')
  const [lines, setLines] = useState<BuyLine[]>([{ key: rid(), product_id: '', packs: '1', content: '', contentUnit: '', price: '' }])
  const [paid, setPaid] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')
  const [newIng, setNewIng] = useState<string | null>(null)
  const [history, setHistory] = useState<{ id: string; number: number; total: number; notes: string | null; created_at: string; items: { description: string; qty: number; unit_cost: number }[] }[]>([])
  const loadHistory = useCallback(async () => {
    if (!current) return
    const { data } = await supabase.from('purchase_orders').select('id, number, total, notes, created_at, items:purchase_items(description, qty, unit_cost)').eq('tenant_id', current.tenant.id).eq('status', 'received').order('created_at', { ascending: false }).limit(15)
    setHistory((data as typeof history) ?? [])
  }, [current])
  useEffect(() => { loadHistory() }, [loadHistory])
  const byId = useMemo(() => new Map((ings ?? []).map((p) => [p.id, p])), [ings])
  const calc = (l: BuyLine) => {
    const p = byId.get(l.product_id)
    if (!p) return { qty: 0, total: 0, unitCost: 0, p }
    const content = l.content.trim() ? num(l.content) : 1
    const qty = num(l.packs) * content * factorOf(p.unit, l.contentUnit || p.unit)
    const total = Math.round(num(l.packs) * num(l.price) * 100) / 100
    return { qty, total, unitCost: qty > 0 ? total / qty : 0, p }
  }
  const total = lines.reduce((t, l) => t + calc(l).total, 0)
  const upd = (k: string, v: Partial<BuyLine>) => setLines((ls) => ls.map((x) => (x.key === k ? { ...x, ...v } : x)))
  async function save() {
    if (!current) return
    const valid = lines.filter((l) => l.product_id && calc(l).qty > 0)
    if (!valid.length) return setError('Escolha os insumos, a quantidade e o preço.')
    setBusy(true); setError(''); setOk('')
    const { error } = await supabase.rpc('market_purchase', {
      p_tenant: current.tenant.id, p_place: place.trim() || null, p_paid: paid, p_due: null,
      p_items: valid.map((l) => { const c = calc(l); return { product_id: l.product_id, qty: Math.round(c.qty * 1000) / 1000, unit_cost: Math.round(c.unitCost * 100) / 100, total: c.total, description: `${c.p!.name}${l.content.trim() ? ` (${l.packs} × ${l.content} ${l.contentUnit || c.p!.unit})` : ''}` } }),
    })
    setBusy(false)
    if (error) return setError(error.message.replace(/^.*?ERROR:\s*/, ''))
    setOk(`Compra de ${brl(total)} registrada: estoque e custo dos insumos atualizados, e o custo das receitas também.`)
    setLines([{ key: rid(), product_id: '', packs: '1', content: '', contentUnit: '', price: '' }]); setPlace('')
    reload(); loadHistory()
  }
  return (
    <>
      <BackToStock />
      <PageHeader title="Compra no mercado" subtitle="Lance o que comprou: o estoque dos insumos, o custo de cada um e o custo das receitas se atualizam" />
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {ok && <div className="mb-3" data-testid="mk-ok"><Alert kind="success">{ok}</Alert></div>}
      <Card className="flex flex-col gap-3 p-4">
        <Field label="Onde comprou"><Input value={place} maxLength={120} onChange={(e) => setPlace(e.target.value)} placeholder="Ex.: Atacadão, Feira, Açougue do Zé" data-testid="mk-place" /></Field>
        <div className="flex flex-col gap-2" data-testid="mk-lines">
          {lines.map((l) => {
            const c = calc(l), p = c.p
            return (
              <div key={l.key} className="rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200" data-testid="mk-line">
                <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,0.7fr)_minmax(0,1.2fr)_minmax(0,1fr)_auto]">
                  <Field label="Insumo">
                    <Select value={l.product_id} onChange={(e) => { if (e.target.value === '__new') { setNewIng(l.key); return } const ing = byId.get(e.target.value); upd(l.key, { product_id: e.target.value, contentUnit: ing?.unit ?? '' }) }} data-testid="mk-ing">
                      <option value="">Escolha</option>
                      {(ings ?? []).map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
                      <option value="__new">+ Cadastrar insumo novo</option>
                    </Select>
                  </Field>
                  <Field label="Embalagens"><Input inputMode="decimal" value={l.packs} onChange={(e) => upd(l.key, { packs: e.target.value })} data-testid="mk-packs" /></Field>
                  <Field label="Cada uma tem">
                    <div className="flex gap-1">
                      <Input inputMode="decimal" value={l.content} onChange={(e) => upd(l.key, { content: e.target.value })} placeholder="1" className="min-w-0" data-testid="mk-content" />
                      {p && subUnits(p.unit).length > 1 ? <Select value={l.contentUnit || p.unit} onChange={(e) => upd(l.key, { contentUnit: e.target.value })} className="w-20" data-testid="mk-content-unit">{subUnits(p.unit).map(([u]) => <option key={u} value={u}>{u}</option>)}</Select> : <span className="self-center px-1 text-sm text-slate-500">{p?.unit ?? ''}</span>}
                    </div>
                  </Field>
                  <Field label="Preço de cada (R$)"><Input inputMode="decimal" value={l.price} onChange={(e) => upd(l.key, { price: e.target.value })} placeholder="0,00" data-testid="mk-price" /></Field>
                  <button type="button" onClick={() => setLines((ls) => ls.length > 1 ? ls.filter((x) => x.key !== l.key) : ls)} className="self-end p-2 text-slate-400 hover:text-red-600" aria-label="Remover linha"><Trash2 size={16} /></button>
                </div>
                {p && c.qty > 0 && <p className="mt-1.5 text-xs text-slate-600" data-testid="mk-info">Entra <b>{qtyFmt(c.qty)} {p.unit}</b> · total <b>{brl(c.total)}</b> · custo de <b>{brl(c.unitCost)}</b> por {p.unit}{Number(p.cost) > 0 && Math.abs(c.unitCost - Number(p.cost)) > 0.005 ? <span className={c.unitCost > Number(p.cost) ? 'text-red-600' : 'text-emerald-700'}> (antes {brl(Number(p.cost))}, {c.unitCost > Number(p.cost) ? 'subiu' : 'baixou'} {pct(Math.abs(c.unitCost / Number(p.cost) - 1) * 100)})</span> : null}</p>}
              </div>
            )
          })}
        </div>
        <Button variant="secondary" className="self-start" onClick={() => setLines((ls) => [...ls, { key: rid(), product_id: '', packs: '1', content: '', contentUnit: '', price: '' }])} data-testid="mk-add"><Plus size={15} /> Adicionar item</Button>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-900 px-4 py-3 text-white">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} data-testid="mk-paid" /> Já paguei (entra em Contas a pagar como pago)</label>
          <span className="text-2xl font-bold" data-testid="mk-total">{brl(total)}</span>
        </div>
        {canEdit && <Button onClick={save} loading={busy} data-testid="mk-save"><Check size={16} /> Registrar compra</Button>}
      </Card>
      {history.length > 0 && (
        <Card className="mt-4 p-0">
          <p className="border-b border-slate-100 px-4 py-2.5 text-sm font-semibold">Últimas compras</p>
          <ul className="divide-y divide-slate-100 text-sm">
            {history.map((h) => <li key={h.id} className="flex flex-wrap gap-2 px-4 py-2"><span className="w-20 text-slate-500">{fmtDate(h.created_at)}</span><span className="min-w-0 flex-1 truncate">{h.notes ?? `Compra nº ${h.number}`} · {h.items.map((i) => i.description).join(', ')}</span><b>{brl(Number(h.total))}</b></li>)}
          </ul>
        </Card>
      )}
      {newIng && <IngredientModal ing={null} onClose={(c, created) => { const k = newIng; setNewIng(null); if (c && created) { reload().then(() => upd(k, { product_id: created.id, contentUnit: created.unit })) } }} />}
    </>
  )
}

// ---------------------------------------------------------------------------------------------
// fichas técnicas
// ---------------------------------------------------------------------------------------------
export function Recipes() {
  const { access } = useAuth()
  const canEdit = access('stock') === 'edit'
  const { list: menu, reload } = useProducts('products')
  const { list: ings, reload: reloadIngs } = useProducts('ingredients')
  const { list: rec, reload: reloadRec } = useRecipeItems()
  const { settings } = useDeliverySettings()
  const [editing, setEditing] = useState<Product | 'new' | null>(null)
  const [filter, setFilter] = useState<'all' | 'with' | 'without'>('all')
  const ingById = useMemo(() => new Map((ings ?? []).map((p) => [p.id, p])), [ings])
  const recOf = useMemo(() => { const m = new Map<string, RecipeItem[]>(); for (const r of rec ?? []) m.set(r.product_id, [...(m.get(r.product_id) ?? []), r]); return m }, [rec])
  const dishes = (menu ?? []).filter((p) => !p.parent_id && p.active)
  const costOf = (p: Product) => { const r = recOf.get(p.id); if (!r?.length) return null; return r.reduce((t, x) => t + x.qty * Number(ingById.get(x.ingredient_id)?.cost ?? 0), 0) / (Number(p.recipe_yield) || 1) }
  const shown = dishes.filter((p) => filter === 'all' || (filter === 'with') === !!recOf.get(p.id)?.length)
  if (!settings) return <Spinner />
  const ifood = settings.channels.find((c) => c.id === 'ifood' && c.active) ?? settings.channels.filter((c) => c.active).sort((a, b) => b.fee - a.fee)[0]
  return (
    <>
      <BackToStock />
      <PageHeader title="Fichas técnicas" subtitle="Quanto de cada insumo vai no prato: custo real, lucro e preço certo para cada canal"
        action={canEdit && <Button onClick={() => setEditing('new')} data-testid="rc-new"><Plus size={16} /> Nova ficha</Button>} />
      <div className="mb-3 flex gap-1.5">
        {([['all', 'Todos'], ['with', 'Com ficha'], ['without', 'Sem ficha']] as const).map(([k, l]) => <button key={k} type="button" onClick={() => setFilter(k)} className={`rounded-full px-3 py-1 text-xs font-semibold ${filter === k ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>{l}</button>)}
      </div>
      {!menu || !rec || !ings ? <Spinner /> : dishes.length === 0 ? <Empty title="Nenhum item no cardápio" text="Crie a primeira ficha técnica: o prato entra no cardápio com o custo calculado pelos insumos." /> : (
        <Card className="p-0">
          <ul className="divide-y divide-slate-100" data-testid="rc-list">
            {shown.map((p) => {
              const c = costOf(p), price = Number(p.price), cmv = c !== null && price > 0 ? (c / price) * 100 : null
              const appPrice = Number(p.channel_prices?.[ifood?.id ?? ''] ?? 0)
              return (
                <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5" data-testid="rc-row">
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-50 text-amber-700"><ChefHat size={17} /></span>
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => canEdit && setEditing(p)}>
                    <span className="block truncate font-medium">{p.name}</span>
                    <span className="block text-xs text-slate-500">{c === null ? 'sem ficha técnica' : `${recOf.get(p.id)!.length} insumo(s) · custo ${brl(c)}`}{p.category ? ` · ${p.category}` : ''}</span>
                  </button>
                  <div className="text-right text-sm"><b>{brl(price)}</b>{appPrice > 0 && ifood && <span className="block text-[11px] text-slate-500">{ifood.name} {brl(appPrice)}</span>}</div>
                  {cmv !== null ? <Badge tone={cmv <= 35 ? 'green' : cmv <= 45 ? 'amber' : 'red'}>CMV {pct(cmv)}</Badge> : <Badge>sem ficha</Badge>}
                </li>
              )
            })}
          </ul>
        </Card>
      )}
      <p className="mt-2 text-xs text-slate-500">CMV = custo dos insumos ÷ preço de venda. Até 35% costuma ser saudável em delivery.</p>
      {editing && <RecipeModal dish={editing === 'new' ? null : editing} items={editing === 'new' ? [] : recOf.get(editing.id) ?? []} ings={ings ?? []} settings={settings} categories={[...new Set(dishes.map((d) => d.category).filter(Boolean) as string[])]}
        onNewIngredient={reloadIngs} onClose={(c) => { setEditing(null); if (c) { reload(); reloadRec() } }} />}
    </>
  )
}

interface RLine { key: string; ingredient_id: string; qty: string; unit: string }
function RecipeModal({ dish, items, ings, settings, categories, onNewIngredient, onClose }: {
  dish: Product | null; items: RecipeItem[]; ings: Product[]; settings: DeliverySettings; categories: string[]; onNewIngredient: () => Promise<void>; onClose: (changed?: boolean) => void
}) {
  const { current, segment } = useAuth()
  const [name, setName] = useState(dish?.name ?? '')
  const [category, setCategory] = useState(dish?.category ?? '')
  const [yieldN, setYieldN] = useState(String(dish?.recipe_yield ?? 1).replace('.', ','))
  const [lines, setLines] = useState<RLine[]>(() => items.length ? items.map((r) => {
    const ing = ings.find((i) => i.id === r.ingredient_id)
    return { key: rid(), ingredient_id: r.ingredient_id, qty: String(r.display_qty ?? r.qty).replace('.', ','), unit: r.display_unit ?? ing?.unit ?? '' }
  }) : [{ key: rid(), ingredient_id: '', qty: '', unit: '' }])
  const [margin, setMargin] = useState(String(dish?.pricing?.margin || settings.margin || 30))
  const [price, setPrice] = useState(dish ? money(Number(dish.price)) : '')
  const [chPrices, setChPrices] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(dish?.channel_prices ?? {}).map(([k, v]) => [k, money(Number(v))])))
  const [newIng, setNewIng] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const byId = new Map(ings.map((i) => [i.id, i]))
  const lineCost = (l: RLine) => { const i = byId.get(l.ingredient_id); return i ? num(l.qty) * factorOf(i.unit, l.unit || i.unit) * Number(i.cost) : 0 }
  const batch = lines.reduce((t, l) => t + lineCost(l), 0)
  const y = num(yieldN) > 0 ? num(yieldN) : 1
  const cost = batch / y
  const chans = settings.channels.filter((c) => c.active)
  const counter = chans.filter((c) => !c.fee)
  const apps = chans.filter((c) => c.fee > 0)
  const sugBase = priceFor(cost, 0, settings.tax, num(margin))
  const upd = (k: string, v: Partial<RLine>) => setLines((ls) => ls.map((x) => (x.key === k ? { ...x, ...v } : x)))
  const profitAt = (p: number, fee: number) => p * (1 - (fee + settings.tax) / 100) - cost

  async function save() {
    if (!current) return
    if (!name.trim()) return setError('Informe o nome do prato.')
    const valid = lines.filter((l) => l.ingredient_id && num(l.qty) > 0)
    setBusy(true); setError('')
    const id = dish?.id ?? crypto.randomUUID()
    const cp = Object.fromEntries(Object.entries(chPrices).filter(([, v]) => num(v) > 0).map(([k, v]) => [k, num(v)]))
    const row = { name: name.trim(), category: category.trim() || null, price: num(price), channel_prices: cp, pricing: { margin: num(margin), tax: settings.tax, card: 0, other: 0 }, updated_at: new Date().toISOString() }
    const { error } = dish ? await supabase.from('products').update(row).eq('id', dish.id) : await supabase.from('products').insert({ ...row, id, tenant_id: current.tenant.id, unit: 'un', kind: 'product', active: true })
    if (error) { setBusy(false); return setError('Não foi possível salvar o prato.') }
    const { error: re } = await supabase.rpc('save_recipe', { p_product: id, p_yield: y, p_items: valid.map((l) => { const i = byId.get(l.ingredient_id)!; const f = factorOf(i.unit, l.unit || i.unit); return { ingredient_id: l.ingredient_id, qty: Math.round(num(l.qty) * f * 10000) / 10000, display_qty: num(l.qty), display_unit: l.unit || i.unit } }) })
    setBusy(false)
    if (re) return setError(re.message.replace(/^.*?ERROR:\s*/, ''))
    onClose(true)
  }

  return (
    <Modal open title={dish ? `Ficha técnica · ${dish.name}` : 'Nova ficha técnica'} onClose={() => onClose()} wide>
      <div className="flex flex-col gap-4" data-testid="rc-modal">
        {error && <Alert>{error}</Alert>}
        <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,0.8fr)]">
          <Field label="Prato / item do cardápio"><Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} placeholder="Ex.: X-burguer artesanal" data-testid="rc-name" /></Field>
          <Field label="Categoria"><Input list="rc-cats" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Lanches, Pizzas…" /><datalist id="rc-cats">{[...new Set([...(segment.productCategories ?? []), ...categories])].map((c) => <option key={c} value={c} />)}</datalist></Field>
          <Field label="Rende (porções)"><Input inputMode="decimal" value={yieldN} onChange={(e) => setYieldN(e.target.value)} data-testid="rc-yield" /></Field>
        </div>

        <div className="rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200">
          <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><Leaf size={15} /> Insumos da receita{y > 1 ? ` (para ${qtyFmt(y)} porções)` : ''}</p>
          <div className="flex flex-col gap-1.5" data-testid="rc-lines">
            {lines.map((l) => {
              const i = byId.get(l.ingredient_id)
              return (
                <div key={l.key} className="grid grid-cols-[minmax(0,1fr)_5.5rem_4.5rem_5.5rem_auto] items-center gap-1.5" data-testid="rc-line">
                  <Select value={l.ingredient_id} onChange={(e) => { if (e.target.value === '__new') { setNewIng(l.key); return } const n = byId.get(e.target.value); upd(l.key, { ingredient_id: e.target.value, unit: n ? subUnits(n.unit)[0][0] : '' }) }} className="min-w-0" data-testid="rc-ing">
                    <option value="">Escolha o insumo</option>
                    {ings.map((x) => <option key={x.id} value={x.id}>{x.name} · {brl(Number(x.cost))}/{x.unit}</option>)}
                    <option value="__new">+ Cadastrar insumo novo</option>
                  </Select>
                  <Input inputMode="decimal" value={l.qty} onChange={(e) => upd(l.key, { qty: e.target.value })} placeholder="Qtd." className="text-right" data-testid="rc-qty" />
                  {i && subUnits(i.unit).length > 1 ? <Select value={l.unit || i.unit} onChange={(e) => upd(l.key, { unit: e.target.value })} data-testid="rc-unit">{subUnits(i.unit).map(([u]) => <option key={u} value={u}>{u}</option>)}</Select> : <span className="text-center text-sm text-slate-500">{i?.unit ?? ''}</span>}
                  <span className="text-right text-sm font-medium" data-testid="rc-line-cost">{brl(lineCost(l))}</span>
                  <button type="button" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} className="p-1 text-slate-400 hover:text-red-600" aria-label="Remover insumo"><Trash2 size={15} /></button>
                </div>
              )
            })}
          </div>
          <Button variant="secondary" className="mt-2 px-3 py-1.5 text-sm" onClick={() => setLines((ls) => [...ls, { key: rid(), ingredient_id: '', qty: '', unit: '' }])} data-testid="rc-add"><Plus size={15} /> Adicionar insumo</Button>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Stat label={y > 1 ? 'Custo da receita' : 'Custo do prato'} value={brl(batch)} />
            {y > 1 && <Stat label="Custo por porção" value={brl(cost)} testid="rc-cost" />}
            {y <= 1 && <Stat label="Custo por porção" value={brl(cost)} testid="rc-cost" />}
            <Stat label="CMV no preço de balcão" value={num(price) > 0 ? pct((cost / num(price)) * 100) : '—'} tone={num(price) > 0 && cost / num(price) > 0.45 ? 'text-red-600' : 'text-emerald-700'} />
          </div>
        </div>

        <div className="rounded-2xl bg-gradient-to-br from-violet-50 to-fuchsia-50 p-3 ring-1 ring-violet-200">
          <div className="mb-2 flex flex-wrap items-end gap-3">
            <p className="flex-1 text-sm font-semibold text-violet-900">Preço por canal</p>
            <div className="w-36"><Field label="Lucro desejado (%)"><Input inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} data-testid="rc-margin" /></Field></div>
          </div>
          <p className="mb-2 text-xs text-violet-800">O preço sugerido cobre o custo, {settings.tax ? `os impostos (${pct(settings.tax)}), ` : ''}a comissão de cada app e ainda deixa o lucro desejado.</p>
          <div className="overflow-x-auto rounded-xl bg-white ring-1 ring-violet-200">
            <table className="w-full text-sm" data-testid="rc-prices">
              <thead className="bg-violet-50 text-left text-xs text-violet-700"><tr><th className="px-3 py-2 font-medium">Canal</th><th className="px-3 py-2 text-right font-medium">Sugerido</th><th className="px-3 py-2 font-medium">Seu preço</th><th className="px-3 py-2 text-right font-medium">Lucro real</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                <tr data-testid="rc-price-base">
                  <td className="px-3 py-1.5 font-medium">{counter.map((c) => c.name).join(', ') || 'Balcão'}<span className="block text-[11px] font-normal text-slate-500">sem comissão · preço do cardápio</span></td>
                  <td className="px-3 py-1.5 text-right"><button type="button" className="font-semibold text-violet-700 hover:underline" onClick={() => setPrice(money(sugBase))} data-testid="rc-use-base">{brl(sugBase)}</button></td>
                  <td className="px-3 py-1.5"><Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={money(sugBase)} className="h-8 w-24 py-1 text-right" data-testid="rc-price" /></td>
                  <td className="px-3 py-1.5 text-right"><ProfitCell v={profitAt(num(price), 0)} p={num(price)} /></td>
                </tr>
                {apps.map((c) => {
                  const sg = priceFor(cost, c.fee, settings.tax, num(margin)), mine = num(chPrices[c.id] ?? '') || num(price)
                  return (
                    <tr key={c.id} data-testid="rc-price-app">
                      <td className="px-3 py-1.5 font-medium">{c.name}<span className="block text-[11px] font-normal text-slate-500">comissão {pct(c.fee)}</span></td>
                      <td className="px-3 py-1.5 text-right"><button type="button" className="font-semibold text-violet-700 hover:underline" onClick={() => setChPrices((m) => ({ ...m, [c.id]: money(sg) }))} data-testid={`rc-use-${c.id}`}>{brl(sg)}</button></td>
                      <td className="px-3 py-1.5"><Input inputMode="decimal" value={chPrices[c.id] ?? ''} onChange={(e) => setChPrices((m) => ({ ...m, [c.id]: e.target.value }))} placeholder={price || '0,00'} className="h-8 w-24 py-1 text-right" data-testid={`rc-ch-${c.id}`} /></td>
                      <td className="px-3 py-1.5 text-right"><ProfitCell v={profitAt(mine, c.fee)} p={mine} /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {apps.length > 0 && <button type="button" className="mt-2 text-xs font-semibold text-violet-700 hover:underline" onClick={() => { setPrice(money(sugBase)); setChPrices(Object.fromEntries(apps.map((c) => [c.id, money(priceFor(cost, c.fee, settings.tax, num(margin)))]))) }} data-testid="rc-use-all">Usar os preços sugeridos em todos os canais</button>}
        </div>
        <Button onClick={save} loading={busy} data-testid="rc-save"><Check size={16} /> Salvar ficha técnica</Button>
      </div>
      {newIng && <IngredientModal ing={null} onClose={async (c, created) => { const k = newIng; setNewIng(null); if (c && created) { await onNewIngredient(); upd(k, { ingredient_id: created.id, unit: subUnits(created.unit)[0][0] }) } }} />}
    </Modal>
  )
}

function Stat({ label, value, tone, testid }: { label: string; value: string; tone?: string; testid?: string }) {
  return <div className="rounded-xl bg-white p-2.5 ring-1 ring-slate-200"><p className="text-[11px] text-slate-500">{label}</p><p className={`text-lg font-bold ${tone ?? 'text-slate-900'}`} data-testid={testid}>{value}</p></div>
}
function ProfitCell({ v, p }: { v: number; p: number }): ReactNode {
  if (!p) return <span className="text-slate-400">—</span>
  return <span className={`font-semibold ${v >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>{brl(v)} <span className="text-[11px] font-normal">({pct((v / p) * 100)})</span></span>
}
