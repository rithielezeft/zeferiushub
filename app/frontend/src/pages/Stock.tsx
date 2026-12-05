import { examplesOf } from '../lib/segments'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, Camera, History, ImagePlus, Package, Pencil, Plus, ScanLine, Search, SlidersHorizontal, Sparkles, Tag, Trash2, Truck, Upload, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { api } from '../lib/api'
import { useAuth } from '../auth/AuthProvider'
import { brl, fmtDateTime, num } from '../lib/format'
import { resizeImage } from '../lib/image'
import { BarcodeScanner } from '../components/BarcodeScanner'
import { beep, useBarcodeScanner } from '../lib/useScanner'
import { ImportModal } from '../components/ImportModal'
import DynamicFields from '../components/DynamicFields'
import { LabelPrintModal } from '../components/LabelPrint'
import { ActionMenu, Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Spinner, Textarea } from '../components/ui'

export interface Product {
  id: string; number: number; name: string; sku: string | null; barcode: string | null; category: string | null; brand: string | null
  unit: string; cost: number; price: number; stock_qty: number; min_stock: number; image: string | null
  attributes: Record<string, string>; description: string | null; active: boolean
}
interface Movement { id: string; kind: string; qty: number; unit_cost: number | null; reason: string | null; balance: number | null; created_at: string }

const KIND_LABEL: Record<string, string> = { in: 'Entrada', out: 'Saída', adjust: 'Ajuste', order: 'Usado em OS', order_return: 'Devolução (OS reaberta)', import: 'Importação', sale: 'Venda', sale_return: 'Devolução de venda', purchase: 'Compra recebida' }
type Filter = 'all' | 'low' | 'zero' | 'inactive'
const qtyFmt = (n: number) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 })
export const productCode = (n: number) => `P${String(n).padStart(5, '0')}`

export function useProducts() {
  const { current } = useAuth()
  const [list, setList] = useState<Product[] | null>(null)
  const reload = useCallback(async () => {
    if (!current) return
    const { data } = await supabase.from('products').select('*').eq('tenant_id', current.tenant.id).order('name').limit(5000)
    setList((data as Product[]) ?? [])
  }, [current])
  useEffect(() => { reload() }, [reload])
  return { list, reload }
}

