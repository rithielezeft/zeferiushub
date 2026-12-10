import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowLeft, Barcode, Check, ChevronDown, ChevronRight, Eraser, Layers, LayoutTemplate, PackageOpen, Printer, Ruler, Search, Tag, Wand2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { brl } from '../lib/format'
import { barcodeModules } from '../lib/barcode'
import {
  CUSTOM_STORE, DEFAULT_FOOTER, DEFAULT_SIZES, LABEL_LAYOUTS, LABEL_OPTIONS_DEFAULT, LABEL_TEMPLATES, LAST_STORE, labelsDocument, layoutFor, perPage, rollWidth, type LabelLayout,
  type LabelItem, type LabelOptions, type LabelTemplate,
} from '../lib/labels'
import { productCode, useProducts, type Product } from './Stock'
import { Alert, Button, Card, Field, Input, Modal, PageHeader, Select, Spinner } from '../components/ui'

const CUSTOM_DEFAULT: LabelTemplate = { id: 'custom', group: 'Personalizado', name: 'Personalizado', kind: 'roll', cols: 1, rows: 1, w: 50, h: 30, gapX: 2, gapY: 0, top: 0, left: 1, pageW: 210, pageH: 297 }
const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? { ...d, ...JSON.parse(v) } : d } catch { return d } }
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* sem armazenamento */ } }

/** Estoque → Etiquetas: escolha o modelo (rolo térmico, Pimaco, folha comum ou medida própria), os produtos e imprima. */
// informações internas (importação, códigos antigos) não vão para a etiqueta
const INTERNAL_ATTRS = /^(c[óo]digo (no arquivo|antigo|gerado antes)|id no sistema anterior|unidade tribut[áa]vel)/i

