import { DiscountInput, discountValue, type DiscountMode } from '../components/DiscountInput'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownCircle, ArrowUpCircle, Banknote, Camera, CreditCard, FileDown, History, Lock, Minus, Plus, Printer, QrCode,
  Receipt, ScanLine, Search, ShoppingCart, Trash2, Undo2, UserRound, Wallet, X,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { brl, fmtDateTime, num } from '../lib/format'
import { useClientOptions } from '../lib/hooks'
import { beep, useBarcodeScanner } from '../lib/useScanner'
import { receiptPdf } from '../lib/pdf'
import { saveFile } from '../lib/download'
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Spinner } from '../components/ui'
import { BarcodeScanner, cameraAvailable } from '../components/BarcodeScanner'
import { productCode, useProducts, type Product } from './Stock'

type Method = 'dinheiro' | 'pix' | 'credito' | 'debito' | 'fiado' | 'outro'
export const METHOD: Record<Method, { label: string; icon: typeof Banknote }> = {
  dinheiro: { label: 'Dinheiro', icon: Banknote },
  pix: { label: 'Pix', icon: QrCode },
  credito: { label: 'Crédito', icon: CreditCard },
  debito: { label: 'Débito', icon: CreditCard },
  fiado: { label: 'A prazo', icon: UserRound },
  outro: { label: 'Outro', icon: Wallet },
}

interface Session { id: string; number: number; status: 'open' | 'closed'; opened_at: string; opening_amount: number }
interface CartItem { key: string; product_id: string | null; description: string; qty: number; unit_price: number; discount: number; stock?: number; code?: string }
interface Pay { method: Method; amount: string }
interface Summary {
  summary: { sales_count: number; sales_total: number; by_method: Partial<Record<Method, number>>; change: number; supplies: number; withdrawals: number; refunds_cash: number; session: Session & { counted_amount?: number; expected_amount?: number } }
  expected_cash: number
}
interface Sale {
  id: string; number: number; total: number; subtotal: number; discount: number; change_amount: number; status: 'completed' | 'cancelled'
  payments: { method: Method; amount: number }[]; created_at: string; client_id: string | null; seller_id: string | null; cancel_reason: string | null
  items?: { id: string; description: string; qty: number; unit_price: number; total: number; returned_qty: number; product_id: string | null }[]
}

const lineTotal = (i: CartItem) => Math.max(0, Math.round((i.qty * i.unit_price - i.discount) * 100) / 100)
const qtyFmt = (n: number) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 })
const rid = () => Math.random().toString(36).slice(2)

export default function Pos() {
  const { current, profile, access } = useAuth()
  const canEdit = access('sales') === 'edit'
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [opening, setOpening] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const loadSession = useCallback(async () => {
    if (!current || !profile) return
    const { data } = await supabase.from('cash_sessions').select('id, number, status, opened_at, opening_amount')
      .eq('tenant_id', current.tenant.id).eq('opened_by', profile.id).eq('status', 'open').maybeSingle()
    setSession((data as Session | null) ?? null)
  }, [current, profile])
  useEffect(() => { loadSession() }, [loadSession])

  async function openCash() {
    if (!current) return
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc('open_cash', { p_tenant: current.tenant.id, p_amount: num(opening) })
    setBusy(false)
    if (error) return setErr(error.message)
    setSession(data as Session)
  }

  if (session === undefined) return <Spinner />
  if (!session) {
    return (
      <>
        <PageHeader title="Frente de caixa" subtitle="Vendas no balcão com leitor de código de barras" />
        <Card className="p-4 mx-auto max-w-md">
          <div className="flex flex-col items-center gap-3 text-center">
            <span className="rounded-full bg-brand-50 p-4 text-brand-600"><Lock size={28} /></span>
            <h2 className="text-lg font-semibold">Caixa fechado</h2>
            <p className="text-sm text-slate-500">Informe o dinheiro que está na gaveta para começar o dia (o troco inicial).</p>
          </div>
          {err && <div className="mt-3"><Alert>{err}</Alert></div>}
          {canEdit ? (
            <div className="mt-4 flex flex-col gap-3">
              <Field label="Troco inicial (R$)"><Input inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} placeholder="0,00" data-testid="pos-opening" /></Field>
              <Button onClick={openCash} disabled={busy} data-testid="pos-open">Abrir caixa</Button>
            </div>
          ) : <div className="mt-4"><Alert kind="info">Você só pode consultar a frente de caixa.</Alert></div>}
        </Card>
      </>
    )
  }
  return <Register session={session} onClosed={() => setSession(null)} />
}

