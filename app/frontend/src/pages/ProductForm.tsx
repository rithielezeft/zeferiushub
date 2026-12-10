import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft, BadgeDollarSign, Boxes, Calculator, Camera, Check, ChevronDown, ChevronUp, Copy, FileText, History, ImagePlus, Layers, ListPlus, MapPin, Package,
  PackageOpen, Plus, Printer, Save, ScanLine, SlidersHorizontal, Sparkles, Star, Tag, Truck, Wand2, X, CircleHelp, Settings2,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { api } from '../lib/api'
import { useAuth } from '../auth/AuthProvider'
import { brl, num } from '../lib/format'
import { resizeImage } from '../lib/image'
import { examplesOf } from '../lib/segments'
import { BarcodeScanner } from '../components/BarcodeScanner'
import DynamicFields from '../components/DynamicFields'
import { HelpTip, Tour, type TourStep } from '../components/Tour'
import { Alert, Button, Field, Input, Modal, Select, Spinner, Textarea } from '../components/ui'
import { HistoryModal, MoveModal, PACK_UNITS, productCode, useProducts, type Product } from './Stock'
import DeliveryItemForm from './DeliveryItem'

const qtyFmt = (n: number) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 })
const qtyIn = (n: number) => String(Math.round(Number(n) * 1000) / 1000).replace('.', ',')
const UNITS: [string, string][] = [['un', 'UN — unidade'], ['par', 'PAR — par'], ['cx', 'CX — caixa'], ['pct', 'PCT — pacote'], ['fardo', 'FARDO — fardo'], ['dz', 'DZ — dúzia'], ['kit', 'KIT — kit'], ['kg', 'KG — quilo'], ['g', 'G — grama'], ['m', 'M — metro'], ['cm', 'CM — centímetro'], ['l', 'L — litro'], ['ml', 'ML — mililitro']]
const VARIANT_PRESETS: [string, string[]][] = [
  ['P · M · G · GG', ['P', 'M', 'G', 'GG']], ['PP ao XGG', ['PP', 'P', 'M', 'G', 'GG', 'XG', 'XGG']], ['Numeração 34–44', ['34', '36', '38', '40', '42', '44']],
  ['Calçados 33–44', ['33', '34', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44']], ['Infantil 2–16', ['2', '4', '6', '8', '10', '12', '14', '16']], ['110V · 220V', ['110V', '220V']],
]
const TOUR_KEY = 'zh.tour.product.v1'
type Tab = 'dados' | 'preco' | 'variacoes' | 'estoque'
/** 79.9 → "79,90" (como aparece nos campos de valor) */
const brMoney = (n: number) => (n ? (Math.round(n * 100) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '')
interface VarRow { key: string; id?: string; label: string; size: string; name: string; price: string; cost: string; barcode: string; stock: string; min: string; pack: string; current?: number; custom?: boolean }
interface Supplier { id: string; name: string }
/** formação de preço guardada no produto (percentuais) */
interface Pricing { margin: number; tax: number; card: number; other: number }
const pct = (n: number) => `${n.toFixed(1).replace('.', ',')}%`
const rid = () => Math.random().toString(36).slice(2)
/** passa dados para a próxima tela do cadastro (aba atual, aviso, cópia) sem depender do histórico do navegador */
const handoff: { to: string; data: { draft?: Draft; tab?: Tab; notice?: string } } = { to: '', data: {} }
function goWith(navigate: (to: string, o?: { replace?: boolean }) => void, to: string, data: typeof handoff.data, replace = false) {
  handoff.to = to; handoff.data = data
  navigate(to, { replace })
}

/** Delivery tem cadastro próprio (item do cardápio, ficha técnica e preço por canal); os outros ramos usam o cadastro de loja. */
export default function ProductForm() {
  const { segment } = useAuth()
  return segment.delivery ? <DeliveryItemForm /> : <StoreProductForm />
}

/** Estoque → Produto: cadastro completo em abas, com resumo ao lado, ajuda nos campos e tour guiado. */
function StoreProductForm() {
  const { id } = useParams()
  const { pathname, search } = useLocation()
  const nav = handoff.to === pathname + search ? handoff.data : {}
  const { list, reload } = useProducts()
  const q = new URLSearchParams(search)
  const dupId = q.get('duplicar')
  const product = list && id && id !== 'novo' ? list.find((p) => p.id === id) ?? null : null
  // produto recém-criado ainda fora da lista: recarrega uma vez antes de dizer que não existe
  const [retried, setRetried] = useState('')
  useEffect(() => { if (list && id && id !== 'novo' && !product && retried !== id) { setRetried(id); reload() } }, [list, id, product, retried, reload])
  if (!list || (id && id !== 'novo' && !product && retried !== id)) return <div className="py-16"><Spinner /></div>
  if (id && id !== 'novo' && !product) return <Alert>Produto não encontrado. <Link to="/estoque/produtos" className="underline">Voltar para os produtos</Link></Alert>
  const source = product ?? (dupId ? list.find((p) => p.id === dupId) ?? null : null)
  const variants = source ? list.filter((p) => p.parent_id === source.id).sort((a, b) => a.number - b.number) : []
  return <Form key={`${id}${search}`} product={product} source={nav.draft ? null : source} duplicate={!product && (!!dupId || !!nav.draft)} variants={nav.draft ? [] : variants} list={list} preset={{ barcode: q.get('codigo') ?? undefined }} reload={reload} draft={product ? undefined : nav.draft} startTab={nav.tab} notice={nav.notice} />
}

/** Cópia do que está na tela (salvo ou não) para abrir um produto novo já preenchido. */
interface Draft { f: Record<string, unknown>; vars: VarRow[]; attrs: Record<string, string>; image: string | null }

function Form({ product, source, duplicate, variants, list, preset, reload, draft, startTab, notice }: {
  product: Product | null; source: Product | null; duplicate: boolean; variants: Product[]; list: Product[]; preset: { barcode?: string }; reload: () => Promise<void>
  draft?: Draft; startTab?: Tab; notice?: string
}) {
  const { current, segment, access } = useAuth()
  const navigate = useNavigate()
  const readOnly = access('stock') !== 'edit'
  const src = source
  const [tab, setTab] = useState<Tab>(startTab ?? 'dados')
  const [f, setF] = useState(() => draft ? { ...(draft.f as ReturnType<typeof blank>) } : blank())
  function blank() { return ({
    name: src ? (duplicate ? `${src.name} (cópia)` : src.name) : '', barcode: duplicate ? '' : String(src?.barcode ?? preset.barcode ?? ''), sku: duplicate ? '' : String(src?.sku ?? ''),
    category: src?.category ?? '', brand: src?.brand ?? '', unit: src?.unit ?? 'un', cost: src ? qtyIn(Number(src.cost)) : '', price: src ? qtyIn(Number(src.price)) : '',
    min_stock: src ? qtyIn(Number(src.min_stock)) : '', initial: '', description: src?.description ?? '', active: duplicate ? true : src?.active ?? true,
    pack: src?.pack_qty ? qtyIn(Number(src.pack_qty)) : variants.reduce((t, v) => t + Number(v.pack_qty || 0), 0) > 0 ? qtyIn(variants.reduce((t, v) => t + Number(v.pack_qty || 0), 0)) : '', supplier: src?.supplier_id ?? '', location: src?.location ?? '', expires: src?.expires_at ?? '', favorite: !!src?.favorite, pricing: (src?.pricing ?? null) as Pricing | null,
  }) }
  const [vars, setVars] = useState<VarRow[]>(() => draft ? draft.vars : variants.filter((v) => v.active).map((v) => ({
    key: duplicate ? rid() : v.id, id: duplicate ? undefined : v.id, label: v.variant_label ?? '', size: v.variant_size ?? '', name: v.name_custom && !duplicate ? v.name : '', custom: !!v.name_custom && !duplicate,
    price: brMoney(Number(v.price)), cost: brMoney(Number(v.cost)), barcode: duplicate ? '' : String(v.barcode ?? ''), stock: duplicate ? '' : qtyIn(Number(v.stock_qty)), current: duplicate ? undefined : Number(v.stock_qty),
    min: Number(v.min_stock) ? qtyIn(Number(v.min_stock)) : '', pack: v.pack_qty ? qtyIn(Number(v.pack_qty)) : '',
  })))
  const hadVariants = !duplicate && variants.length > 0
  // grade: produto principal sem preço; cada variação tem nome, preço e quantidade próprios
  const [grade, setGrade] = useState(() => !PACK_UNITS.includes(src?.unit ?? 'un') && (draft ? draft.vars.length > 0 : variants.some((v) => v.active)))
  // inativas: aparecem no fim da lista, com o botão para ativar de novo
  const [offVars, setOffVars] = useState<VarRow[]>(() => draft || duplicate ? [] : variants.filter((v) => !v.active).map((v) => ({
    key: v.id, id: v.id, label: v.variant_label ?? '', size: v.variant_size ?? '', name: v.name_custom ? v.name : '', custom: !!v.name_custom,
    price: brMoney(Number(v.price)), cost: brMoney(Number(v.cost)), barcode: String(v.barcode ?? ''), stock: qtyIn(Number(v.stock_qty)), current: Number(v.stock_qty),
    min: Number(v.min_stock) ? qtyIn(Number(v.min_stock)) : '', pack: v.pack_qty ? qtyIn(Number(v.pack_qty)) : '',
  })))
  const [openVar, setOpenVar] = useState<string | null>(null)
  const [allOpen, setAllOpen] = useState(false)
  const [selVars, setSelVars] = useState<Set<string>>(new Set())
  const [bulkPrice, setBulkPrice] = useState('')
  const [attrs, setAttrs] = useState<Record<string, string>>(draft?.attrs ?? src?.attributes ?? {})
  const [image, setImage] = useState<string | null>(draft ? draft.image : src?.image ?? null)
  // lançar a compra (quantidade × custo) em Contas a pagar
  const [boxFin, setBoxFin] = useState(false)
  const [boxPaid, setBoxPaid] = useState(false)
  const pfmt = (n?: number) => (n ? String(n).replace('.', ',') : '')
  const [pin, setPin] = useState(() => ({ margin: pfmt(f.pricing?.margin), tax: pfmt(f.pricing?.tax), card: pfmt(f.pricing?.card), other: pfmt(f.pricing?.other) }))
  function setPricing(k: keyof Pricing, val: string) {
    const nx = { ...pin, [k]: val }
    setPin(nx)
    const pr: Pricing = { margin: num(nx.margin), tax: num(nx.tax), card: num(nx.card), other: num(nx.other) }
    setF((x) => ({ ...x, pricing: pr.margin || pr.tax || pr.card || pr.other ? pr : null }))
  }
  const [varText, setVarText] = useState('')
  // divide as peças da caixa igualmente entre as variações até a pessoa mexer em "Na caixa"
  const [bpText, setBpText] = useState<string | null>(null)
  const [autoSplit, setAutoSplit] = useState(() => !vars.some((v) => v.pack.trim()))
  const [error, setError] = useState('')
  const [info, setInfo] = useState(duplicate ? 'Cópia do produto: confira o nome e salve. Código de barras, código interno e estoque não são copiados.' : '')
  const [ok, setOk] = useState(notice ?? '')
  useEffect(() => { if (!ok) return; const t = setTimeout(() => setOk(''), 4000); return () => clearTimeout(t) }, [ok])
  const [busy, setBusy] = useState(false)
  const [looking, setLooking] = useState(false)
  const [scan, setScan] = useState(false)
  const [drag, setDrag] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  const [menu, setMenu] = useState(false)
  const [moving, setMoving] = useState(false)
  const [history, setHistory] = useState(false)
  const [newSup, setNewSup] = useState(false)
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [tour, setTour] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const camRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!current) return
    supabase.from('suppliers').select('id, name').eq('tenant_id', current.tenant.id).order('name').then(({ data }) => setSuppliers((data as Supplier[]) ?? []))
  }, [current])
  useEffect(() => { if (!product && !duplicate && preset.barcode) lookup(preset.barcode) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // tour na primeira vez que a pessoa cadastra um produto
  useEffect(() => { if (!product && !readOnly) { try { if (!localStorage.getItem(TOUR_KEY)) { setTour(true); localStorage.setItem(TOUR_KEY, '1') } } catch { /* sem armazenamento */ } } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Ctrl+S salva
  const saveRef = useRef<() => void>(() => {})
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveRef.current() } }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [])

  const categories = useMemo(() => [...new Set([...(segment.productCategories ?? []), ...list.map((p) => p.category).filter(Boolean) as string[]])].sort(), [list, segment])
  const brands = useMemo(() => [...new Set(list.map((p) => p.brand?.trim()).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, 'pt-BR')), [list])
  const isPack = PACK_UNITS.includes(f.unit)
  const boxPieces = vars.reduce((t, v) => t + num(v.pack), 0)
  // caixa fechada com variações: custo e preço da caixa = soma das peças (quando ficam vazios);
  // e a caixa com valor dá o valor de cada peça (valor ÷ peças) quando a peça fica vazia
  const packVars = isPack && vars.length > 0
  const r2 = (n: number) => Math.round(n * 100) / 100
  // peça sem valor próprio: (valor da caixa − peças que já têm valor) ÷ peças restantes
  const perBox = num(f.pack)
  const share = (total: string, key: 'cost' | 'price') => {
    if (!total.trim()) return 0
    const fixed = vars.reduce((t, v) => t + (v[key].trim() ? num(v.pack) * num(v[key]) : 0), 0)
    const rest = vars.reduce((t, v) => t + (v[key].trim() ? 0 : num(v.pack)), 0)
    // peças ainda sem divisão na caixa: valor da caixa ÷ peças por caixa
    return rest > 0 ? Math.max(0, num(total) - fixed) / rest : perBox > 0 ? num(total) / perBox : 0
  }
  // ---- lucro desejado (definido em Preço e lucro) ----
  const pc = f.pricing && f.pricing.margin > 0 ? f.pricing : null
  const feePct = pc ? pc.tax + pc.card + pc.other : 0
  const suggest = (cost: number) => (pc && cost > 0 && feePct + pc.margin < 100 ? r2(cost / (1 - (feePct + pc.margin) / 100)) : 0)
  // variação sem valor próprio: custo = parte da caixa; preço = parte do preço da caixa, ou o sugerido pelo lucro desejado
  const pieceCost = (v: VarRow) => (v.cost.trim() ? num(v.cost) : packVars ? share(f.cost, 'cost') : num(f.cost))
  const piecePrice = (v: VarRow) => (v.price.trim() ? num(v.price) : f.price.trim() ? (packVars ? share(f.price, 'price') : num(f.price)) : suggest(pieceCost(v)))
  const autoCost = packVars ? r2(vars.reduce((t, v) => t + num(v.pack) * (v.cost.trim() ? num(v.cost) : 0), 0)) : 0
  const autoPrice = packVars ? r2(vars.reduce((t, v) => t + num(v.pack) * piecePrice(v), 0)) : 0
  const boxCost = packVars ? (f.cost.trim() ? num(f.cost) : autoCost) : num(f.cost)
  const gradeMin = grade && !isPack && vars.length ? Math.min(...vars.map((v) => piecePrice(v)).filter((n) => n > 0)) : 0
  const boxPrice = packVars ? autoPrice : grade && !isPack && vars.length ? (Number.isFinite(gradeMin) ? gradeMin : 0) : num(f.price)
  const profit = boxPrice - boxCost
  const margin = boxPrice > 0 ? (profit / boxPrice) * 100 : 0
  const money = (n: number) => (n ? r2(n).toFixed(2).replace('.', ',') : '')
  // ---- lucro desejado x preço praticado ----
  const pieceCostMain = isPack ? (perBox > 0 ? boxCost / perBox : 0) : boxCost
  const sugMain = suggest(boxCost)
  const autoPriceSuggested = packVars ? r2(vars.reduce((t, v) => t + num(v.pack) * suggest(pieceCost(v)), 0)) : 0
  const boxWord = ({ pct: 'embalagem', fardo: 'fardo', dz: 'dúzia', kit: 'kit' } as Record<string, string>)[f.unit] ?? 'caixa'
  const boxPlural = ({ pct: 'embalagens', fardo: 'fardos', dz: 'dúzias', kit: 'kits' } as Record<string, string>)[f.unit] ?? 'caixas'
  const boxSize = boxPieces || perBox
  /** compara um preço com o lucro desejado: lucro real (depois das taxas), % real e a diferença */
  const gap = (price: number, cost: number) => {
    if (!pc || price <= 0 || cost <= 0) return null
    const target = suggest(cost)
    if (!target) return null
    const profitReal = price * (1 - feePct / 100) - cost
    const pctReal = (profitReal / price) * 100
    const profitTarget = target * (pc.margin / 100)
    return { target, profitReal, pctReal, diffPts: pctReal - pc.margin, diffMoney: profitReal - profitTarget, state: Math.abs(price - target) < 0.005 ? 'ok' : price > target ? 'up' : 'down' } as const
  }
  const mainGap = gap(boxPrice, boxCost)
  const varGaps = vars.map((v) => gap(piecePrice(v), pieceCost(v)))
  const below = varGaps.filter((g) => g?.state === 'down')
  function applySuggested() {
    if (!pc) return
    setVars((vs) => vs.map((v) => { const sg = suggest(pieceCost(v)); return sg ? { ...v, price: money(sg) } : v }))
  }
  /** novo preço da caixa com variações: reparte entre as peças na mesma proporção (o caixa cobra a soma das peças) */
  function setBoxPriceTo(target: number) {
    const ps = vars.map((v) => piecePrice(v))
    const total = vars.reduce((t, v, i) => t + num(v.pack) * ps[i], 0)
    if (total > 0 && target > 0) setVars((vs) => vs.map((v, i) => ({ ...v, price: money(ps[i] * (target / total)) })))
    else setVars((vs) => vs.map((v) => ({ ...v, price: '' })))
    setF((x) => ({ ...x, price: money(target) }))
  }
  function applyMainSuggested() {
    if (!pc) return
    if (packVars) { setF((x) => ({ ...x, price: money(autoPriceSuggested) })); applySuggested() } else if (sugMain) setF((x) => ({ ...x, price: money(sugMain) }))
  }
  function splitEven() {
    const total = Math.floor(perBox), n = vars.length
    if (!total || !n) return
    const base = Math.floor(total / n), rest = total % n
    setVars((vs) => vs.map((v, i) => ({ ...v, pack: String(base + (i < rest ? 1 : 0)) })))
  }
  // estoque das variações: o que foi digitado, ou o atual + as caixas que entram (caixas × peças da variação)
  const boxesIn = packVars ? Math.floor(num(f.initial)) : 0
  const autoStock = (v: VarRow) => (v.current ?? 0) + boxesIn * num(v.pack)
  const stockOf = (v: VarRow) => (v.stock.trim() !== '' ? num(v.stock) : autoStock(v))
  const manualStock = vars.some((v) => v.stock.trim() !== '')
  const stockNow = vars.length ? vars.reduce((t, v) => t + stockOf(v), 0) : product ? Number(product.stock_qty) : num(f.initial)
  const expectedPieces = !product && packVars && boxesIn > 0 && perBox > 0 ? boxesIn * perBox : 0
  const named = !!f.name.trim()
  const autoName = (v: VarRow) => `${(f.name || 'Produto').trim()} - ${v.label.trim()}${v.size.trim() ? ` ${v.size.trim()}` : ''}`
  const addVars = (labels: string[]) => setVars((vs) => {
    const have = new Set(vs.map((v) => `${v.label.trim().toLowerCase()}|${v.size.trim().toLowerCase()}`))
    const fresh: string[] = []
    for (const l of labels.map((x) => x.trim())) if (l && !have.has(`${l.toLowerCase()}|`)) { have.add(`${l.toLowerCase()}|`); fresh.push(l) }
    // a variação nova já entra com custo e preço de verdade, pelo que foi configurado nas etapas anteriores
    const c = isPack ? (perBox > 0 ? num(f.cost) / perBox : 0) : num(f.cost)
    const pr = f.price.trim() ? (isPack ? (perBox > 0 ? num(f.price) / perBox : 0) : num(f.price)) : suggest(c)
    return [...vs, ...fresh.map((l) => ({ key: rid(), label: l, size: '', name: '', price: money(pr), cost: money(c), barcode: '', stock: '', min: '', pack: '' }))]
  })
  const updVar = (k: string, v: Partial<VarRow>) => setVars((vs) => vs.map((x) => (x.key === k ? { ...x, ...v } : x)))
  useEffect(() => {
    if (!autoSplit || !isPack || !perBox || !vars.length) return
    const n = vars.length, base = Math.floor(perBox / n), rest = Math.floor(perBox) % n
    const want = vars.map((_, i) => String(base + (i < rest ? 1 : 0)))
    if (vars.some((v, i) => v.pack !== want[i])) setVars((vs) => vs.map((v, i) => ({ ...v, pack: want[i] ?? v.pack })))
  }, [autoSplit, isPack, perBox, vars.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const codeMode = current?.tenant.code_mode ?? 'manual'
  async function newCode(): Promise<string | null> {
    if (!current) return null
    // sequência curta (1, 2, 3… como nas etiquetas antigas) ou código grande que nunca se repete
    const { data, error } = codeMode === 'seq' ? await supabase.rpc('next_short_code', { p_tenant: current.tenant.id }) : await supabase.rpc('next_barcode', { p_tenant: current.tenant.id })
    if (error) { setError(error.message); return null }
    return String(data)
  }
  async function genVarCodes() {
    for (const v of vars) { if (v.barcode.trim()) continue; const c = await newCode(); if (!c) return; updVar(v.key, { barcode: c }) }
  }
  function genSku() {
    const base = (f.name || 'PROD').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim().split(' ').filter(Boolean).map((w) => w.slice(0, 3)).slice(0, 3).join('-') || 'PROD'
    const used = new Set(list.map((p) => (p.sku ?? '').toUpperCase()))
    let n = 1, code = ''
    do { code = `${base}-${String(n).padStart(3, '0')}`; n++ } while (used.has(code))
    setF((x) => ({ ...x, sku: code }))
  }
  async function pickImage(file?: File | null) {
    if (!file) return
    if (!file.type.startsWith('image/')) return setError('Escolha uma imagem (.jpg, .png ou .webp).')
    try { setImage(await resizeImage(file)) } catch (e) { setError((e as Error).message) }
  }
  // código de barras já usado por outro produto desta empresa (41 e 041 contam como o mesmo)
  const codeKey = (c: string) => { const t = c.trim(); return /^\d{1,7}$/.test(t) ? t.replace(/^0+/, '') || '0' : t }
  const selfIds = useMemo(() => new Set([product?.id, ...variants.map((v) => v.id)].filter(Boolean) as string[]), [product, variants])
  const codeOwners = useMemo(() => {
    const m = new Map<string, Product>()
    for (const p of list) if (p.barcode && !selfIds.has(p.id)) m.set(codeKey(p.barcode), p)
    return m
  }, [list, selfIds]) // eslint-disable-line react-hooks/exhaustive-deps
  const takenBy = (c: string): string | null => {
    if (!c.trim()) return null
    const k = codeKey(c)
    const o = codeOwners.get(k)
    if (o) return o.name
    // repetido dentro deste cadastro (principal x variação, ou duas variações)
    const inForm = [f.barcode, ...vars.map((v) => v.barcode)].filter((x) => x.trim() && codeKey(x) === k).length
    return inForm > 1 ? 'outra variação deste produto' : null
  }
  const mainTaken = takenBy(f.barcode)
  // código que já estava salvo (repetido antigo): avisa, mas não impede salvar o resto; código novo/trocado não pode repetir
  const origCode = useMemo(() => new Map<string, string>([['main', String(product?.barcode ?? '')], ...variants.map((v) => [v.id, String(v.barcode ?? '')] as [string, string])]), [product, variants])
  const changed = (key: string | undefined, c: string) => !key || (origCode.get(key) ?? '') !== c.trim()

  async function lookup(code = f.barcode) {
    if (!code.trim()) return setError('Informe ou escaneie o código de barras.')
    setLooking(true); setInfo('')
    try {
      const r = await api<{ found: boolean; name?: string; brand?: string; image_url?: string; category?: string; source?: string }>(`/api/products/lookup?code=${encodeURIComponent(code.trim())}`)
      if (!r.found) setInfo('Não encontramos este código nas bases públicas. Preencha os dados e tire uma foto.')
      else {
        setF((x) => ({ ...x, name: x.name || r.name || '', brand: x.brand || r.brand || '', category: x.category || r.category || '' }))
        if (r.image_url && !image) setImage(r.image_url)
        setInfo(`Dados encontrados${r.source ? ` em ${r.source}` : ''}. Confira antes de salvar.`)
      }
    } catch (e) { setInfo((e as Error).message) } finally { setLooking(false) }
  }

  async function save() {
    if (!current || readOnly) return
    if (!f.name.trim()) { setTab('dados'); return setError('Informe o nome do produto.') }
    if (grade && !isPack && !vars.length) { setTab('variacoes'); return setError('Produto em grade: adicione ao menos uma variação (nome, preço e quantidade).') }
    if (mainTaken && changed('main', f.barcode)) { setTab('dados'); return setError(`O código de barras ${f.barcode.trim()} já existe nesta empresa (${mainTaken}). Use outro código.`) }
    const vTaken = vars.find((v) => takenBy(v.barcode) && changed(v.id, v.barcode))
    if (vTaken) { setTab('variacoes'); setOpenVar(vTaken.key); return setError(`O código de barras ${vTaken.barcode.trim()} (variação ${vTaken.label}) já existe nesta empresa (${takenBy(vTaken.barcode)}). Use outro código.`) }
    setBusy(true); setError('')
    // produto novo sem código: cria sozinho conforme a opção da empresa
    let autoCode: string | null = null
    if (!product && !f.barcode.trim() && codeMode !== 'manual') autoCode = await newCode()
    const p = {
      name: f.name.trim(), barcode: f.barcode.trim() || autoCode || null, sku: f.sku.trim() || null, category: f.category.trim() || null, brand: f.brand.trim() || null,
      unit: f.unit.trim() || 'un', cost: r2(boxCost), price: r2(boxPrice), min_stock: num(f.min_stock), image, attributes: attrs,
      pack_qty: isPack && !vars.length && num(f.pack) > 0 ? num(f.pack) : null,
      supplier_id: f.supplier || null, location: f.location.trim() || null, expires_at: f.expires || null, favorite: f.favorite, pricing: f.pricing,
      description: f.description.trim() || null, active: f.active, updated_at: new Date().toISOString(),
    }
    const pid = product?.id ?? crypto.randomUUID()
    const { error } = product ? await supabase.from('products').update(p).eq('id', product.id) : await supabase.from('products').insert({ ...p, id: pid, tenant_id: current.tenant.id })
    if (error) {
      setBusy(false)
      return setError(error.message.includes('barcode') ? 'Já existe um produto com este código de barras.' : error.message.includes('sku') ? 'Já existe um produto com este código interno (SKU).' : error.message.includes('image') ? 'Imagem inválida ou grande demais.' : 'Não foi possível salvar o produto.')
    }
    const qtyNow = num(f.initial)
    if (!vars.length && qtyNow !== 0 && (!product || qtyNow > 0)) {
      const { error: se } = !product
        ? await supabase.rpc('product_initial_stock', { p_tenant: current.tenant.id, p_product: pid, p_qty: qtyNow })
        : await supabase.rpc('stock_move', { p_tenant: current.tenant.id, p_product: pid, p_kind: 'in', p_qty: qtyNow, p_unit_cost: boxCost > 0 ? r2(boxCost) : null, p_reason: isPack ? `Compra de ${qtyFmt(qtyNow)} ${f.unit}` : 'Compra' })
      if (se) { setBusy(false); return setError(se.message.replace(/^.*?ERROR:\s*/, '')) }
      if (boxFin && qtyNow > 0 && boxCost > 0 && access('finance') === 'edit') {
        await supabase.from('financial_entries').insert({
          tenant_id: current.tenant.id, type: 'payable', description: `Compra de ${qtyFmt(qtyNow)} ${isPack ? `${f.unit}: ` : 'un: '}${f.name.trim()}`.slice(0, 200),
          amount: r2(boxCost * qtyNow), due_date: new Date().toISOString().slice(0, 10), paid_at: boxPaid ? new Date().toISOString() : null, category: 'Compras de mercadoria',
        })
      }
    }
    if (vars.length || offVars.length || hadVariants) {
      const { error: ve } = await supabase.rpc('save_product_variants', {
        p_parent: pid,
        p_variants: vars.map((v) => ({
          id: v.id ?? null, label: v.label.trim(), size: v.size.trim() || null, name: v.custom && v.name.trim() ? v.name.trim() : null,
          price: r2(piecePrice(v)), cost: r2(pieceCost(v)),
          barcode: v.barcode.trim() || null, min_stock: num(v.min), pack_qty: isPack ? num(v.pack) : 0,
          // estoque digitado vale como total; sem digitar, a entrada das caixas é feita abaixo (receive_pack)
          stock: v.id ? (v.stock.trim() !== '' ? (Math.abs(num(v.stock) - (v.current ?? 0)) > 0.0005 ? num(v.stock) : null) : manualStock && boxesIn * num(v.pack) > 0 ? autoStock(v) : null)
            : v.stock.trim() !== '' ? num(v.stock) : manualStock ? autoStock(v) : 0, active: true,
        })).concat(offVars.filter((v) => v.id).map((v) => ({
          id: v.id ?? null, label: v.label.trim(), size: v.size.trim() || null, name: v.custom && v.name.trim() ? v.name.trim() : null,
          price: r2(num(v.price)), cost: r2(num(v.cost)), barcode: v.barcode.trim() || null, min_stock: num(v.min), pack_qty: isPack ? num(v.pack) : 0, stock: null, active: false,
        }))),
      })
      if (ve) { setBusy(false); setTab('variacoes'); return setError(ve.message.replace(/^.*?ERROR:\s*/, '')) }
      if (isPack && boxesIn > 0 && !manualStock) {
        const { error: be } = await supabase.rpc('receive_pack', { p_parent: pid, p_boxes: boxesIn, p_finance: boxFin, p_paid: boxFin && boxPaid })
        if (be) { setBusy(false); return setError(be.message.replace(/^.*?ERROR:\s*/, '')) }
      } else if (isPack && boxesIn > 0 && boxFin && boxCost > 0 && access('finance') === 'edit') {
        await supabase.from('financial_entries').insert({
          tenant_id: current.tenant.id, type: 'payable', description: `Compra de ${boxesIn} ${boxesIn > 1 ? boxPlural : boxWord}: ${f.name.trim()}`.slice(0, 200),
          amount: r2(boxCost * boxesIn), due_date: new Date().toISOString().slice(0, 10), paid_at: boxPaid ? new Date().toISOString() : null, category: 'Compras de mercadoria',
        })
      }
    }
    setF((x) => ({ ...x, initial: '' }))
    await reload()
    setBusy(false)
    // a janela de opções só aparece na última etapa; nas outras, salva e continua
    if (tab === 'estoque') { setSaved(pid); return }
    if (!product) { goWith(navigate, `/estoque/produtos/${pid}`, { tab, notice: 'Produto salvo. Continue para as próximas etapas.' }, true); return }
    setOk('Produto salvo.')
  }
  saveRef.current = () => { if (!busy && !saved) save() }

  function duplicateNow() {
    const d: Draft = {
      f: { ...f, name: f.name.trim() ? `${f.name.trim()} (cópia)` : '', barcode: '', sku: '', initial: '', active: true },
      vars: vars.map((v) => ({ ...v, key: rid(), id: undefined, barcode: '', stock: '', current: undefined, custom: false, name: '' })),
      attrs: { ...attrs }, image,
    }
    setMenu(false); setSaved(null)
    goWith(navigate, `/estoque/produtos/novo?copia=${Date.now()}`, { draft: d })
  }
  // grade: sem etapa de preço (o preço é de cada variação), vai direto para Variações
  const gradeMode = grade && !isPack
  useEffect(() => { if (gradeMode && tab === 'preco') setTab('variacoes') }, [gradeMode, tab])
  const goTab = (t: Tab) => { if (t === 'preco' && gradeMode) t = 'variacoes'; if (t !== 'dados' && !named) { document.querySelector<HTMLInputElement>('[data-testid=product-name]')?.focus(); return } setError(''); setTab(t) }
  const tourSteps: TourStep[] = [
    { target: 'name', title: '1. Dados do produto', text: 'Comece pelo nome, do jeito que o cliente procura. Ele libera as outras etapas.', before: () => setTab('dados') },
    { target: 'barcode', title: 'Código de barras', text: <>Bipe com o leitor, use a câmera ou toque na <b>varinha</b> para o sistema gerar um código que nunca se repete.</> },
    { target: 'buy', title: 'Como você compra', text: <>Peças avulsas ou <b>caixa fechada</b>: quantas caixas, o custo de cada caixa e quantas peças vêm nela. O custo é perguntado só aqui.</> },
    { target: 'organize', title: 'Organização', text: 'Categoria, marca, fornecedor, onde fica no estoque e validade ajudam a achar e repor.' },
    { target: 'price-box', title: '2. Preço e lucro', text: <>Diga o <b>lucro que você quer</b> e as taxas: o sistema sugere o preço de venda e avisa quando o preço sair do lucro desejado.</>, before: () => setTab('preco') },
    { target: 'tab-estoque', title: '3. Estoque', text: 'Quantidade e alerta de cada variação, das caixas fechadas e o alerta do total.' },
    { target: 'tab-variacoes', title: '4. Variações', text: 'Tamanhos, cores e voltagens. As novas já entram com custo e preço calculados pelo que você configurou antes.' },
    { target: 'summary', title: 'Resumo do cadastro', text: 'Foto, preço, estoque e lucro sempre à vista. Marque como favorito para aparecer como atalho no caixa.', before: () => setTab('dados') },
    { target: 'bar', title: 'Salvar e mais opções', text: <>Salve (ou <b>Ctrl+S</b>). Em <b>Opções</b> você duplica, imprime etiqueta, vê o histórico e ajusta o estoque.</> },
  ]

  const TABS: { k: Tab; label: string; short: string; icon: typeof Package; color: string; badge?: string }[] = [
    { k: 'dados', label: 'Dados do produto', short: 'Dados', icon: Package, color: 'text-brand-600 border-brand-600' },
    { k: 'preco', label: 'Preço e lucro', short: 'Preço', icon: BadgeDollarSign, color: 'text-emerald-600 border-emerald-600' },
    { k: 'variacoes', label: 'Variações', short: 'Variações', icon: Layers, color: 'text-violet-600 border-violet-600', badge: vars.length ? String(vars.length) : undefined },
    { k: 'estoque', label: 'Estoque', short: 'Estoque', icon: Boxes, color: 'text-sky-600 border-sky-600' },
  ].filter((t) => !(gradeMode && t.k === 'preco'))

  return (
    <div className="pb-40 lg:pb-24" data-testid="product-form">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link to="/estoque/produtos" className="mb-1 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft size={15} /> Produtos</Link>
          <h1 className="text-2xl font-bold text-slate-900">{product ? product.name : duplicate ? 'Duplicar produto' : 'Novo produto'}</h1>
          {product && <p className="text-sm text-slate-500">{productCode(product.number)}{product.parent_id ? '' : ''} · {product.active ? 'ativo' : 'inativo'}</p>}
        </div>
        <button type="button" onClick={() => setTour(true)} className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-100" data-testid="tour-start"><CircleHelp size={16} /> Como funciona</button>
      </div>

      {!named && !readOnly && <div className="mb-3"><Alert kind="info">Informe o nome do produto para liberar as demais abas.</Alert></div>}
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {ok && <div className="mb-3" data-testid="product-saved-ok"><Alert kind="success">{ok}</Alert></div>}
      {info && <div className="mb-3"><Alert kind="info">{info}</Alert></div>}

      <div className="mb-4 grid grid-cols-4 border-b border-slate-200" role="tablist">
        {TABS.map((t) => (
          <button key={t.k} type="button" role="tab" aria-selected={tab === t.k} onClick={() => goTab(t.k)} data-testid={`tab-${t.k}`} data-tour={`tab-${t.k}`}
            className={`-mb-px flex min-w-0 flex-col items-center justify-center gap-1 border-b-2 px-1 py-2.5 text-xs sm:flex-row sm:gap-2 sm:px-2 sm:py-3 font-semibold sm:text-sm transition ${tab === t.k ? t.color : 'border-transparent text-slate-500 hover:text-slate-800'} ${t.k !== 'dados' && !named ? 'opacity-50' : ''}`}>
            <t.icon size={18} /> <span className="truncate sm:hidden">{t.short}</span><span className="hidden truncate sm:inline">{t.label}</span>
            {t.badge && <span className="rounded-full bg-violet-100 px-1.5 text-xs text-violet-700">{t.badge}</span>}
          </button>
        ))}
      </div>

      <fieldset disabled={readOnly} className="grid min-w-0 gap-5 lg:grid-cols-[300px_minmax(0,1fr)]">
        {/* ---------------- resumo ---------------- */}
        <aside className="order-2 flex min-w-0 flex-col gap-3 lg:order-none lg:sticky lg:top-4 lg:self-start" data-tour="summary" data-testid="product-summary">
          <div className="rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200">
            <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500"><FileText size={13} /> Resumo do cadastro</p>
            <div
              onDragOver={(e) => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); pickImage(e.dataTransfer.files?.[0]) }}
              onClick={() => !image && fileRef.current?.click()}
              className={`relative flex aspect-[16/9] cursor-pointer lg:aspect-[4/3] flex-col items-center justify-center overflow-hidden rounded-xl border-2 border-dashed text-center transition ${drag ? 'border-brand-500 bg-brand-50' : image ? 'border-transparent bg-white' : 'border-slate-300 bg-white hover:border-brand-400'}`}
              data-testid="image-drop">
              {image ? <img src={image} alt="Foto do produto" className="h-full w-full object-contain" /> : (
                <>
                  <span className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow"><ImagePlus size={22} /></span>
                  <span className="text-sm font-semibold text-slate-700">Arraste a foto aqui</span>
                  <span className="mt-0.5 px-3 text-xs text-slate-500">ou <b className="text-brand-600">clique para escolher</b> · .jpg, .png, .webp</span>
                </>
              )}
            </div>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => pickImage(e.target.files?.[0])} />
            <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => pickImage(e.target.files?.[0])} />
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Button type="button" variant="secondary" onClick={() => camRef.current?.click()} className="px-2 text-sm"><Camera size={15} /> Foto</Button>
              {image ? <Button type="button" variant="secondary" onClick={() => setImage(null)} className="px-2 text-sm text-red-600"><X size={15} /> Remover</Button>
                : <Button type="button" variant="secondary" onClick={() => fileRef.current?.click()} className="px-2 text-sm"><ImagePlus size={15} /> Imagem</Button>}
            </div>
            <button type="button" onClick={() => lookup()} disabled={looking} className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-medium text-brand-700 hover:bg-brand-50 disabled:opacity-50" data-tour="lookup">
              <Sparkles size={15} /> {looking ? 'Buscando…' : 'Buscar foto e dados pelo código'}
            </button>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <SumCard icon={BadgeDollarSign} tone="from-emerald-500 to-emerald-700" label={packVars ? 'Preço da caixa' : 'Preço de venda'} value={brl(boxPrice)} onEdit={() => goTab(gradeMode ? 'variacoes' : 'preco')} testid="sum-price" />
              <SumCard icon={Boxes} tone="from-sky-500 to-sky-700" label="Estoque" value={`${qtyFmt(stockNow)} ${vars.length && isPack ? 'peças' : f.unit.toUpperCase()}`} onEdit={() => goTab('estoque')} testid="sum-stock"
                warn={!vars.length && num(f.min_stock) > 0 && stockNow <= num(f.min_stock)} />
              <SumCard icon={Calculator} tone={profit >= 0 ? 'from-violet-500 to-violet-700' : 'from-red-500 to-red-700'} label={packVars ? 'Lucro da caixa' : 'Lucro por un.'} value={`${brl(profit)}`} sub={boxPrice > 0 ? `${margin.toFixed(1).replace('.', ',')}% de margem` : undefined} onEdit={() => goTab('preco')} />
              <SumCard icon={Layers} tone="from-amber-500 to-amber-700" label="Variações" value={vars.length ? String(vars.length) : 'Nenhuma'} sub={isPack && boxPieces ? `caixa com ${qtyFmt(boxPieces)}` : undefined} onEdit={() => goTab('variacoes')} />
            </div>
          </div>
          <div className="rounded-2xl bg-white p-3 ring-1 ring-slate-200">
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Acesso rápido</p>
            <p className="mb-2 text-xs text-slate-500">Destaque o produto nas operações mais usadas.</p>
            <Toggle checked={f.favorite} onChange={(v) => setF({ ...f, favorite: v })} label={<><Star size={14} className={f.favorite ? 'fill-amber-400 text-amber-500' : 'text-slate-400'} /> Favorito no caixa</>} help="Aparece como botão de um toque na frente de caixa, para vender sem procurar." testid="product-favorite" />
            <Toggle checked={f.active} onChange={(v) => setF({ ...f, active: v })} label="Produto ativo" help="Inativo some do caixa e das buscas, mas o histórico de vendas continua." testid="product-active" />
          </div>
        </aside>

        {/* ---------------- abas ---------------- */}
        <div className="min-w-0">
          {tab === 'dados' && (
            <div className="flex flex-col gap-5">
              <Section icon={Tag} title="Identificação">
                <Field label="Nome do produto *">
                  <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={`Ex.: ${examplesOf(segment).product}`} maxLength={200} autoFocus={!product} data-tour="name" data-testid="product-name" />
                </Field>
                <div className="grid gap-3 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.35fr)_minmax(0,1.1fr)]">
                  <Field label="Unidade">
                    <Select value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} data-testid="product-unit">{UNITS.map(([u, l]) => <option key={u} value={u}>{l}</option>)}</Select>
                  </Field>
                  <div data-tour="barcode">
                    <Label text="Código de barras" help="EAN do fabricante (bipe com o leitor) ou gere um código interno: começa com 20 e nunca se repete." />
                    <div className="flex gap-1">
                      <Input value={f.barcode} onChange={(e) => setF({ ...f, barcode: e.target.value })} inputMode="numeric" className="min-w-0 font-mono" placeholder="Bipe ou digite" data-testid="product-barcode" />
                      <Button type="button" variant="secondary" onClick={() => setScan(true)} className="shrink-0 px-2.5" aria-label="Escanear código"><ScanLine size={16} /></Button>
                      <Button type="button" variant="secondary" onClick={async () => { const c = await newCode(); if (c) setF((x) => ({ ...x, barcode: c })) }} disabled={!!f.barcode.trim()} className="shrink-0 px-2.5 text-emerald-700" aria-label="Gerar código automático" title="Gerar código automático (sem repetir)" data-testid="product-gen-code"><Wand2 size={16} /></Button>
                    </div>
                    {mainTaken && <p className="mt-1 text-xs font-semibold text-red-600" data-testid="barcode-taken">Este código de barras já existe nesta empresa: {mainTaken}.</p>}
                    <CodeModePicker />
                  </div>
                  <div>
                    <Label text="Código interno (SKU)" help="Seu código de referência, para achar rápido e na nota. Ex.: CAM-BAS-001. A varinha cria um a partir do nome, sem repetir." />
                    <div className="flex gap-1">
                      <Input value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })} maxLength={60} className="min-w-0" placeholder="Ex.: PROD-001" data-testid="product-sku" />
                      <Button type="button" variant="secondary" onClick={genSku} disabled={!!f.sku.trim()} className="shrink-0 px-2.5 text-emerald-700" aria-label="Gerar código interno" data-testid="product-gen-sku"><Wand2 size={16} /></Button>
                    </div>
                  </div>
                </div>
              </Section>

              <Section icon={Layers} title="Tipo de produto" testid="type-section">
                <div className="grid gap-2 sm:grid-cols-3">
                  <Choice active={!isPack && !grade} onClick={() => { setGrade(false); if (isPack) setF({ ...f, unit: 'un' }) }} icon={Package} title="Avulso" sub="Uma peça, um preço" testid="buy-piece" />
                  <Choice active={isPack} onClick={() => { setGrade(false); if (!isPack) setF({ ...f, unit: 'cx' }) }} icon={Boxes} title="Caixa fechada" sub="Vem uma caixa com várias peças" testid="buy-box" />
                  <Choice active={!isPack && grade} onClick={() => { setGrade(true); if (isPack) setF({ ...f, unit: 'un' }) }} icon={Layers} title="Grade" sub="Sem preço próprio; cada variação tem nome, preço e quantidade" testid="buy-grade" />
                </div>
                {grade && !isPack && (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl bg-violet-50 px-3 py-2 text-sm text-violet-900 ring-1 ring-violet-200" data-testid="grade-info">
                    <span className="flex-1">O produto principal não tem preço nem quantidade próprios. {vars.length ? <>São <b>{vars.length}</b> variações; cada uma tem seu nome, preço e quantidade.</> : 'Cadastre as variações (cor, tamanho, modelo) com o preço e a quantidade de cada uma.'}</span>
                    <button type="button" onClick={() => goTab('variacoes')} className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-700" data-testid="grade-go-vars">{vars.length ? 'Ver variações' : 'Adicionar variações'}</button>
                  </div>
                )}
              </Section>

              {!gradeMode && (
              <Section icon={PackageOpen} title="Como você compra" tour="buy" testid="buy-section">
                {isPack ? (
                  <div className="grid gap-3 sm:grid-cols-3" data-testid="box-section">
                    <div>
                      <Label text={product ? `Chegaram mais ${boxPlural}? Quantas` : `Quantas ${boxPlural} você tem`} help={product ? 'Ao salvar, entra no estoque. Deixe vazio se não chegou nada.' : `Quantidade de ${boxPlural} que entra no estoque ao salvar.`} />
                      <Input inputMode="numeric" value={f.initial} placeholder="0" onChange={(e) => setF({ ...f, initial: e.target.value.replace(/\D/g, '') })} data-testid="buy-qty" />
                    </div>
                    <div>
                      <Label text={`Custo de cada ${boxWord} (R$)`} help={packVars ? `Quanto você paga pela ${boxWord}. Pode deixar vazio: vira a soma do custo das peças.` : `Quanto você paga por ${boxWord} (último preço de compra).`} />
                      <Input money inputMode="decimal" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} placeholder={packVars && autoCost ? `${money(autoCost)} (soma)` : '0,00'} aria-label="Custo (R$)" data-testid="product-cost" />
                    </div>
                    <div>
                      <Label text={`Peças em cada ${boxWord}`} help="Quantas peças vêm dentro. Se tiver cores ou tamanhos, você divide essas peças na etapa Variações." />
                      <Input inputMode="decimal" value={f.pack} placeholder={f.unit === 'dz' ? '12' : 'Ex.: 12'} onChange={(e) => setF({ ...f, pack: e.target.value })} data-testid="product-pack" />
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-3" data-testid="piece-section">
                    {!vars.length && !grade && (
                      <div>
                        <Label text={product ? 'Comprou mais? Quantas' : `Quantas peças você tem (${f.unit})`} help={product ? 'Ao salvar, entra no estoque. Deixe vazio se não chegou nada.' : 'Quantidade que entra no estoque ao salvar.'} />
                        <Input inputMode="decimal" value={f.initial} placeholder="0" onChange={(e) => setF({ ...f, initial: e.target.value })} data-testid="buy-qty" />
                      </div>
                    )}
                    <div>
                      <Label text={grade ? 'Custo padrão das peças (R$, opcional)' : 'Custo de cada peça (R$)'} help={grade ? 'Usado nas variações que ficarem sem custo próprio. Cada variação pode ter o seu custo.' : 'Quanto você paga por unidade (último preço de compra). Entradas com custo atualizam este valor.'} />
                      <Input money inputMode="decimal" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} placeholder="0,00" aria-label="Custo (R$)" data-testid="product-cost" />
                    </div>
                    {(vars.length > 0 || grade) && <p className="self-end pb-2 text-xs text-slate-500 sm:col-span-2">A quantidade de cada variação você edita na lista de <b>Variações</b> (ou na etapa Estoque).</p>}
                  </div>
                )}
                <div className="flex flex-wrap gap-2" data-testid="buy-info">
                  {isPack && perBox > 0 && <Pill tone="sky">1 {f.unit} = {qtyFmt(perBox)} peças</Pill>}
                  {isPack && pieceCostMain > 0 && <Pill tone="violet">Custo por peça <b data-testid="piece-cost">{brl(pieceCostMain)}</b></Pill>}
                  {num(f.initial) > 0 && boxCost > 0 && (isPack || !vars.length) && <Pill tone="amber">Compra: {qtyFmt(num(f.initial))} × {brl(boxCost)} = <b data-testid="buy-total">{brl(r2(boxCost * num(f.initial)))}</b></Pill>}
                  {isPack && num(f.initial) > 0 && (packVars ? boxPieces : perBox) > 0 && <Pill tone="emerald">Entram {qtyFmt(num(f.initial) * (packVars ? boxPieces : perBox))} peças</Pill>}
                </div>
                {num(f.initial) > 0 && boxCost > 0 && (isPack || !vars.length) && access('finance') === 'edit' && (
                  <div className="flex flex-wrap gap-x-5 gap-y-1 rounded-xl bg-amber-50 px-3 py-2 text-sm ring-1 ring-amber-200">
                    <label className="flex items-center gap-2"><input type="checkbox" checked={boxFin} onChange={(e) => setBoxFin(e.target.checked)} data-testid="box-finance" /> Lançar <b>{brl(r2(boxCost * num(f.initial)))}</b> em Contas a pagar</label>
                    {boxFin && <label className="flex items-center gap-2"><input type="checkbox" checked={boxPaid} onChange={(e) => setBoxPaid(e.target.checked)} data-testid="box-paid" /> Já está pago</label>}
                  </div>
                )}
                {isPack && !vars.length && (
                  <button type="button" onClick={() => goTab('variacoes')} className="inline-flex items-center gap-1.5 self-start rounded-lg bg-violet-50 px-3 py-2 text-sm font-semibold text-violet-700 ring-1 ring-violet-200 hover:bg-violet-100" data-testid="box-split-open">
                    <Layers size={15} /> A {boxWord} tem cores ou tamanhos? Divida na etapa Variações
                  </button>
                )}
              </Section>
              )}

              <Section icon={SlidersHorizontal} title="Organização" tour="organize">
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Categoria (grupo)">
                    <Input list="pf-categories" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} placeholder="Selecione ou digite" />
                    <datalist id="pf-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
                  </Field>
                  <Field label="Marca">
                    <Input list="pf-brands" value={f.brand} maxLength={80} onChange={(e) => setF({ ...f, brand: e.target.value })} placeholder="Ex.: Nike, Tramontina" data-testid="product-brand" />
                    <datalist id="pf-brands">{brands.map((b) => <option key={b} value={b} />)}</datalist>
                  </Field>
                  <div>
                    <Label text="Fornecedor" help="De quem você compra. Ajuda na reposição e nas compras." />
                    <div className="flex gap-1">
                      <Select value={f.supplier} onChange={(e) => setF({ ...f, supplier: e.target.value })} className="min-w-0" data-testid="product-supplier">
                        <option value="">Selecione</option>
                        {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </Select>
                      <Button type="button" onClick={() => setNewSup(true)} className="shrink-0 bg-emerald-600 px-2.5 hover:bg-emerald-700" aria-label="Cadastrar fornecedor" data-testid="product-new-supplier"><Plus size={16} /></Button>
                    </div>
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                  <div>
                    <Label text="Localização no estoque" help="Onde o produto fica guardado, para achar rápido. Ex.: Corredor A, prateleira 3." />
                    <div className="relative"><MapPin size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                      <Input value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} maxLength={255} className="pl-9" placeholder="Ex.: Corredor A, prateleira 3" data-testid="product-location" /></div>
                  </div>
                  <div>
                    <Label text="Data de validade" help="Para alimentos, remédios e cosméticos. A lista do estoque avisa quando estiver perto de vencer." />
                    <Input type="date" value={f.expires} onChange={(e) => setF({ ...f, expires: e.target.value })} data-testid="product-expires" />
                  </div>
                </div>
              </Section>

              {!isPack && (segment.productFields?.length ?? 0) > 0 && (
                <Section icon={ListPlus} title={`Detalhes (${segment.label.toLowerCase()})`}>
                  <DynamicFields fields={segment.productFields!} value={attrs} onChange={setAttrs} />
                </Section>
              )}

              <Section icon={FileText} title="Informações complementares">
                <Field label="Observações / descrição"><Textarea rows={3} maxLength={5000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Observações sobre o produto" /></Field>
                <p className="-mt-2 text-right text-[11px] text-slate-400">{f.description.length}/5000</p>
              </Section>

              <div className="flex justify-end">
                <Button type="button" variant="secondary" onClick={() => goTab(gradeMode ? 'variacoes' : 'preco')} disabled={!named} data-testid="next-preco">{gradeMode ? 'Continuar para Variações →' : 'Continuar →'}</Button>
              </div>
            </div>
          )}

          {tab === 'preco' && (
            <div className="flex flex-col gap-5">
              {mainGap?.state === 'down' && <GapCard g={mainGap} margin={pc!.margin} what={packVars ? `a ${boxWord}` : 'o produto'} />}
              {!packVars && below.length > 0 && <BelowVarsCard n={below.length} total={below.reduce((t, g) => t + (g ? g.diffMoney : 0), 0)} onFix={() => goTab('variacoes')} />}
              <Section icon={Calculator} title="Preço e lucro" tour="price-box">
                <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-sm ring-1 ring-slate-200" data-testid="cost-readonly">
                  <span className="text-slate-500">{isPack ? `Custo da ${boxWord}` : 'Custo da peça'}</span>
                  <b className="text-slate-900">{boxCost > 0 ? brl(boxCost) : '—'}</b>
                  {isPack && pieceCostMain > 0 && <span className="text-slate-500">· {brl(pieceCostMain)} por peça</span>}
                  <button type="button" onClick={() => goTab('dados')} className="ml-auto text-xs font-medium text-brand-600 hover:underline" data-testid="edit-cost">alterar em Dados</button>
                </div>
                {boxCost <= 0 && <Alert kind="info">Informe o custo em <b>Dados › Como você compra</b> para o sistema sugerir o preço.</Alert>}

                <div>
                  <p className="mb-1.5 text-sm font-semibold text-slate-700">Quanto você quer ganhar?</p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Field label="Lucro desejado (%)"><Input inputMode="decimal" value={pin.margin} placeholder="Ex.: 30" onChange={(e) => setPricing('margin', e.target.value)} data-testid="pr-margin" /></Field>
                    <div><Label text="Impostos (%)" help="Ex.: 6 no Simples Nacional." /><Input inputMode="decimal" value={pin.tax} placeholder="0" onChange={(e) => setPricing('tax', e.target.value)} data-testid="pr-tax" /></div>
                    <div><Label text="Taxa do cartão (%)" help="Taxa média da maquininha." /><Input inputMode="decimal" value={pin.card} placeholder="0" onChange={(e) => setPricing('card', e.target.value)} data-testid="pr-card" /></div>
                    <div><Label text="Outras despesas (%)" help="Aluguel, comissão, embalagem…" /><Input inputMode="decimal" value={pin.other} placeholder="0" onChange={(e) => setPricing('other', e.target.value)} data-testid="pr-other" /></div>
                  </div>
                  {pc && feePct + pc.margin >= 100 && <p className="mt-1 text-sm text-red-600">A soma das porcentagens passou de 100%: diminua o lucro ou as taxas.</p>}
                </div>

                {pc && boxCost > 0 && !(grade && !isPack) && feePct + pc.margin < 100 && (
                  <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-gradient-to-br from-violet-50 to-fuchsia-50 p-3 ring-1 ring-violet-200" data-testid="price-suggestion">
                    <div className="flex-1">
                      <p className="text-xs font-medium text-violet-700">Preço sugerido {isPack ? `da ${boxWord}` : ''}</p>
                      <p className="text-2xl font-bold text-violet-900" data-testid="price-suggested">{brl(packVars ? autoPriceSuggested : sugMain)}</p>
                      <p className="text-xs text-violet-700">
                        Lucro de {brl((packVars ? autoPriceSuggested : sugMain) * pc.margin / 100)} depois das taxas ({pct(pc.margin)})
                        {isPack && perBox > 0 && !packVars ? <> · sai a {brl(sugMain / perBox)} a peça</> : null}
                        {packVars ? ' · cada variação com o preço exato pelo custo dela' : null}
                      </p>
                    </div>
                    <Button type="button" onClick={applyMainSuggested} className="bg-violet-600 hover:bg-violet-700" data-testid="use-suggested"><Wand2 size={16} /> Usar preço sugerido</Button>
                  </div>
                )}

                {grade && !isPack ? (
                  <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200" data-testid="grade-price-info">
                    <p className="flex-1 text-sm text-slate-700">Produto em <b>grade</b>: não tem preço próprio. O preço de venda é o de <b>cada variação</b>{vars.length && boxPrice > 0 ? <> (a partir de <b data-testid="grade-from">{brl(boxPrice)}</b>)</> : null}. O lucro desejado acima serve para sugerir o preço das variações.</p>
                    <Button type="button" variant="secondary" onClick={() => goTab('variacoes')}>Preços das variações</Button>
                  </div>
                ) : (
                <div className="grid gap-3 rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200 sm:grid-cols-2">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <Label text={packVars ? `Preço da ${boxWord} fechada (R$)` : isPack ? `Preço da ${boxWord} (R$)` : 'Preço de venda (R$)'} help={packVars ? `É a soma do preço das peças (o que o caixa cobra pela ${boxWord}). Ao mudar aqui, o preço de cada peça muda na mesma proporção.` : 'Quanto o cliente paga.'} />
                      <span className="rounded-full bg-emerald-100 px-2 text-[10px] font-semibold text-emerald-700">Venda</span>
                    </div>
                    <Input money inputMode="decimal" value={packVars ? bpText ?? money(boxPrice) : f.price} placeholder={sugMain ? money(sugMain) : '0,00'}
                      onFocus={() => packVars && setBpText(money(boxPrice))} onChange={(e) => (packVars ? setBpText(e.target.value) : setF({ ...f, price: e.target.value }))}
                      onBlur={() => { if (packVars && bpText !== null) { if (Math.abs(num(bpText) - boxPrice) > 0.004) setBoxPriceTo(num(bpText)); setBpText(null) } }} className="text-right text-lg font-semibold" aria-label="Preço de venda (R$)" data-testid="product-price" />
                    <GapBadge g={mainGap} />
                    {isPack && !packVars && perBox > 0 && boxPrice > 0 && <p className="mt-1 text-xs text-slate-500" data-testid="pack-unit-info">Sai a <b>{brl(boxPrice / perBox)}</b> a peça</p>}
                  </div>
                  <div className="rounded-xl bg-white p-3 ring-1 ring-slate-200">
                    <p className="text-xs text-slate-500">{isPack ? `Lucro da ${boxWord}` : 'Lucro por peça'}</p>
                    <p className={`text-2xl font-bold ${profit >= 0 ? 'text-emerald-600' : 'text-red-600'}`} data-testid="product-profit">{brl(profit)}</p>
                    <div className="mt-1 flex justify-between border-t border-slate-100 pt-1 text-xs text-slate-500"><span>Margem estimada</span><b className="text-slate-700">{margin.toFixed(2).replace('.', ',')}%</b></div>
                    {mainGap && <div className="flex justify-between gap-2 text-xs text-slate-500" title="Depois de impostos, taxa do cartão e despesas"><span>Lucro real</span><b className={`whitespace-nowrap ${mainGap.profitReal >= 0 ? 'text-emerald-700' : 'text-red-600'}`} data-testid="product-real-profit">{brl(mainGap.profitReal)} · {pct(mainGap.pctReal)}</b></div>}
                    {pc && <div className="flex justify-between gap-2 text-xs text-slate-500"><span>Desejado</span><b className="whitespace-nowrap text-violet-700">{pct(pc.margin)}{mainGap ? ` · ${brl(mainGap.target)}` : ''}</b></div>}
                  </div>
                </div>
                )}
              </Section>
              <div className="flex justify-between">
                <Button type="button" variant="secondary" onClick={() => goTab('dados')}>← Dados</Button>
                <Button type="button" variant="secondary" onClick={() => goTab('variacoes')} data-testid="next-variacoes">Continuar →</Button>
              </div>
            </div>
          )}

          {tab === 'estoque' && (
            <div className="flex flex-col gap-5">
              <Section icon={Boxes} title="Estoque" tour="stock-box" testid="stock-box">
                {vars.length ? (
                  <>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      <div className="rounded-xl bg-sky-50 p-3 ring-1 ring-sky-200"><p className="text-xs text-sky-700">Total nas variações</p><p className="text-xl font-bold text-sky-900" data-testid="variants-total">{qtyFmt(stockNow)} {isPack ? 'peças' : f.unit}</p></div>
                      {isPack && <div className="rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200"><p className="text-xs text-amber-700">{boxPlural[0].toUpperCase() + boxPlural.slice(1)} fechadas</p><p className="text-xl font-bold text-amber-900" data-testid="stock-boxes">{boxSize > 0 ? qtyFmt(Math.floor(stockNow / boxSize)) : '—'}</p><p className="text-[11px] text-amber-700">{boxSize > 0 ? `de ${qtyFmt(boxSize)} peças` : 'informe as peças por caixa'}</p></div>}
                      <div className="col-span-2 sm:col-span-1">
                        <Label text="Alerta do total" help="Quando a soma de todas as variações chegar nesta quantidade, o produto aparece em 'Estoque baixo'." />
                        <Input inputMode="decimal" value={f.min_stock} onChange={(e) => setF({ ...f, min_stock: e.target.value })} placeholder="0" aria-label="Estoque mínimo" data-testid="product-min" />
                      </div>
                    </div>
                    {perBox > 0 && boxPieces > 0 && perBox !== boxPieces && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-800 ring-1 ring-red-200" data-testid="stock-pack-mismatch">As variações somam {qtyFmt(boxPieces)} peças por {boxWord}, mas você informou {qtyFmt(perBox)} peças em cada {boxWord}. Confira em Variações › Na {boxWord}.</p>}
                    {expectedPieces > 0 && Math.abs(stockNow - expectedPieces) > 0.0005 && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-800 ring-1 ring-red-200" data-testid="stock-mismatch">A quantidade das variações ({qtyFmt(stockNow)} peças) não bate com o que você informou: {boxesIn} {boxesIn > 1 ? boxPlural : boxWord} × {qtyFmt(perBox)} = {qtyFmt(expectedPieces)} peças. {stockNow > expectedPieces ? `Passou ${qtyFmt(stockNow - expectedPieces)}.` : `Faltam ${qtyFmt(expectedPieces - stockNow)}.`}</p>}
                    {isPack && boxesIn > 0 && boxPieces > 0 && !manualStock && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="stock-incoming">Ao salvar entram mais {qtyFmt(num(f.initial))} {boxWord}(s): {vars.filter((v) => num(v.pack) > 0).map((v) => `${qtyFmt(num(f.initial) * num(v.pack))} ${v.label}${v.size ? ` ${v.size}` : ''}`).join(', ')}.</p>}
                    <div className="overflow-x-auto rounded-xl ring-1 ring-slate-200">
                      <table className="w-full text-sm" data-testid="stock-table">
                        <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="px-3 py-2 font-medium">Variação</th>{isPack && <th className="px-3 py-2 font-medium">Na {boxWord}</th>}<th className="px-3 py-2 font-medium">{product ? 'Estoque' : 'Qtd. inicial'} ({isPack ? 'peças' : f.unit})</th><th className="px-3 py-2 font-medium">Alerta abaixo de</th></tr></thead>
                        <tbody className="divide-y divide-slate-100">
                          {vars.map((v) => {
                            const s = v.stock.trim() !== '' ? num(v.stock) : v.current ?? 0
                            const low = num(v.min) > 0 && s <= num(v.min)
                            return (
                              <tr key={v.key} data-testid="stock-row">
                                <td className="px-3 py-1.5 font-medium">{v.label || '—'}{v.size ? <span className="ml-1 text-slate-500">{v.size}</span> : null}{low && <span className="ml-1.5 rounded bg-red-100 px-1 text-[10px] font-semibold text-red-700">baixo</span>}</td>
                                {isPack && <td className="px-3 py-1.5 text-slate-600">{qtyFmt(num(v.pack))}</td>}
                                <td className="px-3 py-1.5"><Input inputMode="decimal" value={v.stock !== '' ? v.stock : qtyIn(autoStock(v))} onChange={(e) => updVar(v.key, { stock: e.target.value })} className="w-24" aria-label={`Estoque ${v.label}`} data-testid="variant-stock" />
                                  {v.stock === '' && boxesIn > 0 && num(v.pack) > 0 && <span className="block text-[11px] text-slate-400">{v.current ? `${qtyFmt(v.current)} + ` : ''}{boxesIn} × {qtyFmt(num(v.pack))}</span>}
                                  {v.id && v.stock.trim() !== '' && Math.abs(num(v.stock) - (v.current ?? 0)) > 0.0005 && <span className="block text-[11px] text-amber-700">{qtyFmt(v.current ?? 0)} → {qtyFmt(num(v.stock))} (fica no histórico)</span>}</td>
                                <td className="px-3 py-1.5"><Input inputMode="decimal" value={v.min} placeholder="0" onChange={(e) => updVar(v.key, { min: e.target.value })} className="w-24" aria-label={`Estoque mínimo ${v.label}`} data-testid="variant-min" /></td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)]">
                    {product ? (
                      <div className="flex items-end gap-2 sm:col-span-2">
                        <Field label="Saldo atual"><Input value={`${qtyFmt(product.stock_qty)} ${product.unit}`} disabled /></Field>
                        {!readOnly && <Button type="button" onClick={() => setMoving(true)} className="shrink-0 bg-sky-600 hover:bg-sky-700" data-testid="product-adjust"><SlidersHorizontal size={16} /> Ajustar estoque</Button>}
                      </div>
                    ) : (
                      <div className="sm:col-span-2"><Field label={isPack ? `Quantidade inicial (${boxPlural})` : 'Quantidade inicial'}><Input inputMode="decimal" value={f.initial} onChange={(e) => setF({ ...f, initial: e.target.value })} placeholder="0" aria-label="Quantidade inicial" data-testid="product-initial" /></Field></div>
                    )}
                    <div>
                      <Label text="Estoque mínimo (alerta)" help="Quando o estoque chegar nesta quantidade, o produto aparece em 'Estoque baixo'." />
                      <Input inputMode="decimal" value={f.min_stock} onChange={(e) => setF({ ...f, min_stock: e.target.value })} placeholder="0" aria-label="Estoque mínimo" data-testid="product-min" />
                    </div>
                    {product && num(f.initial) > 0 && <p className="text-xs text-amber-800 sm:col-span-3">Ao salvar entram mais {qtyFmt(num(f.initial))} {f.unit} (informado em Dados).</p>}
                    {isPack && perBox > 0 && <p className="text-xs text-slate-500 sm:col-span-3" data-testid="stock-pieces">{qtyFmt(stockNow)} {boxWord}(s) = {qtyFmt(stockNow * perBox)} peças</p>}
                  </div>
                )}
                <div className={`flex items-center gap-3 rounded-xl p-3 ${stockNow <= 0 ? 'bg-red-50 text-red-800 ring-1 ring-red-200' : num(f.min_stock) > 0 && stockNow <= num(f.min_stock) ? 'bg-amber-50 text-amber-900 ring-1 ring-amber-200' : 'bg-emerald-50 text-emerald-900 ring-1 ring-emerald-200'}`}>
                  <PackageOpen size={28} className="shrink-0 opacity-70" />
                  <div><p className="text-xs font-medium">Estoque {product ? 'atual' : 'ao salvar'}</p><p className="text-2xl font-bold">{qtyFmt(stockNow)} <span className="text-sm font-semibold">{(vars.length && isPack ? 'peças' : f.unit).toUpperCase()}</span></p>
                    <p className="text-xs">{stockNow <= 0 ? 'Sem saldo para venda.' : num(f.min_stock) > 0 && stockNow <= num(f.min_stock) ? 'Abaixo do mínimo: hora de repor.' : 'Saldo disponível para venda.'}</p></div>
                </div>
              </Section>
              <div className="flex justify-between">
                <Button type="button" variant="secondary" onClick={() => goTab('variacoes')}>← Variações</Button>
              </div>
            </div>
          )}

          {tab === 'variacoes' && (
            <div className="flex flex-col gap-5">
              <Section icon={Layers} title={`Variações${vars.length ? ` (${vars.length})` : ''}`} tour="variants" testid="variants-box">
                <p className="-mt-2 text-sm text-slate-500">Cada variação tem nome, tamanho, preço, custo e código de barras. As novas já entram com o custo e o preço calculados pelo que você configurou (custo{isPack ? ` da ${boxWord} ÷ peças` : ' do produto'}{pc ? ' e lucro desejado' : ''}). A quantidade de cada uma você edita direto na lista (o alerta de estoque fica na etapa Estoque).</p>
                <div className="flex flex-wrap gap-1.5">
                  {VARIANT_PRESETS.map(([l, ls]) => <button key={l} type="button" onClick={() => addVars(ls)} className="rounded-full bg-violet-50 px-3 py-1 text-xs font-semibold text-violet-700 ring-1 ring-violet-200 hover:bg-violet-100" data-testid={`vp-${ls[0]}`}>+ {l}</button>)}
                </div>
                <div className="flex gap-2">
                  <Input value={varText} onChange={(e) => setVarText(e.target.value)} placeholder="Ou digite separado por vírgula: Azul, Preto, Branco" data-testid="variant-text"
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addVars(varText.split(',')); setVarText('') } }} />
                  <Button type="button" variant="secondary" onClick={() => { addVars(varText.split(',')); setVarText('') }} data-testid="variant-add"><Plus size={16} /> Adicionar</Button>
                </div>
                {isPack && vars.length > 0 && (
                  <div className="flex flex-col gap-2 rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200" data-testid="pack-info">
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="w-44"><Label text={`Peças em cada ${boxWord}`} help="Vem de Dados. Toque em Dividir igualmente ou informe peça por peça em 'Na caixa'." /><Input inputMode="numeric" value={f.pack} placeholder="Ex.: 12" onChange={(e) => setF({ ...f, pack: e.target.value.replace(/[^\d]/g, '') })} data-testid="box-total" /></div>
                      <Button type="button" variant="secondary" onClick={splitEven} disabled={!perBox} data-testid="box-split-even"><Layers size={15} /> Dividir igualmente</Button>
                      <p className="pb-2 text-xs text-amber-900">Divididas: <b>{qtyFmt(boxPieces)}</b>{perBox ? ` de ${qtyFmt(perBox)}` : ''} peças.</p>
                    </div>
                    {perBox > 0 && perBox !== boxPieces && (
                      <p className="rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-800 ring-1 ring-red-200" data-testid="box-mismatch">A quantidade de peças das variações ({qtyFmt(boxPieces)}) não bate com as {qtyFmt(perBox)} peças que você informou por {boxWord}. {boxPieces < perBox ? `Faltam ${qtyFmt(perBox - boxPieces)}.` : `Passou ${qtyFmt(boxPieces - perBox)}.`}</p>
                    )}
                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded-lg bg-white p-2 ring-1 ring-amber-200"><p className="text-[11px] text-slate-500">Custo da {boxWord}</p><p className="font-bold" data-testid="box-cost">{brl(boxCost)}</p></div>
                      <div className="rounded-lg bg-white p-2 ring-1 ring-amber-200"><p className="text-[11px] text-slate-500">Preço da {boxWord}</p><p className="font-bold" data-testid="box-price">{brl(boxPrice)}</p></div>
                      <div className="rounded-lg bg-white p-2 ring-1 ring-amber-200"><p className="text-[11px] text-slate-500">Lucro da {boxWord}</p><p className={`font-bold ${profit >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>{brl(profit)}</p></div>
                    </div>
                    <GapBadge g={mainGap} />
                    <p className="text-[11px] text-amber-900">Bipar o código do produto principal{f.barcode ? ` (${f.barcode})` : ''} no caixa vende a {boxWord} inteira.</p>
                  </div>
                )}
                {pc && vars.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl bg-violet-50 px-3 py-2 text-sm ring-1 ring-violet-200" data-testid="vars-pricing">
                    <Calculator size={16} className="text-violet-600" />
                    <span className="flex-1 text-violet-900">Lucro desejado <b>{pct(pc.margin)}</b>{feePct ? <> · taxas e impostos {pct(feePct)}</> : null}. Cada variação tem o preço exato pelo custo dela.</span>
                    <Button type="button" onClick={applySuggested} className="bg-violet-600 px-3 py-1.5 text-sm hover:bg-violet-700" data-testid="vars-apply-suggested"><Wand2 size={15} /> Aplicar preço sugerido em todas</Button>
                  </div>
                )}
                {below.length > 0 && <BelowVarsCard n={below.length} total={below.reduce((t, g) => t + (g ? g.diffMoney : 0), 0)} />}
                {vars.some((v) => !v.barcode.trim()) && (
                  <button type="button" onClick={genVarCodes} className="inline-flex items-center gap-1.5 self-start text-sm font-medium text-emerald-700 hover:underline" data-testid="variants-gen-codes"><Wand2 size={15} /> Gerar código de barras para as variações sem código</button>
                )}
                {vars.length === 0 ? (
                  <div className="rounded-xl border-2 border-dashed border-slate-200 p-6 text-center text-sm text-slate-500"><Layers size={26} className="mx-auto mb-2 text-slate-300" />Sem variações: o produto é vendido como um só item.</div>
                ) : (
                  <div className="flex flex-col gap-2" data-testid="variants-table">
                    {selVars.size > 0 && (
                      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-900 px-3 py-2 text-sm text-white" data-testid="vars-bulk">
                        <b>{selVars.size} marcada(s)</b>
                        <Input money value={bulkPrice} onChange={(e) => setBulkPrice(e.target.value)} placeholder="Novo preço" className="w-32 text-slate-900" aria-label="Preço para as marcadas" data-testid="vars-bulk-price" />
                        <Button type="button" variant="secondary" className="px-2.5 py-1.5 text-xs" disabled={!(num(bulkPrice) > 0)} onClick={() => { setVars((vs) => vs.map((x) => (selVars.has(x.key) ? { ...x, price: money(num(bulkPrice)) } : x))); setBulkPrice('') }} data-testid="vars-bulk-apply">Aplicar preço</Button>
                        <Button type="button" variant="secondary" className="px-2.5 py-1.5 text-xs" onClick={async () => { for (const x of vars) { if (!selVars.has(x.key) || x.barcode.trim()) continue; const c = await newCode(); if (!c) return; updVar(x.key, { barcode: c }) } }}><Wand2 size={13} /> Gerar código</Button>
                        <Button type="button" variant="secondary" className="px-2.5 py-1.5 text-xs" onClick={() => { const off = vars.filter((x) => selVars.has(x.key)); setVars((vs) => vs.filter((x) => !selVars.has(x.key))); setOffVars((o) => [...o, ...off.filter((x) => x.id)]); setSelVars(new Set()) }} data-testid="vars-bulk-off">Inativar</Button>
                        <button type="button" className="ml-auto text-xs text-white/70 hover:text-white" onClick={() => setSelVars(new Set())}>Limpar</button>
                      </div>
                    )}
                    <button type="button" onClick={() => { setAllOpen((x) => !x); setOpenVar(null) }} className="self-end text-xs font-medium text-violet-700 hover:underline" data-testid="vars-open-all">{allOpen ? 'Fechar detalhes' : 'Abrir detalhes de todas (custo, código, tamanho)'}</button>
                    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                      <div className="hidden grid-cols-[28px_minmax(0,1fr)_80px_140px_88px_36px] items-center gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-500 sm:grid">
                        <input type="checkbox" checked={vars.length > 0 && vars.every((x) => selVars.has(x.key))} onChange={(e) => setSelVars(e.target.checked ? new Set(vars.map((x) => x.key)) : new Set())} className="h-4 w-4 accent-violet-600" aria-label="Marcar todas" data-testid="vars-check-all" />
                        <span>Variação</span><span className="text-right">Quantidade</span><span className="text-right">Preço de venda</span><span className="text-center">Status</span><span />
                      </div>
                      {vars.map((v, i) => {
                        const open = allOpen || openVar === v.key
                        const stockNowV = v.stock.trim() !== '' ? num(v.stock) : v.current ?? 0
                        return (
                          <div key={v.key} className={`border-b border-slate-100 last:border-0 ${open ? 'bg-violet-50/30' : ''}`} data-testid="variant-row">
                            <div className="grid grid-cols-[24px_minmax(0,1fr)_64px_104px_32px] items-center gap-2 px-3 py-2 sm:grid-cols-[28px_minmax(0,1fr)_80px_140px_88px_36px]">
                              <input type="checkbox" checked={selVars.has(v.key)} onChange={(e) => setSelVars((s0) => { const n = new Set(s0); if (e.target.checked) n.add(v.key); else n.delete(v.key); return n })} className="h-4 w-4 accent-violet-600" aria-label={`Marcar ${v.label}`} data-testid="var-check" />
                              <button type="button" onClick={() => setOpenVar(open ? null : v.key)} className="min-w-0 text-left" data-testid="var-open">
                                <span className="block truncate text-sm font-semibold uppercase">{v.custom && v.name.trim() ? v.name : autoName(v)}</span>
                                <span className="block truncate font-mono text-xs text-slate-500">{takenBy(v.barcode) && <span className="mr-1 font-sans font-semibold text-red-600" data-testid="var-code-taken">código já existe ·</span>}{v.barcode.trim() || <span className="font-sans text-amber-700">sem código</span>}{isPack && v.pack ? <span className="font-sans"> · {v.pack} na {boxWord}</span> : null}</span>
                              </button>
                              <div title={`Atual: ${qtyFmt(stockNowV)} ${f.unit.toUpperCase()}`}><Input inputMode="decimal" value={v.stock !== '' ? v.stock : qtyIn(autoStock(v))} onChange={(e) => updVar(v.key, { stock: e.target.value })} className="px-2 text-right" aria-label={`Quantidade ${v.label}`} data-testid="var-stock-inline" /></div>
                              <div><Input money value={v.price} placeholder={money(piecePrice(v)) || '0,00'} onChange={(e) => updVar(v.key, { price: e.target.value })} className="text-right" aria-label={`Preço ${v.label}`} data-testid="var-price-inline" />{!open && <GapBadge g={varGaps[i]} small />}</div>
                              <label className="hidden cursor-pointer items-center justify-center gap-1.5 text-xs font-medium text-emerald-700 sm:flex" title="Desligar deixa a variação inativa (não aparece no caixa)">
                                <input type="checkbox" checked onChange={() => { setVars((vs) => vs.filter((x) => x.key !== v.key)); if (v.id) setOffVars((o) => [...o, v]) }} className="peer sr-only" data-testid="var-active" />
                                <span className="relative h-5 w-9 rounded-full bg-emerald-500 after:absolute after:right-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white" /> Ativo
                              </label>
                              <button type="button" onClick={() => setOpenVar(open ? null : v.key)} className="rounded p-1.5 text-slate-500 hover:bg-slate-100" aria-label={`Detalhes de ${v.label}`} data-testid="var-menu">{open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</button>
                            </div>
                            {open && (
                              <div className="border-t border-violet-100 bg-violet-50/40 p-3" data-testid="variant-detail">
                        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.6fr)_auto] items-end gap-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
                          <Field label="Variação (nome, cor)"><Input value={v.label} maxLength={60} onChange={(e) => updVar(v.key, { label: e.target.value })} aria-label="Nome da variação" data-testid="variant-label" /></Field>
                          <Field label="Tamanho"><Input value={v.size} maxLength={20} placeholder="Ex.: M, 42" onChange={(e) => updVar(v.key, { size: e.target.value })} aria-label={`Tamanho ${v.label}`} data-testid="variant-size" /></Field>
                          <button type="button" onClick={() => setVars((vs) => vs.filter((x) => x.key !== v.key))} className="mb-1 rounded p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Remover ${v.label}`}><X size={16} /></button>
                        </div>
                        <div className={`mt-2 grid grid-cols-2 gap-2 ${isPack ? 'sm:grid-cols-4' : 'sm:grid-cols-3'}`}>
                          {isPack && <Field label={`Na ${boxWord} (peças)`}><Input inputMode="decimal" value={v.pack} placeholder="0" onChange={(e) => { setAutoSplit(false); updVar(v.key, { pack: e.target.value }) }} aria-label={`Peças de ${v.label} na caixa`} data-testid="variant-pack" /></Field>}
                          <Field label="Custo (R$)"><Input money inputMode="decimal" value={v.cost} placeholder={money(pieceCost(v)) || '0'} onChange={(e) => updVar(v.key, { cost: e.target.value })} aria-label={`Custo ${v.label}`} data-testid="variant-cost" />{!v.cost.trim() && pieceCost(v) > 0 && <span className="mt-0.5 block text-[11px] text-slate-400">automático</span>}</Field>
                          <Field label="Preço (R$)"><Input money inputMode="decimal" value={v.price} placeholder={money(piecePrice(v)) || '0'} onChange={(e) => updVar(v.key, { price: e.target.value })} aria-label={`Preço ${v.label}`} data-testid="variant-price" />{!v.price.trim() && piecePrice(v) > 0 && !varGaps[i] && <span className="mt-0.5 block text-[11px] text-slate-400">automático</span>}<GapBadge g={varGaps[i]} small /></Field>
                          <div className="col-span-2 sm:col-span-1"><Field label="Código de barras"><div className="flex gap-1"><Input value={v.barcode} onChange={(e) => updVar(v.key, { barcode: e.target.value })} className="min-w-0 font-mono" inputMode="numeric" aria-label={`Código de barras ${v.label}`} data-testid="variant-barcode" />{!v.barcode.trim() && <Button type="button" variant="secondary" className="shrink-0 px-2.5 text-emerald-700" onClick={async () => { const c = await newCode(); if (c) updVar(v.key, { barcode: c }) }} aria-label={`Gerar código ${v.label}`} data-testid="variant-gen-code"><Wand2 size={15} /></Button>}</div>{takenBy(v.barcode) && <p className="mt-1 text-xs font-semibold text-red-600">Já existe nesta empresa: {takenBy(v.barcode)}.</p>}</Field></div>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                          {v.custom ? (
                            <><span>Nome próprio:</span><Input value={v.name} maxLength={200} onChange={(e) => updVar(v.key, { name: e.target.value })} className="h-8 min-w-[180px] flex-1 py-1 text-xs" aria-label={`Nome próprio ${v.label}`} data-testid="variant-name" />
                              <button type="button" className="text-brand-600 hover:underline" onClick={() => updVar(v.key, { custom: false, name: '' })}>usar o automático</button></>
                          ) : (
                            <><span>Aparece como <b className="text-slate-700">{autoName(v)}</b></span>
                              <button type="button" className="text-brand-600 hover:underline" onClick={() => updVar(v.key, { custom: true, name: autoName(v) })} data-testid="variant-name-custom">dar outro nome</button></>
                          )}
                        </div>
                      </div>
                            )}
                          </div>
                        )
                      })}
                      {offVars.map((v) => (
                        <div key={v.key} className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-2 border-t border-slate-100 bg-slate-50 px-3 py-2 opacity-70 sm:grid-cols-[28px_minmax(0,1fr)_80px_140px_88px_36px]" data-testid="variant-off">
                          <span />
                          <span className="min-w-0"><span className="block truncate text-sm font-semibold uppercase text-slate-500 line-through">{v.custom && v.name.trim() ? v.name : autoName(v)}</span><span className="block font-mono text-xs text-slate-400">{v.barcode || 'sem código'}</span></span>
                          <span className="hidden text-right text-sm text-slate-400 sm:block">{qtyFmt(v.current ?? 0)}</span>
                          <span className="hidden text-right text-sm text-slate-400 sm:block">{brl(num(v.price))}</span>
                          <button type="button" onClick={() => { setOffVars((o) => o.filter((x) => x.key !== v.key)); setVars((vs) => [...vs, v]) }} className="flex items-center justify-center gap-1.5 text-xs font-medium text-slate-500 hover:text-emerald-700" data-testid="var-reactivate">
                            <span className="relative h-5 w-9 rounded-full bg-slate-300 after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white" /> Inativo
                          </button>
                          <span />
                        </div>
                      ))}
                    </div>
                    <p className="text-xs text-slate-500">Toque no nome para ver custo, código, tamanho e nome próprio. Desligar deixa a variação inativa: ela some do caixa, mas as vendas antigas continuam.</p>
                  </div>
                )}
              </Section>
              <div className="flex justify-between">
                <Button type="button" variant="secondary" onClick={() => goTab(gradeMode ? 'dados' : 'preco')}>{gradeMode ? '← Dados' : '← Preço e lucro'}</Button>
                <Button type="button" variant="secondary" onClick={() => goTab('estoque')} data-testid="next-estoque">Continuar →</Button>
              </div>
            </div>
          )}
        </div>
      </fieldset>

      {/* ---------------- barra de ações ---------------- */}
      <div className="fixed inset-x-0 bottom-[calc(57px+env(safe-area-inset-bottom))] z-30 border-t border-slate-200 bg-white/95 backdrop-blur lg:bottom-0 lg:left-64" data-tour="bar">
        <div className="mx-auto flex max-w-6xl items-center justify-end gap-2 py-3 pl-4 pr-20 sm:pr-24">
          <Button variant="secondary" onClick={() => navigate('/estoque/produtos')} data-testid="product-close" aria-label="Fechar"><X size={16} /> <span className="hidden sm:inline">Fechar</span></Button>
          <div className="relative">
            <Button variant="secondary" onClick={() => setMenu((m) => !m)} data-testid="product-options" aria-label="Opções"><Settings2 size={16} /> <span className="hidden sm:inline">Opções</span> <ChevronDown size={14} /></Button>
            {menu && (
              <div className="absolute bottom-full right-0 mb-2 w-60 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl" onMouseLeave={() => setMenu(false)}>
                <MenuBtn icon={Copy} label="Duplicar (com o que está preenchido)" disabled={!named} onClick={duplicateNow} testid="opt-duplicate" />
                <MenuBtn icon={Printer} label="Imprimir etiqueta" disabled={!product} onClick={() => { setMenu(false); product && navigate(`/estoque/etiquetas?produto=${product.id}`) }} />
                <MenuBtn icon={History} label="Histórico do estoque" disabled={!product || vars.length > 0} onClick={() => { setMenu(false); setHistory(true) }} />
                <MenuBtn icon={SlidersHorizontal} label="Ajustar estoque" disabled={!product || vars.length > 0 || readOnly} onClick={() => { setMenu(false); setMoving(true) }} />
                <MenuBtn icon={Truck} label="Compras do fornecedor" onClick={() => { setMenu(false); navigate('/estoque/compras') }} />
                <MenuBtn icon={CircleHelp} label="Como funciona (tour)" onClick={() => { setMenu(false); setTour(true) }} />
              </div>
            )}
          </div>
          {!readOnly && <Button onClick={save} loading={busy} className="bg-emerald-600 hover:bg-emerald-700" data-testid="product-save"><Save size={16} /> Salvar produto</Button>}
        </div>
      </div>

      {saved && (
        <Modal open title="Produto salvo com sucesso!" onClose={() => { setSaved(null); if (!product) navigate(`/estoque/produtos/${saved}`, { replace: true }) }}>
          <div className="flex flex-col gap-2.5" data-testid="saved-options">
            <p className="mb-1 text-center text-sm text-slate-500">O que você quer fazer agora?</p>
            <BigBtn tone="bg-sky-500 hover:bg-sky-600" icon={ArrowLeft} label="Voltar para a lista" onClick={() => navigate('/estoque/produtos')} testid="saved-back" />
            <BigBtn tone="bg-amber-500 hover:bg-amber-600" icon={Check} label="Continuar editando este produto" onClick={() => { const s = saved; setSaved(null); if (!product) navigate(`/estoque/produtos/${s}`, { replace: true }) }} testid="saved-continue" />
            <BigBtn tone="bg-indigo-700 hover:bg-indigo-800" icon={Copy} label="Duplicar este produto" onClick={duplicateNow} testid="saved-duplicate" />
            <BigBtn tone="bg-emerald-600 hover:bg-emerald-700" icon={Plus} label="Cadastrar novo produto" onClick={() => navigate(`/estoque/produtos/novo?n=${Date.now()}`)} testid="saved-new" />
          </div>
        </Modal>
      )}
      {newSup && current && <SupplierQuick tenantId={current.tenant.id} onClose={(s) => { setNewSup(false); if (s) { setSuppliers((l) => [...l, s].sort((a, b) => a.name.localeCompare(b.name))); setF((x) => ({ ...x, supplier: s.id })) } }} />}
      {moving && product && <MoveModal product={product} kind="adjust" onClose={(c) => { setMoving(false); if (c) reload() }} />}
      {history && product && <HistoryModal product={product} onClose={() => setHistory(false)} />}
      {scan && <BarcodeScanner onCode={(c) => { setF((x) => ({ ...x, barcode: c })); setScan(false); if (!product) lookup(c) }} onClose={() => setScan(false)} />}
      <Tour steps={tourSteps} open={tour} onClose={() => { setTour(false); setTab(named ? tab : 'dados') }} />
    </div>
  )
}

