import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, Barcode, Camera, CircleCheck, CircleOff, Eraser, History, ImagePlus, Package, Pencil, Plus, ScanLine, Search, SlidersHorizontal, Sparkles, Tag, Trash2, Truck, Upload, Wand2, X } from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { brl, fmtDateTime, num } from '../lib/format'
import { BarcodeScanner } from '../components/BarcodeScanner'
import { beep, useBarcodeScanner } from '../lib/useScanner'
import { ProductImportModal } from '../components/ProductImportModal'
import { DupCodesAlert } from '../components/DupCodes'
import { ActionMenu, Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Spinner, Textarea } from '../components/ui'

export interface Product {
  id: string; number: number; name: string; sku: string | null; barcode: string | null; category: string | null; brand: string | null
  unit: string; cost: number; price: number; stock_qty: number; min_stock: number; image: string | null
  attributes: Record<string, string>; description: string | null; active: boolean
  parent_id?: string | null; variant_label?: string | null; variant_size?: string | null; pack_qty?: number | null; name_custom?: boolean
  supplier_id?: string | null; location?: string | null; expires_at?: string | null; favorite?: boolean
  pricing?: { margin: number; tax: number; card: number; other: number } | null
  /** 'ingredient' = insumo (delivery): não aparece no caixa nem na lista de produtos */
  kind?: 'product' | 'ingredient'; channel_prices?: Record<string, number>; recipe_yield?: number
  label_printed_at?: string | null
}
/** Unidades de caixa/pacote: aceitam "unidades na caixa fechada". */
export const PACK_UNITS = ['cx', 'pct', 'fardo', 'kit', 'dz']
interface Movement { id: string; kind: string; qty: number; unit_cost: number | null; reason: string | null; balance: number | null; created_at: string }

const KIND_LABEL: Record<string, string> = { in: 'Entrada', out: 'Saída', adjust: 'Ajuste', order: 'Usado em OS', order_return: 'Devolução (OS reaberta)', import: 'Importação', sale: 'Venda', sale_return: 'Devolução de venda', purchase: 'Compra recebida' }
type Filter = 'all' | 'low' | 'zero' | 'inactive'
const qtyFmt = (n: number) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 })
export const productCode = (n: number) => `P${String(n).padStart(5, '0')}`

export function useProducts(which: 'products' | 'ingredients' | 'all' = 'products') {
  const { current } = useAuth()
  const [list, setList] = useState<Product[] | null>(null)
  const reload = useCallback(async () => {
    if (!current) return
    const { data } = await supabase.from('products').select('*').eq('tenant_id', current.tenant.id).order('name').limit(5000)
    const all = (data as Product[]) ?? []
    setList(which === 'all' ? all : all.filter((p) => (p.kind === 'ingredient') === (which === 'ingredients')))
  }, [current, which])
  useEffect(() => { reload() }, [reload])
  return { list, reload }
}

