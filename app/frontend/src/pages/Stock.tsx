import { examplesOf } from '../lib/segments'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, Barcode, Camera, History, ImagePlus, Package, Pencil, Plus, ScanLine, Search, SlidersHorizontal, Sparkles, Tag, Trash2, Truck, Upload, Wand2, X } from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { api } from '../lib/api'
import { useAuth } from '../auth/AuthProvider'
import { brl, fmtDateTime, num } from '../lib/format'
import { resizeImage } from '../lib/image'
import { BarcodeScanner } from '../components/BarcodeScanner'
import { beep, useBarcodeScanner } from '../lib/useScanner'
import { ImportModal } from '../components/ImportModal'
import DynamicFields from '../components/DynamicFields'
import { ActionMenu, Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Spinner, Textarea } from '../components/ui'

export interface Product {
  id: string; number: number; name: string; sku: string | null; barcode: string | null; category: string | null; brand: string | null
  unit: string; cost: number; price: number; stock_qty: number; min_stock: number; image: string | null
  attributes: Record<string, string>; description: string | null; active: boolean
  parent_id?: string | null; variant_label?: string | null; variant_size?: string | null; pack_qty?: number | null; name_custom?: boolean
}
/** Unidades de caixa/pacote: aceitam "unidades na caixa fechada". */
export const PACK_UNITS = ['cx', 'pct', 'fardo', 'kit', 'dz']
interface Movement { id: string; kind: string; qty: number; unit_cost: number | null; reason: string | null; balance: number | null; created_at: string }

