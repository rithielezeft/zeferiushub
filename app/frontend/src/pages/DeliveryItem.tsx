import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft, BadgeDollarSign, Camera, ChefHat, Clock, Copy, ImagePlus, Leaf, Package, Plus, Save, ShoppingBag, SlidersHorizontal, Star, Trash2, Users, Utensils, Wand2, X,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { brl, num } from '../lib/format'
import { resizeImage } from '../lib/image'
import { Alert, Button, Field, Input, Select, Spinner, Textarea } from '../components/ui'
import { MoveModal, productCode, useProducts, type Product } from './Stock'
import { IngredientModal, factorOf, priceFor, subUnits, useDeliverySettings, type DeliverySettings } from './Delivery'

type Tab = 'item' | 'custo' | 'preco'
type Kind = 'preparado' | 'revenda'
interface RLine { key: string; ingredient_id: string; qty: string; unit: string }
const rid = () => Math.random().toString(36).slice(2)
const money = (n: number) => (n ? (Math.round(n * 100) / 100).toFixed(2).replace('.', ',') : '')
const pct = (n: number) => `${(Math.round(n * 10) / 10).toString().replace('.', ',')}%`
const qtyFmt = (n: number) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 })
/** aviso para a próxima tela depois de salvar um item novo */
const handoff: { to: string; tab?: Tab; notice?: string } = { to: '' }

/** Cadastro de item do cardápio (ramo Delivery): item, ficha técnica (ou custo de revenda) e preço por canal. */
export default function DeliveryItemForm() {
  const { id } = useParams()
  const { pathname, search } = useLocation()
  const { list, reload } = useProducts('products')
  const { list: ings, reload: reloadIngs } = useProducts('ingredients')
  const { settings } = useDeliverySettings()
  const { current } = useAuth()
  const [rec, setRec] = useState<{ ingredient_id: string; qty: number; display_qty: number | null; display_unit: string | null }[] | null>(null)
  const isNew = !id || id === 'novo'
  const product = list && !isNew ? list.find((p) => p.id === id) ?? null : null
  const dupId = new URLSearchParams(search).get('duplicar')
  const src = product ?? (dupId && list ? list.find((p) => p.id === dupId) ?? null : null)
  useEffect(() => {
    if (!current) return
    const pid = isNew ? dupId : id
    if (!pid) { setRec([]); return }
    supabase.from('recipe_items').select('ingredient_id, qty, display_qty, display_unit').eq('tenant_id', current.tenant.id).eq('product_id', pid).order('position')
      .then(({ data }) => setRec((data as typeof rec) ?? []))
  }, [current, id, dupId, isNew])
  const nav = handoff.to === pathname ? handoff : { to: '' }
  if (!list || !ings || !settings || rec === null) return <div className="py-16"><Spinner /></div>
  if (!isNew && !product) return <Alert>Item não encontrado. <Link to="/estoque/produtos" className="underline">Voltar para o cardápio</Link></Alert>
  return <Form key={`${id}${search}`} product={product} src={src} duplicate={isNew && !!src} rec={rec} ings={ings} list={list} settings={settings}
    reload={reload} reloadIngs={reloadIngs} startTab={nav.tab} notice={nav.notice} />
}