export default function Stock() {
  const { current, access, segment } = useAuth()
  const canEdit = access('stock') === 'edit'
  const { list, reload } = useProducts()
  const dupKey = useMemo(() => (list ?? []).map((p) => p.barcode ?? '').join('|'), [list])
  const navigate = useNavigate()
  // cadastro completo em página própria (abas, resumo, tour)
  const setEditing = (p: Product | { barcode?: string }) => {
    if ('id' in p && p.id) navigate(`/estoque/produtos/${p.id}`)
    else navigate(`/estoque/produtos/novo${(p as { barcode?: string }).barcode ? `?codigo=${encodeURIComponent((p as { barcode?: string }).barcode!)}` : ''}`)
  }
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  const [brand, setBrand] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [moving, setMoving] = useState<{ p: Product; kind: 'in' | 'out' | 'adjust' } | null>(null)
  const [history, setHistory] = useState<Product | null>(null)
  const [scanning, setScanning] = useState(false)
  const [scanMode, setScanMode] = useState<'find' | 'in' | 'out'>('find')
  const [importing, setImporting] = useState(false)
  const [notice, setNotice] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null)
  // seleção para ações em massa (produtos principais; a ação vale também para as variações)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [bulk, setBulk] = useState<BulkAction | null>(null)
  const toggleSel = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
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
  const allSel = visible.length > 0 && visible.every((p) => sel.has(p.id))
  async function runBulk(action: BulkAction, qty?: number, reason?: string) {
    if (!current) return
    const ids = [...sel]
    if (action === 'labels') { navigate(`/estoque/etiquetas?produto=${ids.join(',')}`); return }
    const { data, error } = await supabase.rpc('bulk_products', { p_tenant: current.tenant.id, p_ids: ids, p_action: action, p_qty: qty ?? null, p_reason: reason ?? null })
    setBulk(null)
    if (error) {
      const m = error.message.replace(/^.*?ERROR:\s*/, '')
      return setNotice({ kind: 'error', text: action === 'delete' && /foreign|viola|referenc/i.test(m) ? 'Alguns produtos não puderam ser excluídos porque têm vendas ou compras ligadas. Inative em vez de excluir.' : m })
    }
    const n = (data as { count: number }).count
    const txt: Record<string, string> = { activate: `${n} produto(s) ativado(s).`, deactivate: `${n} produto(s) inativado(s).`, delete: `${n} produto(s) excluído(s).`, zero: `Estoque zerado em ${n} item(ns). Fica no histórico.`, add: `Entrada de ${qtyFmt(qty ?? 0)} em ${n} item(ns). Fica no histórico.` }
    setNotice({ kind: 'success', text: txt[action] })
    setSel(new Set())
    reload()
  }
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
    const many = all.filter((x) => x.barcode === code)
    if (many.length > 1) { setQ(code); setNotice({ kind: 'info', text: `O código ${code} é de ${many.length} produtos: veja a lista.` }); return }
    const p = all.find((x) => x.barcode === code || (x.sku ?? '').toLowerCase() === code.toLowerCase())
    if (p) { setNotice({ kind: 'success', text: `Leitor: ${p.name}` }); setEditing(editFor(p)) }
    else { setNotice({ kind: 'info', text: `Código ${code} não cadastrado. Preencha o produto.` }); setEditing({ barcode: code }) }
  }, canEdit && !moving && !history && !scanning && !importing)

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

  // delivery: item preparado na cozinha não tem estoque próprio (baixa os insumos da ficha técnica)
  const stockBadge = (p: Product) => segment.delivery && (p.attributes as Record<string, string> | undefined)?.tipo !== 'revenda'
    ? <Badge tone="blue">ficha técnica</Badge>
    : p.stock_qty <= 0
    ? <Badge tone="red">{qtyFmt(p.stock_qty)} {p.unit}</Badge>
    : p.min_stock > 0 && p.stock_qty <= p.min_stock ? <Badge tone="amber">{qtyFmt(p.stock_qty)} {p.unit}</Badge>
    : <Badge tone="green">{qtyFmt(p.stock_qty)} {p.unit}</Badge>

  return (
    <>
      <PageHeader
        title={segment.delivery ? 'Cardápio' : 'Estoque'}
        subtitle={list ? `${active.length} ${segment.delivery ? 'item(ns) disponível(is)' : 'produto(s) ativo(s)'}` : undefined}
        action={canEdit && (
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <Link to="/estoque/compras" className="contents"><Button variant="secondary"><Truck size={18} /> Compras</Button></Link>
            <Button variant="secondary" onClick={() => { setScanMode('find'); setScanning(true) }}><ScanLine size={18} /> Escanear</Button>
            <Button variant="secondary" onClick={() => setImporting(true)}><Upload size={18} /> Importar</Button>
            <Button variant="secondary" onClick={() => navigate('/estoque/etiquetas')} data-testid="stock-labels"><Tag size={18} /> Etiquetas</Button>
            <Button onClick={() => setEditing({})} data-testid="stock-new"><Plus size={18} /> {segment.delivery ? 'Item do cardápio' : 'Produto'}</Button>
          </div>
        )}
      />
      <DupCodesAlert refresh={dupKey} onFixed={() => void reload()} />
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
        <>
        {canEdit && (
          <div className={`sticky top-0 z-20 mb-2 flex flex-wrap items-center gap-2 rounded-xl px-3 py-2 text-sm ring-1 ${sel.size ? 'bg-brand-600 text-white ring-brand-600 shadow-lg' : 'bg-white ring-slate-200'}`} data-testid="bulk-bar">
            <label className="flex items-center gap-2 font-medium">
              <input type="checkbox" checked={allSel} onChange={() => setSel(allSel ? new Set([...sel].filter((id) => !visible.some((p) => p.id === id))) : new Set([...sel, ...visible.map((p) => p.id)]))} className="h-5 w-5 accent-brand-600" data-testid="stock-check-all" />
              {sel.size ? <span data-testid="bulk-count">{sel.size} selecionado(s)</span> : <span className="text-slate-600">Selecionar todos ({visible.length})</span>}
            </label>
            {sel.size > 0 && (
              <div className="ml-auto flex flex-wrap gap-1.5">
                <BulkBtn icon={CircleCheck} label="Ativar" onClick={() => runBulk('activate')} testid="bulk-activate" />
                <BulkBtn icon={CircleOff} label="Inativar" onClick={() => runBulk('deactivate')} testid="bulk-deactivate" />
                <BulkBtn icon={Tag} label="Etiquetas" onClick={() => runBulk('labels')} testid="bulk-labels" />
                <BulkBtn icon={ArrowDownToLine} label="Adicionar estoque" onClick={() => setBulk('add')} testid="bulk-add" />
                <BulkBtn icon={Eraser} label="Zerar estoque" onClick={() => setBulk('zero')} testid="bulk-zero" />
                <BulkBtn icon={Trash2} label="Excluir" onClick={() => setBulk('delete')} testid="bulk-delete" danger />
                <button type="button" onClick={() => setSel(new Set())} className="rounded-lg px-2 py-1 text-white/90 hover:bg-white/10" aria-label="Limpar seleção" data-testid="bulk-clear"><X size={16} /></button>
              </div>
            )}
          </div>
        )}
        <Card className="divide-y divide-slate-100" data-testid="stock-list">
          {visible.map((p) => {
            const vs = activeKids(p)
            if (!vs.length) return (
            <div key={p.id} className={`flex items-center gap-3 p-3 ${sel.has(p.id) ? 'bg-brand-50/60' : ''}`}>
              {canEdit && <input type="checkbox" checked={sel.has(p.id)} onChange={() => toggleSel(p.id)} className="h-5 w-5 shrink-0 accent-brand-600" aria-label={`Selecionar ${p.name}`} data-testid="stock-check" />}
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
                  {(p.favorite || p.location || p.expires_at) && <span className="mt-0.5 flex flex-wrap gap-1">
                    {p.favorite && <span className="rounded bg-amber-50 px-1.5 text-[11px] font-medium text-amber-700">★ favorito</span>}
                    {p.location && <span className="rounded bg-slate-100 px-1.5 text-[11px] text-slate-600">📍 {p.location}</span>}
                    {p.expires_at && (() => { const d = Math.round((Date.parse(p.expires_at) - Date.parse(new Date().toISOString().slice(0, 10))) / 86_400_000); return <span className={`rounded px-1.5 text-[11px] font-medium ${d < 0 ? 'bg-red-100 text-red-700' : d <= 30 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'}`} data-testid="stock-expiry">{d < 0 ? 'vencido' : d === 0 ? 'vence hoje' : d <= 30 ? `vence em ${d} dia${d === 1 ? '' : 's'}` : `validade ${p.expires_at.split('-').reverse().join('/')}`}</span> })()}
                  </span>}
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
              <div key={p.id} data-testid="stock-group" className={sel.has(p.id) ? 'bg-brand-50/60' : ''}>
                <div className="flex items-center gap-3 p-3">
                  {canEdit && <input type="checkbox" checked={sel.has(p.id)} onChange={() => toggleSel(p.id)} className="h-5 w-5 shrink-0 accent-brand-600" aria-label={`Selecionar ${p.name} e variações`} data-testid="stock-check" />}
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
        </>
      )}

      {bulk && <BulkModal action={bulk} count={sel.size} names={all.filter((p) => sel.has(p.id)).slice(0, 5).map((p) => p.name)} onConfirm={(q, r) => runBulk(bulk, q, r)} onClose={() => setBulk(null)} />}
      {moving && <MoveModal product={moving.p} kind={moving.kind} onClose={(c) => { setMoving(null); if (c) reload() }} />}
      {history && <HistoryModal product={history} onClose={() => setHistory(null)} />}
      {scanning && (
        <BarcodeScanner title={scanMode === 'find' ? 'Escanear produto' : scanMode === 'in' ? 'Entrada por leitor (+1 por leitura)' : 'Saída por leitor (−1 por leitura)'} continuous={scanMode !== 'find'}
          onCode={onScan} onClose={() => { setScanning(false); reload() }}>
          {scanMode !== 'find' && notice && <Alert kind={notice.kind}>{notice.text}</Alert>}
        </BarcodeScanner>
      )}
      {importing && <ProductImportModal onClose={(c) => { setImporting(false); if (c) reload() }} />}
    </>
  )
}

export function MoveModal({ product, kind, onClose }: { product: Product; kind: 'in' | 'out' | 'adjust'; onClose: (changed?: boolean) => void }) {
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
          {kind === 'in' && <Field label="Custo unitário (R$)"><Input money inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} /></Field>}
        </div>
        <Field label="Motivo / observação"><Input placeholder={kind === 'in' ? 'Ex.: NF 1234 fornecedor' : kind === 'out' ? 'Ex.: venda, perda, brinde' : 'Ex.: inventário mensal'} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {kind === 'in' && <p className="text-xs text-slate-500">Informando o custo, o custo do produto é atualizado.</p>}
        <Button onClick={save} loading={busy}>Confirmar</Button>
      </div>
    </Modal>
  )
}