const KIND_LABEL: Record<string, string> = { in: 'Entrada', out: 'Saída', adjust: 'Ajuste', order: 'Usado em OS', order_return: 'Devolução (OS reaberta)', import: 'Importação', sale: 'Venda', sale_return: 'Devolução de venda', purchase: 'Compra recebida' }
type Filter = 'all' | 'low' | 'zero' | 'inactive'
const qtyFmt = (n: number) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 })
const qtyIn = (n: number) => String(Math.round(Number(n) * 1000) / 1000).replace('.', ',')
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
  const navigate = useNavigate()
  const [notice, setNotice] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null)
  // atalhos vindos da central do Estoque e da busca: ?novo=1, ?importar=1, ?filtro=baixo, ?p=ID
  const [params, setParams] = useSearchParams()
  useEffect(() => {
    if (params.get('filtro') === 'baixo') setFilter('low')
    if (canEdit && params.get('novo')) setEditing({})
    if (canEdit && params.get('importar')) setImporting(true)
    const pid = params.get('p')
    if (pid && list) { const pr = list.find((x) => x.id === pid); if (pr) setEditing(pr.parent_id ? list.find((x) => x.id === pr.parent_id) ?? pr : pr) }
    if ((params.get('novo') || params.get('importar') || (pid && list)) ) setParams((q) => { q.delete('novo'); q.delete('importar'); q.delete('p'); return q }, { replace: true })
  }, [params, list]) // eslint-disable-line react-hooks/exhaustive-deps

  const all = list ?? []
  const categories = useMemo(() => [...new Set(all.map((p) => p.category).filter(Boolean) as string[])].sort(), [all])
  // marcas sem diferenciar maiúsculas ("Nike" e "NIKE" viram uma só)
  const brands = useMemo(() => { const m = new Map<string, string>(); for (const p of all) { const b = p.brand?.trim(); if (b && !m.has(b.toLowerCase())) m.set(b.toLowerCase(), b) } return [...m.values()].sort((a, b) => a.localeCompare(b, 'pt-BR')) }, [all])
  // variações ficam agrupadas embaixo do produto principal
  const kids = useMemo(() => { const m = new Map<string, Product[]>(); for (const p of all) if (p.parent_id) m.set(p.parent_id, [...(m.get(p.parent_id) ?? []), p]); for (const v of m.values()) v.sort((x, y) => x.number - y.number); return m }, [all])
  const activeKids = (p: Product) => (kids.get(p.id) ?? []).filter((c) => c.active)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const byId = useMemo(() => new Map(all.map((p) => [p.id, p])), [all])
  const editFor = (p: Product) => (p.parent_id ? byId.get(p.parent_id) ?? p : p)
  const match = (p: Product) => {
    if (filter === 'inactive' ? p.active : !p.active) return false
    if (filter === 'low' && !(p.stock_qty <= p.min_stock && p.min_stock > 0)) return false
    if (filter === 'zero' && p.stock_qty > 0) return false
    if (category && p.category !== category) return false
    if (brand && (brand === '__none' ? !!p.brand?.trim() : p.brand?.trim().toLowerCase() !== brand.toLowerCase())) return false
    const t = q.trim().toLowerCase()
    return !t || p.name.toLowerCase().includes(t) || p.barcode === t || (p.sku ?? '').toLowerCase().includes(t) || productCode(p.number).toLowerCase() === t || (p.brand ?? '').toLowerCase().includes(t)
  }
  const visible = all.filter((p) => !p.parent_id && (activeKids(p).length ? (match({ ...p, stock_qty: activeKids(p).reduce((s, c) => s + Number(c.stock_qty), 0), active: p.active }) || (kids.get(p.id) ?? []).some(match)) : match(p)))
  const autoOpen = !!q.trim() || filter !== 'all' || !!brand || !!category
  const active = all.filter((p) => p.active)
  const units = active.reduce((s, p) => s + Math.max(0, Number(p.stock_qty)), 0)
  const costValue = active.reduce((s, p) => s + Math.max(0, Number(p.stock_qty)) * Number(p.cost), 0)
  const saleValue = active.reduce((s, p) => s + Math.max(0, Number(p.stock_qty)) * Number(p.price), 0)
  const low = active.filter((p) => p.min_stock > 0 && p.stock_qty <= p.min_stock).length

  // produtos sem código de barras: o sistema gera EAN-13 interno (20…), sem repetir
  const parentsWithKids = useMemo(() => new Set(all.filter((p) => p.parent_id && p.active).map((p) => p.parent_id as string)), [all])
  const noCode = all.filter((p) => p.active && !p.barcode && !parentsWithKids.has(p.id))
  const [genBusy, setGenBusy] = useState(false)
  async function genAll() {
    if (!current) return
    setGenBusy(true)
    const { data, error } = await supabase.rpc('generate_barcodes', { p_tenant: current.tenant.id, p_ids: noCode.map((p) => p.id) })
    setGenBusy(false)
    if (error) return setNotice({ kind: 'error', text: error.message })
    setNotice({ kind: 'success', text: `${(data as { count: number }).count} código(s) de barras gerado(s). Já dá para imprimir as etiquetas.` })
    reload()
  }

  // leitor USB/Bluetooth direto na tela (sem abrir janela): abre o produto ou cadastra o novo
  useBarcodeScanner((code) => {
    beep()
    const p = all.find((x) => x.barcode === code || (x.sku ?? '').toLowerCase() === code.toLowerCase())
    if (p) { setNotice({ kind: 'success', text: `Leitor: ${p.name}` }); setEditing(editFor(p)) }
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
      { label: p.parent_id ? 'Editar produto e variações' : 'Editar produto', icon: <Pencil size={16} />, onClick: () => setEditing(editFor(p)) },
      { label: 'Entrada no estoque', icon: <ArrowDownToLine size={16} />, onClick: () => setMoving({ p, kind: 'in' }), hidden: !canEdit },
      { label: 'Saída do estoque', icon: <ArrowUpFromLine size={16} />, onClick: () => setMoving({ p, kind: 'out' }), hidden: !canEdit },
      { label: 'Ajustar saldo (contagem)', icon: <SlidersHorizontal size={16} />, onClick: () => setMoving({ p, kind: 'adjust' }), hidden: !canEdit },
      { label: 'Histórico de movimentações', icon: <History size={16} />, onClick: () => setHistory(p) },
      { label: 'Imprimir etiqueta', icon: <Tag size={16} />, onClick: () => navigate(`/estoque/etiquetas?produto=${p.id}`) },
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
            <Button variant="secondary" onClick={() => navigate('/estoque/etiquetas')} data-testid="stock-labels"><Tag size={18} /> Etiquetas</Button>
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

      {canEdit && noCode.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm" data-testid="stock-nocode">
          <Barcode size={16} className="text-slate-500" />
          <span className="flex-1">{noCode.length} {noCode.length === 1 ? 'produto está' : 'produtos estão'} sem código de barras.</span>
          <Button variant="secondary" onClick={genAll} loading={genBusy} data-testid="stock-gen-codes"><Wand2 size={16} /> Gerar códigos automáticos</Button>
        </div>
      )}
      {!list ? <Spinner /> : visible.length === 0 ? (
        <Empty title={all.length ? 'Nenhum produto neste filtro' : 'Nenhum produto ainda'}
          text={all.length ? undefined : `Cadastre produtos com foto, preço e código de barras, escaneie com o celular ou importe a planilha que você já tem.${segment.retail ? '' : ' Peças e materiais cadastrados aqui podem ser usados nas OS e saem do estoque sozinhos.'}`}
          action={canEdit && !all.length && <Button onClick={() => setEditing({})}><Plus size={18} /> Cadastrar produto</Button>} />
      ) : (
        <Card className="divide-y divide-slate-100" data-testid="stock-list">
          {visible.map((p) => {
            const vs = activeKids(p)
            if (!vs.length) return (
            <div key={p.id} className="flex items-center gap-3 p-3">              <button onClick={() => setEditing(p)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-100">
                  {p.image ? <img src={p.image} alt="" className="h-full w-full object-cover" loading="lazy" /> : <Package size={22} className="text-slate-400" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{p.name}</span>
                  <span className="block truncate text-xs text-slate-500">
                    {[productCode(p.number), p.brand, p.category, ...Object.values(p.attributes ?? {}).filter(Boolean)].filter(Boolean).join(' · ')}
                  </span>
                  {p.barcode && <span className="block font-mono text-[11px] text-slate-400">{p.barcode}</span>}
                  {Number(p.pack_qty) > 0 && <span className="mt-0.5 inline-block rounded bg-amber-100 px-1.5 text-[11px] font-medium text-amber-800" data-testid="stock-pack-badge">1 {p.unit} = {qtyFmt(Number(p.pack_qty))} un · {qtyFmt(Number(p.stock_qty) * Number(p.pack_qty))} un em estoque</span>}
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
            </div>)
            const total = vs.reduce((s2, c) => s2 + Number(c.stock_qty), 0)
            const prices = vs.map((c) => Number(c.price))
            const lo = Math.min(...prices), hi = Math.max(...prices)
            const isOpen = open[p.id] ?? autoOpen
            const shown = autoOpen ? vs.filter(match).length ? vs.filter(match) : vs : vs
            return (
              <div key={p.id} data-testid="stock-group">
                <div className="flex items-center gap-3 p-3">
                  <button onClick={() => setEditing(p)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-100">
                      {p.image ? <img src={p.image} alt="" className="h-full w-full object-cover" loading="lazy" /> : <Package size={22} className="text-slate-400" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{p.name}</span>
                      <span className="block truncate text-xs text-slate-500">{[productCode(p.number), p.barcode, p.brand, p.category].filter(Boolean).join(' · ')}</span>
                      {vs.some((c) => Number(c.pack_qty) > 0) && <span className="mt-0.5 inline-block rounded bg-amber-100 px-1.5 text-[11px] font-medium text-amber-800" data-testid="stock-box-badge">Caixa fechada · {qtyFmt(vs.reduce((t, c) => t + Number(c.pack_qty || 0), 0))} peças</span>}
                    </span>
                    <span className="hidden shrink-0 text-right sm:block">
                      <span className="block font-semibold">{lo === hi ? brl(lo) : `${brl(lo)} – ${brl(hi)}`}</span>
                      <span className="block text-xs text-slate-500">{vs.length} variações</span>
                    </span>
                  </button>
                  <button onClick={() => setOpen((o) => ({ ...o, [p.id]: !isOpen }))} className="flex shrink-0 flex-col items-end gap-1 rounded-lg px-1 py-0.5 hover:bg-slate-50" aria-expanded={isOpen} data-testid="stock-group-toggle">
                    <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">{vs.length} variações {isOpen ? '▴' : '▾'}</span>
                    <span className="text-xs text-slate-500">{qtyFmt(total)} {vs[0]?.unit ?? p.unit} no total</span>
                  </button>
                </div>
                {isOpen && (
                  <div className="ml-6 border-l-2 border-brand-100 pb-1" data-testid="stock-variants">
                    {shown.map((c) => (
                      <div key={c.id} className="flex items-center gap-3 py-2 pl-4 pr-3" data-testid="stock-variant">
                        <button onClick={() => setEditing(p)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                          <span className="min-w-[3rem] rounded-md bg-slate-100 px-2 py-1 text-center text-sm font-semibold">{c.variant_label}{c.variant_size ? <span className="ml-1 font-normal text-slate-500">{c.variant_size}</span> : null}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block font-semibold">{brl(Number(c.price))}{c.name_custom ? <span className="ml-2 text-xs font-normal text-slate-500">{c.name}</span> : null}</span>
                            <span className="block truncate text-xs text-slate-500">{[productCode(c.number), c.barcode, Number(c.pack_qty) > 0 ? `${qtyFmt(Number(c.pack_qty))} na caixa` : '', Number(c.min_stock) > 0 ? `alerta abaixo de ${qtyFmt(Number(c.min_stock))}` : ''].filter(Boolean).join(' · ')}</span>
                          </span>
                        </button>
                        {stockBadge(c)}
                        {menu(c)}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </Card>
      )}

      {editing && <ProductEditor product={'id' in editing ? editing as Product : null} variants={'id' in editing ? kids.get((editing as Product).id) ?? [] : []} preset={'id' in editing ? undefined : editing} categories={categories} brands={brands} readOnly={!canEdit}
        onClose={(c) => { setEditing(null); if (c) reload() }} />}
      {moving && <MoveModal product={moving.p} kind={moving.kind} onClose={(c) => { setMoving(null); if (c) reload() }} />}
      {history && <HistoryModal product={history} onClose={() => setHistory(null)} />}
      {scanning && (
        <BarcodeScanner title={scanMode === 'find' ? 'Escanear produto' : scanMode === 'in' ? 'Entrada por leitor (+1 por leitura)' : 'Saída por leitor (−1 por leitura)'} continuous={scanMode !== 'find'}
          onCode={onScan} onClose={() => { setScanning(false); reload() }}>
          {scanMode !== 'find' && notice && <Alert kind={notice.kind}>{notice.text}</Alert>}
        </BarcodeScanner>
      )}
      {importing && <ImportModal kind="products" onClose={(c) => { setImporting(false); if (c) reload() }} />}
    </>
  )
}

// ------------------------------------------------------------------ cadastro de produto
interface VarRow { key: string; id?: string; label: string; size: string; name: string; price: string; cost: string; barcode: string; stock: string; min: string; pack: string; current?: number; custom?: boolean }
const VARIANT_PRESETS: [string, string[]][] = [
  ['P · M · G · GG', ['P', 'M', 'G', 'GG']], ['PP ao XGG', ['PP', 'P', 'M', 'G', 'GG', 'XG', 'XGG']], ['Numeração 34–44', ['34', '36', '38', '40', '42', '44']],
  ['Calçados 33–44', ['33', '34', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44']], ['Infantil 2–16', ['2', '4', '6', '8', '10', '12', '14', '16']], ['110V · 220V', ['110V', '220V']],
]

function ProductEditor({ product, variants = [], preset, categories, brands = [], readOnly, onClose }: {
  product: Product | null; variants?: Product[]; preset?: { barcode?: string }; categories: string[]; brands?: string[]; readOnly: boolean; onClose: (changed?: boolean) => void
}) {
  const { current, segment } = useAuth()
  const [vars, setVars] = useState<VarRow[]>(() => variants.filter((v) => v.active).map((v) => ({
    key: v.id, id: v.id, label: v.variant_label ?? '', size: v.variant_size ?? '', name: v.name_custom ? v.name : '', custom: !!v.name_custom,
    price: String(v.price), cost: String(v.cost), barcode: String(v.barcode ?? ''), stock: qtyIn(Number(v.stock_qty)), current: Number(v.stock_qty),
    min: Number(v.min_stock) ? qtyIn(Number(v.min_stock)) : '', pack: v.pack_qty ? qtyIn(Number(v.pack_qty)) : '',
  })))
  const [boxIn, setBoxIn] = useState('')
  const [varText, setVarText] = useState('')
  const hadVariants = variants.length > 0
  const addVars = (labels: string[]) => setVars((vs) => {
    const have = new Set(vs.map((v) => v.label.trim().toLowerCase()))
    const fresh: string[] = []
    for (const l of labels.map((x) => x.trim())) if (l && !have.has(l.toLowerCase())) { have.add(l.toLowerCase()); fresh.push(l) }
    return [...vs, ...fresh.map((l) => ({ key: Math.random().toString(36).slice(2), label: l, size: '', name: '', price: '', cost: '', barcode: '', stock: '', min: '', pack: '' }))]
  })
  const updVar = (k: string, v: Partial<VarRow>) => setVars((vs) => vs.map((x) => (x.key === k ? { ...x, ...v } : x)))
  const [f, setF] = useState({
    name: product?.name ?? '', barcode: String(product?.barcode ?? preset?.barcode ?? ''), sku: String(product?.sku ?? ''), category: product?.category ?? '',
    brand: product?.brand ?? '', unit: product?.unit ?? 'un', cost: product ? String(product.cost) : '', price: product ? String(product.price) : '',
    markup: '', min_stock: product ? String(product.min_stock) : '', initial: '', description: product?.description ?? '', active: product?.active ?? true,
    pack: product?.pack_qty ? qtyIn(Number(product.pack_qty)) : '',
  })
  const isPack = PACK_UNITS.includes(f.unit)
  const boxPieces = vars.reduce((t, v) => t + num(v.pack), 0)
  /** próximo código interno livre (EAN-13 começando com 20), reservado no servidor para não repetir */
  async function newCode(): Promise<string | null> {
    if (!current) return null
    const { data, error } = await supabase.rpc('next_barcode', { p_tenant: current.tenant.id })
    if (error) { setError(error.message); return null }
    return String(data)
  }
  async function genVarCodes() {
    for (const v of vars) {
      if (v.barcode.trim()) continue
      const c = await newCode()
      if (!c) return
      updVar(v.key, { barcode: c })
    }
  }
  const autoName = (v: VarRow) => `${(f.name || 'Produto').trim()} - ${v.label.trim()}${v.size.trim() ? ` ${v.size.trim()}` : ''}`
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
      pack_qty: isPack && !vars.length && num(f.pack) > 0 ? num(f.pack) : null,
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
    if (!product && !vars.length && num(f.initial) !== 0) await supabase.rpc('product_initial_stock', { p_tenant: current.tenant.id, p_product: id, p_qty: num(f.initial) })
    if (vars.length || hadVariants) {
      const { error: ve } = await supabase.rpc('save_product_variants', {
        p_parent: id,
        p_variants: vars.map((v) => ({
          id: v.id ?? null, label: v.label.trim(), size: v.size.trim() || null, name: v.custom && v.name.trim() ? v.name.trim() : null,
          price: v.price.trim() ? num(v.price) : num(f.price), cost: v.cost.trim() ? num(v.cost) : num(f.cost),
          barcode: v.barcode.trim() || null, min_stock: num(v.min), pack_qty: isPack ? num(v.pack) : 0,
          // estoque: na variação nova é o saldo inicial; na já salva só vai se mudou (vira ajuste no histórico)
          stock: v.id ? (v.stock.trim() !== '' && Math.abs(num(v.stock) - (v.current ?? 0)) > 0.0005 ? num(v.stock) : null) : num(v.stock), active: true,
        })),
      })
      if (ve) { setBusy(false); return setError(ve.message.replace(/^.*?ERROR:\s*/, '')) }
      if (isPack && num(boxIn) > 0) {
        const { error: be } = await supabase.rpc('receive_pack', { p_parent: id, p_boxes: Math.floor(num(boxIn)) })
        if (be) { setBusy(false); return setError(be.message.replace(/^.*?ERROR:\s*/, '')) }
      }
    }
    setBusy(false)
    onClose(true)
  }

  return (
    <Modal open title={product ? product.name : 'Novo produto'} onClose={() => onClose()} xl>
      <div className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        {info && <Alert kind="info">{info}</Alert>}
        <fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="flex min-w-0 flex-col gap-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Produto</p>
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
                <Input value={f.barcode} onChange={(e) => setF({ ...f, barcode: e.target.value })} inputMode="numeric" className="font-mono" data-testid="product-barcode" />
                <Button type="button" variant="secondary" onClick={() => setScan(true)} className="px-3" aria-label="Escanear código"><ScanLine size={16} /></Button>
                <Button type="button" variant="secondary" onClick={async () => { const c = await newCode(); if (c) setF((x) => ({ ...x, barcode: c })) }} disabled={!!String(f.barcode ?? "").trim()} className="px-3" aria-label="Gerar código automático" title="Gerar código automático (sem repetir)" data-testid="product-gen-code"><Wand2 size={16} /></Button>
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
              <Select value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} data-testid="product-unit">
                {[['un', 'un (unidade)'], ['par', 'par'], ['cx', 'cx (caixa)'], ['pct', 'pct (pacote)'], ['fardo', 'fardo'], ['dz', 'dz (dúzia)'], ['kit', 'kit'], ['kg', 'kg'], ['g', 'g'], ['m', 'm'], ['cm', 'cm'], ['l', 'l'], ['ml', 'ml']].map(([u, l]) => <option key={u} value={u}>{l}</option>)}
              </Select>
            </Field>
          </div>
            </section>
            <section className="flex min-w-0 flex-col gap-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Preço e estoque</p>
          <div className="rounded-xl bg-slate-50 p-3">
            <p className="mb-2 text-sm font-medium">Preço</p>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Custo (R$)"><Input inputMode="decimal" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} /></Field>
              <Field label="Margem (%)"><Input inputMode="decimal" placeholder="Ex.: 100" value={f.markup} onChange={(e) => applyMarkup(e.target.value)} /></Field>
              <Field label="Preço de venda (R$)"><Input inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value, markup: '' })} /></Field>
            </div>
            {margin !== null && <p className="mt-2 text-xs text-slate-500">Lucro por unidade: <b>{brl(num(f.price) - num(f.cost))}</b> · {Math.round(margin)}% do preço de venda</p>}
          </div>
          {isPack && !vars.length && (
            <div className="grid grid-cols-2 gap-3 rounded-xl bg-amber-50 p-3" data-testid="pack-box">
              <Field label={`Unidades na ${f.unit === 'pct' ? 'embalagem' : f.unit === 'fardo' ? 'fardo' : f.unit === 'dz' ? 'dúzia' : 'caixa'} fechada`}><Input inputMode="decimal" value={f.pack} placeholder={f.unit === 'dz' ? '12' : 'Ex.: 12'} onChange={(e) => setF({ ...f, pack: e.target.value })} data-testid="product-pack" /></Field>
              <p className="self-end pb-2 text-xs text-amber-900">{num(f.pack) > 0 ? <>1 {f.unit} = {qtyFmt(num(f.pack))} un{num(f.price) > 0 ? <> · sai a <b>{brl(num(f.price) / num(f.pack))}</b> a unidade</> : null}{product ? <> · em estoque: {qtyFmt(product.stock_qty)} {f.unit} = {qtyFmt(Number(product.stock_qty) * num(f.pack))} un</> : null}</> : 'O estoque e a venda continuam contados em ' + f.unit + '.'}</p>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label={vars.length ? 'Alerta do total (todas as variações)' : 'Estoque mínimo (alerta)'}><Input inputMode="decimal" value={f.min_stock} onChange={(e) => setF({ ...f, min_stock: e.target.value })} /></Field>
            {vars.length ? (
              <Field label="Estoque"><Input value={`${qtyFmt(vars.reduce((t, v) => t + (v.stock.trim() !== '' ? num(v.stock) : v.current ?? 0), 0))} ${isPack ? 'un' : f.unit} nas variações`} disabled data-testid="variants-total" /></Field>
            ) : product ? (
              <Field label="Saldo atual"><Input value={`${qtyFmt(product.stock_qty)} ${product.unit}`} disabled /></Field>
            ) : (
              <Field label="Quantidade inicial"><Input inputMode="decimal" value={f.initial} onChange={(e) => setF({ ...f, initial: e.target.value })} /></Field>
            )}
          </div>
            </section>
          </div>
          <div className="rounded-xl border border-slate-200 p-3" data-testid="variants-box">
            <p className="text-sm font-medium">Variações <span className="font-normal text-slate-500">(cor, tamanho, voltagem…){vars.length ? ` · ${vars.length}` : ''}</span></p>
            <p className="mb-2 text-xs text-slate-500">Cada variação tem nome, tamanho, preço, código de barras, estoque e alerta próprios. Preço em branco usa o preço do produto.{isPack ? '' : ' Para vender a caixa fechada com as variações dentro, escolha a unidade "cx (caixa)".'}</p>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {VARIANT_PRESETS.map(([l, ls]) => <button key={l} type="button" onClick={() => addVars(ls)} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium hover:bg-slate-200" data-testid={`vp-${ls[0]}`}>+ {l}</button>)}
            </div>
            <div className="mb-2 flex gap-2">
              <Input value={varText} onChange={(e) => setVarText(e.target.value)} placeholder="Ou digite separado por vírgula: Azul, Preto, Branco" data-testid="variant-text"
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addVars(varText.split(',')); setVarText('') } }} />
              <Button type="button" variant="secondary" onClick={() => { addVars(varText.split(',')); setVarText('') }} data-testid="variant-add"><Plus size={16} /> Adicionar</Button>
            </div>
            {isPack && vars.length > 0 && (
              <p className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="pack-info">
                <b>Caixa fechada:</b> informe em "Na caixa" quantas peças de cada variação vêm na caixa{boxPieces > 0 ? ` (hoje: ${qtyFmt(boxPieces)} peças por caixa)` : ''}.
                Bipar o código do produto principal{f.barcode ? ` (${f.barcode})` : ''} no caixa vende a caixa inteira{num(f.price) > 0 ? ` por ${brl(num(f.price))}` : ''}.
              </p>
            )}
            {vars.some((v) => !v.barcode.trim()) && (
              <button type="button" onClick={genVarCodes} className="mb-2 inline-flex items-center gap-1.5 text-sm text-brand-600 hover:underline" data-testid="variants-gen-codes"><Wand2 size={15} /> Gerar código de barras para as variações sem código</button>
            )}
            {vars.length > 0 && (
              <div className="flex flex-col gap-2" data-testid="variants-table">
                {vars.map((v) => (
                  <div key={v.key} className="rounded-lg border border-slate-200 bg-white p-2.5" data-testid="variant-row">
                    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.6fr)_auto] items-end gap-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
                      <Field label="Variação (nome, cor)"><Input value={v.label} maxLength={60} onChange={(e) => updVar(v.key, { label: e.target.value })} aria-label="Nome da variação" data-testid="variant-label" /></Field>
                      <Field label="Tamanho"><Input value={v.size} maxLength={20} placeholder="Ex.: M, 42" onChange={(e) => updVar(v.key, { size: e.target.value })} aria-label={`Tamanho ${v.label}`} data-testid="variant-size" /></Field>
                      <button type="button" onClick={() => setVars((vs) => vs.filter((x) => x.key !== v.key))} className="mb-1 rounded p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Remover ${v.label}`}><X size={16} /></button>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                      <Field label="Preço (R$)"><Input inputMode="decimal" value={v.price} placeholder={f.price || '0'} onChange={(e) => updVar(v.key, { price: e.target.value })} aria-label={`Preço ${v.label}`} data-testid="variant-price" /></Field>
                      <Field label="Custo (R$)"><Input inputMode="decimal" value={v.cost} placeholder={f.cost || '0'} onChange={(e) => updVar(v.key, { cost: e.target.value })} aria-label={`Custo ${v.label}`} /></Field>
                      <div className="col-span-2 sm:col-span-1 lg:col-span-1"><Field label="Código de barras"><div className="flex gap-1"><Input value={v.barcode} onChange={(e) => updVar(v.key, { barcode: e.target.value })} className="min-w-0 font-mono" inputMode="numeric" aria-label={`Código de barras ${v.label}`} data-testid="variant-barcode" />{!v.barcode.trim() && <Button type="button" variant="secondary" className="shrink-0 px-2.5" onClick={async () => { const c = await newCode(); if (c) updVar(v.key, { barcode: c }) }} aria-label={`Gerar código ${v.label}`} title="Gerar código automático" data-testid="variant-gen-code"><Wand2 size={15} /></Button>}</div></Field></div>
                      <Field label={v.id ? `Estoque (${isPack ? 'un' : f.unit})` : `Qtd. inicial (${isPack ? 'un' : f.unit})`}><Input inputMode="decimal" value={v.stock} placeholder="0" onChange={(e) => updVar(v.key, { stock: e.target.value })} aria-label={`Estoque ${v.label}`} data-testid="variant-stock" /></Field>
                      <Field label="Alerta abaixo de"><Input inputMode="decimal" value={v.min} placeholder="0" onChange={(e) => updVar(v.key, { min: e.target.value })} aria-label={`Estoque mínimo ${v.label}`} data-testid="variant-min" /></Field>
                      {isPack && <Field label="Na caixa (peças)"><Input inputMode="decimal" value={v.pack} placeholder="0" onChange={(e) => updVar(v.key, { pack: e.target.value })} aria-label={`Peças de ${v.label} na caixa`} data-testid="variant-pack" /></Field>}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                      {v.custom ? (
                        <><span>Nome próprio:</span><Input value={v.name} maxLength={200} onChange={(e) => updVar(v.key, { name: e.target.value })} className="h-8 min-w-[180px] flex-1 py-1 text-xs" aria-label={`Nome próprio ${v.label}`} data-testid="variant-name" />
                          <button type="button" className="text-brand-600 hover:underline" onClick={() => updVar(v.key, { custom: false, name: '' })}>usar o automático</button></>
                      ) : (
                        <><span>Aparece como <b className="text-slate-700">{autoName(v)}</b></span>
                          <button type="button" className="text-brand-600 hover:underline" onClick={() => updVar(v.key, { custom: true, name: autoName(v) })} data-testid="variant-name-custom">dar outro nome</button></>
                      )}
                      {v.id && v.stock.trim() !== '' && Math.abs(num(v.stock) - (v.current ?? 0)) > 0.0005 && <span className="text-amber-700">· estoque {qtyFmt(v.current ?? 0)} → {qtyFmt(num(v.stock))} (fica no histórico)</span>}
                    </div>
                  </div>
                ))}
                {product && <p className="text-xs text-slate-500">Variação removida fica inativa (as vendas antigas continuam).</p>}
              </div>
            )}
          </div>
          {isPack && vars.length > 0 && (
            <div className="grid grid-cols-2 gap-3 rounded-xl bg-amber-50 p-3" data-testid="pack-box">
              <Field label="Dar entrada de caixas fechadas"><Input inputMode="numeric" value={boxIn} placeholder="0" onChange={(e) => setBoxIn(e.target.value.replace(/\D/g, ''))} data-testid="box-in" /></Field>
              <p className="self-end pb-2 text-xs text-amber-900">{num(boxIn) > 0 && boxPieces > 0 ? <>Ao salvar entram {qtyFmt(num(boxIn) * boxPieces)} peças: {vars.filter((v) => num(v.pack) > 0).map((v) => `${qtyFmt(num(boxIn) * num(v.pack))} ${v.label}${v.size ? ` ${v.size}` : ''}`).join(', ')}.</> : 'Cada caixa soma no estoque de cada variação a quantidade "Na caixa".'}</p>
            </div>
          )}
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