export default function Labels() {
  const { current } = useAuth()
  const { list, reload } = useProducts()
  const loc = useLocation()
  const last = load(LAST_STORE, { template: 'r-50x25-2', options: LABEL_OPTIONS_DEFAULT })
  const [tplId, setTplId] = useState<string>(last.template)
  const [custom, setCustom] = useState<LabelTemplate>(() => load(CUSTOM_STORE, CUSTOM_DEFAULT))
  const [opt, setOpt] = useState<LabelOptions>({ ...LABEL_OPTIONS_DEFAULT, ...last.options })
  const [qty, setQty] = useState<Record<string, string>>({})
  const [skip, setSkip] = useState('')
  const [q, setQ] = useState('')
  const [onlyChosen, setOnlyChosen] = useState(false)
  const [view, setView] = useState<'all' | 'nolabel' | 'nocode' | 'boxes' | 'stock'>('all')
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [bulkQty, setBulkQty] = useState('')
  const [logo, setLogo] = useState<string | null>(null)
  const [err, setErr] = useState('')

  const tpl: LabelTemplate = tplId === 'custom' ? { ...custom, rows: custom.kind === 'sheet' ? custom.rows : undefined } : LABEL_TEMPLATES.find((t) => t.id === tplId) ?? LABEL_TEMPLATES[0]
  useEffect(() => save(LAST_STORE, { template: tplId, options: opt }), [tplId, opt])
  useEffect(() => save(CUSTOM_STORE, custom), [custom])
  useEffect(() => {
    if (!current) return
    supabase.from('tenants').select('logo').eq('id', current.tenant.id).maybeSingle().then(({ data }) => setLogo((data as { logo?: string } | null)?.logo ?? null))
  }, [current])

  // produtos que vão para a etiqueta: variações aparecem uma a uma; o produto "pai" com variações não
  const parents = useMemo(() => new Set((list ?? []).filter((p) => p.parent_id && p.active).map((p) => p.parent_id as string)), [list])
  const items = useMemo(() => (list ?? []).filter((p) => p.active && !parents.has(p.id)), [list, parents])
  // variações de cada produto e caixas fechadas (o código do produto principal vende a caixa inteira)
  const kidsOf = useMemo(() => { const m = new Map<string, Product[]>(); for (const p of list ?? []) if (p.parent_id && p.active) m.set(p.parent_id, [...(m.get(p.parent_id) ?? []), p]); for (const v of m.values()) v.sort((a, b) => a.number - b.number); return m }, [list])
  const isBox = (p: Product) => (kidsOf.get(p.id) ?? []).some((k) => Number(k.pack_qty) > 0)
  const boxPieces = (p: Product) => (kidsOf.get(p.id) ?? []).reduce((t, k) => t + Number(k.pack_qty || 0), 0)
  const boxPrice = (p: Product) => (kidsOf.get(p.id) ?? []).reduce((t, k) => t + Number(k.pack_qty || 0) * Number(k.price), 0)
  const boxes = useMemo(() => (list ?? []).filter((p) => !p.parent_id && p.active && isBox(p)), [list, kidsOf]) // eslint-disable-line react-hooks/exhaustive-deps
  const pool = useMemo(() => [...items, ...boxes], [items, boxes])
  // ?produto=ID vindo do estoque: já marca 1 etiqueta (ou 1 de cada variação)
  useEffect(() => {
    // ?produto=ID ou vários separados por vírgula (seleção em massa no estoque)
    const raw = new URLSearchParams(loc.search).get('produto')
    if (!raw || !list) return
    const ids = new Set(raw.split(',').filter(Boolean))
    const chosen = items.filter((p) => ids.has(p.id) || (!!p.parent_id && ids.has(p.parent_id)))
    if (chosen.length) { setQty(Object.fromEntries(chosen.map((p) => [p.id, '1']))); setOnlyChosen(true) }
  }, [loc.search, list]) // eslint-disable-line react-hooks/exhaustive-deps

  const t = q.trim().toLowerCase()
  const textOk = (p: Product) => !t || p.name.toLowerCase().includes(t) || (p.barcode ?? '').includes(t) || (p.brand ?? '').toLowerCase().includes(t) || productCode(p.number).toLowerCase() === t
  const viewOk = (p: Product) => view === 'nolabel' ? !p.label_printed_at : view === 'nocode' ? !p.barcode : view === 'stock' ? Number(p.stock_qty) > 0 : true
  const rowOk = (p: Product) => (!onlyChosen || Number(qty[p.id] || 0) > 0) && viewOk(p)
  // linhas da lista: produto simples, ou grupo (produto principal com as variações e, se for caixa, a caixa inteira)
  type Row = { kind: 'single'; p: Product } | { kind: 'group'; parent: Product; kids: Product[]; box: boolean }
  const rows: Row[] = useMemo(() => {
    const out: Row[] = []
    for (const p of list ?? []) {
      if (p.parent_id) continue
      const ks = kidsOf.get(p.id)
      if (ks?.length) {
        const box = isBox(p)
        if (view === 'boxes' && !box) continue
        const parentHit = textOk(p)
        const kids = ks.filter((k) => (parentHit || textOk(k)) && rowOk(k))
        const boxRow = box && (parentHit || kids.length > 0) && rowOk(p)
        if (kids.length || boxRow) out.push({ kind: 'group', parent: p, kids, box: boxRow })
      } else if (p.active && view !== 'boxes' && textOk(p) && rowOk(p)) out.push({ kind: 'single', p })
    }
    return out
  }, [list, kidsOf, q, view, onlyChosen, qty]) // eslint-disable-line react-hooks/exhaustive-deps
  // itens marcáveis visíveis (para "1 de cada", "uma por peça" e "marcar todos")
  const shown = rows.flatMap((r) => (r.kind === 'single' ? [r.p] : [...(r.box ? [r.parent] : []), ...r.kids]))
  const marked = (id: string) => Math.floor(Number(qty[id] || 0)) > 0
  const allMarked = shown.length > 0 && shown.every((p) => marked(p.id))
  // ao marcar: uma etiqueta por unidade em estoque (padrão) ou só 1
  const [perUnit, setPerUnit] = useState(() => { try { return localStorage.getItem('zh.labels.perUnit') !== 'false' } catch { return true } })
  useEffect(() => save('zh.labels.perUnit', perUnit), [perUnit])
  const markQty = (p: Product) => (perUnit ? String(Math.max(1, stockOf(p))) : '1')
  const toggle = (ps: Product[], on: boolean) => setQty((x) => { const n = { ...x }; for (const p of ps) { if (on) { if (!marked(p.id)) n[p.id] = markQty(p) } else delete n[p.id] } return n })
  const codeOf = (p: Product) => p.barcode || productCode(p.number)
  const toItem = (p: Product): LabelItem => isBox(p) && !p.parent_id ? ({
    name: `${p.name} · caixa fechada`, price: boxPrice(p), code: codeOf(p), brand: p.brand, attrs: `Caixa com ${boxPieces(p).toLocaleString('pt-BR')} peças`, variant: null, base: p.name, ref: p.sku || String(p.number),
  }) : ({
    name: p.name, price: Number(p.price), code: codeOf(p), brand: p.brand, attrs: Object.entries(p.attributes ?? {}).filter(([k, v]) => v && !INTERNAL_ATTRS.test(k)).map(([, v]) => v).slice(0, 2).join(' · '),
    variant: p.variant_label ?? null, base: p.variant_label && p.name.endsWith(` - ${p.variant_label}`) ? p.name.slice(0, -(p.variant_label.length + 3)) : p.name,
    ref: p.sku || String(p.number),
  })
  const chosen = pool.filter((p) => Math.floor(Number(qty[p.id] || 0)) > 0)
  const labelItems = chosen.flatMap((p) => Array.from({ length: Math.floor(Number(qty[p.id])) }, () => toItem(p)))
  const total = labelItems.length
  const per = perPage(tpl)
  const skipN = tpl.kind === 'sheet' ? Math.min(Math.max(0, Math.floor(Number(skip || 0)) - 1), per - 1) : 0
  const pages = Math.max(1, Math.ceil((total + skipN) / per))
  const tooSmall = opt.barcode && chosen.some((p) => tpl.w - 3 < barcodeModules(codeOf(p)) * 0.19)
  const store = { name: current?.tenant.name ?? '', logo }
  const previewItems = labelItems.length ? labelItems.slice(0, per - skipN) : items.slice(0, Math.min(per, 3)).map(toItem)
  const preview = labelsDocument(previewItems, tpl, opt, store, skipN, true)
  const scale = Math.min(1, 520 / (((tpl.kind === 'sheet' ? tpl.pageW! : rollWidth(tpl)) * 96) / 25.4 + 20))
  // altura da prévia: folha fixa; rolo pela altura da etiqueta (tags altas aparecem inteiras)
  const previewH = tpl.kind === 'sheet' ? 560 : Math.round(Math.min(640, Math.max(160, (tpl.h * 3.78 + 30) * scale)))

  // sem código de barras: a etiqueta sairia com o código interno (P00012); melhor gerar um EAN-13 de verdade
  const missing = (chosen.length ? chosen : pool).filter((p) => !p.barcode)
  // importados antes: o código da etiqueta antiga ficou em "Código no arquivo"
  const fileCoded = pool.filter((p) => (p.attributes as Record<string, unknown> | null)?.['Código no arquivo'])
  const [fcBusy, setFcBusy] = useState(false)
  async function useFileCodes() {
    if (!current) return
    setFcBusy(true); setErr('')
    const { data, error } = await supabase.rpc('use_file_codes', { p_tenant: current.tenant.id, p_ids: null })
    setFcBusy(false)
    if (error) return setErr(error.message)
    const r = data as { updated: number; kept: number }
    setGenMsg(`${r.updated} produto(s) passaram a usar o código da etiqueta antiga.${r.kept ? ` ${r.kept} ficaram com o código atual porque o código antigo se repete em mais de um produto.` : ''}`)
    reload()
  }
  const [genBusy, setGenBusy] = useState(false)
  const [genMsg, setGenMsg] = useState('')
  async function genCodes() {
    if (!current || !missing.length) return
    setGenBusy(true); setErr(''); setGenMsg('')
    const { data, error } = await supabase.rpc('generate_barcodes', { p_tenant: current.tenant.id, p_ids: missing.map((p) => p.id) })
    setGenBusy(false)
    if (error) return setErr(error.message)
    setGenMsg(`${(data as { count: number }).count} código(s) gerado(s), sem repetir nenhum.`)
    reload()
  }

  // ---- ações com os marcados: etiquetas pelo estoque e código de barras novo
  const stockOf = (p: Product) => (!p.parent_id && isBox(p)
    ? Math.min(...(kidsOf.get(p.id) ?? []).filter((k) => Number(k.pack_qty) > 0).map((k) => Math.floor(Number(k.stock_qty) / Number(k.pack_qty)))) // caixas fechadas completas
    : Math.floor(Number(p.stock_qty)))
  const [askCodes, setAskCodes] = useState(false)
  const [bulkMsg, setBulkMsg] = useState('')
  function byStock() {
    const zero = chosen.filter((p) => stockOf(p) <= 0)
    setQty((x) => { const n = { ...x }; for (const p of chosen) { const s = stockOf(p); if (s > 0) n[p.id] = String(s); else delete n[p.id] } return n })
    setBulkMsg(zero.length ? `${zero.length} item(ns) sem estoque ficaram fora da fila.` : 'Quantidade de cada etiqueta igual ao estoque.')
  }
  async function newCodes(replace: boolean) {
    if (!current) return
    setAskCodes(false); setGenBusy(true); setErr(''); setBulkMsg('')
    const { data, error } = await supabase.rpc('replace_barcodes', { p_tenant: current.tenant.id, p_ids: chosen.map((p) => p.id), p_replace: replace })
    setGenBusy(false)
    if (error) return setErr(error.message.replace(/^.*?ERROR:\s*/, ''))
    setBulkMsg(`${(data as { count: number }).count} código(s) de barras novo(s), sem repetir nenhum.`)
    reload()
  }
  const withCode = chosen.filter((p) => !!p.barcode)

  function print() {
    setErr('')
    if (!total) return setErr('Escolha a quantidade de etiquetas de pelo menos um produto.')
    if (total > 3000) return setErr('No máximo 3.000 etiquetas por vez.')
    const html = labelsDocument(labelItems, tpl, opt, store, skipN, false)
    const frame = document.createElement('iframe')
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:900px;height:900px;border:0;visibility:hidden'
    frame.setAttribute('data-labels-frame', '1')
    document.body.appendChild(frame)
    const doc = frame.contentDocument
    if (!doc || !frame.contentWindow) { frame.remove(); return setErr('O navegador bloqueou a impressão.') }
    doc.open(); doc.write(html); doc.close()
    setTimeout(() => { try { frame.contentWindow?.focus(); frame.contentWindow?.print() } catch { setErr('Não foi possível abrir a impressão.') } setTimeout(() => frame.remove(), 60000) }, 400)
    // marca como "com etiqueta" (filtro Sem etiqueta)
    if (current) supabase.rpc('mark_labels_printed', { p_tenant: current.tenant.id, p_ids: chosen.map((p) => p.id) }).then(() => reload())
  }

  const setC = (k: keyof LabelTemplate, v: string) => setCustom((c) => ({ ...c, [k]: k === 'kind' ? v : Math.max(0, Number(v.replace(',', '.')) || 0) }))
  const check = (k: keyof LabelOptions, label: string) => (
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!opt[k]} onChange={(e) => setOpt({ ...opt, [k]: e.target.checked })} data-testid={`lo-${k}`} /> {label}</label>
  )

  return (
    <>
      <PageHeader title="Etiquetas" subtitle="Código de barras e preço: rolo térmico, tags de roupa, Pimaco, gôndola e medida própria"
        action={<Link to="/estoque/produtos" className="inline-flex items-center gap-1.5 text-sm text-brand-600 hover:underline"><ArrowLeft size={16} /> Estoque</Link>} />
      {!list ? <Spinner /> : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]" data-testid="labels-page">
          <div className="flex flex-col gap-4">
            <Card className="flex flex-col gap-3 p-4">
              <p className="flex items-center gap-2 font-semibold"><Layers size={17} /> Modelo da etiqueta</p>
              <ModelPicker value={tplId} onChange={setTplId} />
              <p className="text-xs text-slate-500" data-testid="label-summary">
                {tpl.kind === 'sheet' ? `${per} etiquetas por folha (${tpl.cols} × ${tpl.rows}) · ${tpl.w} × ${tpl.h} mm` : `${tpl.cols} ${tpl.cols === 1 ? 'coluna' : 'colunas'} · etiqueta ${tpl.w} × ${tpl.h} mm · rolo de ${Math.round(rollWidth(tpl))} mm`}
              </p>
              {tplId === 'custom' && (
                <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-4" data-testid="label-custom">
                  <Field label="Onde imprime"><Select value={custom.kind} onChange={(e) => setC('kind', e.target.value)}><option value="roll">Rolo térmico</option><option value="sheet">Folha A4</option></Select></Field>
                  <Field label="Largura (mm)"><Input inputMode="decimal" value={String(custom.w)} onChange={(e) => setC('w', e.target.value)} data-testid="lc-w" /></Field>
                  <Field label="Altura (mm)"><Input inputMode="decimal" value={String(custom.h)} onChange={(e) => setC('h', e.target.value)} data-testid="lc-h" /></Field>
                  <Field label="Colunas"><Input inputMode="numeric" value={String(custom.cols)} onChange={(e) => setC('cols', e.target.value)} /></Field>
                  {custom.kind === 'sheet' && <Field label="Linhas"><Input inputMode="numeric" value={String(custom.rows ?? 1)} onChange={(e) => setC('rows', e.target.value)} /></Field>}
                  <Field label="Espaço entre colunas"><Input inputMode="decimal" value={String(custom.gapX)} onChange={(e) => setC('gapX', e.target.value)} /></Field>
                  {custom.kind === 'sheet' && <Field label="Espaço entre linhas"><Input inputMode="decimal" value={String(custom.gapY)} onChange={(e) => setC('gapY', e.target.value)} /></Field>}
                  {custom.kind === 'sheet' && <Field label="Margem de cima"><Input inputMode="decimal" value={String(custom.top)} onChange={(e) => setC('top', e.target.value)} /></Field>}
                  <Field label="Margem lateral"><Input inputMode="decimal" value={String(custom.left)} onChange={(e) => setC('left', e.target.value)} /></Field>
                  <label className="col-span-2 flex items-center gap-2 self-end text-sm sm:col-span-4"><input type="checkbox" checked={!!custom.tag} onChange={(e) => setCustom((c) => ({ ...c, tag: e.target.checked }))} /> Tag de roupa (vertical, com picote em cima)</label>
                  <p className="col-span-2 flex items-center gap-1 text-xs text-slate-500 sm:col-span-4"><Ruler size={12} /> Meça com uma régua a etiqueta e o espaço entre elas. A medida fica salva neste aparelho.</p>
                </div>
              )}
              {tpl.kind === 'sheet' && (
                <Field label="Começar na etiqueta nº (para aproveitar folha já usada)">
                  <Input inputMode="numeric" placeholder="1" value={skip} onChange={(e) => setSkip(e.target.value.replace(/\D/g, ''))} className="sm:w-32" data-testid="label-skip" />
                </Field>
              )}
            </Card>

            <Card className="flex flex-col gap-3 p-4" data-testid="label-layouts">
              <p className="flex items-center gap-2 font-semibold"><LayoutTemplate size={17} /> Layout da etiqueta</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {LABEL_LAYOUTS.map((l) => {
                  const on = (opt.layout ?? 'auto') === l.id
                  const eff = l.id === 'auto' ? layoutFor(tpl, { ...opt, layout: 'auto' }) : l.id
                  return (
                    <button key={l.id} type="button" onClick={() => setOpt({ ...opt, layout: l.id })} aria-pressed={on} title={l.desc} data-testid={`label-layout-${l.id}`}
                      className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm ring-1 transition ${on ? 'bg-brand-50 font-semibold text-brand-700 ring-brand-400' : 'ring-slate-200 hover:bg-slate-50'}`}>
                      <LayoutIcon id={eff} active={on} />
                      <span className="min-w-0 leading-tight">{l.name}{l.id === 'auto' && <span className="block text-[11px] font-normal text-slate-500">{LABEL_LAYOUTS.find((x) => x.id === eff)?.id === 'auto' ? 'pelo tamanho' : LABEL_LAYOUTS.find((x) => x.id === eff)?.name}</span>}</span>
                    </button>
                  )
                })}
              </div>
              <p className="text-xs text-slate-500">{LABEL_LAYOUTS.find((l) => l.id === (opt.layout ?? 'auto'))?.desc}</p>
              {(layoutFor(tpl, opt) === 'adesivo' || layoutFor(tpl, opt) === 'tagGrade') && (
                <div className="grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-2" data-testid="label-tag-opts">
                  <Field label="Depois do preço"><Input value={opt.suffix ?? 'UN'} onChange={(e) => setOpt({ ...opt, suffix: e.target.value })} placeholder="UN (deixe vazio para não mostrar)" data-testid="label-suffix" /></Field>
                  {layoutFor(tpl, opt) === 'tagGrade' && <>
                    <Field label="Aviso no pé da tag"><Input value={opt.footer ?? DEFAULT_FOOTER} onChange={(e) => setOpt({ ...opt, footer: e.target.value })} data-testid="label-footer" /></Field>
                    <Field label="Grade de tamanhos (uma linha da tag por linha)">
                      <textarea rows={3} value={opt.sizes ?? DEFAULT_SIZES} onChange={(e) => setOpt({ ...opt, sizes: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm" data-testid="label-sizes" />
                    </Field>
                    <div className="flex flex-col justify-end gap-2 text-sm">
                      <label className="flex items-center gap-2"><input type="checkbox" checked={opt.dateLine !== false} onChange={(e) => setOpt({ ...opt, dateLine: e.target.checked })} /> Linha para a data (____/____/____)</label>
                      <p className="text-xs text-slate-500">O tamanho da variação (ex.: 8, M) sai marcado em preto na grade. O logo vem de Empresa → Dados da empresa.</p>
                    </div>
                  </>}
                </div>
              )}
              {layoutFor(tpl, opt) === 'balanca' && (
                <Field label="Unidade do preço"><Input value={opt.unit ?? 'kg'} onChange={(e) => setOpt({ ...opt, unit: e.target.value })} placeholder="kg, un., 100 g" className="sm:w-40" data-testid="label-unit" /></Field>
              )}
              <div className="flex flex-wrap items-end gap-3 rounded-lg bg-slate-50 p-3">
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!opt.rotate} onChange={(e) => setOpt({ ...opt, rotate: e.target.checked })} data-testid="label-rotate" /> Girar 90° <span className="text-xs text-slate-500">(impressora que puxa a etiqueta de lado)</span></label>
                <div className="flex items-end gap-2">
                  <Field label="Mover → (mm)"><Input inputMode="decimal" className="w-20" value={String(opt.dx ?? 0)} onChange={(e) => setOpt({ ...opt, dx: Number(e.target.value.replace(',', '.')) || 0 })} data-testid="label-dx" /></Field>
                  <Field label="Mover ↓ (mm)"><Input inputMode="decimal" className="w-20" value={String(opt.dy ?? 0)} onChange={(e) => setOpt({ ...opt, dy: Number(e.target.value.replace(',', '.')) || 0 })} data-testid="label-dy" /></Field>
                </div>
                <p className="basis-full text-xs text-slate-500">Saiu torto ou cortado? Ajuste em milímetros (use número negativo para o outro lado) e imprima um teste com o contorno ligado.</p>
              </div>
            </Card>

            <Card className="flex flex-col gap-2 p-4">
              <p className="flex items-center gap-2 font-semibold"><Tag size={17} /> O que aparece</p>
              <div className="grid grid-cols-2 gap-1.5">
                {check('name', 'Nome do produto')}{check('price', 'Preço')}{check('barcode', 'Código de barras')}{check('code', 'Número do código')}
                {check('brand', 'Marca')}{check('attrs', 'Tamanho/cor (detalhes)')}{check('store', 'Nome da loja')}{check('outline', 'Contorno (para testar alinhamento)')}
              </div>
              {tooSmall && <Alert kind="info">Em alguns produtos o código de barras não cabe legível nesta largura: nelas aparece só o número. Use uma etiqueta maior ou cadastre o EAN (fica mais curto).</Alert>}
            </Card>

            {tpl.kind === 'roll' && tpl.cols > 1 && total > 0 && total % tpl.cols !== 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2.5 text-sm" data-testid="labels-gap">
                <span className="min-w-0 flex-1 text-sky-900">A última linha do rolo vai sair com <b>{tpl.cols - (total % tpl.cols)}</b> {tpl.cols - (total % tpl.cols) === 1 ? 'etiqueta em branco' : 'etiquetas em branco'} ({total} etiquetas em {tpl.cols} colunas).</span>
                <Button variant="secondary" onClick={() => { const last = chosen[chosen.length - 1]; if (last) setQty((x) => ({ ...x, [last.id]: String(Math.floor(Number(x[last.id] || 0)) + tpl.cols - (total % tpl.cols)) })) }} data-testid="labels-fill-row">Completar com cópias</Button>
              </div>
            )}
            {fileCoded.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2.5 text-sm" data-testid="labels-filecodes">
                <Barcode size={17} className="text-violet-700" />
                <span className="min-w-0 flex-1 text-violet-950"><b>{fileCoded.length}</b> produto(s) importados têm o código da etiqueta antiga guardado (ex.: {String((fileCoded[0].attributes as Record<string, unknown>)['Código no arquivo'])}). Use esses códigos para bipar as etiquetas que já estão nos produtos.</span>
                <Button variant="secondary" onClick={useFileCodes} loading={fcBusy} data-testid="labels-use-filecodes">Usar códigos antigos</Button>
              </div>
            )}
            {(missing.length > 0 || genMsg) && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm" data-testid="labels-nocode">
                <Barcode size={17} className="text-amber-700" />
                <span className="min-w-0 flex-1 text-amber-900">{missing.length ? <><b>{missing.length}</b> {chosen.length ? 'dos escolhidos' : missing.length === 1 ? 'produto' : 'produtos'} sem código de barras. Gere automático (EAN-13 interno, começa com 20) para a etiqueta e o leitor funcionarem.</> : genMsg}</span>
                {missing.length > 0 && <Button variant="secondary" onClick={genCodes} loading={genBusy} data-testid="labels-gen-codes"><Wand2 size={16} /> Gerar códigos</Button>}
              </div>
            )}
            <Card className="flex flex-col gap-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">Produtos <span className="ml-1 text-xs font-normal text-slate-500" data-testid="label-count">{chosen.length} {chosen.length === 1 ? 'item diferente' : 'itens diferentes'} · {total.toLocaleString('pt-BR')} de 3.000</span></p>
                <div className="flex flex-wrap gap-1.5">
                  <button onClick={() => setQty((x) => ({ ...x, ...Object.fromEntries(shown.map((p) => [p.id, '1'])) }))} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium hover:bg-slate-200" data-testid="label-one-each">1 de cada (lista abaixo)</button>
                  <button onClick={() => setQty((x) => ({ ...x, ...Object.fromEntries(shown.filter((p) => Number(p.stock_qty) > 0).map((p) => [p.id, String(Math.floor(Number(p.stock_qty)))])) }))} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium hover:bg-slate-200" data-testid="label-per-stock">Uma por peça em estoque</button>
                  <button onClick={() => { setQty({}); setOnlyChosen(false) }} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium hover:bg-slate-200"><Eraser size={12} /> Limpar</button>
                </div>
              </div>
              <div className="flex gap-2">
                <label className="flex flex-1 items-center gap-2 rounded-lg border border-slate-300 px-3"><Search size={16} className="text-slate-400" />
                  <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar produto, marca ou código" className="min-h-[44px] flex-1 bg-transparent text-sm outline-none" style={{ background: 'transparent' }} data-testid="label-search" /></label>
                <label className="flex shrink-0 items-center gap-1.5 text-sm"><input type="checkbox" checked={onlyChosen} onChange={(e) => setOnlyChosen(e.target.checked)} /> Só escolhidos</label>
              </div>
              <div className="flex flex-wrap gap-1.5" data-testid="label-views">
                {([['all', 'Todos'], ['nolabel', `Sem etiqueta (${pool.filter((p) => !p.label_printed_at).length})`], ['nocode', `Sem código de barras (${pool.filter((p) => !p.barcode).length})`], ['boxes', `Caixas fechadas (${boxes.length})`], ['stock', 'Com estoque']] as const).map(([k, l]) => (
                  <button key={k} type="button" onClick={() => setView(k)} className={`rounded-full px-2.5 py-1 text-xs font-semibold ${view === k ? 'bg-brand-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`} data-testid={`label-view-${k}`}>{l}</button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm ring-1 ring-slate-200">
                <label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={allMarked} onChange={() => toggle(shown, !allMarked)} className="h-4 w-4 accent-brand-600" data-testid="label-check-all" /> Marcar todos da lista ({shown.length})</label>
                <label className="flex items-center gap-1.5 text-xs text-slate-600" title="Desligado: cada produto marcado começa com 1 etiqueta"><input type="checkbox" checked={perUnit} onChange={(e) => setPerUnit(e.target.checked)} className="accent-brand-600" data-testid="label-per-unit" /> Ao marcar, uma etiqueta por unidade em estoque</label>
                <span className="ml-auto flex items-center gap-1.5">
                  <span className="text-xs text-slate-500">Etiquetas para cada marcado:</span>
                  <Input className="h-8 w-16 py-1 text-right" inputMode="numeric" placeholder="1" value={bulkQty} onChange={(e) => setBulkQty(e.target.value.replace(/\D/g, ''))} data-testid="label-bulk-qty" />
                  <Button variant="secondary" className="px-2.5 py-1 text-xs" disabled={!chosen.length || !Number(bulkQty)} onClick={() => setQty((x) => ({ ...x, ...Object.fromEntries(chosen.map((p) => [p.id, bulkQty])) }))} data-testid="label-bulk-apply">Aplicar</Button>
                </span>
              </div>
              {chosen.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm text-white shadow" data-testid="label-actions">
                  <span className="mr-auto font-semibold">{chosen.length} marcado(s) · {total} etiqueta(s) na fila</span>
                  <button type="button" onClick={byStock} className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-2.5 py-1.5 text-xs font-semibold hover:bg-white/25" data-testid="label-bulk-stock"><Layers size={14} /> Etiquetas pelo estoque</button>
                  <button type="button" onClick={() => (withCode.length ? setAskCodes(true) : newCodes(false))} disabled={genBusy} className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-2.5 py-1.5 text-xs font-semibold hover:bg-white/25" data-testid="label-bulk-codes"><Wand2 size={14} /> Gerar código de barras</button>
                  <button type="button" onClick={print} disabled={!total} className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-xs font-bold text-brand-700 hover:bg-brand-50 disabled:opacity-50" data-testid="label-bulk-print"><Printer size={14} /> Imprimir {total}</button>
                </div>
              )}
              {bulkMsg && <p className="text-xs font-medium text-emerald-700" data-testid="label-bulk-msg">{bulkMsg}</p>}
              <ul className="max-h-[55vh] divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200" data-testid="label-products">
                {rows.slice(0, 300).map((r) => r.kind === 'single' ? (
                  <ProductRow key={r.p.id} p={r.p} code={codeOf(r.p)} mark={markQty(r.p)} qty={qty[r.p.id] ?? ''} onQty={(v) => setQty((x) => ({ ...x, [r.p.id]: v }))} />
                ) : (() => {
                  const isOpen = open[r.parent.id] ?? (!!t || view !== 'all' || onlyChosen)
                  const sel = [...r.kids, ...(r.box ? [r.parent] : [])]
                  const all = sel.length > 0 && sel.every((p) => marked(p.id))
                  return (
                    <li key={r.parent.id} data-testid="label-group">
                      <div className="flex items-center gap-2 bg-slate-50/70 px-3 py-2">
                        <input type="checkbox" checked={all} onChange={() => toggle(r.kids, !r.kids.every((k) => marked(k.id)))} className="h-4 w-4 accent-brand-600" aria-label={`Marcar as variações de ${r.parent.name}`} data-testid="label-group-check" />
                        <button type="button" onClick={() => setOpen((o) => ({ ...o, [r.parent.id]: !isOpen }))} className="flex min-w-0 flex-1 items-center gap-2 text-left" data-testid="label-group-toggle">
                          {isOpen ? <ChevronDown size={16} className="shrink-0 text-slate-400" /> : <ChevronRight size={16} className="shrink-0 text-slate-400" />}
                          <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{r.parent.name}</span>
                            <span className="block text-xs text-slate-500">{r.kids.length} variações{isBox(r.parent) ? <> · <b className="text-amber-700">caixa fechada com {boxPieces(r.parent).toLocaleString('pt-BR')} peças</b></> : null}</span></span>
                        </button>
                        <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-xs text-slate-600 ring-1 ring-slate-200">{sel.filter((p) => marked(p.id)).length}/{sel.length}</span>
                      </div>
                      {isOpen && (
                        <ul className="ml-5 border-l-2 border-brand-100">
                          {r.box && <ProductRow p={r.parent} code={codeOf(r.parent)} mark={markQty(r.parent)} qty={qty[r.parent.id] ?? ''} onQty={(v) => setQty((x) => ({ ...x, [r.parent.id]: v }))}
                            title={<><PackageOpen size={14} className="text-amber-600" /> Caixa fechada inteira</>} sub={`${codeOf(r.parent)} · ${brl(boxPrice(r.parent))} · bipar vende a caixa toda`} testid="label-box-row" />}
                          {r.kids.map((k) => <ProductRow key={k.id} p={k} code={codeOf(k)} mark={markQty(k)} qty={qty[k.id] ?? ''} onQty={(v) => setQty((x) => ({ ...x, [k.id]: v }))}
                            title={<>{k.variant_label}{k.variant_size ? <span className="font-normal text-slate-500"> {k.variant_size}</span> : null}{Number(k.pack_qty) > 0 ? <span className="text-xs font-normal text-slate-500"> · {Number(k.pack_qty)} na caixa</span> : null}</>} />)}
                        </ul>
                      )}
                    </li>
                  )
                })())}
                {rows.length === 0 && <li className="p-4 text-center text-sm text-slate-500">{view === 'nolabel' ? 'Todos os produtos já têm etiqueta impressa.' : view === 'boxes' ? 'Nenhuma caixa fechada com variações.' : 'Nenhum produto.'}</li>}
              </ul>
            </Card>
          </div>

          <div className="flex flex-col gap-3 lg:sticky lg:top-4 lg:self-start">
            <Card className="p-4">
              <div className="mb-2 flex items-center justify-between">
                <p className="font-semibold">Pré-visualização</p>
                <p className="text-sm text-slate-600" data-testid="labels-total"><b>{total}</b> {total === 1 ? 'etiqueta' : 'etiquetas'} · {pages} {tpl.kind === 'sheet' ? (pages === 1 ? 'folha' : 'folhas') : (pages === 1 ? 'linha do rolo' : 'linhas do rolo')}</p>
              </div>
              <div className="overflow-hidden rounded-lg bg-slate-100" style={{ height: previewH }}>
                <iframe title="Pré-visualização das etiquetas" srcDoc={preview} className="origin-top-left border-0"
                  style={{ width: `${100 / scale}%`, height: `${previewH / scale}px`, transform: `scale(${scale})` }} data-testid="labels-preview" />
              </div>
              <p className="mt-2 text-xs text-slate-500">{labelItems.length ? 'Mostrando a primeira folha/linha.' : 'Exemplo com seus produtos. Escolha as quantidades ao lado.'} Na impressão, deixe <b>Margens: Nenhuma</b> e <b>Escala: 100%</b>.</p>
            </Card>
            {err && <Alert>{err}</Alert>}
            <Button onClick={print} disabled={!total} data-testid="labels-print"><Printer size={16} /> Imprimir {total ? `${total} ${total === 1 ? 'etiqueta' : 'etiquetas'}` : 'etiquetas'}</Button>
          </div>
        </div>
      )}
      {askCodes && (
        <Modal open title="Substituir códigos de barras?" onClose={() => setAskCodes(false)}>
          <div className="flex flex-col gap-3" data-testid="label-codes-ask">
            <p className="text-sm text-slate-600"><b>{withCode.length}</b> dos {chosen.length} produtos marcados já têm código de barras. Se substituir, o código antigo deixa de funcionar no leitor e as etiquetas já coladas precisam ser trocadas.</p>
            {chosen.length > withCode.length && <Button onClick={() => newCodes(false)} data-testid="label-codes-missing">Gerar só para os {chosen.length - withCode.length} sem código</Button>}
            <Button onClick={() => newCodes(true)} className="bg-red-600 hover:bg-red-700" data-testid="label-codes-replace">Substituir todos ({chosen.length})</Button>
            <Button variant="secondary" onClick={() => setAskCodes(false)}>Cancelar</Button>
          </div>
        </Modal>
      )}
    </>
  )
}

/** Desenho pequeno do modelo: a folha/rolo com as etiquetas nas posições reais. */
function Thumb({ t }: { t: LabelTemplate }) {
  const pw = t.kind === 'sheet' ? t.pageW! : rollWidth(t)
  const ph = t.kind === 'sheet' ? t.pageH! : t.h * Math.min(3, Math.max(1, Math.round(60 / t.h)))
  const rows = t.kind === 'sheet' ? t.rows ?? 1 : Math.round(ph / t.h)
  const k = 40 / Math.max(pw, ph)
  const cells = []
  for (let r = 0; r < Math.min(rows, 30); r++) for (let c = 0; c < Math.min(t.cols, 12); c++) {
    cells.push(<rect key={`${r}-${c}`} x={(t.left + c * (t.w + t.gapX)) * k} y={((t.kind === 'sheet' ? t.top : 0) + r * (t.h + t.gapY)) * k} width={Math.max(0.6, t.w * k - 0.3)} height={Math.max(0.6, t.h * k - 0.3)} rx={t.tag ? 0.8 : 0.4} className={t.gondola ? 'fill-amber-200' : t.tag ? 'fill-sky-200' : 'fill-brand-200'} />)
  }
  return (
    <svg viewBox={`0 0 ${pw * k} ${ph * k}`} width={pw * k} height={ph * k} className="shrink-0 rounded-[2px] bg-white ring-1 ring-slate-300" aria-hidden="true">{cells}</svg>
  )
}

const GROUP_CHIPS: [string, string][] = [['', 'Todos'], ['Rolo térmico', 'Rolo térmico'], ['Folha A4 (Pimaco)', 'Pimaco A4'], ['Folha Carta (Pimaco)', 'Pimaco Carta'], ['Papel A4 comum (gôndola e recorte)', 'Gôndola / A4 comum']]

/** Escolha do modelo com busca (nome, código Pimaco, medida ou quantidade por folha). */
function ModelPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [q, setQ] = useState('')
  const [group, setGroup] = useState('')
  const norm = (x: string) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/,/g, '.')
  const words = norm(q).split(/\s+/).filter(Boolean)
  const list = LABEL_TEMPLATES.filter((t) => (!group || t.group === group) && words.every((w) => norm(`${t.name} ${t.group} ${t.w}x${t.h} ${t.tag ? 'tag roupa' : ''} ${t.gondola ? 'gondola preco grande' : ''}`).includes(w)))
  const item = (id: string, name: string, sub: string, thumb: ReactNode) => (
    <li key={id}>
      <button type="button" onClick={() => onChange(id)} data-testid={`label-model-${id}`} aria-pressed={value === id}
        className={`flex w-full items-center gap-3 px-3 py-2 text-left text-sm transition ${value === id ? 'bg-brand-50' : 'hover:bg-slate-50'}`}>
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded bg-slate-100">{thumb}</span>
        <span className="min-w-0 flex-1"><span className={`block ${value === id ? 'font-semibold text-brand-700' : 'font-medium'}`}>{name}</span><span className="block text-xs text-slate-500">{sub}</span></span>
        {value === id && <Check size={16} className="shrink-0 text-brand-600" />}
      </button>
    </li>
  )
  return (
    <div className="flex flex-col gap-2" data-testid="label-models">
      <label className="flex items-center gap-2 rounded-lg border border-slate-300 px-3"><Search size={16} className="text-slate-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar modelo: A4251, 50x25, tag, gôndola…" className="min-h-[42px] flex-1 bg-transparent text-sm outline-none" style={{ background: 'transparent' }} data-testid="label-model-search" />
      </label>
      <div className="flex flex-wrap gap-1.5">
        {GROUP_CHIPS.map(([g, l]) => (
          <button key={l} type="button" onClick={() => setGroup(g)} className={`rounded-full px-2.5 py-1 text-xs font-medium ${group === g ? 'bg-brand-600 text-white' : 'bg-slate-100 hover:bg-slate-200'}`}>{l}</button>
        ))}
      </div>
      <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
        {list.map((t) => item(t.id, t.name, `${t.group} · ${t.kind === 'sheet' ? `${perPage(t)} por folha` : `${t.cols} ${t.cols === 1 ? 'coluna' : 'colunas'}`}`, <Thumb t={t} />))}
        {(!group && (!words.length || words.some((w) => 'medida propria personalizado'.includes(w)))) && item('custom', 'Medida própria…', 'Digite a largura, altura e colunas da sua etiqueta', <Ruler size={18} className="text-slate-500" />)}
        {list.length === 0 && words.length > 0 && <li className="p-3 text-center text-sm text-slate-500">Nenhum modelo com “{q}”. Use “Medida própria” com as medidas da sua etiqueta.</li>}
      </ul>
    </div>
  )
}

