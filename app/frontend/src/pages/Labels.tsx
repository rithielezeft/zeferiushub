import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowLeft, Eraser, Layers, Printer, Ruler, Search, Tag } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { brl } from '../lib/format'
import { barcodeModules } from '../lib/barcode'
import {
  CUSTOM_STORE, LABEL_OPTIONS_DEFAULT, LABEL_TEMPLATES, LAST_STORE, labelsDocument, perPage, rollWidth,
  type LabelItem, type LabelOptions, type LabelTemplate,
} from '../lib/labels'
import { productCode, useProducts, type Product } from './Stock'
import { Alert, Button, Card, Field, Input, PageHeader, Select, Spinner } from '../components/ui'

const CUSTOM_DEFAULT: LabelTemplate = { id: 'custom', group: 'Personalizado', name: 'Personalizado', kind: 'roll', cols: 1, rows: 1, w: 50, h: 30, gapX: 2, gapY: 0, top: 0, left: 1, pageW: 210, pageH: 297 }
const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? { ...d, ...JSON.parse(v) } : d } catch { return d } }
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* sem armazenamento */ } }

/** Estoque → Etiquetas: escolha o modelo (rolo térmico, Pimaco, folha comum ou medida própria), os produtos e imprima. */
export default function Labels() {
  const { current } = useAuth()
  const { list } = useProducts()
  const loc = useLocation()
  const last = load(LAST_STORE, { template: 'r-50x25-2', options: LABEL_OPTIONS_DEFAULT })
  const [tplId, setTplId] = useState<string>(last.template)
  const [custom, setCustom] = useState<LabelTemplate>(() => load(CUSTOM_STORE, CUSTOM_DEFAULT))
  const [opt, setOpt] = useState<LabelOptions>({ ...LABEL_OPTIONS_DEFAULT, ...last.options })
  const [qty, setQty] = useState<Record<string, string>>({})
  const [skip, setSkip] = useState('')
  const [q, setQ] = useState('')
  const [onlyChosen, setOnlyChosen] = useState(false)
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
  // ?produto=ID vindo do estoque: já marca 1 etiqueta (ou 1 de cada variação)
  useEffect(() => {
    const id = new URLSearchParams(loc.search).get('produto')
    if (!id || !list) return
    const chosen = parents.has(id) ? items.filter((p) => p.parent_id === id) : items.filter((p) => p.id === id)
    if (chosen.length) { setQty(Object.fromEntries(chosen.map((p) => [p.id, '1']))); setOnlyChosen(true) }
  }, [loc.search, list]) // eslint-disable-line react-hooks/exhaustive-deps

  const t = q.trim().toLowerCase()
  const shown = items.filter((p) => (!onlyChosen || Number(qty[p.id] || 0) > 0) && (!t || p.name.toLowerCase().includes(t) || (p.barcode ?? '').includes(t) || (p.brand ?? '').toLowerCase().includes(t) || productCode(p.number).toLowerCase() === t))
  const codeOf = (p: Product) => p.barcode || productCode(p.number)
  const toItem = (p: Product): LabelItem => ({
    name: p.name, price: Number(p.price), code: codeOf(p), brand: p.brand, attrs: Object.values(p.attributes ?? {}).filter(Boolean).slice(0, 2).join(' · '),
    variant: p.variant_label ?? null, base: p.variant_label && p.name.endsWith(` - ${p.variant_label}`) ? p.name.slice(0, -(p.variant_label.length + 3)) : p.name,
  })
  const chosen = items.filter((p) => Math.floor(Number(qty[p.id] || 0)) > 0)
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
  }

  const setC = (k: keyof LabelTemplate, v: string) => setCustom((c) => ({ ...c, [k]: k === 'kind' ? v : Math.max(0, Number(v.replace(',', '.')) || 0) }))
  const groups = [...new Set(LABEL_TEMPLATES.map((x) => x.group))]
  const check = (k: keyof LabelOptions, label: string) => (
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!opt[k]} onChange={(e) => setOpt({ ...opt, [k]: e.target.checked })} data-testid={`lo-${k}`} /> {label}</label>
  )

  return (
    <>
      <PageHeader title="Etiquetas" subtitle="Código de barras e preço para rolo térmico, folha Pimaco ou papel comum"
        action={<Link to="/estoque" className="inline-flex items-center gap-1.5 text-sm text-brand-600 hover:underline"><ArrowLeft size={16} /> Estoque</Link>} />
      {!list ? <Spinner /> : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]" data-testid="labels-page">
          <div className="flex flex-col gap-4">
            <Card className="flex flex-col gap-3 p-4">
              <p className="flex items-center gap-2 font-semibold"><Layers size={17} /> Modelo da etiqueta</p>
              <Field label="Tipo de etiqueta">
                <Select value={tplId} onChange={(e) => setTplId(e.target.value)} data-testid="label-template">
                  {groups.map((g) => <optgroup key={g} label={g}>{LABEL_TEMPLATES.filter((x) => x.group === g).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>)}
                  <optgroup label="Personalizado"><option value="custom">Medida própria…</option></optgroup>
                </Select>
              </Field>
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

            <Card className="flex flex-col gap-2 p-4">
              <p className="flex items-center gap-2 font-semibold"><Tag size={17} /> O que aparece</p>
              <div className="grid grid-cols-2 gap-1.5">
                {check('name', 'Nome do produto')}{check('price', 'Preço')}{check('barcode', 'Código de barras')}{check('code', 'Número do código')}
                {check('brand', 'Marca')}{check('attrs', 'Tamanho/cor (detalhes)')}{check('store', 'Nome da loja')}{check('outline', 'Contorno (para testar alinhamento)')}
              </div>
              {tooSmall && <Alert kind="info">Em alguns produtos o código de barras não cabe legível nesta largura: nelas aparece só o número. Use uma etiqueta maior ou cadastre o EAN (fica mais curto).</Alert>}
            </Card>

            <Card className="flex flex-col gap-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">Produtos</p>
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
              <ul className="max-h-[50vh] divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200" data-testid="label-products">
                {shown.slice(0, 300).map((p) => (
                  <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                    <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{p.name}</span><span className="block text-xs text-slate-500">{codeOf(p)} · {brl(Number(p.price))} · estoque {Number(p.stock_qty).toLocaleString('pt-BR')}</span></span>
                    <Input className="w-20 text-right" inputMode="numeric" placeholder="0" value={qty[p.id] ?? ''} onChange={(e) => setQty((x) => ({ ...x, [p.id]: e.target.value.replace(/\D/g, '') }))} aria-label={`Etiquetas de ${p.name}`} data-testid="label-qty" />
                  </li>
                ))}
                {shown.length === 0 && <li className="p-4 text-center text-sm text-slate-500">Nenhum produto.</li>}
              </ul>
            </Card>
          </div>

          <div className="flex flex-col gap-3 lg:sticky lg:top-4 lg:self-start">
            <Card className="p-4">
              <div className="mb-2 flex items-center justify-between">
                <p className="font-semibold">Pré-visualização</p>
                <p className="text-sm text-slate-600" data-testid="labels-total"><b>{total}</b> {total === 1 ? 'etiqueta' : 'etiquetas'} · {pages} {tpl.kind === 'sheet' ? (pages === 1 ? 'folha' : 'folhas') : (pages === 1 ? 'linha do rolo' : 'linhas do rolo')}</p>
              </div>
              <div className="overflow-hidden rounded-lg bg-slate-100" style={{ height: tpl.kind === 'sheet' ? 560 : 260 }}>
                <iframe title="Pré-visualização das etiquetas" srcDoc={preview} className="origin-top-left border-0"
                  style={{ width: `${100 / scale}%`, height: `${(tpl.kind === 'sheet' ? 560 : 260) / scale}px`, transform: `scale(${scale})` }} data-testid="labels-preview" />
              </div>
              <p className="mt-2 text-xs text-slate-500">{labelItems.length ? 'Mostrando a primeira folha/linha.' : 'Exemplo com seus produtos. Escolha as quantidades ao lado.'} Na impressão, deixe <b>Margens: Nenhuma</b> e <b>Escala: 100%</b>.</p>
            </Card>
            {err && <Alert>{err}</Alert>}
            <Button onClick={print} disabled={!total} data-testid="labels-print"><Printer size={16} /> Imprimir {total ? `${total} ${total === 1 ? 'etiqueta' : 'etiquetas'}` : 'etiquetas'}</Button>
          </div>
        </div>
      )}
    </>
  )
}