/** Selo junto do preço: no lucro desejado, acima (+%) ou abaixo (−% e R$). */
function GapBadge({ g, small }: { g: ReturnType<ReturnType<typeof makeGap>> | null | undefined; small?: boolean }) {
  if (!g) return null
  const cls = small ? 'mt-1 block text-[11px]' : 'mt-1.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold'
  if (g.state === 'ok') return <span className={`${cls} ${small ? 'text-violet-700' : 'bg-violet-100 text-violet-700'}`} data-testid="gap-ok">No lucro desejado</span>
  if (g.state === 'up') return <span className={`${cls} ${small ? 'text-emerald-700' : 'bg-emerald-100 text-emerald-700'}`} data-testid="gap-up">▲ +{pct(g.diffPts)} de lucro (+{brl(g.diffMoney)})</span>
  return <span className={`${cls} ${small ? 'text-red-600' : 'bg-red-100 text-red-700'}`} data-testid="gap-down">▼ −{pct(-g.diffPts)} de lucro (−{brl(-g.diffMoney)}) · sugerido {brl(g.target)}</span>
}
// só para o tipo do retorno de gap()
function makeGap() { return (_p: number, _c: number) => null as null | { target: number; profitReal: number; pctReal: number; diffPts: number; diffMoney: number; state: 'ok' | 'up' | 'down' } }
function GapCard({ g, margin, what }: { g: NonNullable<ReturnType<ReturnType<typeof makeGap>>>; margin: number; what: string }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-red-200 bg-gradient-to-r from-red-50 to-amber-50 p-4" data-testid="profit-below">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-500 text-white shadow"><BadgeDollarSign size={20} /></span>
      <div className="text-sm text-red-900">
        <p className="font-bold">Preço abaixo do lucro desejado</p>
        <p>Com este preço {what} deixa de ter <b>{pct(-g.diffPts)}</b> de lucro, ou <b>{brl(-g.diffMoney)}</b> por unidade.</p>
        <p className="mt-0.5 text-xs">Lucro real: <b>{brl(g.profitReal)} ({pct(g.pctReal)})</b> · desejado: {pct(margin)} · preço sugerido: <b>{brl(g.target)}</b></p>
      </div>
    </div>
  )
}
function BelowVarsCard({ n, total, onFix }: { n: number; total: number; onFix?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900" data-testid="variants-below">
      <span className="flex-1"><b>{n} {n === 1 ? 'variação está' : 'variações estão'}</b> abaixo do lucro desejado: deixando de ganhar <b>{brl(-total)}</b> (somando uma peça de cada).</span>
      {onFix && <button type="button" onClick={onFix} className="font-semibold underline">ver variações</button>}
    </div>
  )
}