export function HistoryModal({ product, onClose }: { product: Product; onClose: () => void }) {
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

type BulkAction = 'activate' | 'deactivate' | 'delete' | 'zero' | 'add' | 'labels'
function BulkBtn({ icon: Icon, label, onClick, testid, danger }: { icon: typeof Tag; label: string; onClick: () => void; testid: string; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick} data-testid={testid}
      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${danger ? 'bg-red-500 text-white hover:bg-red-600' : 'bg-white/15 text-white hover:bg-white/25'}`}>
      <Icon size={14} /> {label}
    </button>
  )
}
function BulkModal({ action, count, names, onConfirm, onClose }: { action: BulkAction; count: number; names: string[]; onConfirm: (qty?: number, reason?: string) => Promise<void>; onClose: () => void }) {
  const [qty, setQty] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const title = action === 'add' ? 'Adicionar estoque' : action === 'zero' ? 'Zerar estoque' : 'Excluir produtos'
  const list = `${names.join(', ')}${count > names.length ? ` e mais ${count - names.length}` : ''}`
  async function go() { setBusy(true); await onConfirm(action === 'add' ? num(qty) : undefined, reason.trim() || undefined); setBusy(false) }
  return (
    <Modal open title={`${title} · ${count} produto(s)`} onClose={onClose}>
      <div className="flex flex-col gap-3" data-testid="bulk-modal">
        <p className="text-sm text-slate-600">{list}</p>
        {action === 'add' && <>
          <Field label="Quantidade para somar em cada produto"><Input inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Ex.: 10" autoFocus data-testid="bulk-qty" /></Field>
          <p className="-mt-1 text-xs text-slate-500">Produto com variações recebe a quantidade em cada variação.</p>
        </>}
        {action === 'zero' && <Alert kind="info">O saldo de cada produto (e de cada variação) vai para zero. Cada ajuste fica no histórico de movimentações.</Alert>}
        {action === 'delete' && <Alert>Os produtos, as variações e o histórico de movimentações serão apagados. Para manter o histórico, use <b>Inativar</b>.</Alert>}
        {action !== 'delete' && <Field label="Motivo (opcional)"><Input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder={action === 'add' ? 'Ex.: Chegada do fornecedor' : 'Ex.: Inventário'} /></Field>}
        <Button onClick={go} loading={busy} disabled={action === 'add' && !(num(qty) > 0)} className={action === 'delete' ? 'bg-red-600 hover:bg-red-700' : ''} data-testid="bulk-confirm">
          {action === 'add' ? `Somar ${qty || '0'} em cada` : action === 'zero' ? 'Zerar estoque' : `Excluir ${count} produto(s)`}
        </Button>
      </div>
    </Modal>
  )
}
