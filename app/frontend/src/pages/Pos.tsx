import { DiscountInput, discountValue, type DiscountMode } from '../components/DiscountInput'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  ArrowDownCircle, ArrowUpCircle, Banknote, BarChart3, CheckCircle2, Loader2, Settings2, Camera, CreditCard, FileDown, History, Lock, Minus, Package, Plus, Printer, QrCode,
  Receipt, ScanLine, Search, ShoppingCart, Ticket, Trash2, Undo2, UserRound, Wallet, X, CircleHelp, Hash, Percent, Keyboard, Star,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { brl, fmtDateTime, num } from '../lib/format'
import { useClientOptions, usePeople } from '../lib/hooks'
import { beep, useBarcodeScanner } from '../lib/useScanner'
import { receiptPdf } from '../lib/pdf'
import { saveFile } from '../lib/download'
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Spinner } from '../components/ui'
import { BarcodeScanner, cameraAvailable } from '../components/BarcodeScanner'
import { productCode, useProducts, type Product } from './Stock'
import { BILLS, useCashSettings } from '../lib/cash'
import { CARD_BRAND, INFINITETAP_STORE, feeOf, infiniteTapLink, usePosSettings, type Machine, type ReceiptModel } from '../lib/pos'
import { RECEIPT_MODELS, paperOf, printHtml, receiptHtml, type ReceiptData } from '../lib/receipt'
import { PosSettingsModal } from '../components/PosSettingsModal'
import { api } from '../lib/api'
import { StoreCreditsModal, VALIDITY, VoucherCard, type CreditLookup, type StoreCredit } from '../components/StoreCredit'

type Method = 'dinheiro' | 'pix' | 'credito' | 'debito' | 'fiado' | 'vale' | 'outro'
export const METHOD: Record<Method, { label: string; icon: typeof Banknote }> = {
  dinheiro: { label: 'Dinheiro', icon: Banknote },
  pix: { label: 'Pix', icon: QrCode },
  credito: { label: 'Crédito', icon: CreditCard },
  debito: { label: 'Débito', icon: CreditCard },
  fiado: { label: 'A prazo', icon: UserRound },
  vale: { label: 'Vale-compra', icon: Ticket },
  outro: { label: 'Outro', icon: Wallet },
}

interface Session { id: string; number: number; status: 'open' | 'closed'; opened_at: string; opening_amount: number }
interface CartItem { key: string; product_id: string | null; description: string; qty: number; unit_price: number; discount: number; stock?: number; code?: string }
interface Pay { method: Method; amount: string; code?: string; info?: CreditLookup | null; machine?: string; installments?: number; auth?: string; card?: CardPay | null; tap?: { nsu: string; aut?: string; brand?: string } | null }
const paidRow = (p: Pay) => p.card?.status === 'processed' || !!p.tap
interface CardPay { id: string; status: string; amount: number; method: string; installments: number; card_brand: string | null; card_last4: string | null; authorization_code: string | null; error: string | null }
interface Summary {
  summary: { sales_count: number; sales_total: number; by_method: Partial<Record<Method, number>>; change: number; supplies: number; withdrawals: number; refunds_cash: number; session: Session & { counted_amount?: number; expected_amount?: number } }
  expected_cash: number
}
interface Sale {
  id: string; number: number; total: number; subtotal: number; discount: number; change_amount: number; status: 'completed' | 'cancelled'
  payments: { method: Method; amount: number; code?: string; nsu?: string; machine_name?: string; installments?: number; auth?: string; card_brand?: string; card_last4?: string; fee?: number }[]; created_at: string; client_id: string | null; seller_id: string | null; cancel_reason: string | null
  items?: { id: string; description: string; qty: number; unit_price: number; total: number; returned_qty: number; product_id: string | null }[]
}


const isCardish = (m: string) => m === 'credito' || m === 'debito' || m === 'pix'

/** Linha de pagamento no cupom: forma + maquininha, parcelas, cartão e autorização. */
function payLine(p: Sale['payments'][number]) {
  const detail = [p.machine_name, p.installments && p.installments > 1 ? `${p.installments}x` : '', p.card_brand ? `${CARD_BRAND[p.card_brand] ?? p.card_brand}${p.card_last4 ? ` final ${p.card_last4}` : ''}` : '', p.auth ? `aut. ${p.auth}` : '', p.code ? `vale ${p.code}` : '']
    .filter(Boolean).join(' · ')
  return { label: METHOD[p.method]?.label ?? p.method, amount: Number(p.amount), detail: detail || undefined }
}

/** Monta e imprime o cupom da venda (busca os dados da empresa na hora). */
export async function printSaleReceipt(sale: Sale, tenantId: string, cfg: ReturnType<typeof usePosSettings>['receipt'], clientName?: string | null, sellerName?: string | null, model: ReceiptModel = cfg.model || 'classico') {
  const [{ data: c }, cl] = await Promise.all([
    supabase.from('tenants').select('name, document, phone, address, logo').eq('id', tenantId).maybeSingle(),
    sale.client_id ? supabase.from('clients').select('document, phone, address').eq('tenant_id', tenantId).eq('id', sale.client_id).maybeSingle() : Promise.resolve({ data: null }),
  ])
  const data: ReceiptData = {
    company: (c ?? { name: '' }) as ReceiptData['company'], number: sale.number, created_at: sale.created_at, status: sale.status,
    items: (sale.items ?? []).map((i) => ({ description: i.description, qty: Number(i.qty), unit_price: Number(i.unit_price), total: Number(i.total), returned_qty: Number(i.returned_qty) })),
    subtotal: Number(sale.subtotal ?? sale.total), discount: Number(sale.discount ?? 0), total: Number(sale.total), change: Number(sale.change_amount ?? 0),
    payments: sale.payments.map(payLine), client: clientName, seller: sellerName,
    clientInfo: (cl.data as ReceiptData['clientInfo']) ?? null,
  }
  return printHtml(receiptHtml(data, cfg, model), paperOf(cfg, model))
}

/** Cobrança na maquininha Mercado Pago Point: envia o valor e espera a aprovação. */
function PointChargeModal({ sessionId, machine, method, amount, installments, onPaid, onClose }: {
  sessionId: string; machine: Machine; method: Method; amount: number; installments: number; onPaid: (c: CardPay) => void; onClose: () => void
}) {
  const { current } = useAuth()
  const [pay, setPay] = useState<CardPay | null>(null)
  const [err, setErr] = useState('')
  const [tries, setTries] = useState(0)
  const done = useRef(false)
  const mpMethod = method === 'debito' ? 'debit_card' : method === 'pix' ? 'qr' : 'credit_card'

  useEffect(() => {
    if (!current) return
    let alive = true, timer: ReturnType<typeof setTimeout> | undefined
    setErr(''); setPay(null); done.current = false
    const base = `/api/tenants/${current.tenant.id}/pos/card-payments`
    const poll = async (id: string) => {
      try {
        const r = await api<CardPay>(`${base}/${id}`)
        if (!alive) return
        setPay(r)
        if (r.status === 'processed') { done.current = true; onPaid(r); return }
        if (['failed', 'canceled', 'expired', 'error', 'action_required', 'refunded'].includes(r.status)) return
      } catch { /* rede instável: tenta de novo */ }
      if (alive) timer = setTimeout(() => poll(id), 2500)
    }
    api<CardPay>(base, { method: 'POST', body: JSON.stringify({ session_id: sessionId, machine_id: machine.id, amount, method: mpMethod, installments }) })
      .then((r) => { if (!alive) return; setPay(r); timer = setTimeout(() => poll(r.id), 2000) })
      .catch((e) => alive && setErr((e as Error).message))
    return () => { alive = false; if (timer) clearTimeout(timer) }
  }, [current, sessionId, machine.id, amount, mpMethod, installments, tries]) // eslint-disable-line react-hooks/exhaustive-deps

  async function cancel() {
    if (pay && current && !done.current && ['pending', 'created', 'at_terminal'].includes(pay.status)) {
      try { setPay(await api<CardPay>(`/api/tenants/${current.tenant.id}/pos/card-payments/${pay.id}/cancel`, { method: 'POST' })) } catch (e) { setErr((e as Error).message); return }
    }
    onClose()
  }

  const st = pay?.status
  const waiting = !err && (!st || ['pending', 'created', 'at_terminal'].includes(st))
  const FAIL: Record<string, string> = { failed: 'Pagamento recusado', canceled: 'Cobrança cancelada', expired: 'A cobrança expirou na maquininha', error: 'Não foi possível enviar', action_required: 'Confira o resultado na maquininha', refunded: 'Pagamento estornado' }
  return (
    <Modal open title={`${machine.name}`} onClose={cancel}>
      <div className="flex flex-col items-center gap-3 py-2 text-center" data-testid="point-modal">
        <p className="text-3xl font-bold">{brl(amount)}</p>
        <p className="text-sm text-slate-500">{METHOD[method].label}{method === 'credito' && installments > 1 ? ` em ${installments}x` : ''}</p>
        {waiting && (
          <>
            <Loader2 size={36} className="animate-spin text-brand-600" />
            <p className="font-medium" data-testid="point-status">{st === 'at_terminal' ? 'Na maquininha: peça para o cliente aproximar, inserir ou passar o cartão' : 'Enviando para a maquininha…'}</p>
          </>
        )}
        {st === 'processed' && <p className="flex items-center gap-2 font-semibold text-emerald-700"><CheckCircle2 size={20} /> Aprovado</p>}
        {!waiting && st && st !== 'processed' && <Alert>{FAIL[st] ?? st}{pay?.error ? ` (${pay.error})` : ''}</Alert>}
        {err && <Alert>{err}</Alert>}
        <div className="flex gap-2">
          {!waiting && st !== 'processed' && <Button onClick={() => setTries((t) => t + 1)} data-testid="point-retry">Tentar de novo</Button>}
          <Button variant="secondary" onClick={cancel} data-testid="point-cancel">{waiting ? 'Cancelar cobrança' : 'Fechar'}</Button>
        </div>
        <p className="text-xs text-slate-400">A venda só pode ser finalizada com o pagamento aprovado.</p>
      </div>
    </Modal>
  )
}