export default function Stock() {
  const { current, access, segment } = useAuth()
  const canEdit = access('stock') === 'edit'
  const { list, reload } = useProducts()
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  const [brand, setBrand] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [editing, setEditing] = useState<Product | { barcode?: string } | null>(null)
  const [moving, setMoving] = useState<{ p: Product; kind: 'in' | 'out' | 'adjust' } | null>(null)
  const [history, setHistory] = useState<Product | null>(null)
  const [scanning, setScanning] = useState(false)
  const [scanMode, setScanMode] = useState<'find' | 'in' | 'out'>('find')
  const [importing, setImporting] = useState(false)
  const [labels, setLabels] = useState<Product | 'all' | null>(null)
  const [notice, setNotice] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null)

  const all = list ?? []
  const categories = useMemo(() => [...new Set(all.map((p) => p.category).filter(Boolean) as string[])].sort(), [all])
  // marcas sem diferenciar maiúsculas ("Nike" e "NIKE" viram uma só)
  const brands = useMemo(() => { const m = new Map<string, string>(); for (const p of all) { const b = p.brand?.trim(); if (b && !m.has(b.toLowerCase())) m.set(b.toLowerCase(), b) } return [...m.values()].sort((a, b) => a.localeCompare(b, 'pt-BR')) }, [all])
  const visible = all.filter((p) => {
    if (filter === 'inactive' ? p.active : !p.active) return false
    if (filter === 'low' && !(p.stock_qty <= p.min_stock && p.min_stock > 0)) return false
    if (filter === 'zero' && p.stock_qty > 0) return false
    if (category && p.category !== category) return false
    if (brand && (brand === '__none' ? !!p.brand?.trim() : p.brand?.trim().toLowerCase() !== brand.toLowerCase())) return false
    const t = q.trim().toLowerCase()
    return !t || p.name.toLowerCase().includes(t) || p.barcode === t || (p.sku ?? '').toLowerCase().includes(t) || productCode(p.number).toLowerCase() === t || (p.brand ?? '').toLowerCase().includes(t)
  })
  const active = all.filter((p) => p.active)
  const units = active.reduce((s, p) => s + Math.max(0, Number(p.stock_qty)), 0)
  const costValue = active.reduce((s, p) => s + Math.max(0, Number(p.stock_qty)) * Number(p.cost), 0)
  const saleValue = active.reduce((s, p) => s + Math.max(0, Number(p.stock_qty)) * Number(p.price), 0)
  const low = active.filter((p) => p.min_stock > 0 && p.stock_qty <= p.min_stock).length

  // leitor USB/Bluetooth direto na tela (sem abrir janela): abre o produto ou cadastra o novo
  useBarcodeScanner((code) => {
    beep()
    const p = all.find((x) => x.barcode === code || (x.sku ?? '').toLowerCase() === code.toLowerCase())
    if (p) { setNotice({ kind: 'success', text: `Leitor: ${p.name}` }); setEditing(p) }
    else { setNotice({ kind: 'info', text: `Código ${code} não cadastrado. Preencha o produto.` }); setEditing({ barcode: code }) }
  }, canEdit && !editing && !moving && !history && !scanning && !importing)

  async function onScan(code: string) {
    const p = all.find((x) => x.barcode === code || (x.sku ?? '').toLowerCase() === code.toLowerCase())
    if (!p) {
      setScanning(false)
      setNotice({ kind: 'info', text: `Código ${code} não cadastrado. Preencha o produto.` })
      setEditing({ barcode: code })
      return
    }
    if (scanMode === 'find') {
      setScanning(false)
      setEditing(p)
      return
    }
    const { error } = await supabase.rpc('stock_move', { p_tenant: current!.tenant.id, p_product: p.id, p_kind: scanMode, p_qty: 1, p_unit_cost: null, p_reason: scanMode === 'in' ? 'Entrada por leitor' : 'Saída por leitor' })
    if (error) beep(false)
    setNotice(error ? { kind: 'error', text: error.message } : { kind: 'success', text: `${scanMode === 'in' ? '+1' : '−1'} ${p.name}` })
    reload()
  }

  async function remove(p: Product) {
    if (!confirm(`Excluir "${p.name}"? O histórico de movimentações também será apagado. Para manter o histórico, desative o produto.`)) return
    const { error } = await supabase.from('products').delete().eq('id', p.id)
    if (error) return setNotice({ kind: 'error', text: 'Não foi possível excluir.' })
    reload()
  }

  const menu = (p: Product) => (
    <ActionMenu label={`Ações de ${p.name}`} items={[
      { label: 'Editar produto', icon: <Pencil size={16} />, onClick: () => setEditing(p) },
      { label: 'Entrada no estoque', icon: <ArrowDownToLine size={16} />, onClick: () => setMoving({ p, kind: 'in' }), hidden: !canEdit },
      { label: 'Saída do estoque', icon: <ArrowUpFromLine size={16} />, onClick: () => setMoving({ p, kind: 'out' }), hidden: !canEdit },
      { label: 'Ajustar saldo (contagem)', icon: <SlidersHorizontal size={16} />, onClick: () => setMoving({ p, kind: 'adjust' }), hidden: !canEdit },
      { label: 'Histórico de movimentações', icon: <History size={16} />, onClick: () => setHistory(p) },
      { label: 'Imprimir etiqueta', icon: <Tag size={16} />, onClick: () => setLabels(p) },
      { label: 'Excluir produto', icon: <Trash2 size={16} />, onClick: () => remove(p), danger: true, hidden: !canEdit },
    ]} />
  )

  const stockBadge = (p: Product) => p.stock_qty <= 0
    ? <Badge tone="red">{qtyFmt(p.stock_qty)} {p.unit}</Badge>
    : p.min_stock > 0 && p.stock_qty <= p.min_stock ? <Badge tone="amber">{qtyFmt(p.stock_qty)} {p.unit}</Badge>
    : <Badge tone="green">{qtyFmt(p.stock_qty)} {p.unit}</Badge>

  return (
    <>
      <PageHeader
        title="Estoque"
        subtitle={list ? `${active.length} produto(s) ativo(s)` : undefined}
        action={canEdit && (
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <Link to="/estoque/compras" className="contents"><Button variant="secondary"><Truck size={18} /> Compras</Button></Link>
            <Button variant="secondary" onClick={() => { setScanMode('find'); setScanning(true) }}><ScanLine size={18} /> Escanear</Button>
            <Button variant="secondary" onClick={() => setImporting(true)}><Upload size={18} /> Importar</Button>
            <Button variant="secondary" onClick={() => setLabels('all')} data-testid="stock-labels"><Tag size={18} /> Etiquetas</Button>
            <Button onClick={() => setEditing({})}><Plus size={18} /> Produto</Button>
          </div>
        )}
      />
      {notice && <div className="mb-3"><Alert kind={notice.kind}>{notice.text}</Alert></div>}

      {canEdit && (
        <p className="mb-3 flex items-center gap-2 text-xs text-slate-500" data-testid="scanner-hint">
          <ScanLine size={14} className="text-brand-600" /> Leitor USB ou Bluetooth: é só ler o código com esta tela aberta. No celular, toque em <b>Escanear</b> e use a câmera.
        </p>
      )}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="stock-kpis">
        <Card className="p-4"><p className="text-xs text-slate-500">Unidades em estoque</p><p className="text-lg font-semibold">{qtyFmt(units)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Valor em estoque (custo)</p><p className="text-lg font-semibold">{brl(costValue)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Valor de venda</p><p className="text-lg font-semibold text-emerald-700">{brl(saleValue)}</p></Card>
        <button onClick={() => setFilter('low')} className="text-left"><Card className="p-4"><p className="text-xs text-slate-500">Abaixo do mínimo</p><p className={`text-lg font-semibold ${low ? 'text-amber-600' : ''}`}>{low}</p></Card></button>
      </div>

      <div className="mb-3 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input placeholder="Buscar por nome, código de barras, SKU ou marca" value={q} onChange={(e) => setQ(e.target.value)} className="pl-10" />
        </div>
        <Select value={category} onChange={(e) => setCategory(e.target.value)} className="sm:w-56" aria-label="Categoria">
          <option value="">Todas as categorias</option>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </Select>
        {brands.length > 0 && (
          <Select value={brand} onChange={(e) => setBrand(e.target.value)} className="sm:w-48" aria-label="Marca" data-testid="stock-brand-filter">
            <option value="">Todas as marcas</option>
            {brands.map((b) => <option key={b} value={b}>{b}</option>)}
            <option value="__none">Sem marca</option>
          </Select>
        )}
      </div>
      <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
        {([['all', 'Ativos'], ['low', 'Abaixo do mínimo'], ['zero', 'Sem estoque'], ['inactive', 'Inativos']] as [Filter, string][]).map(([k, l]) => (
          <button key={k} onClick={() => setFilter(k)} className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium ${filter === k ? 'bg-brand-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>{l}</button>
        ))}
        {canEdit && (
          <span className="ml-auto flex shrink-0 gap-2">
            <button onClick={() => { setScanMode('in'); setScanning(true) }} className="rounded-full bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-700 ring-1 ring-emerald-200">+ Entrada por leitor</button>
            <button onClick={() => { setScanMode('out'); setScanning(true) }} className="rounded-full bg-amber-50 px-3 py-1.5 text-sm font-medium text-amber-700 ring-1 ring-amber-200">− Saída por leitor</button>
          </span>
        )}
      </div>

      {!list ? <Spinner /> : visible.length === 0 ? (
        <Empty title={all.length ? 'Nenhum produto neste filtro' : 'Nenhum produto ainda'}
          text={all.length ? undefined : `Cadastre produtos com foto, preço e código de barras, escaneie com o celular ou importe a planilha que você já tem.${segment.retail ? '' : ' Peças e materiais cadastrados aqui podem ser usados nas OS e saem do estoque sozinhos.'}`}
          action={canEdit && !all.length && <Button onClick={() => setEditing({})}><Plus size={18} /> Cadastrar produto</Button>} />
      ) : (
        <Card className="divide-y divide-slate-100" data-testid="stock-list">
          {visible.map((p) => (
            <div key={p.id} className="flex items-center gap-3 p-3">
              <button onClick={() => setEditing(p)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-100">
                  {p.image ? <img src={p.image} alt="" className="h-full w-full object-cover" loading="lazy" /> : <Package size={22} className="text-slate-400" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{p.name}</span>
                  <span className="block truncate text-xs text-slate-500">
                    {[productCode(p.number), p.brand, p.category, ...Object.values(p.attributes ?? {}).filter(Boolean)].filter(Boolean).join(' · ')}
                  </span>
                  {p.barcode && <span className="block font-mono text-[11px] text-slate-400">{p.barcode}</span>}
                </span>
                <span className="hidden shrink-0 text-right sm:block">
                  <span className="block font-semibold">{brl(Number(p.price))}</span>
                  <span className="block text-xs text-slate-500">custo {brl(Number(p.cost))}{Number(p.cost) > 0 && Number(p.price) > 0 ? ` · ${Math.round(((p.price - p.cost) / p.price) * 100)}%` : ''}</span>
                </span>
              </button>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className="text-sm font-semibold sm:hidden">{brl(Number(p.price))}</span>
                {stockBadge(p)}
              </span>
              {menu(p)}
            </div>
          ))}
        </Card>
      )}

      {editing && <ProductEditor product={'id' in editing ? editing as Product : null} preset={'id' in editing ? undefined : editing} categories={categories} brands={brands} readOnly={!canEdit}
        onClose={(c) => { setEditing(null); if (c) reload() }} />}
      {moving && <MoveModal product={moving.p} kind={moving.kind} onClose={(c) => { setMoving(null); if (c) reload() }} />}
      {history && <HistoryModal product={history} onClose={() => setHistory(null)} />}
      {scanning && (
        <BarcodeScanner title={scanMode === 'find' ? 'Escanear produto' : scanMode === 'in' ? 'Entrada por leitor (+1 por leitura)' : 'Saída por leitor (−1 por leitura)'} continuous={scanMode !== 'find'}
          onCode={onScan} onClose={() => { setScanning(false); reload() }}>
          {scanMode !== 'find' && notice && <Alert kind={notice.kind}>{notice.text}</Alert>}
        </BarcodeScanner>
      )}
      {labels && list && <LabelPrintModal products={list} initial={labels === 'all' ? null : labels} onClose={() => setLabels(null)} />}
      {importing && <ImportModal kind="products" onClose={(c) => { setImporting(false); if (c) reload() }} />}
    </>
  )
}

// ------------------------------------------------------------------ cadastro de produto
function ProductEditor({ product, preset, categories, brands = [], readOnly, onClose }: {
  product: Product | null; preset?: { barcode?: string }; categories: string[]; brands?: string[]; readOnly: boolean; onClose: (changed?: boolean) => void
}) {
  const { current, segment } = useAuth()
  const [f, setF] = useState({
    name: product?.name ?? '', barcode: product?.barcode ?? preset?.barcode ?? '', sku: product?.sku ?? '', category: product?.category ?? '',
    brand: product?.brand ?? '', unit: product?.unit ?? 'un', cost: product ? String(product.cost) : '', price: product ? String(product.price) : '',
    markup: '', min_stock: product ? String(product.min_stock) : '', initial: '', description: product?.description ?? '', active: product?.active ?? true,
  })
  const [attrs, setAttrs] = useState<Record<string, string>>(product?.attributes ?? {})
  const [image, setImage] = useState<string | null>(product?.image ?? null)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)
  const [looking, setLooking] = useState(false)
  const [scan, setScan] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const camRef = useRef<HTMLInputElement>(null)
  const suggestions = [...new Set([...(segment.productCategories ?? []), ...categories])]
  const margin = num(f.price) > 0 ? ((num(f.price) - num(f.cost)) / num(f.price)) * 100 : null

  useEffect(() => { if (!product && preset?.barcode) lookup(preset.barcode) }, [])

  async function pickImage(file?: File | null) {
    if (!file) return
    try { setImage(await resizeImage(file)) } catch (e) { setError((e as Error).message) }
  }

  // Busca nome, marca e foto pelo código de barras (bases públicas; no servidor do app)
  async function lookup(code = f.barcode) {
    if (!code.trim()) return setError('Informe ou escaneie o código de barras.')
    setLooking(true)
    setInfo('')
    try {
      const r = await api<{ found: boolean; name?: string; brand?: string; image_url?: string; category?: string; source?: string }>(`/api/products/lookup?code=${encodeURIComponent(code.trim())}`)
      if (!r.found) setInfo('Não encontramos este código nas bases públicas. Preencha os dados e tire uma foto.')
      else {
        setF((x) => ({ ...x, name: x.name || r.name || '', brand: x.brand || r.brand || '', category: x.category || r.category || '' }))
        if (r.image_url && !image) setImage(r.image_url)
        setInfo(`Dados encontrados${r.source ? ` em ${r.source}` : ''}. Confira antes de salvar.`)
      }
    } catch (e) {
      setInfo((e as Error).message)
    } finally {
      setLooking(false)
    }
  }

  function applyMarkup(v: string) {
    setF((x) => ({ ...x, markup: v, price: num(x.cost) > 0 && v.trim() ? (num(x.cost) * (1 + num(v) / 100)).toFixed(2) : x.price }))
  }

  async function save() {
    if (!current) return
    if (!f.name.trim()) return setError('Informe o nome do produto.')
    setBusy(true)
    setError('')
    const p = {
      name: f.name.trim(), barcode: f.barcode.trim() || null, sku: f.sku.trim() || null, category: f.category.trim() || null, brand: f.brand.trim() || null,
      unit: f.unit.trim() || 'un', cost: num(f.cost), price: num(f.price), min_stock: num(f.min_stock), image, attributes: attrs,
      description: f.description.trim() || null, active: f.active, updated_at: new Date().toISOString(),
    }
    const id = product?.id ?? crypto.randomUUID()
    const { error } = product
      ? await supabase.from('products').update(p).eq('id', product.id)
      : await supabase.from('products').insert({ ...p, id, tenant_id: current.tenant.id })
    if (error) {
      setBusy(false)
      return setError(error.message.includes('barcode') ? 'Já existe um produto com este código de barras.' : error.message.includes('sku') ? 'Já existe um produto com este SKU.' : error.message.includes('image') ? 'Imagem inválida ou grande demais.' : 'Não foi possível salvar o produto.')
    }
    if (!product && num(f.initial) !== 0) await supabase.rpc('product_initial_stock', { p_tenant: current.tenant.id, p_product: id, p_qty: num(f.initial) })
    setBusy(false)
    onClose(true)
  }

  return (
    <Modal open title={product ? product.name : 'Novo produto'} onClose={() => onClose()}>
      <div className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        {info && <Alert kind="info">{info}</Alert>}
        <fieldset disabled={readOnly} className="flex flex-col gap-4">
          <div className="flex gap-4">
            <div className="flex h-28 w-28 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-100 ring-1 ring-slate-200">
              {image ? <img src={image} alt="Foto do produto" className="h-full w-full object-cover" /> : <Package size={32} className="text-slate-300" />}
            </div>
            <div className="flex flex-1 flex-col justify-center gap-2">
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => pickImage(e.target.files?.[0])} />
              <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => pickImage(e.target.files?.[0])} />
              <div className="grid grid-cols-2 gap-2">
                <Button type="button" variant="secondary" onClick={() => fileRef.current?.click()} className="px-2 text-sm"><ImagePlus size={16} /> Imagem</Button>
                <Button type="button" variant="secondary" onClick={() => camRef.current?.click()} className="px-2 text-sm"><Camera size={16} /> Foto</Button>
              </div>
              <Button type="button" variant="ghost" onClick={() => lookup()} loading={looking} className="text-sm text-brand-700"><Sparkles size={16} /> Buscar foto e dados pelo código</Button>
              {image && <button type="button" onClick={() => setImage(null)} className="inline-flex items-center gap-1 self-start text-xs text-red-600 hover:underline"><X size={12} /> Remover imagem</button>}
            </div>
          </div>
          <Field label="Nome do produto *"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={`Ex.: ${examplesOf(segment).product}`} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Código de barras (EAN)">
              <div className="flex gap-1">
                <Input value={f.barcode} onChange={(e) => setF({ ...f, barcode: e.target.value })} inputMode="numeric" className="font-mono" />
                <Button type="button" variant="secondary" onClick={() => setScan(true)} className="px-3" aria-label="Escanear código"><ScanLine size={16} /></Button>
              </div>
            </Field>
            <Field label="SKU / referência"><Input value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Categoria">
              <Input list="product-categories" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} />
              <datalist id="product-categories">{suggestions.map((c) => <option key={c} value={c} />)}</datalist>
            </Field>
            <Field label="Marca">
              <Input list="product-brands" value={f.brand} maxLength={80} onChange={(e) => setF({ ...f, brand: e.target.value })} placeholder="Ex.: Nike, Tramontina" data-testid="product-brand" />
              <datalist id="product-brands">{brands.map((b) => <option key={b} value={b} />)}</datalist>
            </Field>
            <Field label="Unidade">
              <Select value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}>
                {['un', 'par', 'cx', 'pct', 'kg', 'g', 'm', 'cm', 'l', 'ml', 'kit'].map((u) => <option key={u} value={u}>{u}</option>)}
              </Select>
            </Field>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <p className="mb-2 text-sm font-medium">Preço</p>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Custo (R$)"><Input inputMode="decimal" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} /></Field>
              <Field label="Margem (%)"><Input inputMode="decimal" placeholder="Ex.: 100" value={f.markup} onChange={(e) => applyMarkup(e.target.value)} /></Field>
              <Field label="Preço de venda (R$)"><Input inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value, markup: '' })} /></Field>
            </div>
            {margin !== null && <p className="mt-2 text-xs text-slate-500">Lucro por unidade: <b>{brl(num(f.price) - num(f.cost))}</b> · {Math.round(margin)}% do preço de venda</p>}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Estoque mínimo (alerta)"><Input inputMode="decimal" value={f.min_stock} onChange={(e) => setF({ ...f, min_stock: e.target.value })} /></Field>
            {product ? (
              <Field label="Saldo atual"><Input value={`${qtyFmt(product.stock_qty)} ${product.unit}`} disabled /></Field>
            ) : (
              <Field label="Quantidade inicial"><Input inputMode="decimal" value={f.initial} onChange={(e) => setF({ ...f, initial: e.target.value })} /></Field>
            )}
          </div>
          {(segment.productFields?.length ?? 0) > 0 && (
            <div>
              <p className="mb-2 text-sm font-medium">Detalhes ({segment.label.toLowerCase()})</p>
              <DynamicFields fields={segment.productFields!} value={attrs} onChange={setAttrs} />
            </div>
          )}
          <Field label="Descrição"><Textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} className="h-5 w-5" /> Produto ativo</label>
        </fieldset>
        {product && <p className="text-xs text-slate-500">O saldo muda por entrada, saída ou ajuste (menu ⋯ do produto), para manter o histórico.</p>}
        {!readOnly && <Button onClick={save} loading={busy}>Salvar produto</Button>}
      </div>
      {scan && <BarcodeScanner onCode={(c) => { setF((x) => ({ ...x, barcode: c })); setScan(false); if (!product) lookup(c) }} onClose={() => setScan(false)} />}
    </Modal>
  )
}