function Register({ session, onClosed }: { session: Session; onClosed: () => void }) {
  const { current } = useAuth()
  const { list: products, reload: reloadProducts } = useProducts()
  const { clients } = useClientOptions()
  const [cart, setCart] = useState<CartItem[]>([])
  const [search, setSearch] = useState('')
  const [discount, setDiscount] = useState('')
  const [discMode, setDiscMode] = useState<DiscountMode>('brl')
  const [clientId, setClientId] = useState('')
  const [pays, setPays] = useState<Pay[]>([{ method: 'dinheiro', amount: '' }])
  const [due, setDue] = useState('')
  const [msg, setMsg] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [camera, setCamera] = useState(false)
  const [receipt, setReceipt] = useState<Sale | null>(null)
  const [modal, setModal] = useState<'move' | 'close' | 'history' | null>(null)
  const [avulso, setAvulso] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  const subtotal = useMemo(() => cart.reduce((s, i) => s + lineTotal(i), 0), [cart])
  const discountBrl = discountValue(discount, discMode, subtotal)
  const total = Math.max(0, Math.round((subtotal - discountBrl) * 100) / 100)
  const paid = pays.reduce((s, p) => s + num(p.amount), 0)
  const cashPaid = pays.filter((p) => p.method === 'dinheiro').reduce((s, p) => s + num(p.amount), 0)
  const change = Math.max(0, Math.round((paid - total) * 100) / 100)
  const missing = Math.max(0, Math.round((total - paid) * 100) / 100)
  const hasFiado = pays.some((p) => p.method === 'fiado' && num(p.amount) > 0)

  function add(p: Product, qty = 1) {
    setCart((c) => {
      const ex = c.find((i) => i.product_id === p.id)
      if (ex) return c.map((i) => (i === ex ? { ...i, qty: i.qty + qty } : i))
      return [...c, { key: rid(), product_id: p.id, description: p.name, qty, unit_price: Number(p.price), discount: 0, stock: Number(p.stock_qty), code: p.barcode ?? productCode(p.number) }]
    })
  }

  const findByCode = useCallback((code: string) => {
    const c = code.trim()
    return products?.find((p) => p.active && (p.barcode === c || p.sku === c || productCode(p.number) === c.toUpperCase()))
  }, [products])

  const onScan = useCallback((code: string) => {
    const p = findByCode(code)
    if (p) { add(p); beep(true); setMsg(null) } else { beep(false); setMsg({ kind: 'error', text: `Código ${code} não encontrado no estoque.` }) }
  }, [findByCode])
  useBarcodeScanner(onScan, !camera && !receipt && !modal)

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q || !products) return []
    return products.filter((p) => p.active && (p.name.toLowerCase().includes(q) || p.barcode?.includes(q) || p.sku?.toLowerCase().includes(q) || productCode(p.number).toLowerCase() === q)).slice(0, 8)
  }, [search, products])

  function onSearchEnter() {
    const exact = findByCode(search)
    if (exact) { add(exact); beep(true); setSearch(''); return }
    if (matches.length === 1) { add(matches[0]); setSearch('') }
  }

  // o valor recebido acompanha o total quando há uma forma só
  // (inclusive quando muda o desconto), até a pessoa digitar o valor recebido à mão
  const payTouched = useRef(false)
  useEffect(() => {
    setPays((ps) => (ps.length === 1 && (!payTouched.current || ps[0].amount === '' || ps[0].method !== 'dinheiro') ? [{ ...ps[0], amount: total ? total.toFixed(2).replace('.', ',') : '' }] : ps))
  }, [total])

  function reset() {
    setCart([]); setDiscount(''); setClientId(''); setPays([{ method: 'dinheiro', amount: '' }]); setDue(''); setSearch(''); payTouched.current = false
    searchRef.current?.focus()
  }

  async function finish() {
    if (!current) return
    if (!cart.length) return setMsg({ kind: 'error', text: 'Adicione produtos à venda.' })
    if (missing > 0) return setMsg({ kind: 'error', text: `Faltam ${brl(missing)} no pagamento.` })
    if (change > cashPaid + 0.001) return setMsg({ kind: 'error', text: 'Troco só pode sair de pagamento em dinheiro.' })
    if (hasFiado && !clientId) return setMsg({ kind: 'error', text: 'Venda a prazo precisa de um cliente.' })
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('create_sale', {
      p_tenant: current.tenant.id, p_session: session.id, p_client: clientId || null,
      p_items: cart.map((i) => ({ product_id: i.product_id, description: i.description, qty: i.qty, unit_price: i.unit_price, discount: i.discount })),
      p_payments: pays.filter((p) => num(p.amount) > 0).map((p) => ({ method: p.method, amount: num(p.amount) })),
      p_discount: discountBrl, p_notes: null, p_due: hasFiado && due ? due : null,
    })
    setBusy(false)
    if (error) return setMsg({ kind: 'error', text: error.message })
    const sale = data as Sale
    setReceipt({ ...sale, items: cart.map((i) => ({ id: i.key, description: i.description, qty: i.qty, unit_price: i.unit_price, total: lineTotal(i), returned_qty: 0, product_id: i.product_id })) })
    reset()
    reloadProducts()
  }

  const clientName = clients.find((c) => c.id === clientId)?.name

  return (
    <>
      <PageHeader
        title={`Caixa nº ${session.number}`}
        subtitle={`Aberto em ${fmtDateTime(session.opened_at)} · troco inicial ${brl(Number(session.opening_amount))}`}
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setModal('history')}><History size={16} /> Vendas</Button>
            <Button variant="secondary" onClick={() => setModal('move')}><ArrowDownCircle size={16} /> Sangria / suprimento</Button>
            <Button variant="secondary" onClick={() => setModal('close')} data-testid="pos-close-open"><Lock size={16} /> Fechar caixa</Button>
          </div>
        }
      />
      {msg && <div className="mb-3"><Alert kind={msg.kind}>{msg.text}</Alert></div>}

      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <Card className="p-4">
          <div className="relative flex gap-2">
            <div className="relative flex-1">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <Input ref={searchRef} autoFocus className="pl-9" placeholder="Bipe o código ou busque o produto" value={search}
                onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onSearchEnter() } }} data-testid="pos-search" />
              {matches.length > 0 && (
                <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
                  {matches.map((p) => (
                    <button key={p.id} type="button" onClick={() => { add(p); setSearch(''); searchRef.current?.focus() }}
                      className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-slate-50">
                      {p.image ? <img src={p.image} alt="" className="h-8 w-8 rounded object-cover" /> : <span className="h-8 w-8 rounded bg-slate-100" />}
                      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{p.name}</span><span className="text-xs text-slate-500">{p.barcode ?? productCode(p.number)} · estoque {qtyFmt(p.stock_qty)}</span></span>
                      <span className="font-semibold">{brl(Number(p.price))}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            {cameraAvailable() && <Button variant="secondary" onClick={() => setCamera(true)} aria-label="Ler com a câmera"><Camera size={18} /></Button>}
            <Button variant="secondary" onClick={() => setAvulso(true)} aria-label="Item avulso"><Plus size={18} /></Button>
          </div>
          <p className="mt-2 flex items-center gap-1 text-xs text-slate-500"><ScanLine size={14} /> Leitor USB/Bluetooth funciona direto nesta tela. Enter adiciona o produto buscado.</p>

          {cart.length === 0 ? (
            <div className="py-12 text-center text-slate-400"><ShoppingCart size={40} className="mx-auto mb-2" />Nenhum item ainda</div>
          ) : (
            <ul className="mt-4 divide-y divide-slate-100" data-testid="pos-cart">
              {cart.map((i) => (
                <li key={i.key} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{i.description}</div>
                    <div className="text-xs text-slate-500">
                      {i.code ? `${i.code} · ` : ''}{brl(i.unit_price)} un.
                      {i.stock !== undefined && i.qty > i.stock && <span className="ml-1 text-amber-600">· estoque {qtyFmt(i.stock)}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button className="rounded-md border border-slate-200 p-1.5 hover:bg-slate-50" aria-label="Menos" onClick={() => setCart((c) => c.map((x) => (x === i ? { ...x, qty: Math.max(1, x.qty - 1) } : x)))}><Minus size={14} /></button>
                    <input className="w-14 rounded-md border border-slate-200 px-1 py-1 text-center text-sm" inputMode="decimal" value={qtyFmt(i.qty)}
                      onChange={(e) => { const q = num(e.target.value); if (q > 0) setCart((c) => c.map((x) => (x === i ? { ...x, qty: q } : x))) }} aria-label="Quantidade" />
                    <button className="rounded-md border border-slate-200 p-1.5 hover:bg-slate-50" aria-label="Mais" onClick={() => setCart((c) => c.map((x) => (x === i ? { ...x, qty: x.qty + 1 } : x)))}><Plus size={14} /></button>
                  </div>
                  <div className="w-24 text-right font-semibold">{brl(lineTotal(i))}</div>
                  <button className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Remover" onClick={() => setCart((c) => c.filter((x) => x !== i))}><Trash2 size={16} /></button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-4 flex flex-col gap-3 lg:sticky lg:top-6 lg:self-start">
          <div className="flex items-baseline justify-between"><span className="text-sm text-slate-500">Subtotal</span><span>{brl(subtotal)}</span></div>
          <div className="flex items-start justify-between gap-3">
            <span className="pt-2 text-sm text-slate-500">Desconto</span>
            <DiscountInput value={discount} mode={discMode} base={subtotal} onChange={(v, m) => { setDiscount(v); setDiscMode(m) }} testid="pos-discount" />
          </div>
          <div className="flex items-baseline justify-between border-t border-slate-100 pt-3"><span className="font-semibold">Total</span><span className="text-3xl font-bold" data-testid="pos-total">{brl(total)}</span></div>

          <Field label="Cliente (opcional)">
            <Select value={clientId} onChange={(e) => setClientId(e.target.value)}>
              <option value="">Consumidor</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>

          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">Pagamento</span>
            {pays.map((p, idx) => (
              <div key={idx} className="flex gap-2">
                <Select value={p.method} onChange={(e) => setPays((ps) => ps.map((x, j) => (j === idx ? { ...x, method: e.target.value as Method } : x)))} aria-label="Forma de pagamento" data-testid={`pos-method-${idx}`}>
                  {Object.entries(METHOD).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </Select>
                <Input className="w-28 text-right" inputMode="decimal" value={p.amount} onChange={(e) => { payTouched.current = true; setPays((ps) => ps.map((x, j) => (j === idx ? { ...x, amount: e.target.value } : x))) }} aria-label="Valor" data-testid={`pos-amount-${idx}`} />
                {pays.length > 1 && <button className="text-slate-400 hover:text-red-600" aria-label="Remover forma" onClick={() => setPays((ps) => ps.filter((_, j) => j !== idx))}><X size={16} /></button>}
              </div>
            ))}
            <button className="self-start text-sm text-brand-600" onClick={() => setPays((ps) => [...ps, { method: 'pix', amount: missing ? missing.toFixed(2).replace('.', ',') : '' }])}>+ Dividir em outra forma</button>
            {hasFiado && <Field label="Vencimento do valor a prazo"><Input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>}
          </div>

          <div className="rounded-lg bg-slate-50 p-3 text-sm">
            {missing > 0 ? <div className="flex justify-between text-red-600"><span>Falta</span><strong>{brl(missing)}</strong></div>
              : <div className="flex justify-between"><span>Troco</span><strong className="text-lg" data-testid="pos-change">{brl(change)}</strong></div>}
            {clientName && <div className="mt-1 text-xs text-slate-500">Cliente: {clientName}</div>}
          </div>

          <Button onClick={finish} disabled={busy || !cart.length} className="py-3 text-base" data-testid="pos-finish"><Receipt size={18} /> Finalizar venda</Button>
          {cart.length > 0 && <button className="text-sm text-slate-500 hover:text-red-600" onClick={reset}>Cancelar esta venda</button>}
        </Card>
      </div>

      {camera && <BarcodeScanner continuous title="Ler produtos" onCode={(c) => onScan(c)} onClose={() => setCamera(false)} />}
      {avulso && <AvulsoModal onClose={() => setAvulso(false)} onAdd={(i) => { setCart((c) => [...c, i]); setAvulso(false) }} />}
      {receipt && <SaleReceipt sale={receipt} clientName={clients.find((c) => c.id === receipt.client_id)?.name} onClose={() => setReceipt(null)} />}
      {modal === 'move' && <CashMoveModal session={session} onClose={() => setModal(null)} />}
      {modal === 'close' && <CloseCashModal session={session} onClose={() => setModal(null)} onClosed={onClosed} />}
      {modal === 'history' && <SalesHistory session={session} onClose={() => { setModal(null); reloadProducts() }} />}
    </>
  )
}

function AvulsoModal({ onClose, onAdd }: { onClose: () => void; onAdd: (i: CartItem) => void }) {
  const [d, setD] = useState({ description: '', qty: '1', price: '' })
  return (
    <Modal open title="Item avulso" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <Field label="Descrição"><Input autoFocus value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Quantidade"><Input inputMode="decimal" value={d.qty} onChange={(e) => setD({ ...d, qty: e.target.value })} /></Field>
          <Field label="Preço (R$)"><Input inputMode="decimal" value={d.price} onChange={(e) => setD({ ...d, price: e.target.value })} /></Field>
        </div>
        <Button disabled={!d.description.trim() || num(d.qty) <= 0} onClick={() => onAdd({ key: rid(), product_id: null, description: d.description.trim(), qty: num(d.qty), unit_price: num(d.price), discount: 0 })}>Adicionar</Button>
      </div>
    </Modal>
  )
}

function SaleReceipt({ sale, clientName, onClose }: { sale: Sale; clientName?: string; onClose: () => void }) {
  const { current } = useAuth()
  const [pdfBusy, setPdfBusy] = useState(false)
  const [note, setNote] = useState('')
  async function pdf() {
    if (!current) return
    setPdfBusy(true)
    const { data: c } = await supabase.from('tenants').select('name, document, phone, email, address, logo').eq('id', current.tenant.id).maybeSingle()
    const co = (c ?? { name: current.tenant.name }) as { name: string; document?: string; phone?: string; email?: string; address?: string; logo?: string }
    const pays = sale.payments.map((p) => `${METHOD[p.method]?.label ?? p.method}: ${brl(Number(p.amount))}`).join(' · ')
    const blob = await receiptPdf({
      company: co, number: sale.number, date: fmtDateTime(sale.created_at), client: { name: clientName ?? 'Consumidor' },
      items: (sale.items ?? []).map((i) => ({ description: i.description, qty: qtyFmt(i.qty), value: brl(Number(i.total)) })),
      total: brl(Number(sale.total)),
      notes: `${Number(sale.discount) > 0 ? `Desconto: ${brl(Number(sale.discount))}. ` : ''}Pagamento: ${pays}${Number(sale.change_amount) > 0 ? `. Troco: ${brl(Number(sale.change_amount))}` : ''}`,
      declaration: 'Recibo de venda.',
    })
    await saveFile(`venda-${sale.number}.pdf`, blob)
    setPdfBusy(false)
  }
  function print() {
    try { window.print() } catch { setNote('A impressão foi bloqueada nesta visualização. Use "Baixar PDF".') }
  }
  return (
    <Modal open title={`Venda nº ${sale.number} concluída`} onClose={onClose}>
      <div className="print-area flex flex-col gap-2 text-sm" data-testid="pos-receipt">
        <div className="text-center font-semibold">{current?.tenant.name}</div>
        <div className="text-center text-xs text-slate-500">Venda nº {sale.number} · {fmtDateTime(sale.created_at)}{clientName ? ` · ${clientName}` : ''}</div>
        <ul className="divide-y divide-dashed divide-slate-200 border-y border-dashed border-slate-300">
          {(sale.items ?? []).map((i) => (
            <li key={i.id} className="flex justify-between gap-2 py-1.5"><span>{qtyFmt(i.qty)} × {i.description}</span><span>{brl(Number(i.total))}</span></li>
          ))}
        </ul>
        {Number(sale.discount) > 0 && <div className="flex justify-between"><span>Desconto</span><span>- {brl(Number(sale.discount))}</span></div>}
        <div className="flex justify-between text-base font-bold"><span>Total</span><span>{brl(Number(sale.total))}</span></div>
        {sale.payments.map((p, i) => <div key={i} className="flex justify-between text-slate-600"><span>{METHOD[p.method]?.label}</span><span>{brl(Number(p.amount))}</span></div>)}
        {Number(sale.change_amount) > 0 && <div className="flex justify-between font-semibold"><span>Troco</span><span>{brl(Number(sale.change_amount))}</span></div>}
      </div>
      {note && <div className="no-print mt-3"><Alert kind="info">{note}</Alert></div>}
      <div className="no-print mt-4 grid grid-cols-3 gap-2">
        <Button variant="secondary" onClick={pdf} disabled={pdfBusy}><FileDown size={16} /> PDF</Button>
        <Button variant="secondary" onClick={print}><Printer size={16} /> Imprimir</Button>
        <Button onClick={onClose} data-testid="pos-next">Nova venda</Button>
      </div>
    </Modal>
  )
}

function CashMoveModal({ session, onClose }: { session: Session; onClose: () => void }) {
  const [kind, setKind] = useState<'withdrawal' | 'supply'>('withdrawal')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  async function save() {
    setErr(''); setOk('')
    const { data, error } = await supabase.rpc('cash_move', { p_session: session.id, p_kind: kind, p_amount: num(amount), p_reason: reason || null })
    if (error) return setErr(error.message)
    setOk(`Registrado. Dinheiro esperado na gaveta: ${brl(Number((data as Summary).expected_cash))}`)
    setAmount(''); setReason('')
  }
  return (
    <Modal open title="Sangria ou suprimento" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => setKind('withdrawal')} className={`flex items-center justify-center gap-2 rounded-lg border p-3 text-sm ${kind === 'withdrawal' ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-200'}`}><ArrowUpCircle size={16} /> Sangria (retirar)</button>
          <button onClick={() => setKind('supply')} className={`flex items-center justify-center gap-2 rounded-lg border p-3 text-sm ${kind === 'supply' ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-200'}`}><ArrowDownCircle size={16} /> Suprimento (colocar)</button>
        </div>
        <Field label="Valor (R$)"><Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="Motivo"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: depósito no banco, troco" /></Field>
        {err && <Alert>{err}</Alert>}
        {ok && <Alert kind="success">{ok}</Alert>}
        <Button onClick={save} disabled={num(amount) <= 0}>Registrar</Button>
      </div>
    </Modal>
  )
}

function CloseCashModal({ session, onClose, onClosed }: { session: Session; onClose: () => void; onClosed: () => void }) {
  const [sum, setSum] = useState<Summary | null>(null)
  const [counted, setCounted] = useState('')
  const [notes, setNotes] = useState('')
  const [err, setErr] = useState('')
  const [done, setDone] = useState<Summary | null>(null)
  useEffect(() => { supabase.rpc('cash_summary', { p_session: session.id }).then(({ data }) => setSum(data as Summary)) }, [session.id])
  async function close() {
    setErr('')
    const { data, error } = await supabase.rpc('close_cash', { p_session: session.id, p_counted: num(counted), p_notes: notes || null })
    if (error) return setErr(error.message)
    setDone(data as Summary)
  }
  const s = (done ?? sum)?.summary
  const expected = (done ?? sum)?.expected_cash ?? 0
  const diff = Math.round((num(counted) - expected) * 100) / 100
  return (
    <Modal open title={done ? 'Caixa fechado' : `Fechar caixa nº ${session.number}`} onClose={done ? onClosed : onClose}>
      {!s ? <Spinner /> : (
        <div className="flex flex-col gap-3 text-sm">
          <div className="grid grid-cols-2 gap-2">
            <Stat label="Vendas" value={String(s.sales_count)} />
            <Stat label="Total vendido" value={brl(Number(s.sales_total))} />
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            {Object.entries(METHOD).map(([k, v]) => Number(s.by_method[k as Method] ?? 0) > 0 && (
              <div key={k} className="flex justify-between py-0.5"><span>{v.label}</span><span>{brl(Number(s.by_method[k as Method]))}</span></div>
            ))}
            <div className="mt-2 border-t border-slate-100 pt-2 text-slate-600">
              <div className="flex justify-between"><span>Troco inicial</span><span>{brl(Number(session.opening_amount))}</span></div>
              <div className="flex justify-between"><span>Troco dado</span><span>- {brl(Number(s.change))}</span></div>
              <div className="flex justify-between"><span>Suprimentos</span><span>+ {brl(Number(s.supplies))}</span></div>
              <div className="flex justify-between"><span>Sangrias</span><span>- {brl(Number(s.withdrawals))}</span></div>
              {Number(s.refunds_cash) > 0 && <div className="flex justify-between"><span>Devoluções em dinheiro</span><span>- {brl(Number(s.refunds_cash))}</span></div>}
            </div>
            <div className="mt-2 flex justify-between border-t border-slate-100 pt-2 font-semibold"><span>Dinheiro esperado na gaveta</span><span data-testid="pos-expected">{brl(expected)}</span></div>
          </div>
          {done ? (
            <>
              <Alert kind={Number(s.session.counted_amount) === Number(s.session.expected_amount) ? 'success' : 'info'}>
                Contado {brl(Number(s.session.counted_amount))} · diferença {brl(Number(s.session.counted_amount) - Number(s.session.expected_amount))}
              </Alert>
              <Button onClick={onClosed}>Concluir</Button>
            </>
          ) : (
            <>
              <Field label="Dinheiro contado na gaveta (R$)"><Input inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} data-testid="pos-counted" /></Field>
              {counted !== '' && <div className={diff === 0 ? 'text-emerald-600' : 'text-amber-600'}>{diff === 0 ? 'Caixa batendo.' : diff > 0 ? `Sobra de ${brl(diff)}` : `Falta de ${brl(-diff)}`}</div>}
              <Field label="Observação"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
              {err && <Alert>{err}</Alert>}
              <Button onClick={close} disabled={counted === ''} data-testid="pos-close">Fechar caixa</Button>
            </>
          )}
        </div>
      )}
    </Modal>
  )
}

const Stat = ({ label, value }: { label: string; value: string }) => (
  <div className="rounded-lg bg-slate-50 p-3"><div className="text-xs text-slate-500">{label}</div><div className="text-lg font-semibold">{value}</div></div>
)

function SalesHistory({ session, onClose }: { session: Session; onClose: () => void }) {
  const { current, can } = useAuth()
  const [sales, setSales] = useState<Sale[] | null>(null)
  const [scope, setScope] = useState<'session' | 'today'>('session')
  const [open, setOpen] = useState<Sale | null>(null)
  const load = useCallback(async () => {
    if (!current) return
    let q = supabase.from('sales').select('id, number, total, subtotal, discount, change_amount, status, payments, created_at, client_id, seller_id, cancel_reason, items:sale_items(id, description, qty, unit_price, total, returned_qty, product_id)')
      .eq('tenant_id', current.tenant.id).order('created_at', { ascending: false }).limit(100)
    q = scope === 'session' ? q.eq('session_id', session.id) : q.gte('created_at', new Date(new Date().setHours(0, 0, 0, 0)).toISOString())
    const { data } = await q
    setSales((data as Sale[]) ?? [])
  }, [current, scope, session.id])
  useEffect(() => { load() }, [load])
  return (
    <Modal open title="Vendas" onClose={onClose}>
      <div className="mb-3 flex gap-2">
        <Button variant={scope === 'session' ? 'primary' : 'secondary'} onClick={() => setScope('session')}>Este caixa</Button>
        {can('owner', 'admin') && <Button variant={scope === 'today' ? 'primary' : 'secondary'} onClick={() => setScope('today')}>Hoje (todos)</Button>}
      </div>
      {!sales ? <Spinner /> : sales.length === 0 ? <Empty title="Nenhuma venda ainda" /> : (
        <ul className="divide-y divide-slate-100">
          {sales.map((s) => (
            <li key={s.id}>
              <button className="flex w-full items-center gap-3 py-2 text-left" onClick={() => setOpen(s)}>
                <span className="min-w-0 flex-1"><span className="font-medium">Venda nº {s.number}</span><span className="block text-xs text-slate-500">{fmtDateTime(s.created_at)} · {s.payments.map((p) => METHOD[p.method]?.label).join(' + ')}</span></span>
                {s.status === 'cancelled' ? <Badge tone="red">Cancelada</Badge> : <span className="font-semibold">{brl(Number(s.total))}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && <SaleDetail sale={open} onClose={(changed) => { setOpen(null); if (changed) load() }} />}
    </Modal>
  )
}

function SaleDetail({ sale, onClose }: { sale: Sale; onClose: (changed?: boolean) => void }) {
  const [mode, setMode] = useState<'view' | 'cancel' | 'return'>('view')
  const [reason, setReason] = useState('')
  const [ret, setRet] = useState<Record<string, string>>({})
  const [refund, setRefund] = useState('dinheiro')
  const [err, setErr] = useState('')
  async function cancel() {
    const { error } = await supabase.rpc('cancel_sale', { p_sale: sale.id, p_reason: reason })
    if (error) return setErr(error.message)
    onClose(true)
  }
  async function doReturn() {
    const items = Object.entries(ret).filter(([, q]) => num(q) > 0).map(([item_id, q]) => ({ item_id, qty: num(q) }))
    if (!items.length) return setErr('Informe a quantidade devolvida.')
    const { error } = await supabase.rpc('return_sale_items', { p_sale: sale.id, p_items: items, p_refund_method: refund })
    if (error) return setErr(error.message)
    onClose(true)
  }
  return (
    <Modal open title={`Venda nº ${sale.number}`} onClose={() => onClose()}>
      <ul className="mb-3 divide-y divide-slate-100 text-sm">
        {(sale.items ?? []).map((i) => (
          <li key={i.id} className="flex items-center justify-between gap-2 py-1.5">
            <span>{qtyFmt(i.qty)} × {i.description}{Number(i.returned_qty) > 0 && <span className="ml-1 text-xs text-amber-600">({qtyFmt(i.returned_qty)} devolvido)</span>}</span>
            {mode === 'return' ? (
              <Input className="w-20 text-right" inputMode="decimal" placeholder="0" value={ret[i.id] ?? ''} onChange={(e) => setRet({ ...ret, [i.id]: e.target.value })} aria-label={`Devolver ${i.description}`} />
            ) : <span>{brl(Number(i.total))}</span>}
          </li>
        ))}
      </ul>
      <div className="mb-3 flex justify-between font-semibold"><span>Total</span><span>{brl(Number(sale.total))}</span></div>
      {sale.status === 'cancelled' && <Alert kind="info">Cancelada{sale.cancel_reason ? `: ${sale.cancel_reason}` : ''}</Alert>}
      {err && <div className="mb-2"><Alert>{err}</Alert></div>}
      {sale.status === 'completed' && mode === 'view' && (
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={() => setMode('return')}><Undo2 size={16} /> Devolução</Button>
          <Button variant="danger" onClick={() => setMode('cancel')}>Cancelar venda</Button>
        </div>
      )}
      {mode === 'cancel' && (
        <div className="flex flex-col gap-2">
          <Field label="Motivo do cancelamento"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <p className="text-xs text-slate-500">Os produtos voltam ao estoque e os lançamentos da venda saem do financeiro.</p>
          <Button variant="danger" disabled={!reason.trim()} onClick={cancel}>Confirmar cancelamento</Button>
        </div>
      )}
      {mode === 'return' && (
        <div className="flex flex-col gap-2">
          <Field label="Como devolver o valor">
            <Select value={refund} onChange={(e) => setRefund(e.target.value)}>
              <option value="dinheiro">Dinheiro do caixa</option><option value="pix">Pix</option><option value="cartao">Estorno no cartão</option><option value="troca">Troca (sem devolver valor)</option>
            </Select>
          </Field>
          <Button onClick={doReturn}>Registrar devolução</Button>
        </div>
      )}
    </Modal>
  )
}