function Form({ product, src, duplicate, rec, ings, list, settings, reload, reloadIngs, startTab, notice }: {
  product: Product | null; src: Product | null; duplicate: boolean; rec: { ingredient_id: string; qty: number; display_qty: number | null; display_unit: string | null }[]
  ings: Product[]; list: Product[]; settings: DeliverySettings; reload: () => Promise<void>; reloadIngs: () => Promise<void>; startTab?: Tab; notice?: string
}) {
  const { current, segment, access } = useAuth()
  const navigate = useNavigate()
  const readOnly = access('stock') !== 'edit'
  const attrs0 = (src?.attributes ?? {}) as Record<string, string>
  const [tab, setTab] = useState<Tab>(startTab ?? 'item')
  const [name, setName] = useState(src ? (duplicate ? `${src.name} (cópia)` : src.name) : '')
  const [category, setCategory] = useState(src?.category ?? '')
  const [description, setDescription] = useState(src?.description ?? '')
  const [kind, setKind] = useState<Kind>(attrs0.tipo === 'revenda' ? 'revenda' : 'preparado')
  const [prep, setPrep] = useState(attrs0.preparo ?? '')
  const [serves, setServes] = useState(attrs0.serve ?? '')
  const [barcode, setBarcode] = useState(duplicate ? '' : src?.barcode ?? '')
  const [image, setImage] = useState<string | null>(src?.image ?? null)
  const [active, setActive] = useState(duplicate ? true : src?.active ?? true)
  const [favorite, setFavorite] = useState(!!src?.favorite)
  const [yieldN, setYieldN] = useState(String(src?.recipe_yield ?? 1).replace('.', ','))
  const [lines, setLines] = useState<RLine[]>(() => rec.length ? rec.map((r) => {
    const ing = ings.find((i) => i.id === r.ingredient_id)
    return { key: rid(), ingredient_id: r.ingredient_id, qty: String(r.display_qty ?? r.qty).replace('.', ','), unit: r.display_unit ?? ing?.unit ?? '' }
  }) : [{ key: rid(), ingredient_id: '', qty: '', unit: '' }])
  const [buyCost, setBuyCost] = useState(src && attrs0.tipo === 'revenda' ? money(Number(src.cost)) : '')
  const [initial, setInitial] = useState('')
  const [minStock, setMinStock] = useState(src && Number(src.min_stock) ? String(src.min_stock).replace('.', ',') : '')
  const [margin, setMargin] = useState(String(src?.pricing?.margin || settings.margin || 30))
  const [price, setPrice] = useState(src ? money(Number(src.price)) : '')
  const [chPrices, setChPrices] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(src?.channel_prices ?? {}).map(([k, v]) => [k, money(Number(v))])))
  const [newIng, setNewIng] = useState<string | null>(null)
  const [moving, setMoving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ok, setOk] = useState(notice ?? '')
  useEffect(() => { if (!ok) return; const t = setTimeout(() => setOk(''), 4000); return () => clearTimeout(t) }, [ok])
  const fileRef = useRef<HTMLInputElement>(null)
  const camRef = useRef<HTMLInputElement>(null)

  const byId = useMemo(() => new Map(ings.map((i) => [i.id, i])), [ings])
  const lineCost = (l: RLine) => { const i = byId.get(l.ingredient_id); return i ? num(l.qty) * factorOf(i.unit, l.unit || i.unit) * Number(i.cost) : 0 }
  const batch = lines.reduce((t, l) => t + lineCost(l), 0)
  const y = num(yieldN) > 0 ? num(yieldN) : 1
  const cost = kind === 'preparado' ? batch / y : num(buyCost)
  const chans = settings.channels.filter((c) => c.active)
  const counter = chans.filter((c) => !c.fee)
  const apps = chans.filter((c) => c.fee > 0)
  const sugBase = priceFor(cost, 0, settings.tax, num(margin))
  const profitAt = (p: number, fee: number) => p * (1 - (fee + settings.tax) / 100) - cost
  const cmv = num(price) > 0 && cost > 0 ? (cost / num(price)) * 100 : null
  const categories = useMemo(() => [...new Set([...(segment.productCategories ?? []), ...list.map((p) => p.category).filter(Boolean) as string[]])], [list, segment])
  const named = !!name.trim()
  const upd = (k: string, v: Partial<RLine>) => setLines((ls) => ls.map((x) => (x.key === k ? { ...x, ...v } : x)))
  const goTab = (t: Tab) => { if (t !== 'item' && !named) { document.querySelector<HTMLInputElement>('[data-testid=rc-name]')?.focus(); return } setError(''); setTab(t) }

  async function pickImage(file?: File | null) {
    if (!file) return
    if (!file.type.startsWith('image/')) return setError('Escolha uma imagem (.jpg, .png ou .webp).')
    try { setImage(await resizeImage(file)) } catch (e) { setError((e as Error).message) }
  }
  async function genCode() {
    if (!current) return
    const { data, error } = await supabase.rpc('next_barcode', { p_tenant: current.tenant.id })
    if (error) return setError(error.message)
    setBarcode(String(data))
  }

  async function save() {
    if (!current || readOnly) return
    if (!named) { setTab('item'); return setError('Informe o nome do item.') }
    setBusy(true); setError('')
    const id = product?.id ?? crypto.randomUUID()
    const cp = Object.fromEntries(Object.entries(chPrices).filter(([, v]) => num(v) > 0).map(([k, v]) => [k, num(v)]))
    const row: Record<string, unknown> = {
      name: name.trim(), category: category.trim() || null, description: description.trim() || null, image, active, favorite, barcode: barcode.trim() || null,
      price: num(price), channel_prices: cp, pricing: { margin: num(margin), tax: settings.tax, card: 0, other: 0 }, min_stock: kind === 'revenda' ? num(minStock) : 0,
      attributes: { tipo: kind, ...(prep.trim() ? { preparo: prep.trim() } : {}), ...(serves.trim() ? { serve: serves.trim() } : {}) }, updated_at: new Date().toISOString(),
    }
    if (kind === 'revenda') row.cost = num(buyCost)
    const { error } = product ? await supabase.from('products').update(row).eq('id', product.id) : await supabase.from('products').insert({ ...row, id, tenant_id: current.tenant.id, unit: 'un', kind: 'product' })
    if (error) { setBusy(false); return setError(error.message.includes('barcode') ? 'Já existe um item com este código de barras.' : 'Não foi possível salvar o item.') }
    const valid = kind === 'preparado' ? lines.filter((l) => l.ingredient_id && num(l.qty) > 0) : []
    const { error: re } = await supabase.rpc('save_recipe', { p_product: id, p_yield: kind === 'preparado' ? y : 1, p_items: valid.map((l) => { const i = byId.get(l.ingredient_id)!; return { ingredient_id: l.ingredient_id, qty: Math.round(num(l.qty) * factorOf(i.unit, l.unit || i.unit) * 10000) / 10000, display_qty: num(l.qty), display_unit: l.unit || i.unit } }) })
    if (re) { setBusy(false); setTab('custo'); return setError(re.message.replace(/^.*?ERROR:\s*/, '')) }
    if (kind === 'revenda' && !product && num(initial) > 0) await supabase.rpc('product_initial_stock', { p_tenant: current.tenant.id, p_product: id, p_qty: num(initial) })
    await reload()
    setBusy(false)
    if (!product) { handoff.to = `/estoque/produtos/${id}`; handoff.tab = tab; handoff.notice = 'Item salvo no cardápio.'; navigate(`/estoque/produtos/${id}`, { replace: true }); return }
    setOk('Item salvo no cardápio.')
  }
  const saveRef = useRef(save); saveRef.current = save
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveRef.current() } }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [])

  const TABS: { k: Tab; label: string; short: string; icon: typeof Package; color: string }[] = [
    { k: 'item', label: 'Item do cardápio', short: 'Item', icon: Utensils, color: 'text-brand-600 border-brand-600' },
    { k: 'custo', label: kind === 'preparado' ? 'Ficha técnica' : 'Custo e estoque', short: kind === 'preparado' ? 'Ficha' : 'Custo', icon: kind === 'preparado' ? ChefHat : ShoppingBag, color: 'text-amber-600 border-amber-600' },
    { k: 'preco', label: 'Preço por canal', short: 'Preço', icon: BadgeDollarSign, color: 'text-emerald-600 border-emerald-600' },
  ]

  return (
    <div className="pb-40 lg:pb-24" data-testid="dl-item-form">
      <div className="mb-4">
        <Link to="/estoque/produtos" className="mb-1 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft size={15} /> Cardápio</Link>
        <h1 className="text-2xl font-bold text-slate-900">{product ? product.name : duplicate ? 'Duplicar item' : 'Novo item do cardápio'}</h1>
        {product && <p className="text-sm text-slate-500">{productCode(product.number)} · {product.active ? 'disponível' : 'indisponível'}</p>}
      </div>
      {!named && !readOnly && <div className="mb-3"><Alert kind="info">Informe o nome do item para liberar as outras etapas.</Alert></div>}
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {ok && <div className="mb-3" data-testid="dl-item-saved"><Alert kind="success">{ok}</Alert></div>}

      <div className="mb-4 grid grid-cols-3 border-b border-slate-200" role="tablist">
        {TABS.map((t) => (
          <button key={t.k} type="button" role="tab" aria-selected={tab === t.k} onClick={() => goTab(t.k)} data-testid={`di-tab-${t.k}`}
            className={`-mb-px flex min-w-0 flex-col items-center justify-center gap-1 border-b-2 px-1 py-2.5 text-xs font-semibold sm:flex-row sm:gap-2 sm:py-3 sm:text-sm ${tab === t.k ? t.color : 'border-transparent text-slate-500 hover:text-slate-800'} ${t.k !== 'item' && !named ? 'opacity-50' : ''}`}>
            <t.icon size={18} /> <span className="truncate sm:hidden">{t.short}</span><span className="hidden truncate sm:inline">{t.label}</span>
          </button>
        ))}
      </div>

      <fieldset disabled={readOnly} className="grid min-w-0 gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
        <aside className="order-2 flex min-w-0 flex-col gap-3 lg:order-none lg:sticky lg:top-4 lg:self-start" data-testid="di-summary">
          <div className="rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200">
            <div onClick={() => !image && fileRef.current?.click()} className={`relative flex aspect-[4/3] cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border-2 border-dashed text-center ${image ? 'border-transparent bg-white' : 'border-slate-300 bg-white hover:border-brand-400'}`}
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pickImage(e.dataTransfer.files?.[0]) }}>
              {image ? <img src={image} alt="Foto do item" className="h-full w-full object-cover" /> : <><span className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-red-500 text-white shadow"><ImagePlus size={22} /></span><span className="text-sm font-semibold text-slate-700">Foto do prato</span><span className="px-3 text-xs text-slate-500">Foto bonita vende mais no app</span></>}
            </div>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => pickImage(e.target.files?.[0])} />
            <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => pickImage(e.target.files?.[0])} />
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Button type="button" variant="secondary" onClick={() => camRef.current?.click()} className="px-2 text-sm"><Camera size={15} /> Foto</Button>
              {image ? <Button type="button" variant="secondary" onClick={() => setImage(null)} className="px-2 text-sm text-red-600"><X size={15} /> Remover</Button>
                : <Button type="button" variant="secondary" onClick={() => fileRef.current?.click()} className="px-2 text-sm"><ImagePlus size={15} /> Imagem</Button>}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Sum label="Custo" value={brl(cost)} sub={kind === 'preparado' ? 'pela ficha técnica' : 'de compra'} tone="from-amber-500 to-amber-700" onClick={() => goTab('custo')} testid="di-sum-cost" />
              <Sum label="Preço balcão" value={brl(num(price))} tone="from-emerald-500 to-emerald-700" onClick={() => goTab('preco')} />
              <Sum label="CMV" value={cmv !== null ? pct(cmv) : '—'} sub="custo ÷ preço" tone={cmv !== null && cmv > 45 ? 'from-red-500 to-red-700' : 'from-violet-500 to-violet-700'} onClick={() => goTab('preco')} />
              <Sum label="Lucro balcão" value={num(price) ? brl(profitAt(num(price), 0)) : '—'} tone="from-sky-500 to-sky-700" onClick={() => goTab('preco')} />
            </div>
          </div>
          <div className="rounded-2xl bg-white p-3 ring-1 ring-slate-200">
            <Toggle checked={active} onChange={setActive} label="Disponível no cardápio" help="Desligado, some do caixa e dos pedidos (ex.: acabou o ingrediente)." testid="di-active" />
            <Toggle checked={favorite} onChange={setFavorite} label={<><Star size={14} className={favorite ? 'fill-amber-400 text-amber-500' : 'text-slate-400'} /> Favorito no caixa</>} help="Botão de um toque na frente de caixa." testid="di-favorite" />
          </div>
        </aside>

        <div className="min-w-0">
          {tab === 'item' && (
            <div className="flex flex-col gap-5">
              <Section icon={Utensils} title="Item do cardápio">
                <Field label="Nome do item *"><Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} placeholder="Ex.: X-burguer artesanal, Pizza calabresa G, Coca-Cola lata" autoFocus={!product} data-testid="rc-name" /></Field>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Categoria"><Input list="di-cats" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Lanches, Pizzas, Bebidas…" data-testid="di-category" /><datalist id="di-cats">{categories.map((c) => <option key={c} value={c} />)}</datalist></Field>
                  <Field label="Tempo de preparo (min)"><div className="relative"><Clock size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><Input inputMode="numeric" value={prep} onChange={(e) => setPrep(e.target.value.replace(/\D/g, ''))} className="pl-9" placeholder="Ex.: 20" data-testid="di-prep" /></div></Field>
                  <Field label="Serve quantas pessoas"><div className="relative"><Users size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><Input inputMode="numeric" value={serves} onChange={(e) => setServes(e.target.value.replace(/\D/g, ''))} className="pl-9" placeholder="Ex.: 1" /></div></Field>
                </div>
                <Field label="Descrição no cardápio"><Textarea rows={3} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Pão brioche, blend 180 g, cheddar, bacon crocante e molho da casa" data-testid="di-description" /></Field>
              </Section>
              <Section icon={ChefHat} title="Como esse item é feito?">
                <div className="grid gap-2 sm:grid-cols-2">
                  <Choice active={kind === 'preparado'} onClick={() => setKind('preparado')} icon={ChefHat} title="Preparado na cozinha" sub="Lanche, prato, pizza: tem ficha técnica com os insumos" testid="di-kind-preparado" />
                  <Choice active={kind === 'revenda'} onClick={() => setKind('revenda')} icon={ShoppingBag} title="Revenda pronta" sub="Refrigerante, água, doce embalado: compra e revende" testid="di-kind-revenda" />
                </div>
                <p className="text-xs text-slate-500">{kind === 'preparado' ? 'Cada venda dá baixa nos insumos da ficha técnica e o custo acompanha as compras do mercado.' : 'O item tem estoque próprio: cada venda dá baixa de 1 unidade.'}</p>
              </Section>
              <Section icon={Package} title="Código (opcional)">
                <div className="flex gap-1 sm:w-80">
                  <Input value={barcode} onChange={(e) => setBarcode(e.target.value)} inputMode="numeric" className="min-w-0 font-mono" placeholder="Código de barras" data-testid="di-barcode" />
                  <Button type="button" variant="secondary" onClick={genCode} disabled={!!barcode.trim()} className="shrink-0 px-2.5 text-emerald-700" aria-label="Gerar código"><Wand2 size={16} /></Button>
                </div>
                <p className="text-xs text-slate-500">Para bipar no caixa ou imprimir etiqueta. Bebidas já vêm com o código do fabricante.</p>
              </Section>
              <div className="flex justify-end"><Button type="button" variant="secondary" onClick={() => goTab('custo')} disabled={!named} data-testid="di-next-custo">Continuar →</Button></div>
            </div>
          )}

          {tab === 'custo' && kind === 'preparado' && (
            <div className="flex flex-col gap-5">
              <Section icon={Leaf} title="Ficha técnica">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="w-40"><Field label="Rende (porções)"><Input inputMode="decimal" value={yieldN} onChange={(e) => setYieldN(e.target.value)} data-testid="rc-yield" /></Field></div>
                  <p className="pb-2 text-xs text-slate-500">Ex.: uma panela de molho que rende 10 porções. Para um lanche, deixe 1.</p>
                </div>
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
                {ings.length === 0 && <Alert kind="info">Você ainda não tem insumos. Escolha <b>+ Cadastrar insumo novo</b> na lista ou cadastre em <Link to="/estoque/insumos" className="underline">Estoque › Insumos</Link>.</Alert>}
                <Button type="button" variant="secondary" className="self-start px-3 py-1.5 text-sm" onClick={() => setLines((ls) => [...ls, { key: rid(), ingredient_id: '', qty: '', unit: '' }])} data-testid="rc-add"><Plus size={15} /> Adicionar insumo</Button>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <Stat label={y > 1 ? 'Custo da receita' : 'Custo dos insumos'} value={brl(batch)} />
                  <Stat label="Custo por porção" value={brl(cost)} testid="rc-cost" />
                  <Stat label="Insumos" value={String(lines.filter((l) => l.ingredient_id).length)} />
                </div>
              </Section>
              <Nav back={() => goTab('item')} next={() => goTab('preco')} />
            </div>
          )}

          {tab === 'custo' && kind === 'revenda' && (
            <div className="flex flex-col gap-5">
              <Section icon={ShoppingBag} title="Custo e estoque">
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Custo de compra (R$ por unidade)"><Input money inputMode="decimal" value={buyCost} onChange={(e) => setBuyCost(e.target.value)} placeholder="0,00" data-testid="di-buy-cost" /></Field>
                  {product ? (
                    <div><Field label="Em estoque"><div className="flex gap-1"><Input value={`${qtyFmt(Number(product.stock_qty))} un`} disabled /><Button type="button" variant="secondary" onClick={() => setMoving(true)} className="shrink-0 px-2.5" aria-label="Ajustar estoque"><SlidersHorizontal size={16} /></Button></div></Field></div>
                  ) : <Field label="Quantidade que você tem"><Input inputMode="decimal" value={initial} onChange={(e) => setInitial(e.target.value)} placeholder="0" data-testid="di-initial" /></Field>}
                  <Field label="Alerta abaixo de"><Input inputMode="decimal" value={minStock} onChange={(e) => setMinStock(e.target.value)} placeholder="0" data-testid="di-min" /></Field>
                </div>
                <p className="text-xs text-slate-500">Na reposição, use <Link to="/estoque/compras" className="underline">Compras</Link> para dar entrada e atualizar o custo.</p>
              </Section>
              <Nav back={() => goTab('item')} next={() => goTab('preco')} />
            </div>
          )}

          {tab === 'preco' && (
            <div className="flex flex-col gap-5">
              <Section icon={BadgeDollarSign} title="Preço por canal">
                {cost <= 0 && <Alert kind="info">{kind === 'preparado' ? 'Monte a ficha técnica' : 'Informe o custo de compra'} para o sistema sugerir os preços.</Alert>}
                <div className="flex flex-wrap items-end gap-3">
                  <div className="w-40"><Field label="Lucro desejado (%)"><Input inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} data-testid="rc-margin" /></Field></div>
                  <p className="flex-1 pb-2 text-xs text-slate-500">O preço sugerido cobre o custo ({brl(cost)}), {settings.tax ? `os impostos (${pct(settings.tax)}), ` : ''}a comissão de cada app e ainda deixa o lucro desejado.</p>
                </div>
                <div className="overflow-x-auto rounded-xl ring-1 ring-slate-200">
                  <table className="w-full text-sm" data-testid="rc-prices">
                    <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="px-3 py-2 font-medium">Canal</th><th className="px-3 py-2 text-right font-medium">Sugerido</th><th className="px-3 py-2 font-medium">Seu preço</th><th className="px-3 py-2 text-right font-medium">Lucro real</th></tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      <tr>
                        <td className="px-3 py-1.5 font-medium">{counter.map((c) => c.name).join(', ') || 'Balcão'}<span className="block text-[11px] font-normal text-slate-500">sem comissão · preço do cardápio</span></td>
                        <td className="px-3 py-1.5 text-right"><button type="button" className="font-semibold text-violet-700 hover:underline" onClick={() => setPrice(money(sugBase))} data-testid="rc-use-base">{brl(sugBase)}</button></td>
                        <td className="px-3 py-1.5"><Input money inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={money(sugBase)} className="h-8 w-24 py-1 text-right" data-testid="rc-price" /></td>
                        <td className="px-3 py-1.5 text-right"><ProfitCell v={profitAt(num(price), 0)} p={num(price)} /></td>
                      </tr>
                      {apps.map((c) => {
                        const sg = priceFor(cost, c.fee, settings.tax, num(margin)), mine = num(chPrices[c.id] ?? '') || num(price)
                        return (
                          <tr key={c.id}>
                            <td className="px-3 py-1.5 font-medium">{c.name}<span className="block text-[11px] font-normal text-slate-500">comissão {pct(c.fee)}</span></td>
                            <td className="px-3 py-1.5 text-right"><button type="button" className="font-semibold text-violet-700 hover:underline" onClick={() => setChPrices((m) => ({ ...m, [c.id]: money(sg) }))} data-testid={`rc-use-${c.id}`}>{brl(sg)}</button></td>
                            <td className="px-3 py-1.5"><Input money inputMode="decimal" value={chPrices[c.id] ?? ''} onChange={(e) => setChPrices((m) => ({ ...m, [c.id]: e.target.value }))} placeholder={price || '0,00'} className="h-8 w-24 py-1 text-right" data-testid={`rc-ch-${c.id}`} /></td>
                            <td className="px-3 py-1.5 text-right"><ProfitCell v={profitAt(mine, c.fee)} p={mine} /></td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                {cost > 0 && <Button type="button" onClick={() => { setPrice(money(sugBase)); setChPrices(Object.fromEntries(apps.map((c) => [c.id, money(priceFor(cost, c.fee, settings.tax, num(margin)))]))) }} className="self-start bg-violet-600 hover:bg-violet-700" data-testid="rc-use-all"><Wand2 size={16} /> Usar os preços sugeridos em todos os canais</Button>}
                {apps.length > 0 && <p className="text-xs text-slate-500">Preço do app vazio = usa o preço do balcão. Ajuste as comissões em <Link to="/delivery" className="underline">Delivery › Canais e taxas</Link>.</p>}
                {cmv !== null && <p className={`rounded-lg px-3 py-2 text-xs ${cmv <= 35 ? 'bg-emerald-50 text-emerald-800' : cmv <= 45 ? 'bg-amber-50 text-amber-900' : 'bg-red-50 text-red-800'}`} data-testid="di-cmv">CMV de {pct(cmv)} no balcão: {cmv <= 35 ? 'saudável para delivery.' : cmv <= 45 ? 'no limite; confira as porções ou o preço.' : 'alto; o preço está baixo para o custo dos insumos.'}</p>}
              </Section>
              <div className="flex justify-start"><Button type="button" variant="secondary" onClick={() => goTab('custo')}>← {kind === 'preparado' ? 'Ficha técnica' : 'Custo e estoque'}</Button></div>
            </div>
          )}
        </div>
      </fieldset>

      <div className="fixed inset-x-0 bottom-[calc(57px+env(safe-area-inset-bottom))] z-30 border-t border-slate-200 bg-white/95 backdrop-blur lg:bottom-0 lg:left-64">
        <div className="mx-auto flex max-w-6xl items-center justify-end gap-2 py-3 pl-4 pr-20 sm:pr-24">
          <Button variant="secondary" onClick={() => navigate('/estoque/produtos')} aria-label="Fechar"><X size={16} /> <span className="hidden sm:inline">Fechar</span></Button>
          {product && <Button variant="secondary" onClick={() => navigate(`/estoque/produtos/novo?duplicar=${product.id}`)} data-testid="di-duplicate"><Copy size={16} /> <span className="hidden sm:inline">Duplicar</span></Button>}
          {!readOnly && <Button onClick={save} loading={busy} className="bg-emerald-600 hover:bg-emerald-700" data-testid="rc-save"><Save size={16} /> Salvar item</Button>}
        </div>
      </div>
      {newIng && <IngredientModal ing={null} onClose={async (c, created) => { const k = newIng; setNewIng(null); if (c && created) { await reloadIngs(); upd(k, { ingredient_id: created.id, unit: subUnits(created.unit)[0][0] }) } }} />}
      {moving && product && <MoveModal product={product} kind="adjust" onClose={(c) => { setMoving(false); if (c) reload() }} />}
    </div>
  )
}

function Section({ icon: Icon, title, children }: { icon: typeof Package; title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200">
      <h2 className="flex items-center gap-2 font-semibold text-slate-900"><Icon size={18} className="text-brand-600" /> {title}</h2>
      {children}
    </section>
  )
}
function Nav({ back, next }: { back: () => void; next: () => void }) {
  return <div className="flex justify-between"><Button type="button" variant="secondary" onClick={back}>← Item</Button><Button type="button" variant="secondary" onClick={next} data-testid="di-next-preco">Continuar →</Button></div>
}
function Choice({ active, onClick, icon: Icon, title, sub, testid }: { active: boolean; onClick: () => void; icon: typeof Package; title: string; sub: string; testid?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} data-testid={testid}
      className={`flex items-center gap-3 rounded-xl p-3 text-left ring-2 transition ${active ? 'bg-amber-50 ring-amber-500' : 'bg-white ring-slate-200 hover:ring-slate-300'}`}>
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${active ? 'bg-amber-500 text-white' : 'bg-slate-100 text-slate-500'}`}><Icon size={20} /></span>
      <span className="min-w-0"><span className="block text-sm font-semibold text-slate-900">{title}</span><span className="block text-xs text-slate-500">{sub}</span></span>
    </button>
  )
}
function Sum({ label, value, sub, tone, onClick, testid }: { label: string; value: string; sub?: string; tone: string; onClick: () => void; testid?: string }) {
  return (
    <button type="button" onClick={onClick} className="rounded-xl bg-white p-2.5 text-left ring-1 ring-slate-200 hover:ring-slate-300" data-testid={testid}>
      <span className={`mb-1 block h-1.5 w-8 rounded-full bg-gradient-to-r ${tone}`} />
      <span className="block text-[11px] text-slate-500">{label}</span>
      <span className="block font-bold text-slate-900">{value}</span>
      {sub && <span className="block text-[10px] text-slate-400">{sub}</span>}
    </button>
  )
}
function Stat({ label, value, testid }: { label: string; value: string; testid?: string }) {
  return <div className="rounded-xl bg-slate-50 p-2.5 ring-1 ring-slate-200"><p className="text-[11px] text-slate-500">{label}</p><p className="text-lg font-bold text-slate-900" data-testid={testid}>{value}</p></div>
}
function Toggle({ checked, onChange, label, help, testid }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; help?: string; testid?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 py-1.5">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 h-4 w-4 accent-brand-600" data-testid={testid} />
      <span className="min-w-0"><span className="flex items-center gap-1 text-sm font-medium text-slate-800">{label}</span>{help && <span className="block text-xs text-slate-500">{help}</span>}</span>
    </label>
  )
}
function ProfitCell({ v, p }: { v: number; p: number }) {
  if (!p) return <span className="text-slate-400">—</span>
  return <span className={`font-semibold ${v >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>{brl(v)} <span className="text-[11px] font-normal">({pct((v / p) * 100)})</span></span>
}