function MoveModal({ product, kind, onClose }: { product: Product; kind: 'in' | 'out' | 'adjust'; onClose: (changed?: boolean) => void }) {
  const { current } = useAuth()
  const [qty, setQty] = useState(kind === 'adjust' ? String(product.stock_qty) : '1')
  const [cost, setCost] = useState(kind === 'in' ? String(product.cost || '') : '')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const title = { in: 'Entrada no estoque', out: 'Saída do estoque', adjust: 'Ajustar saldo' }[kind]
  async function save() {
    if (!current) return
    setBusy(true)
    const { error } = await supabase.rpc('stock_move', { p_tenant: current.tenant.id, p_product: product.id, p_kind: kind, p_qty: num(qty), p_unit_cost: kind === 'in' && cost.trim() ? num(cost) : null, p_reason: reason.trim() || null })
    setBusy(false)
    if (error) return setError(error.message)
    onClose(true)
  }
  return (
    <Modal open title={`${title}: ${product.name}`} onClose={() => onClose()}>
      <div className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <p className="text-sm text-slate-500">Saldo atual: <b>{qtyFmt(product.stock_qty)} {product.unit}</b></p>
        <div className="grid grid-cols-2 gap-3">
          <Field label={kind === 'adjust' ? 'Saldo contado' : 'Quantidade'}><Input inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} autoFocus /></Field>
          {kind === 'in' && <Field label="Custo unitário (R$)"><Input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} /></Field>}
        </div>
        <Field label="Motivo / observação"><Input placeholder={kind === 'in' ? 'Ex.: NF 1234 fornecedor' : kind === 'out' ? 'Ex.: venda, perda, brinde' : 'Ex.: inventário mensal'} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {kind === 'in' && <p className="text-xs text-slate-500">Informando o custo, o custo do produto é atualizado.</p>}
        <Button onClick={save} loading={busy}>Confirmar</Button>
      </div>
    </Modal>
  )
}