function ProductRow({ p, code, qty, onQty, title, sub, testid, mark = '1' }: { p: Product; code: string; mark?: string; qty: string; onQty: (v: string) => void; title?: ReactNode; sub?: string; testid?: string }) {
  const on = Math.floor(Number(qty || 0)) > 0
  return (
    <li className={`flex items-center gap-3 px-3 py-2 ${on ? 'bg-brand-50/50' : ''}`} data-testid={testid ?? 'label-row'}>
      <input type="checkbox" checked={on} onChange={() => onQty(on ? '' : mark)} className="h-4 w-4 shrink-0 accent-brand-600" aria-label={`Marcar ${p.name}`} data-testid="label-check" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 truncate text-sm font-medium">{title ?? p.name}</span>
        <span className="block text-xs text-slate-500">{sub ?? `${code} · ${brl(Number(p.price))} · estoque ${Number(p.stock_qty).toLocaleString('pt-BR')}`}
          {!p.label_printed_at && <span className="ml-1.5 rounded bg-amber-100 px-1 text-[10px] font-semibold text-amber-800">sem etiqueta</span>}
          {!p.barcode && <span className="ml-1 rounded bg-red-100 px-1 text-[10px] font-semibold text-red-700">sem código</span>}</span>
      </span>
      <Input className="w-20 text-right" inputMode="numeric" placeholder="0" value={qty} onChange={(e) => onQty(e.target.value.replace(/\D/g, ''))} aria-label={`Etiquetas de ${p.name}`} data-testid="label-qty" />
    </li>
  )
}