function Choice({ active, onClick, icon: Icon, title, sub, testid }: { active: boolean; onClick: () => void; icon: typeof Package; title: string; sub: string; testid?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} data-testid={testid}
      className={`flex items-center gap-3 rounded-xl p-3 text-left ring-2 transition ${active ? 'bg-brand-50 ring-brand-500' : 'bg-white ring-slate-200 hover:ring-slate-300'}`}>
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${active ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-500'}`}><Icon size={20} /></span>
      <span className="min-w-0"><span className="block text-sm font-semibold text-slate-900">{title}</span><span className="block text-xs text-slate-500">{sub}</span></span>
    </button>
  )
}
const PILL: Record<string, string> = { sky: 'bg-sky-50 text-sky-800 ring-sky-200', violet: 'bg-violet-50 text-violet-800 ring-violet-200', amber: 'bg-amber-50 text-amber-900 ring-amber-200', emerald: 'bg-emerald-50 text-emerald-800 ring-emerald-200' }
function Pill({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs ring-1 ${PILL[tone]}`}>{children}</span>
}
function Section({ icon: Icon, title, children, tour, testid }: { icon: typeof Package; title: string; children: ReactNode; tour?: string; testid?: string }) {
  return (
    <section className="flex flex-col gap-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200" data-tour={tour} data-testid={testid}>
      <h2 className="flex items-center gap-2 text-base font-bold text-slate-800"><Icon size={17} className="text-brand-600" /> {title}</h2>
      {children}
    </section>
  )
}
function Label({ text, help }: { text: string; help?: ReactNode }) {
  return <span className="mb-1.5 flex items-center text-sm font-medium text-slate-700">{text}{help && <HelpTip label={`O que é ${text.toLowerCase()}?`}>{help}</HelpTip>}</span>
}
function SumCard({ icon: Icon, tone, label, value, sub, onEdit, warn, testid }: { icon: typeof Package; tone: string; label: string; value: string; sub?: string; onEdit: () => void; warn?: boolean; testid?: string }) {
  return (
    <div className={`rounded-xl bg-white p-2.5 ring-1 ${warn ? 'ring-amber-300' : 'ring-slate-200'}`}>
      <div className="flex items-start justify-between">
        <span className={`flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br text-white ${tone}`}><Icon size={14} /></span>
        <button type="button" onClick={onEdit} className="text-[11px] font-semibold text-brand-600 hover:underline">Editar</button>
      </div>
      <p className="mt-1.5 text-[11px] text-slate-500">{label}</p>
      <p className={`truncate text-base font-bold ${warn ? 'text-amber-700' : 'text-slate-900'}`} data-testid={testid}>{value}</p>
      {sub && <p className="truncate text-[11px] text-slate-500">{sub}</p>}
    </div>
  )
}
function Toggle({ checked, onChange, label, help, testid }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; help?: ReactNode; testid?: string }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-2 [&+&]:mt-2">
      <span className="flex items-center gap-1 text-sm font-medium text-slate-700">{label}{help && <HelpTip>{help}</HelpTip>}</span>
      <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} data-testid={testid}
        className={`relative h-6 w-11 shrink-0 rounded-full transition ${checked ? 'bg-emerald-500' : 'bg-slate-300'}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[22px]' : 'left-0.5'}`} />
      </button>
    </div>
  )
}
function MenuBtn({ icon: Icon, label, onClick, disabled, testid }: { icon: typeof Package; label: string; onClick: () => void; disabled?: boolean; testid?: string }) {
  return <button type="button" onClick={onClick} disabled={disabled} className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-40" data-testid={testid}><Icon size={16} className="text-slate-500" /> {label}</button>
}
function BigBtn({ tone, icon: Icon, label, onClick, testid }: { tone: string; icon: typeof Package; label: string; onClick: () => void; testid?: string }) {
  return <button type="button" onClick={onClick} className={`flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-white shadow transition ${tone}`} data-testid={testid}><Icon size={17} /> {label}</button>
}