function HistoryModal({ product, onClose }: { product: Product; onClose: () => void }) {
  const [rows, setRows] = useState<Movement[] | null>(null)
  useEffect(() => {
    supabase.from('stock_movements').select('id, kind, qty, unit_cost, reason, balance, created_at').eq('product_id', product.id).order('created_at', { ascending: false }).limit(200)
      .then(({ data }) => setRows((data as Movement[]) ?? []))
  }, [product.id])
  return (
    <Modal open title={`Histórico: ${product.name}`} onClose={onClose}>
      {!rows ? <Spinner /> : rows.length === 0 ? <p className="text-sm text-slate-500">Nenhuma movimentação ainda.</p> : (
        <ul className="divide-y divide-slate-100">
          {rows.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-3 py-2">
              <span>
                <span className="block text-sm font-medium">{KIND_LABEL[m.kind] ?? m.kind}{m.reason ? ` · ${m.reason}` : ''}</span>
                <span className="block text-xs text-slate-500">{fmtDateTime(m.created_at)}{m.unit_cost ? ` · custo ${brl(Number(m.unit_cost))}` : ''}</span>
              </span>
              <span className="text-right">
                <span className={`block text-sm font-semibold ${m.qty > 0 ? 'text-emerald-700' : 'text-red-600'}`}>{m.qty > 0 ? '+' : ''}{qtyFmt(m.qty)}</span>
                {m.balance != null && <span className="block text-xs text-slate-500">saldo {qtyFmt(m.balance)}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}