/** Desenho do layout: onde ficam nome (linhas), preço (bloco) e código de barras (listras). */
function LayoutIcon({ id, active }: { id: LabelLayout; active: boolean }) {
  const c = active ? 'fill-brand-600' : 'fill-slate-500'
  const bars = (x: number, y: number, w: number, h: number) => Array.from({ length: Math.floor(w / 1.6) }, (_, i) => <rect key={i} x={x + i * 1.6} y={y} width={i % 3 === 0 ? 1 : 0.6} height={h} className={c} />)
  const name = (x: number, y: number, w: number) => <rect x={x} y={y} width={w} height={1.6} rx={0.5} className={c} />
  const price = (x: number, y: number, w: number, h: number) => <rect x={x} y={y} width={w} height={h} rx={0.8} className={c} />
  const body: Record<LabelLayout, ReactNode> = {
    auto: <>{name(3, 3, 20)}{bars(3, 9, 14, 7)}{price(19, 11, 10, 5)}</>,
    preco: <>{name(8, 3, 16)}{price(5, 7, 22, 7)}<rect x={11} y={16} width={10} height={1} className={c} /></>,
    codigo: <>{name(3, 3, 14)}{bars(3, 6.5, 26, 9)}<rect x={3} y={16.5} width={10} height={1} className={c} /><rect x={22} y={16.2} width={7} height={1.6} className={c} /></>,
    lado: <>{bars(3, 3, 12, 12)}<rect x={3} y={16} width={10} height={1} className={c} />{name(17, 3, 12)}{name(17, 6, 9)}{price(17, 11, 12, 5)}</>,
    simples: <>{name(6, 3, 20)}{name(9, 6, 14)}{price(5, 10, 22, 6)}</>,
    balanca: <>{name(3, 3, 18)}{price(3, 8, 16, 7)}<rect x={20.5} y={12} width={7} height={2} rx={0.5} className={c} /></>,
    joia: <>{price(2, 6, 8, 6)}<rect x={11} y={8.5} width={10} height={1} className="fill-slate-300" />{bars(22, 5, 8, 8)}</>,
    tag: <><circle cx={16} cy={3.2} r={1.2} className={c} /><rect x={3} y={5.3} width={26} height={0.4} className={c} />{name(9, 7.5, 14)}{price(10, 11, 12, 3)}{bars(9, 15, 14, 2.5)}</>,
    adesivo: <>{bars(9, 2.5, 14, 6)}<rect x={13} y={10} width={6} height={1} className={c} />{name(6, 12.5, 20)}<rect x={9} y={15.5} width={14} height={2} rx={0.5} className={c} /></>,
    tagGrade: <><circle cx={16} cy={2} r={0.9} className={c} />{[0, 1, 2, 3, 4].map((i) => <circle key={i} cx={8 + i * 4} cy={6} r={1.5} className={i === 2 ? c : 'fill-none stroke-slate-500'} strokeWidth={0.4} />)}<rect x={5} y={9} width={22} height={8} rx={1} className="fill-none stroke-slate-500" strokeWidth={0.4} />{bars(10, 10, 12, 3)}<rect x={9} y={14.5} width={14} height={1.5} className={c} /><rect x={8} y={18.3} width={16} height={0.8} className={c} /></>,
    gondola: <>{name(4, 3, 16)}<rect x={5} y={8} width={2.5} height={2} className={c} />{price(8.5, 7, 13, 9)}<rect x={22.5} y={7} width={5} height={4} rx={0.6} className={c} /></>,
  }
  return <svg viewBox="0 0 32 20" width={40} height={25} className="shrink-0 rounded bg-white ring-1 ring-slate-300" aria-hidden="true">{body[id]}</svg>
}