function SupplierQuick({ tenantId, onClose }: { tenantId: string; onClose: (s?: Supplier) => void }) {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  async function save() {
    if (!name.trim()) return setErr('Informe o nome do fornecedor.')
    setBusy(true)
    const s = { id: crypto.randomUUID(), tenant_id: tenantId, name: name.trim(), phone: phone.trim() || null }
    const { error } = await supabase.from('suppliers').insert(s)
    setBusy(false)
    if (error) return setErr('Não foi possível cadastrar o fornecedor.')
    onClose({ id: s.id, name: s.name })
  }
  return (
    <Modal open title="Novo fornecedor" onClose={() => onClose()}>
      <div className="flex flex-col gap-3">
        {err && <Alert>{err}</Alert>}
        <Field label="Nome"><Input value={name} onChange={(e) => setName(e.target.value)} autoFocus data-testid="sup-name" /></Field>
        <Field label="Telefone (opcional)"><Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></Field>
        <Button onClick={save} loading={busy} data-testid="sup-save">Cadastrar fornecedor</Button>
      </div>
    </Modal>
  )
}

/** Como o código de barras dos produtos novos é criado (vale para a empresa toda). */
function CodeModePicker() {
  const { current, refresh } = useAuth()
  const [busy, setBusy] = useState(false)
  if (!current) return null
  const mode = current.tenant.code_mode ?? 'manual'
  const canChange = current.role === 'owner' || current.role === 'admin'
  async function change(m: string) {
    if (!current) return
    setBusy(true)
    await supabase.rpc('set_code_mode', { p_tenant: current.tenant.id, p_mode: m })
    await refresh(); setBusy(false)
  }
  return (
    <label className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500">
      Produto novo sem código:
      <select value={mode} disabled={!canChange || busy} onChange={(e) => change(e.target.value)} className="rounded border border-slate-200 bg-transparent px-1 py-0.5 text-[11px]" data-testid="product-code-mode" title={canChange ? '' : 'Só o dono ou um administrador muda'}>
        <option value="manual">deixo em branco / digito</option>
        <option value="ean">gerar código grande</option>
        <option value="seq">continuar a sequência (1, 2, 3…)</option>
      </select>
    </label>
  )
}