const lineTotal = (i: CartItem) => Math.max(0, Math.round((i.qty * i.unit_price - i.discount) * 100) / 100)
const qtyFmt = (n: number) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 })
const rid = () => Math.random().toString(36).slice(2)

export default function Pos() {
  const { current, profile, access } = useAuth()
  const canEdit = access('sales') === 'edit'
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const cashCfg = useCashSettings()
  const [opening, setOpening] = useState('')
  useEffect(() => { if (cashCfg.default_opening > 0) setOpening((o) => o || cashCfg.default_opening.toFixed(2).replace('.', ',')) }, [cashCfg.default_opening])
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
    const { data, error } = await supabase.rpc('open_cash', { p_tenant: current.tenant.id, p_amount: opening === '' ? null : num(opening) })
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
              <Field label="Troco inicial (R$)"><Input money inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} placeholder="0,00" data-testid="pos-opening" /></Field>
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
  const { current, perm, profile, can } = useAuth()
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
  const [modal, setModal] = useState<'move' | 'close' | 'history' | 'credits' | null>(null)
  const [clientCredits, setClientCredits] = useState<StoreCredit[]>([])
  const pos = usePosSettings()
  const [point, setPoint] = useState<number | null>(null)
  const [posCfg, setPosCfg] = useState(false)
  const [lookupErr, setLookupErr] = useState<Record<number, string>>({})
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

  // produto com variações não é vendido direto: o caixa escolhe a variação (P, M, G…)
  const parentIds = useMemo(() => new Set((products ?? []).filter((p) => p.parent_id && p.active).map((p) => p.parent_id as string)), [products])
  // caixa fechada: variações com "na caixa" > 0; o código do principal vende a caixa toda
  const boxOf = useMemo(() => {
    const m = new Map<string, Product[]>()
    for (const p of products ?? []) if (p.parent_id && p.active && Number(p.pack_qty) > 0) m.set(p.parent_id, [...(m.get(p.parent_id) ?? []), p])
    for (const v of m.values()) v.sort((a, b) => a.number - b.number)
    return m
  }, [products])
  function addBox(parent: Product, boxes = 1) {
    const kidsIn = boxOf.get(parent.id) ?? []
    if (!kidsIn.length) return false
    const lines = kidsIn.map((k) => ({ p: k, qty: Number(k.pack_qty) * boxes, gross: Math.round(Number(k.pack_qty) * boxes * Number(k.price) * 100) / 100 }))
    const sum = lines.reduce((t, l) => t + l.gross, 0)
    const boxPrice = Number(parent.price) > 0 ? Math.round(Number(parent.price) * boxes * 100) / 100 : sum
    // preço da caixa menor que a soma das peças: a diferença vira desconto dividido entre as peças
    let off = Math.max(0, Math.round((sum - boxPrice) * 100) / 100)
    const discs = lines.map((l, i) => {
      if (i === lines.length - 1) return off
      const d = sum > 0 ? Math.round(((sum - boxPrice > 0 ? sum - boxPrice : 0) * l.gross / sum) * 100) / 100 : 0
      off = Math.round((off - d) * 100) / 100
      return d
    })
    setCart((c) => {
      let next = [...c]
      lines.forEach((l, i) => {
        const ex = next.find((x) => x.product_id === l.p.id)
        if (ex) next = next.map((x) => (x === ex ? { ...x, qty: x.qty + l.qty, discount: Math.round((x.discount + discs[i]) * 100) / 100 } : x))
        else next.push({ key: rid(), product_id: l.p.id, description: l.p.name, qty: l.qty, unit_price: Number(l.p.price), discount: discs[i], stock: Number(l.p.stock_qty), code: l.p.barcode ?? productCode(l.p.number) })
      })
      return next
    })
    const pieces = lines.reduce((t, l) => t + l.qty, 0)
    setMsg({ kind: 'success', text: `${boxes > 1 ? `${boxes} caixas` : 'Caixa'} de ${parent.name}: ${pieces} peças (${lines.map((l) => `${qtyFmt(l.qty)} ${l.p.variant_label}${l.p.variant_size ? ` ${l.p.variant_size}` : ''}`).join(', ')}) · ${brl(Math.min(sum, boxPrice))}` })
    return true
  }

  const favs = useMemo(() => (products ?? []).filter((p) => p.active && p.favorite && (!parentIds.has(p.id) || boxOf.has(p.id))).slice(0, 12), [products, parentIds, boxOf])
  /** todos os produtos com esse código (códigos curtos de etiqueta antiga podem se repetir) */
  const findAllByCode = useCallback((code: string) => {
    const c = code.trim()
    if (!c || !products) return []
    const n = /^\d{1,7}$/.test(c) ? c.replace(/^0+/, '') || '0' : null
    const same = (v: string | null | undefined) => !!v && (v === c || (n !== null && /^\d{1,7}$/.test(v) && (v.replace(/^0+/, '') || '0') === n))
    return products.filter((p) => p.active && !parentIds.has(p.id) && (same(p.barcode) || same(p.sku)))
  }, [products, parentIds])
  const [pick, setPick] = useState<{ code: string; list: Product[] } | null>(null)
  const findByCode = useCallback((code: string) => {
    const c = code.trim()
    const exact = products?.find((p) => p.active && (p.barcode === c || p.sku === c || productCode(p.number) === c.toUpperCase()))
    if (exact || !/^\d{1,7}$/.test(c)) return exact
    // código curto de etiqueta antiga: 41 e 041 são o mesmo produto
    const n = c.replace(/^0+/, '') || '0'
    return products?.find((p) => p.active && ((p.barcode && /^\d{1,7}$/.test(p.barcode) && (p.barcode.replace(/^0+/, '') || '0') === n) || (p.sku && /^\d{1,7}$/.test(p.sku) && (p.sku.replace(/^0+/, '') || '0') === n)))
  }, [products])

  const onScan = useCallback((code: string) => {
    const many = findAllByCode(code)
    if (many.length > 1) { beep(true); setPick({ code: code.trim(), list: many }); setSearch(code.trim()); setMsg({ kind: 'info', text: `O código ${code.trim()} é de ${many.length} produtos: escolha qual na lista.` }); return }
    const p = findByCode(code)
    if (p && boxOf.has(p.id)) { addBox(p); beep(true) }
    else if (p && parentIds.has(p.id)) { beep(true); setSearch(p.name); setMsg({ kind: 'info', text: `${p.name} tem variações: escolha qual na lista.` }) }
    else if (p) { add(p); beep(true); setMsg(null) } else { beep(false); setMsg({ kind: 'error', text: `Código ${code} não encontrado no estoque.` }) }
  }, [findByCode, findAllByCode, parentIds, boxOf]) // eslint-disable-line react-hooks/exhaustive-deps
  useBarcodeScanner(onScan, !camera && !receipt && !modal)

  // "3*7891234567890" (ou 3x) vende 3 unidades do código; funciona com busca por nome também
  const multi = search.match(/^\s*(\d+(?:[.,]\d+)?)\s*[*xX]\s*(.+)$/)
  const searchTerm = multi ? multi[2] : search
  const searchQty = multi ? num(multi[1]) : 1
  const matches = useMemo(() => {
    const q = searchTerm.trim().toLowerCase()
    if (pick && pick.code.toLowerCase() === q) return pick.list
    if (!q || !products) return []
    return products.filter((p) => p.active && (!parentIds.has(p.id) || boxOf.has(p.id)) && (p.name.toLowerCase().includes(q) || p.barcode?.includes(q) || p.sku?.toLowerCase().includes(q) || productCode(p.number).toLowerCase() === q || (p.brand ?? '').toLowerCase().includes(q))).slice(0, 8)
  }, [searchTerm, products, parentIds, boxOf, pick])

  function onSearchEnter() {
    const many = findAllByCode(searchTerm)
    if (many.length > 1) { setPick({ code: searchTerm.trim(), list: many }); setMsg({ kind: 'info', text: `O código ${searchTerm.trim()} é de ${many.length} produtos: escolha qual na lista.` }); return }
    const exact = findByCode(searchTerm)
    const q = searchQty > 0 ? searchQty : 1
    if (exact && boxOf.has(exact.id)) { addBox(exact, Math.max(1, Math.floor(q))); beep(true); setSearch(''); return }
    if (exact && parentIds.has(exact.id)) { setSearch(exact.name); setMsg({ kind: 'info', text: `${exact.name} tem variações: escolha qual na lista.` }); return }
    if (exact) { add(exact, q); beep(true); setSearch(''); return }
    if (matches.length === 1) { add(matches[0], q); setSearch('') }
  }
  /** + / − no campo de busca vazio mudam a quantidade do último item */
  function bumpLast(d: number) {
    setCart((c) => (c.length ? c.map((x, j) => (j === c.length - 1 ? { ...x, qty: Math.max(1, x.qty + d) } : x)) : c))
  }

  // o valor recebido acompanha o total quando há uma forma só
  // (inclusive quando muda o desconto), até a pessoa digitar o valor recebido à mão
  const payTouched = useRef(false)
  useEffect(() => {
    setPays((ps) => (ps.length === 1 && ps[0].method !== 'vale' && (!payTouched.current || ps[0].amount === '' || ps[0].method !== 'dinheiro') ? [{ ...ps[0], amount: total ? total.toFixed(2).replace('.', ',') : '' }] : ps))
  }, [total])

  // vales disponíveis do cliente escolhido
  useEffect(() => {
    if (!current || !clientId) { setClientCredits([]); return }
    supabase.from('store_credits').select('*').eq('tenant_id', current.tenant.id).eq('client_id', clientId).eq('status', 'active').order('created_at')
      .then(({ data }) => setClientCredits(((data as StoreCredit[]) ?? []).filter((c) => !c.expires_at || c.expires_at >= new Date().toISOString().slice(0, 10))))
  }, [current, clientId])

  const money = (v: number) => (v ? v.toFixed(2).replace('.', ',') : '')
  const defaultMachine = (m: Method) => (m === 'pix' ? undefined : pos.machines[0]?.id)
  const location = useLocation()
  const navigate = useNavigate()

  /** InfiniteTap: guarda a venda em andamento e abre o app da InfinitePay com o valor. */
  function startTap(idx: number) {
    const p = pays[idx]
    const mach = pos.machines.find((m) => m.id === p.machine)
    if (!mach) return
    const orderId = `zh${Date.now().toString(36)}${rid().slice(0, 6)}`
    try {
      localStorage.setItem(INFINITETAP_STORE, JSON.stringify({ orderId, idx, session: session.id, cart, pays, clientId, discount, discMode, due, ts: Date.now() }))
    } catch { return setMsg({ kind: 'error', text: 'O navegador não deixou guardar a venda. Saia do modo anônimo e tente de novo.' }) }
    const link = infiniteTapLink({
      amountCents: Math.round(num(p.amount) * 100), method: p.method === 'debito' ? 'debit' : 'credit', installments: p.installments || 1, orderId,
      resultUrl: `${window.location.origin}/vendas/caixa?infinitetap=1`, handle: mach.handle,
    })
    ;(window as unknown as { __lastDeeplink?: string }).__lastDeeplink = link
    setMsg({ kind: 'info', text: 'Abrindo o app da InfinitePay… Depois do pagamento você volta para esta venda.' })
    window.location.href = link
  }

  // volta do app da InfinitePay: recupera a venda e marca o pagamento
  useEffect(() => {
    const q = new URLSearchParams(location.search)
    if (!q.get('infinitetap')) return
    let saved: { orderId: string; idx: number; session: string; cart: CartItem[]; pays: Pay[]; clientId: string; discount: string; discMode: DiscountMode; due: string; ts: number } | null = null
    try { saved = JSON.parse(localStorage.getItem(INFINITETAP_STORE) || 'null') } catch { saved = null }
    navigate('/vendas/caixa', { replace: true })
    if (!saved || saved.session !== session.id || saved.orderId !== q.get('order_id') || Date.now() - saved.ts > 2 * 3600_000) {
      setMsg({ kind: 'error', text: 'Não encontramos a venda deste pagamento no InfinitePay. Confira no app da InfinitePay se ele foi aprovado e registre a venda com "Sem maquininha".' })
      return
    }
    try { localStorage.removeItem(INFINITETAP_STORE) } catch { /* ignora */ }
    const nsu = q.get('nsu'), ok = !!nsu && !q.get('warning')
    payTouched.current = true
    setCart(saved.cart); setClientId(saved.clientId); setDiscount(saved.discount); setDiscMode(saved.discMode); setDue(saved.due)
    setPays(saved.pays.map((x, j) => (j === saved!.idx && ok ? { ...x, tap: { nsu: nsu!, aut: q.get('aut') || undefined, brand: (q.get('card_brand') || '').toLowerCase() || undefined } } : x)))
    setMsg(ok ? { kind: 'success', text: 'Pagamento aprovado no InfiniteTap. Confira e finalize a venda.' } : { kind: 'error', text: `O pagamento no InfiniteTap não foi concluído${q.get('warning') ? ` (${q.get('warning')})` : ''}. Tente de novo ou escolha outra forma.` })
  }, [location.search]) // eslint-disable-line react-hooks/exhaustive-deps
  /** valor que o vale cobre: o saldo dele, até o que falta pagar sem contar a própria linha */
  const coverFor = (idx: number, balance: number, list = pays) => {
    const others = list.reduce((s, p, j) => s + (j === idx ? 0 : num(p.amount)), 0)
    return Math.max(0, Math.min(balance, Math.round((total - others) * 100) / 100))
  }

  async function lookupVale(idx: number, rawCode?: string) {
    if (!current) return
    const code = (rawCode ?? pays[idx]?.code ?? '').trim().toUpperCase()
    if (!code) return
    if (pays.some((p, j) => j !== idx && p.method === 'vale' && p.code?.toUpperCase() === code)) return setLookupErr((e) => ({ ...e, [idx]: 'Este vale já está no pagamento.' }))
    const { data, error } = await supabase.rpc('store_credit_lookup', { p_tenant: current.tenant.id, p_code: code })
    const info = data as CreditLookup | null
    let problem = ''
    if (error || !info) problem = 'Vale não encontrado.'
    else if (info.status === 'cancelled') problem = 'Este vale foi cancelado.'
    else if (info.status === 'used' || Number(info.balance) <= 0) problem = 'Este vale já foi usado por completo.'
    else if (info.expired) problem = 'Este vale está vencido.'
    setLookupErr((e) => ({ ...e, [idx]: problem }))
    payTouched.current = true
    setPays((ps) => ps.map((x, j) => (j === idx ? { ...x, code, info: problem ? null : info, amount: problem || !info ? '' : money(coverFor(idx, Number(info.balance), ps)) } : x)))
  }

  function applyCredit(c: StoreCredit) {
    if (pays.some((p) => p.method === 'vale' && p.code === c.code)) return
    const info: CreditLookup = { id: c.id, code: c.code, balance: Number(c.balance), amount: Number(c.amount), status: c.status, expires_at: c.expires_at, expired: false, holder: c.holder_name, client_id: c.client_id }
    payTouched.current = true
    setPays((ps) => {
      // venda ainda com a forma padrão: o vale entra primeiro e o resto fica em dinheiro
      const base = ps.length === 1 && ps[0].method !== 'vale' ? [] : ps.filter((p) => !(p.method !== 'vale' && num(p.amount) === 0))
      const row: Pay = { method: 'vale', code: c.code, info, amount: '' }
      const next = [...base, row]
      next[next.length - 1] = { ...row, amount: money(coverFor(next.length - 1, Number(c.balance), next)) }
      const covered = next.reduce((s, p) => s + num(p.amount), 0)
      const rest = Math.round((total - covered) * 100) / 100
      if (rest > 0) next.push({ method: ps[0]?.method !== 'vale' ? ps[0]?.method ?? 'dinheiro' : 'dinheiro', amount: money(rest) })
      return next
    })
  }

  function reset() {
    setLookupErr({})
    setCart([]); setDiscount(''); setClientId(''); setPays([{ method: 'dinheiro', amount: '' }]); setDue(''); setSearch(''); payTouched.current = false
    searchRef.current?.focus()
  }

  async function finish() {
    if (!current) return
    if (!cart.length) return setMsg({ kind: 'error', text: 'Adicione produtos à venda.' })
    if (missing > 0) return setMsg({ kind: 'error', text: `Faltam ${brl(missing)} no pagamento.` })
    if (change > cashPaid + 0.001) return setMsg({ kind: 'error', text: 'Troco só pode sair de pagamento em dinheiro.' })
    if (hasFiado && !clientId) return setMsg({ kind: 'error', text: 'Venda a prazo precisa de um cliente.' })
    for (const p of pays) {
      const mach = pos.machines.find((m) => m.id === p.machine)
      if (isCardish(p.method) && (mach?.kind === 'mp_point' || (mach?.kind === 'infinitetap' && p.method !== 'pix')) && !paidRow(p) && num(p.amount) > 0)
        return setMsg({ kind: 'error', text: `Cobre ${brl(num(p.amount))} na maquininha ${mach.name} antes de finalizar (ou escolha "Sem maquininha" se já passou o cartão nela).` })
    }
    for (const p of pays) {
      if (p.method !== 'vale' || num(p.amount) <= 0) continue
      if (!p.info || !p.code) return setMsg({ kind: 'error', text: 'Busque o código do vale-compra antes de finalizar.' })
      if (num(p.amount) > Number(p.info.balance) + 0.001) return setMsg({ kind: 'error', text: `O vale ${p.code} tem só ${brl(Number(p.info.balance))} de saldo.` })
    }
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('create_sale', {
      p_tenant: current.tenant.id, p_session: session.id, p_client: clientId || null,
      p_items: cart.map((i) => ({ product_id: i.product_id, description: i.description, qty: i.qty, unit_price: i.unit_price, discount: Math.min(i.discount, Math.round(i.qty * i.unit_price * 100) / 100) })),
      p_payments: pays.filter((p) => num(p.amount) > 0).map((p) => (p.method === 'vale' ? { method: p.method, amount: num(p.amount), code: p.code }
        : p.card?.status === 'processed' ? { method: p.method, amount: num(p.amount), card_payment_id: p.card.id }
        : p.tap ? { method: p.method, amount: num(p.amount), machine: p.machine, installments: p.method === 'credito' ? p.installments || 1 : null, auth: p.tap.aut || null, nsu: p.tap.nsu, card_brand: p.tap.brand || null }
        : { method: p.method, amount: num(p.amount), machine: isCardish(p.method) ? p.machine || null : null, installments: p.method === 'credito' ? p.installments || 1 : null, auth: isCardish(p.method) ? p.auth || null : null })),
      p_discount: discountBrl, p_notes: null, p_due: hasFiado && due ? due : null,
    })
    setBusy(false)
    if (error) return setMsg({ kind: 'error', text: error.message })
    if (!data) {
      // sem internet: a venda ficou na fila deste aparelho e será registrada quando a conexão voltar
      reset()
      setMsg({ kind: 'success', text: 'Sem internet: venda guardada neste aparelho. Ela será registrada (estoque e financeiro) assim que a conexão voltar.' })
      return
    }
    const sale = data as Sale
    const full = { ...sale, items: cart.map((i) => ({ id: i.key, description: i.description, qty: i.qty, unit_price: i.unit_price, total: lineTotal(i), returned_qty: 0, product_id: i.product_id })) }
    setReceipt(full)
    if (pos.receipt.auto_print && current) printSaleReceipt(full, current.tenant.id, pos.receipt, clients.find((c) => c.id === full.client_id)?.name, profile?.full_name)
    reset()
    reloadProducts()
  }

  const clientName = clients.find((c) => c.id === clientId)?.name

  // atalhos da central (Frente de caixa → Vendas e devoluções, Vales, Maquininhas)
  useEffect(() => {
    const a = new URLSearchParams(location.search).get('abrir')
    if (!a) return
    if (a === 'vendas') setModal('history')
    else if (a === 'vales') setModal('credits')
    else if (a === 'config' && can('owner', 'admin')) setPosCfg(true)
    navigate('/vendas/caixa', { replace: true })
  }, [location.search]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- atalhos de teclado ----------
  const [help, setHelp] = useState(false)
  const escAt = useRef(0)
  const keys = useRef({ finish, reset })
  keys.current = { finish, reset }
  const state = useRef({ receipt, blocked: false, help, cart, search, total })
  state.current = { receipt, blocked: !!modal || posCfg || point != null || camera || avulso, help, cart, search, total }
  useEffect(() => {
    const focus = (sel: string) => { const el = document.querySelector<HTMLElement>(sel); if (el) { el.focus(); if (el instanceof HTMLInputElement) el.select() } }
    const onKey = (e: KeyboardEvent) => {
      const st = state.current, k = e.key
      if (st.help) { if (k === 'F1') { e.preventDefault(); setHelp(false) } return }
      if (st.receipt) {
        if (k === 'F2' || k === 'F10' || k === 'Escape') { e.preventDefault(); e.stopPropagation(); setReceipt(null); setTimeout(() => searchRef.current?.focus(), 0) }
        return
      }
      if (st.blocked) return
      const fk: Record<string, () => void> = {
        F1: () => setHelp(true),
        F2: () => { searchRef.current?.focus(); searchRef.current?.select() },
        F3: () => focus('[data-testid=pos-cart] li:last-child input[aria-label=Quantidade]'),
        F4: () => focus('[data-testid=pos-client]'),
        F5: () => focus('[data-testid=pos-discount]'),
        F6: () => focus('[data-testid=pos-method-0]'),
        F7: () => setAvulso(true),
        F8: () => setModal('history'),
        F9: () => setModal('move'),
        F10: () => keys.current.finish(),
      }
      if (fk[k] && !e.altKey && !e.metaKey) { e.preventDefault(); fk[k](); return }
      if (k === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); keys.current.finish(); return }
      // Alt+1…6: forma de pagamento única com o total
      const digit = /^Digit([1-6])$/.exec(e.code)
      if (digit && e.altKey && !e.ctrlKey) {
        e.preventDefault()
        const m = (['dinheiro', 'pix', 'credito', 'debito', 'fiado', 'outro'] as Method[])[Number(digit[1]) - 1]
        payTouched.current = false
        setPays([{ method: m, amount: st.total ? st.total.toFixed(2).replace('.', ',') : '', machine: isCardish(m) ? defaultMachine(m) : undefined, installments: 1 }])
        setTimeout(() => focus('[data-testid=pos-amount-0]'), 0)
        return
      }
      if (k === 'Escape') {
        if (st.search) { setSearch(''); searchRef.current?.focus(); return }
        if (!st.cart.length) return
        if (Date.now() - escAt.current < 3000) { escAt.current = 0; keys.current.reset(); setMsg({ kind: 'info', text: 'Venda cancelada.' }) }
        else { escAt.current = Date.now(); setMsg({ kind: 'info', text: 'Aperte Esc de novo para cancelar esta venda.' }) }
      }
    }
    // fase de captura: a frente de caixa responde antes dos atalhos gerais do sistema (F2 = nova OS etc.)
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <PageHeader
        title={`Caixa nº ${session.number}`}
        subtitle={`Aberto em ${fmtDateTime(session.opened_at)} · troco inicial ${brl(Number(session.opening_amount))}`}
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setModal('history')} data-testid="pos-history"><History size={16} /> Vendas e devoluções</Button>
            <Button variant="secondary" onClick={() => setModal('credits')} data-testid="pos-credits"><Ticket size={16} /> Vales</Button>
            {can('owner', 'admin') && <Button variant="secondary" onClick={() => setPosCfg(true)} data-testid="pos-settings-open"><Settings2 size={16} /> Maquininhas e cupom</Button>}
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
                onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); onSearchEnter() }
                  else if (!search && (e.key === '+' || e.key === '-')) { e.preventDefault(); bumpLast(e.key === '+' ? 1 : -1) }
                  else if (!search && e.key === 'Delete' && cart.length) { e.preventDefault(); setCart((c) => c.slice(0, -1)) }
                }} data-testid="pos-search" />
              {matches.length > 0 && (
                <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
                  {matches.map((p) => (
                    <button key={p.id} type="button" onClick={() => { if (boxOf.has(p.id)) addBox(p, Math.max(1, Math.floor(searchQty))); else add(p, searchQty > 0 ? searchQty : 1); setSearch(''); searchRef.current?.focus() }} data-testid={boxOf.has(p.id) ? 'pos-box-option' : undefined}
                      className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-slate-50">
                      {p.image ? <img src={p.image} alt="" className="h-8 w-8 rounded object-cover" /> : <span className="h-8 w-8 rounded bg-slate-100" />}
                      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{p.name}</span><span className="text-xs text-slate-500">{p.barcode ?? productCode(p.number)}{p.brand ? ` · ${p.brand}` : ''} · {boxOf.has(p.id) ? <b className="text-amber-700">caixa fechada · {qtyFmt((boxOf.get(p.id) ?? []).reduce((t, k) => t + Number(k.pack_qty), 0))} peças</b> : <>estoque {qtyFmt(p.stock_qty)}</>}</span></span>
                      <span className="font-semibold">{brl(Number(p.price))}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            {cameraAvailable() && <Button variant="secondary" onClick={() => setCamera(true)} aria-label="Ler com a câmera"><Camera size={18} /></Button>}
            <Button variant="secondary" onClick={() => setAvulso(true)} aria-label="Item avulso"><Plus size={18} /></Button>
          </div>
          {favs.length > 0 && (
            <div className="mt-3" data-testid="pos-favorites">
              <p className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-amber-600"><Star size={12} className="fill-amber-400" /> Favoritos</p>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-6">
                {favs.map((p) => (
                  <button key={p.id} type="button" onClick={() => { if (boxOf.has(p.id)) addBox(p); else { add(p); beep(true) } searchRef.current?.focus() }} data-testid="pos-fav"
                    className="flex flex-col items-center gap-1 rounded-xl border border-amber-200 bg-amber-50/60 p-2 text-center transition hover:-translate-y-0.5 hover:bg-amber-50 hover:shadow">
                    {p.image ? <img src={p.image} alt="" className="h-10 w-10 rounded-lg object-cover" /> : <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-white text-amber-500"><Package size={18} /></span>}
                    <span className="line-clamp-2 text-[11px] font-medium leading-tight text-slate-700">{p.name}</span>
                    <span className="text-xs font-bold text-slate-900">{brl(Number(p.price))}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <p className="mt-2 flex items-center gap-1 text-xs text-slate-500"><ScanLine size={14} /> Leitor USB/Bluetooth funciona direto nesta tela. Enter adiciona; <b className="font-mono">3*</b> antes do código vende 3.</p>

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
                  <div className="w-24 text-right font-semibold">{brl(lineTotal(i))}{i.discount > 0 && <span className="block text-[11px] font-normal text-emerald-700">− {brl(i.discount)}</span>}</div>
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
            <Select value={clientId} onChange={(e) => setClientId(e.target.value)} data-testid="pos-client">
              <option value="">Consumidor</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          {clientCredits.length > 0 && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5" data-testid="pos-client-credits">
              <p className="mb-1.5 flex items-center gap-1 text-xs font-medium text-emerald-800"><Ticket size={14} /> Este cliente tem vale-compra</p>
              <div className="flex flex-wrap gap-1.5">
                {clientCredits.map((c) => {
                  const used = pays.some((p) => p.method === 'vale' && p.code === c.code)
                  return (
                    <button key={c.id} type="button" disabled={used || total <= 0} onClick={() => applyCredit(c)} data-testid="pos-apply-credit"
                      className="rounded-full border border-emerald-300 bg-white px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50">
                      {used ? '✓ ' : '+ '}<span className="font-mono">{c.code}</span> · {brl(Number(c.balance))}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">Pagamento</span>
            {pays.map((p, idx) => (
              <div key={idx} className="flex flex-col gap-1.5">
              <div className="flex gap-2">
                <Select value={p.method} disabled={paidRow(p)} onChange={(e) => { const m = e.target.value as Method; if (m === 'vale') payTouched.current = true; setLookupErr((er) => ({ ...er, [idx]: '' })); setPays((ps) => ps.map((x, j) => (j === idx ? (m === 'vale' ? { method: m, amount: '', code: '', info: null } : { method: m, amount: x.method === 'vale' ? money(coverFor(idx, Infinity, ps)) : x.amount, machine: isCardish(m) ? defaultMachine(m) : undefined, installments: 1 }) : x))) }} aria-label="Forma de pagamento" data-testid={`pos-method-${idx}`}>
                  {Object.entries(METHOD).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </Select>
                <Input money className="w-28 text-right" inputMode="decimal" value={p.amount} disabled={paidRow(p)} onChange={(e) => { payTouched.current = true; setPays((ps) => ps.map((x, j) => (j === idx ? { ...x, amount: e.target.value } : x))) }} aria-label="Valor" data-testid={`pos-amount-${idx}`} />
                {pays.length > 1 && !paidRow(p) && <button className="text-slate-400 hover:text-red-600" aria-label="Remover forma" onClick={() => { setLookupErr({}); setPays((ps) => ps.filter((_, j) => j !== idx)) }}><X size={16} /></button>}
              </div>
              {isCardish(p.method) && pos.machines.length > 0 && (() => {
                const mach = pos.machines.find((m) => m.id === p.machine)
                const fee = feeOf(mach, p.method, p.installments || 1, num(p.amount))
                const set = (v: Partial<Pay>) => setPays((ps) => ps.map((x, j) => (j === idx ? { ...x, ...v } : x)))
                if (p.tap) return (
                  <div className="flex items-center gap-2 rounded-lg bg-emerald-50 px-2.5 py-2 text-xs text-emerald-800" data-testid={`pos-tap-ok-${idx}`}>
                    <CheckCircle2 size={15} /> Aprovado no InfiniteTap{p.tap.brand ? ` · ${CARD_BRAND[p.tap.brand] ?? p.tap.brand}` : ''}{(p.installments || 1) > 1 ? ` · ${p.installments}x` : ''}{p.tap.aut ? ` · aut. ${p.tap.aut}` : ''}
                  </div>
                )
                if (p.card?.status === 'processed') return (
                  <div className="flex items-center gap-2 rounded-lg bg-emerald-50 px-2.5 py-2 text-xs text-emerald-800" data-testid={`pos-card-ok-${idx}`}>
                    <CheckCircle2 size={15} /> Aprovado na {mach?.name ?? 'maquininha'}{p.card.card_brand ? ` · ${CARD_BRAND[p.card.card_brand] ?? p.card.card_brand}` : ''}{p.card.card_last4 ? ` final ${p.card.card_last4}` : ''}{p.card.installments > 1 ? ` · ${p.card.installments}x` : ''}{p.card.authorization_code ? ` · aut. ${p.card.authorization_code}` : ''}
                  </div>
                )
                return (
                  <div className="flex flex-col gap-1.5 rounded-lg bg-slate-50 p-2" data-testid={`pos-machine-box-${idx}`}>
                    <div className="flex gap-2">
                      <Select value={p.machine ?? ''} onChange={(e) => set({ machine: e.target.value || undefined, installments: 1 })} aria-label="Maquininha" data-testid={`pos-machine-${idx}`}>
                        {p.method === 'pix' && <option value="">Pix direto (sem maquininha)</option>}
                        {p.method !== 'pix' && <option value="">Sem maquininha</option>}
                        {pos.machines.map((m) => <option key={m.id} value={m.id}>{m.name}{m.kind !== 'manual' ? ' (integrada)' : ''}</option>)}
                      </Select>
                      {p.method === 'credito' && mach && (
                        <Select value={p.installments || 1} onChange={(e) => set({ installments: Number(e.target.value) })} className="w-24" aria-label="Parcelas" data-testid={`pos-installments-${idx}`}>
                          {Array.from({ length: mach.max_installments || 1 }, (_, k) => k + 1).map((n) => <option key={n} value={n}>{n}x</option>)}
                        </Select>
                      )}
                    </div>
                    {mach?.kind === 'infinitetap' ? (
                      p.method === 'pix' ? <p className="text-xs text-amber-700">O InfiniteTap aceita só crédito e débito. Para Pix, escolha "Pix direto".</p>
                        : <Button type="button" onClick={() => startTap(idx)} disabled={num(p.amount) < 1} data-testid={`pos-tap-${idx}`}><CreditCard size={16} /> Cobrar {brl(num(p.amount))} no InfiniteTap</Button>
                    ) : mach?.kind === 'mp_point' ? (
                      <Button type="button" onClick={() => setPoint(idx)} disabled={num(p.amount) <= 0} data-testid={`pos-point-${idx}`}><CreditCard size={16} /> Cobrar {brl(num(p.amount))} na maquininha</Button>
                    ) : mach ? (
                      <Input placeholder="Código de autorização / NSU (opcional)" value={p.auth ?? ''} maxLength={40} onChange={(e) => set({ auth: e.target.value })} data-testid={`pos-auth-${idx}`} />
                    ) : null}
                    {fee > 0 && <p className="text-[11px] text-slate-500" data-testid={`pos-fee-${idx}`}>Taxa estimada da maquininha: {brl(fee)} · você recebe {brl(num(p.amount) - fee)}</p>}
                  </div>
                )
              })()}
              {p.method === 'vale' && (
                <div className="rounded-lg bg-emerald-50/60 p-2" data-testid={`pos-vale-${idx}`}>
                  <div className="flex gap-2">
                    <Input className="font-mono uppercase" placeholder="Código do vale (VC…)" value={p.code ?? ''} maxLength={8}
                      onChange={(e) => { const code = e.target.value.toUpperCase(); setPays((ps) => ps.map((x, j) => (j === idx ? { ...x, code, info: null } : x))); if (/^VC[A-Z0-9]{6}$/.test(code)) lookupVale(idx, code) }}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); lookupVale(idx) } }} aria-label="Código do vale" data-testid={`pos-vale-code-${idx}`} />
                    <Button type="button" variant="secondary" onClick={() => lookupVale(idx)} aria-label="Buscar vale" data-testid={`pos-vale-find-${idx}`}><Search size={16} /></Button>
                  </div>
                  {lookupErr[idx] && <p className="mt-1 text-xs text-red-600">{lookupErr[idx]}</p>}
                  {p.info && (
                    <p className="mt-1 text-xs text-emerald-800" data-testid={`pos-vale-info-${idx}`}>
                      Saldo {brl(Number(p.info.balance))}{p.info.holder ? ` · ${p.info.holder}` : ''}{p.info.expires_at ? ` · vence ${p.info.expires_at.slice(0, 10).split('-').reverse().join('/')}` : ''}
                      {Number(p.info.balance) > num(p.amount) && num(p.amount) > 0 && <span className="block text-emerald-700">Sobra {brl(Number(p.info.balance) - num(p.amount))} no vale para a próxima compra.</span>}
                    </p>
                  )}
                </div>
              )}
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

          <Button onClick={finish} disabled={busy || !cart.length} className="py-3 text-base" data-testid="pos-finish"><Receipt size={18} /> Finalizar venda <kbd className="ml-1 hidden rounded bg-white/20 px-1.5 text-xs sm:inline">F10</kbd></Button>
          {cart.length > 0 && <button className="text-sm text-slate-500 hover:text-red-600" onClick={reset}>Cancelar esta venda</button>}
        </Card>
      </div>

      <div className="mt-4" data-testid="pos-shortcuts-bar">
        <div className="mb-2 flex items-center justify-between">
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400"><Keyboard size={14} /> Atalhos do caixa</p>
          <button type="button" className="text-xs text-brand-600 hover:underline" onClick={() => setHelp(true)} data-testid="pos-shortcuts-open">ver todos</button>
        </div>
        <div className="grid grid-cols-5 gap-2 lg:grid-cols-10">
          {KEY_CARDS.map((c) => (
            <button key={c.k} type="button" onClick={() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: c.k, bubbles: true, cancelable: true }))} data-testid={`pos-key-${c.k}`}
              className={`group flex flex-col items-center gap-1 rounded-xl border p-2 text-center transition hover:-translate-y-0.5 hover:shadow-md ${c.k === 'F10' ? 'border-brand-200 bg-brand-50' : 'border-slate-200 bg-white'}`}>
              <span className="flex h-9 w-9 items-center justify-center rounded-lg text-white shadow-sm" style={{ background: `linear-gradient(135deg, ${c.color[0]}, ${c.color[1]})` }}><c.icon size={17} /></span>
              <span className="text-[11px] font-medium leading-tight text-slate-700">{c.label}</span>
              <kbd className="rounded border border-slate-300 bg-slate-50 px-1.5 font-mono text-[10px] text-slate-600 group-hover:border-slate-400">{c.k}</kbd>
            </button>
          ))}
        </div>
      </div>
      <Modal open={help} title="Atalhos do teclado" onClose={() => setHelp(false)}>
        <table className="w-full text-sm" data-testid="pos-shortcuts">
          <tbody className="divide-y divide-slate-100">
            {SHORTCUTS.map(([k, l]) => <tr key={k}><td className="w-36 py-2"><kbd className="rounded border border-slate-300 bg-slate-50 px-2 py-0.5 font-mono text-xs">{k}</kbd></td><td className="py-2">{l}</td></tr>)}
          </tbody>
        </table>
      </Modal>
      {camera && <BarcodeScanner continuous title="Ler produtos" onCode={(c) => onScan(c)} onClose={() => setCamera(false)} />}
      {avulso && <AvulsoModal onClose={() => setAvulso(false)} onAdd={(i) => { setCart((c) => [...c, i]); setAvulso(false) }} />}
      {receipt && <SaleReceipt sale={receipt} clientName={clients.find((c) => c.id === receipt.client_id)?.name} onClose={() => setReceipt(null)} />}
      {modal === 'credits' && <StoreCreditsModal onClose={() => setModal(null)} />}
      {posCfg && <PosSettingsModal onClose={() => setPosCfg(false)} />}
      {point != null && pays[point] && (
        <PointChargeModal sessionId={session.id} machine={pos.machines.find((m) => m.id === pays[point].machine)!} method={pays[point].method} amount={num(pays[point].amount)} installments={pays[point].installments || 1}
          onPaid={(c) => { const i = point; setPays((ps) => ps.map((x, j) => (j === i ? { ...x, card: c } : x))); setPoint(null) }} onClose={() => setPoint(null)} />
      )}
      {modal === 'move' && <CashMoveModal session={session} onClose={() => setModal(null)} />}
      {modal === 'close' && <CloseCashModal session={session} onClose={() => setModal(null)} onClosed={onClosed} />}
      {modal === 'history' && <SalesHistory session={session} onClose={() => { setModal(null); reloadProducts() }} />}
    </>
  )
}

const KEY_CARDS: { k: string; label: string; icon: typeof Search; color: [string, string] }[] = [
  { k: 'F1', label: 'Ajuda', icon: CircleHelp, color: ['#64748b', '#334155'] },
  { k: 'F2', label: 'Buscar', icon: Search, color: ['#3b82f6', '#1d4ed8'] },
  { k: 'F3', label: 'Quantidade', icon: Hash, color: ['#06b6d4', '#0e7490'] },
  { k: 'F4', label: 'Cliente', icon: UserRound, color: ['#8b5cf6', '#6d28d9'] },
  { k: 'F5', label: 'Desconto', icon: Percent, color: ['#ec4899', '#be185d'] },
  { k: 'F6', label: 'Pagamento', icon: CreditCard, color: ['#14b8a6', '#0f766e'] },
  { k: 'F7', label: 'Item avulso', icon: Plus, color: ['#f59e0b', '#b45309'] },
  { k: 'F8', label: 'Vendas', icon: History, color: ['#6366f1', '#4338ca'] },
  { k: 'F9', label: 'Sangria', icon: ArrowDownCircle, color: ['#ef4444', '#b91c1c'] },
  { k: 'F10', label: 'Finalizar', icon: Receipt, color: ['#22c55e', '#15803d'] },
]

const SHORTCUTS: [string, string][] = [
  ['F1', 'Ajuda (esta lista)'], ['F2', 'Buscar produto'], ['F3', 'Quantidade do último item'], ['F4', 'Cliente'],
  ['F5', 'Desconto'], ['F6', 'Forma de pagamento'], ['F7', 'Item avulso'], ['F8', 'Vendas e devoluções'],
  ['F10', 'Finalizar venda'], ['F9', 'Sangria / suprimento'], ['Ctrl + Enter', 'Finalizar venda'],
  ['Alt + 1 … 6', 'Pagar tudo em: 1 dinheiro · 2 Pix · 3 crédito · 4 débito · 5 a prazo · 6 outro'],
  ['3*código', 'Vende 3 unidades (digite antes de bipar ou buscar)'], ['+ / −', 'Mais ou menos 1 no último item (busca vazia)'],
  ['Delete', 'Tira o último item (busca vazia)'], ['Esc', 'Limpa a busca · Esc duas vezes cancela a venda'],
  ['F2 / Esc', 'No cupom: começar a próxima venda'],
]

function AvulsoModal({ onClose, onAdd }: { onClose: () => void; onAdd: (i: CartItem) => void }) {
  const [d, setD] = useState({ description: '', qty: '1', price: '' })
  return (
    <Modal open title="Item avulso" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <Field label="Descrição"><Input autoFocus value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Quantidade"><Input inputMode="decimal" value={d.qty} onChange={(e) => setD({ ...d, qty: e.target.value })} /></Field>
          <Field label="Preço (R$)"><Input money inputMode="decimal" value={d.price} onChange={(e) => setD({ ...d, price: e.target.value })} /></Field>
        </div>
        <Button disabled={!d.description.trim() || num(d.qty) <= 0} onClick={() => onAdd({ key: rid(), product_id: null, description: d.description.trim(), qty: num(d.qty), unit_price: num(d.price), discount: 0 })}>Adicionar</Button>
      </div>
    </Modal>
  )
}

function SaleReceipt({ sale, clientName, onClose }: { sale: Sale; clientName?: string; onClose: () => void }) {
  const { current, profile } = useAuth()
  const posCfg = usePosSettings()
  const [pdfBusy, setPdfBusy] = useState(false)
  const [note, setNote] = useState('')
  const [model, setModel] = useState<ReceiptModel>(posCfg.receipt.model || 'classico')
  async function pdf() {
    if (!current) return
    setPdfBusy(true)
    const { data: c } = await supabase.from('tenants').select('name, document, phone, email, address, logo').eq('id', current.tenant.id).maybeSingle()
    const co = (c ?? { name: current.tenant.name }) as { name: string; document?: string; phone?: string; email?: string; address?: string; logo?: string }
    const pays = sale.payments.map((p) => `${METHOD[p.method]?.label ?? p.method}${p.code ? ` ${p.code}` : ''}: ${brl(Number(p.amount))}`).join(' · ')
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
  async function print() {
    if (!current) return
    const ok = await printSaleReceipt(sale, current.tenant.id, posCfg.receipt, clientName, profile?.full_name, model)
    if (!ok) setNote('A impressão foi bloqueada nesta visualização. Use "Baixar PDF".')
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
        {sale.payments.map((p, i) => <div key={i} className="flex justify-between text-slate-600"><span>{METHOD[p.method]?.label}{payLine(p).detail ? ` · ${payLine(p).detail}` : ''}</span><span>{brl(Number(p.amount))}</span></div>)}
        {Number(sale.change_amount) > 0 && <div className="flex justify-between font-semibold"><span>Troco</span><span>{brl(Number(sale.change_amount))}</span></div>}
      </div>
      {note && <div className="no-print mt-3"><Alert kind="info">{note}</Alert></div>}
      <label className="no-print mt-4 flex items-center gap-2 text-sm text-slate-600">Modelo
        <Select value={model} onChange={(e) => setModel(e.target.value as ReceiptModel)} className="flex-1" data-testid="pos-receipt-model">
          {RECEIPT_MODELS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </Select>
      </label>
      <div className="no-print mt-2 grid grid-cols-3 gap-2">
        <Button variant="secondary" onClick={pdf} disabled={pdfBusy}><FileDown size={16} /> PDF</Button>
        <Button variant="secondary" onClick={print} data-testid="pos-print"><Printer size={16} /> Imprimir</Button>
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
    if (error) return setErr(error.message.replace(/^.*?ERROR:\s*/, ''))
    setOk((data as Summary)?.expected_cash == null ? 'Registrado.' : `Registrado. Dinheiro esperado na gaveta: ${brl(Number((data as Summary).expected_cash))}`)
    setAmount(''); setReason('')
  }
  return (
    <Modal open title="Sangria ou suprimento" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => setKind('withdrawal')} className={`flex items-center justify-center gap-2 rounded-lg border p-3 text-sm ${kind === 'withdrawal' ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-200'}`}><ArrowUpCircle size={16} /> Sangria (retirar)</button>
          <button onClick={() => setKind('supply')} className={`flex items-center justify-center gap-2 rounded-lg border p-3 text-sm ${kind === 'supply' ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-200'}`}><ArrowDownCircle size={16} /> Suprimento (colocar)</button>
        </div>
        <Field label="Valor (R$)"><Input money inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="Motivo"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: depósito no banco, troco" /></Field>
        {err && <Alert>{err}</Alert>}
        {ok && <Alert kind="success">{ok}</Alert>}
        <Button onClick={save} disabled={num(amount) <= 0}>Registrar</Button>
      </div>
    </Modal>
  )
}

function CloseCashModal({ session, onClose, onClosed }: { session: Session; onClose: () => void; onClosed: () => void }) {
  const cfg = useCashSettings()
  const [sum, setSum] = useState<(Summary & { blind?: boolean }) | null>(null)
  const [counted, setCounted] = useState('')
  const [bills, setBills] = useState<Record<string, string>>({})
  const [notes, setNotes] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<Summary | null>(null)
  useEffect(() => { supabase.rpc('cash_summary', { p_session: session.id }).then(({ data }) => setSum(data as Summary & { blind?: boolean })) }, [session.id])
  const billsTotal = Math.round(BILLS.reduce((t, b) => t + b * Math.max(0, Math.floor(num(bills[String(b)] ?? ''))), 0) * 100) / 100
  const countedValue = cfg.count_bills ? billsTotal : num(counted)
  const hasCount = cfg.count_bills ? Object.values(bills).some((v) => v !== '') : counted !== ''
  async function close() {
    setErr(''); setBusy(true)
    const detail = cfg.count_bills ? Object.fromEntries(BILLS.map((b) => [String(b), Math.max(0, Math.floor(num(bills[String(b)] ?? '')))]).filter(([, q]) => Number(q) > 0)) : null
    const { data, error } = await supabase.rpc('close_cash', { p_session: session.id, p_counted: countedValue, p_notes: notes || null, p_detail: detail })
    setBusy(false)
    if (error) return setErr(error.message.replace(/^.*?ERROR:\s*/, ''))
    setDone(data as Summary)
  }
  const blind = !done && !!sum?.blind
  const s = (done ?? sum)?.summary
  const expected = (done ?? sum)?.expected_cash ?? 0
  const diff = Math.round((countedValue - expected) * 100) / 100
  const overTol = !blind && hasCount && Math.abs(diff) > cfg.tolerance
  const finalDiff = done ? Math.round((Number(done.summary.session.counted_amount) - Number(done.summary.session.expected_amount)) * 100) / 100 : 0
  return (
    <Modal open title={done ? 'Caixa fechado' : `Fechar caixa nº ${session.number}`} onClose={done ? onClosed : onClose}>
      {!s ? <Spinner /> : (
        <div className="flex flex-col gap-3 text-sm">
          {blind ? (
            <Alert kind="info">Fechamento cego: conte o dinheiro da gaveta e informe o valor. O resultado aparece depois de fechar.</Alert>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Stat label="Vendas" value={String(s.sales_count)} />
                <Stat label="Total vendido" value={brl(Number(s.sales_total))} />
              </div>
              <div className="rounded-lg border border-slate-200 p-3">
                {Object.entries(METHOD).map(([k, v]) => Number(s.by_method?.[k as Method] ?? 0) > 0 && (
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
            </>
          )}
          {done ? (
            <>
              <Alert kind={finalDiff === 0 ? 'success' : 'info'}>
                <span data-testid="pos-close-result">Contado {brl(Number(done.summary.session.counted_amount))} · {finalDiff === 0 ? 'caixa batendo' : finalDiff < 0 ? `falta de ${brl(-finalDiff)}` : `sobra de ${brl(finalDiff)}`}</span>
              </Alert>
              {(done.summary.session as { review_status?: string }).review_status === 'pending' && <p className="text-xs text-amber-700">A diferença passou da tolerância e ficou para o administrador conferir.</p>}
              <Button onClick={onClosed}>Concluir</Button>
            </>
          ) : (
            <>
              {cfg.count_bills ? (
                <div data-testid="pos-bills">
                  <p className="mb-2 font-medium">Contagem da gaveta</p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {BILLS.map((b) => (
                      <label key={b} className="flex items-center gap-2 rounded-lg border border-slate-200 px-2 py-1.5">
                        <span className="w-16 shrink-0 text-xs font-medium text-slate-600">{brl(b)}</span>
                        <input inputMode="numeric" className="w-full min-w-0 bg-transparent text-right outline-none" style={{ background: 'transparent' }} placeholder="0" value={bills[String(b)] ?? ''}
                          onChange={(e) => setBills((x) => ({ ...x, [String(b)]: e.target.value.replace(/\D/g, '') }))} aria-label={`Quantidade de ${brl(b)}`} data-testid={`pos-bill-${String(b).replace('.', '_')}`} />
                      </label>
                    ))}
                  </div>
                  <div className="mt-2 flex justify-between rounded-lg bg-slate-50 px-3 py-2 font-semibold"><span>Total contado</span><span data-testid="pos-bills-total">{brl(billsTotal)}</span></div>
                </div>
              ) : (
                <Field label="Dinheiro contado na gaveta (R$)"><Input money inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} data-testid="pos-counted" /></Field>
              )}
              {!blind && hasCount && <div className={diff === 0 ? 'text-emerald-600' : 'text-amber-600'} data-testid="pos-diff">{diff === 0 ? 'Caixa batendo.' : diff > 0 ? `Sobra de ${brl(diff)}` : `Falta de ${brl(-diff)}`}</div>}
              <Field label={overTol && cfg.require_note ? 'Motivo da diferença (obrigatório)' : 'Observação'}>
                <Input value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="pos-close-notes" placeholder={overTol ? 'Ex.: troco errado, nota rasgada' : ''} />
              </Field>
              {err && <Alert>{err}</Alert>}
              <Button onClick={close} loading={busy} disabled={!hasCount || (overTol && cfg.require_note && !notes.trim())} data-testid="pos-close">Fechar caixa</Button>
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
  const { clients } = useClientOptions()
  const [sales, setSales] = useState<Sale[] | null>(null)
  const [scope, setScope] = useState<'session' | 'today' | 'search'>('session')
  const [open, setOpen] = useState<Sale | null>(null)
  const ago = (d: number) => { const x = new Date(); x.setDate(x.getDate() - d); return x.toLocaleDateString('sv-SE') }
  const [f, setF] = useState({ q: '', client: '', from: ago(30), to: ago(0) })
  const clientName = (id: string | null) => clients.find((c) => c.id === id)?.name
  const load = useCallback(async () => {
    if (!current) return
    setSales(null)
    let q = supabase.from('sales').select('id, number, total, subtotal, discount, change_amount, status, payments, created_at, client_id, seller_id, cancel_reason, items:sale_items(id, description, qty, unit_price, total, returned_qty, product_id)')
      .eq('tenant_id', current.tenant.id).order('created_at', { ascending: false })
    if (scope === 'session') q = q.eq('session_id', session.id).limit(100)
    else if (scope === 'today') q = q.gte('created_at', new Date(new Date().setHours(0, 0, 0, 0)).toISOString()).limit(100)
    else {
      const n = f.q.trim().replace(/^n[ºo°]?\s*/i, '')
      if (/^\d+$/.test(n)) q = q.eq('number', Number(n))
      else {
        if (f.from) q = q.gte('created_at', new Date(`${f.from}T00:00:00`).toISOString())
        if (f.to) q = q.lte('created_at', new Date(`${f.to}T23:59:59`).toISOString())
      }
      if (f.client) q = q.eq('client_id', f.client)
      q = q.limit(300)
    }
    const { data } = await q
    setSales((data as Sale[]) ?? [])
  }, [current, scope, session.id, f])
  useEffect(() => { if (scope !== 'search') load() }, [load, scope])

  // na busca, o texto também procura pelo produto, pelo cliente e pelo código do vale usado
  const t = f.q.trim().toLowerCase()
  const shown = (sales ?? []).filter((s) => scope !== 'search' || !t || /^n?[ºo°]?\s*\d+$/.test(t)
    || (s.items ?? []).some((i) => i.description.toLowerCase().includes(t))
    || (clientName(s.client_id) ?? '').toLowerCase().includes(t)
    || s.payments.some((p) => p.code?.toLowerCase() === t))

  return (
    <Modal open wide title="Vendas" onClose={onClose}>
      <div className="mb-3 flex flex-wrap gap-2">
        <Button variant={scope === 'session' ? 'primary' : 'secondary'} onClick={() => setScope('session')}>Este caixa</Button>
        {can('owner', 'admin') && <Button variant={scope === 'today' ? 'primary' : 'secondary'} onClick={() => setScope('today')}>Hoje (todos)</Button>}
        <Button variant={scope === 'search' ? 'primary' : 'secondary'} onClick={() => { setScope('search'); setSales([]) }} data-testid="sales-search-tab"><Search size={16} /> Buscar compra</Button>
      </div>
      {scope === 'search' && (
        <form className="mb-3 grid gap-2 rounded-xl bg-slate-50 p-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); load() }} data-testid="sales-search">
          <Field label="Nº da venda, produto ou código do vale">
            <Input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Ex.: 154, camiseta, VC7K2M9P" data-testid="sales-q" />
          </Field>
          <Field label="Cliente">
            <Select value={f.client} onChange={(e) => setF({ ...f, client: e.target.value })} data-testid="sales-client">
              <option value="">Todos</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="De"><Input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} data-testid="sales-from" /></Field>
          <Field label="Até"><Input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} data-testid="sales-to" /></Field>
          <Button type="submit" className="sm:col-span-2" data-testid="sales-go"><Search size={16} /> Buscar</Button>
        </form>
      )}
      {!sales ? <Spinner /> : shown.length === 0 ? <Empty title={scope === 'search' ? 'Nenhuma compra encontrada' : 'Nenhuma venda ainda'} text={scope === 'search' ? 'Ajuste o período, o cliente ou o produto e busque de novo.' : undefined} /> : (
        <ul className="divide-y divide-slate-100" data-testid="sales-list">
          {shown.map((s) => {
            const returned = (s.items ?? []).some((i) => Number(i.returned_qty) > 0)
            return (
              <li key={s.id}>
                <button className="flex w-full items-center gap-3 py-2.5 text-left" onClick={() => setOpen(s)} data-testid="sale-row">
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">Venda nº {s.number}</span>{clientName(s.client_id) && <span className="text-sm text-slate-600"> · {clientName(s.client_id)}</span>}
                    <span className="block truncate text-xs text-slate-500">{fmtDateTime(s.created_at)} · {(s.items ?? []).map((i) => `${qtyFmt(i.qty)}× ${i.description}`).join(', ')}</span>
                    <span className="block text-xs text-slate-400">{s.payments.map((p) => METHOD[p.method]?.label).join(' + ')}</span>
                  </span>
                  {returned && s.status !== 'cancelled' && <Badge tone="amber">Devolução</Badge>}
                  {s.status === 'cancelled' ? <Badge tone="red">Cancelada</Badge> : <span className="font-semibold">{brl(Number(s.total))}</span>}
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {open && <SaleDetail sale={open} onClose={(changed) => { setOpen(null); if (changed) load() }} />}
    </Modal>
  )
}

function SaleDetail({ sale, onClose }: { sale: Sale; onClose: (changed?: boolean) => void }) {
  const { clients } = useClientOptions()
  const { current } = useAuth()
  const posCfg = usePosSettings()
  const { people } = usePeople()
  const [mode, setMode] = useState<'view' | 'cancel' | 'return'>('view')
  const [reason, setReason] = useState('')
  const [ret, setRet] = useState<Record<string, string>>({})
  const [refund, setRefund] = useState('vale')
  const [cancelRefund, setCancelRefund] = useState<'estorno' | 'vale'>('vale')
  const [days, setDays] = useState('90')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [issued, setIssued] = useState<StoreCredit | null>(null)
  const client = clients.find((c) => c.id === sale.client_id)
  const paidWithVale = sale.payments.filter((p) => p.method === 'vale').reduce((s, p) => s + Number(p.amount), 0)
  const remaining = Number(sale.total) - (sale.items ?? []).reduce((s, i) => s + (Number(i.qty) ? Math.round(Number(i.total) / Number(i.qty) * Number(i.returned_qty) * 100) / 100 : 0), 0)
  const retAmount = (sale.items ?? []).reduce((s, i) => s + (Number(i.qty) ? Math.round(Number(i.total) / Number(i.qty) * Math.min(num(ret[i.id] ?? ''), Number(i.qty) - Number(i.returned_qty)) * 100) / 100 : 0), 0)
  const validDays = days ? Number(days) : null
  const clean = (m: string) => m.replace(/^.*?ERROR:\s*/, '')

  async function cancel() {
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc('cancel_sale', { p_sale: sale.id, p_reason: reason, p_refund: cancelRefund, p_valid_days: cancelRefund === 'vale' ? validDays : null })
    setBusy(false)
    if (error) return setErr(clean(error.message))
    const credit = (data as { credit?: StoreCredit | null } | null)?.credit
    if (credit) setIssued(credit); else onClose(true)
  }
  async function doReturn() {
    const items = Object.entries(ret).filter(([, q]) => num(q) > 0).map(([item_id, q]) => ({ item_id, qty: num(q) }))
    if (!items.length) return setErr('Informe a quantidade devolvida.')
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc('return_sale_items', { p_sale: sale.id, p_items: items, p_refund_method: refund, p_valid_days: refund === 'vale' ? validDays : null })
    setBusy(false)
    if (error) return setErr(clean(error.message))
    const credit = (data as { credit?: StoreCredit | null } | null)?.credit
    if (credit) setIssued(credit); else onClose(true)
  }

  if (issued) return (
    <Modal open title="Vale-compra gerado" onClose={() => onClose(true)}>
      <div className="flex flex-col gap-3" data-testid="credit-issued">
        <Alert kind="success">Venda nº {sale.number} {mode === 'cancel' ? 'cancelada' : 'com devolução registrada'}. O valor virou vale-compra: a pessoa usa o código no caixa como forma de pagamento.</Alert>
        <VoucherCard credit={issued} holder={client?.name} phone={client?.phone} />
        <Button onClick={() => onClose(true)}>Concluir</Button>
      </div>
    </Modal>
  )

  const validity = (
    <Field label="Validade do vale">
      <Select value={days} onChange={(e) => setDays(e.target.value)} data-testid="credit-validity">{VALIDITY.map((v) => <option key={v.v} value={v.v}>{v.label}</option>)}</Select>
    </Field>
  )
  const choice = (active: boolean, onClick: () => void, title: string, text: string, testid: string) => (
    <button type="button" onClick={onClick} data-testid={testid}
      className={`rounded-xl border-2 p-3 text-left transition ${active ? 'border-brand-500 bg-brand-50' : 'border-slate-200 hover:border-slate-300'}`}>
      <span className="block text-sm font-semibold">{title}</span><span className="block text-xs text-slate-500">{text}</span>
    </button>
  )

  return (
    <Modal open title={`Venda nº ${sale.number}`} onClose={() => onClose()}>
      <ul className="mb-3 divide-y divide-slate-100 text-sm">
        {(sale.items ?? []).map((i) => (
          <li key={i.id} className="flex items-center justify-between gap-2 py-1.5">
            <span>{qtyFmt(i.qty)} × {i.description}{Number(i.returned_qty) > 0 && <span className="ml-1 text-xs text-amber-600">({qtyFmt(i.returned_qty)} devolvido)</span>}</span>
            {mode === 'return' ? (
              <Input className="w-20 text-right" inputMode="decimal" placeholder="0" value={ret[i.id] ?? ''} onChange={(e) => setRet({ ...ret, [i.id]: e.target.value })} aria-label={`Devolver ${i.description}`} disabled={Number(i.returned_qty) >= Number(i.qty)} />
            ) : <span>{brl(Number(i.total))}</span>}
          </li>
        ))}
      </ul>
      <div className="mb-1 flex justify-between font-semibold"><span>Total</span><span>{brl(Number(sale.total))}</span></div>
      <div className="mb-3 text-xs text-slate-500">Pago com {sale.payments.map((p) => `${METHOD[p.method]?.label ?? p.method}${payLine(p).detail ? ` (${payLine(p).detail})` : ''} ${brl(Number(p.amount))}`).join(' + ')}</div>
      {mode === 'view' && <button onClick={() => current && printSaleReceipt(sale, current.tenant.id, posCfg.receipt, client?.name, people.find((x) => x.id === sale.seller_id)?.name)} className="mb-3 inline-flex items-center gap-1.5 text-sm text-brand-600 hover:underline" data-testid="sale-reprint"><Printer size={15} /> Imprimir cupom de novo</button>}
      {mode === 'view' && sale.status === 'completed' && <button onClick={() => current && printSaleReceipt(sale, current.tenant.id, posCfg.receipt, client?.name, null, 'troca')} className="mb-3 ml-4 inline-flex items-center gap-1.5 text-sm text-brand-600 hover:underline" data-testid="sale-exchange-print"><Ticket size={15} /> Cupom de troca</button>}
      {sale.status === 'cancelled' && <Alert kind="info">Cancelada{sale.cancel_reason ? `: ${sale.cancel_reason}` : ''}</Alert>}
      {err && <div className="mb-2"><Alert>{err}</Alert></div>}
      {sale.status === 'completed' && mode === 'view' && (
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={() => setMode('return')} data-testid="sale-return"><Undo2 size={16} /> Devolução</Button>
          <Button variant="danger" onClick={() => setMode('cancel')} data-testid="sale-cancel">Cancelar venda</Button>
        </div>
      )}
      {mode === 'cancel' && (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2">
            {choice(cancelRefund === 'vale', () => setCancelRefund('vale'), 'Gerar vale-compra', `${brl(remaining)} de crédito para comprar outra peça`, 'cancel-vale')}
            {choice(cancelRefund === 'estorno', () => setCancelRefund('estorno'), 'Devolver o dinheiro', 'Estorno: os lançamentos saem do financeiro', 'cancel-estorno')}
          </div>
          {cancelRefund === 'vale' && validity}
          <Field label="Motivo do cancelamento"><Input value={reason} onChange={(e) => setReason(e.target.value)} data-testid="cancel-reason" /></Field>
          <p className="text-xs text-slate-500">
            Os produtos voltam ao estoque.{' '}
            {cancelRefund === 'vale' ? 'O valor recebido continua no financeiro e fica guardado como crédito no vale.' : `O valor sai do financeiro e precisa ser devolvido à pessoa.${paidWithVale > 0 ? ` Os ${brl(paidWithVale)} pagos com vale voltam para o vale.` : ''}`}
            {cancelRefund === 'estorno' && sale.payments.some((p) => isCardish(p.method) && p.machine_name) && <span className="mt-1 block font-medium text-amber-700">Pago no cartão: faça também o estorno na maquininha ({[...new Set(sale.payments.filter((p) => p.machine_name).map((p) => p.machine_name))].join(', ')}).</span>}
          </p>
          <Button variant="danger" disabled={!reason.trim()} loading={busy} onClick={cancel} data-testid="cancel-confirm">{cancelRefund === 'vale' ? 'Cancelar e gerar vale' : 'Cancelar e estornar'}</Button>
        </div>
      )}
      {mode === 'return' && (
        <div className="flex flex-col gap-2">
          <Field label="Como devolver o valor">
            <Select value={refund} onChange={(e) => setRefund(e.target.value)} data-testid="return-method">
              <option value="vale">Vale-compra (crédito na loja)</option><option value="dinheiro">Dinheiro do caixa</option><option value="pix">Pix</option><option value="cartao">Estorno no cartão</option><option value="troca">Troca (sem devolver valor)</option>
            </Select>
          </Field>
          {refund === 'vale' && validity}
          {retAmount > 0 && <p className="text-sm">Valor devolvido: <b data-testid="return-amount">{brl(retAmount)}</b>{refund === 'vale' ? ' em vale-compra' : ''}</p>}
          <Button onClick={doReturn} loading={busy} data-testid="return-confirm">Registrar devolução</Button>
        </div>
      )}
    </Modal>
  )
}
