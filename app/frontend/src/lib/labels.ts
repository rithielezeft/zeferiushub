import { brl } from './format'
import { barcodeModules, smartBarcodeSvg } from './barcode'

/** Modelo de etiqueta. Folha: página A4/Carta com colunas × linhas. Rolo: impressora térmica, cada linha do rolo é uma "página". */
export interface LabelTemplate {
  id: string; group: string; name: string
  kind: 'sheet' | 'roll'
  pageW?: number; pageH?: number      // folha (mm)
  cols: number; rows?: number         // rows só na folha
  w: number; h: number                // etiqueta (mm)
  gapX: number; gapY: number          // espaço entre etiquetas (mm)
  top: number; left: number           // margens da folha / laterais do rolo (mm)
  tag?: boolean                       // tag de roupa (vertical, com picote/furo em cima)
  logo?: boolean                      // tag com logotipo
  cut?: boolean                       // folha comum: linhas para recortar
}
const A4 = { pageW: 210, pageH: 297 }
const LETTER = { pageW: 215.9, pageH: 279.4 }

export const LABEL_TEMPLATES: LabelTemplate[] = [
  // Rolo térmico (Zebra, Elgin, Argox, Tanca…)
  { id: 'r-50x25-2', group: 'Rolo térmico', name: 'Etiqueta 50 × 25 mm, 2 colunas', kind: 'roll', cols: 2, w: 50, h: 25, gapX: 2, gapY: 0, top: 0, left: 1 },
  { id: 'r-40x25-2', group: 'Rolo térmico', name: 'Etiqueta 40 × 25 mm, 2 colunas', kind: 'roll', cols: 2, w: 40, h: 25, gapX: 2, gapY: 0, top: 0, left: 1 },
  { id: 'r-33x21-3', group: 'Rolo térmico', name: 'Etiqueta 33 × 21 mm, 3 colunas', kind: 'roll', cols: 3, w: 33, h: 21, gapX: 2, gapY: 0, top: 0, left: 1 },
  { id: 'r-30x20-3', group: 'Rolo térmico', name: 'Etiqueta 30 × 20 mm, 3 colunas', kind: 'roll', cols: 3, w: 30, h: 20, gapX: 2, gapY: 0, top: 0, left: 1 },
  { id: 'r-40x60-2-tag', group: 'Rolo térmico', name: 'Tag 40 × 60 mm, 2 colunas, 1 picote', kind: 'roll', cols: 2, w: 40, h: 60, gapX: 2, gapY: 0, top: 0, left: 1, tag: true },
  { id: 'r-40x60-2-tag-logo', group: 'Rolo térmico', name: 'Tag 40 × 60 mm, 2 colunas, 1 picote, com logotipo', kind: 'roll', cols: 2, w: 40, h: 60, gapX: 2, gapY: 0, top: 0, left: 1, tag: true, logo: true },
  { id: 'r-33x60-3-tag', group: 'Rolo térmico', name: 'Tag 33 × 60 mm, 3 colunas, 1 picote', kind: 'roll', cols: 3, w: 33, h: 60, gapX: 2, gapY: 0, top: 0, left: 1, tag: true },
  { id: 'r-35x60-3', group: 'Rolo térmico', name: 'Tag 35 × 60 mm, 3 colunas', kind: 'roll', cols: 3, w: 35, h: 60, gapX: 2, gapY: 0, top: 0, left: 1, tag: true },
  { id: 'r-50x30-1', group: 'Rolo térmico', name: 'Etiqueta 50 × 30 mm, 1 coluna (gôndola/arara)', kind: 'roll', cols: 1, w: 50, h: 30, gapX: 0, gapY: 0, top: 0, left: 1 },
  { id: 'r-60x40-1', group: 'Rolo térmico', name: 'Etiqueta 60 × 40 mm, 1 coluna', kind: 'roll', cols: 1, w: 60, h: 40, gapX: 0, gapY: 0, top: 0, left: 1 },
  { id: 'r-100x50-1', group: 'Rolo térmico', name: 'Etiqueta 100 × 50 mm, 1 coluna', kind: 'roll', cols: 1, w: 100, h: 50, gapX: 0, gapY: 0, top: 0, left: 1 },
  { id: 'r-cupom-80', group: 'Rolo térmico', name: 'Impressora de cupom 80 mm (etiqueta 72 × 40 mm)', kind: 'roll', cols: 1, w: 72, h: 40, gapX: 0, gapY: 0, top: 0, left: 4 },
  // Folha A4 Pimaco
  { id: 'p-a4263', group: 'Folha A4 (Pimaco)', name: 'Pimaco A4263 (14 por folha · 99 × 38,1 mm)', kind: 'sheet', ...A4, cols: 2, rows: 7, w: 99, h: 38.1, gapX: 2.7, gapY: 0, top: 15.15, left: 4.65 },
  { id: 'p-a4260', group: 'Folha A4 (Pimaco)', name: 'Pimaco A4260 (21 por folha · 63,5 × 38,1 mm)', kind: 'sheet', ...A4, cols: 3, rows: 7, w: 63.5, h: 38.1, gapX: 2.5, gapY: 0, top: 15.15, left: 7.25 },
  { id: 'p-a4262', group: 'Folha A4 (Pimaco)', name: 'Pimaco A4262 (22 por folha · 99 × 25,4 mm)', kind: 'sheet', ...A4, cols: 2, rows: 11, w: 99, h: 25.4, gapX: 2.7, gapY: 0, top: 8.8, left: 4.65 },
  { id: 'p-a4256', group: 'Folha A4 (Pimaco)', name: 'Pimaco A4256 (33 por folha · 63,5 × 25,4 mm)', kind: 'sheet', ...A4, cols: 3, rows: 11, w: 63.5, h: 25.4, gapX: 2.5, gapY: 0, top: 8.8, left: 7.25 },
  { id: 'p-a4251', group: 'Folha A4 (Pimaco)', name: 'Pimaco A4251 (65 por folha · 38,2 × 21,2 mm)', kind: 'sheet', ...A4, cols: 5, rows: 13, w: 38.2, h: 21.2, gapX: 2.4, gapY: 0, top: 10.7, left: 4.7 },
  { id: 'p-a4248', group: 'Folha A4 (Pimaco)', name: 'Pimaco A4248 (96 por folha · 31 × 17 mm)', kind: 'sheet', ...A4, cols: 6, rows: 16, w: 31, h: 17, gapX: 2, gapY: 0, top: 12.5, left: 7 },
  { id: 'p-a4249', group: 'Folha A4 (Pimaco)', name: 'Pimaco A4249 (126 por folha · 26 × 15 mm)', kind: 'sheet', ...A4, cols: 7, rows: 18, w: 26, h: 15, gapX: 1.9, gapY: 0, top: 13.5, left: 8.3 },
  // Folha Carta Pimaco
  { id: 'p-6180', group: 'Folha Carta (Pimaco)', name: 'Pimaco 6180 (30 por folha · 66,7 × 25,4 mm)', kind: 'sheet', ...LETTER, cols: 3, rows: 10, w: 66.7, h: 25.4, gapX: 3.17, gapY: 0, top: 12.7, left: 4.76 },
  { id: 'p-6187', group: 'Folha Carta (Pimaco)', name: 'Pimaco 6187 (80 por folha · 44,45 × 12,7 mm)', kind: 'sheet', ...LETTER, cols: 4, rows: 20, w: 44.45, h: 12.7, gapX: 7.62, gapY: 0, top: 12.7, left: 7.62 },
  // Folha comum para recortar
  { id: 'a4-gondola-24', group: 'Papel A4 comum (recortar)', name: 'Papel A4 normal para gôndola (24 por folha · 70 × 37 mm)', kind: 'sheet', ...A4, cols: 3, rows: 8, w: 70, h: 37.12, gapX: 0, gapY: 0, top: 0, left: 0, cut: true },
  { id: 'a4-gondola-8', group: 'Papel A4 comum (recortar)', name: 'Papel A4 preço grande (8 por folha · 105 × 74 mm)', kind: 'sheet', ...A4, cols: 2, rows: 4, w: 105, h: 74.25, gapX: 0, gapY: 0, top: 0, left: 0, cut: true },
]

export interface LabelOptions {
  name: boolean; price: boolean; barcode: boolean; code: boolean; store: boolean; brand: boolean; attrs: boolean; outline: boolean
  oldPrice?: boolean
}
export const LABEL_OPTIONS_DEFAULT: LabelOptions = { name: true, price: true, barcode: true, code: true, store: false, brand: false, attrs: true, outline: false }

export interface LabelItem { name: string; price: number; code: string; brand?: string | null; attrs?: string; variant?: string | null; base?: string }

export const perPage = (t: LabelTemplate) => t.kind === 'sheet' ? t.cols * (t.rows ?? 1) : t.cols
export const rollWidth = (t: LabelTemplate) => t.left * 2 + t.cols * t.w + (t.cols - 1) * t.gapX

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))

/** Conteúdo de uma etiqueta, com tamanhos de letra calculados pelo tamanho dela. */
function labelHtml(it: LabelItem | null, t: LabelTemplate, o: LabelOptions, store: { name: string; logo?: string | null }) {
  if (!it) return '<div class="l empty"></div>'
  const small = Math.min(t.w, t.h)
  const tiny = t.h < 19 || t.w < 28
  const tag = !!t.tag
  // pontos tipográficos proporcionais à etiqueta
  const fName = tag ? Math.min(9, t.w * 0.2) : tiny ? Math.max(5, t.h * 0.33) : Math.min(11, Math.max(6, small * 0.27))
  const fPrice = tag ? Math.min(16, t.w * 0.38) : tiny ? Math.max(6.5, t.h * 0.45) : Math.min(26, Math.max(8, small * 0.48))
  const barH = tag ? 13 : tiny ? Math.max(5, t.h * 0.34) : Math.min(16, t.h * 0.34)
  // código legível: no mínimo ~0,19 mm por barra
  const fits = t.w - 3 >= barcodeModules(it.code) * 0.19
  const showBar = o.barcode && fits
  const attrs = o.attrs && it.attrs ? `<div class="at" style="font-size:${fName * 0.85}pt">${esc(it.attrs)}</div>` : ''
  const brand = o.brand && it.brand ? `<div class="br" style="font-size:${fName * 0.8}pt">${esc(it.brand)}</div>` : ''
  const nameH = `<div class="nm ${tiny ? 'one' : ''}" style="font-size:${fName}pt">${esc(it.name)}</div>`
  const priceH = o.price ? `<div class="pr" style="font-size:${fPrice}pt">${esc(brl(Number(it.price)))}</div>` : ''
  const barH_ = showBar ? `<div class="bc" style="height:${barH}mm">${smartBarcodeSvg(it.code, 50).replace('<svg ', '<svg width="100%" height="100%" ')}</div>` : ''
  const codeH = o.code ? `<div class="cd" style="font-size:${Math.max(4.5, fName * 0.72)}pt">${esc(it.code)}</div>` : ''
  if (tag) {
    // tag de roupa: nome do produto e o tamanho/variação em destaque no meio
    const tagName = it.variant && it.base ? it.base : it.name
    const size = it.variant ? `<div class="grow"></div><div class="sz" style="font-size:${Math.min(22, t.w * 0.5) * (it.variant.length > 3 ? 0.6 : 1)}pt">${esc(it.variant)}</div>` : ''
    return `<div class="l tag">
      <div class="hole"><span></span></div>
      ${t.logo && store.logo ? `<img class="logo" src="${esc(store.logo)}" alt="">` : o.store || t.logo ? `<div class="st" style="font-size:${fName * 0.85}pt">${esc(store.name)}</div>` : ''}
      ${brand}${o.name ? `<div class="nm" style="font-size:${fName}pt">${esc(tagName)}</div>` : ''}${attrs}
      ${size}<div class="grow"></div>${priceH}${barH_}${codeH}</div>`
  }
  if (tiny) return `<div class="l tiny">${o.name ? nameH : ''}${barH_}<div class="row">${codeH}${priceH}</div></div>`
  return `<div class="l">
      ${o.store ? `<div class="st" style="font-size:${fName * 0.75}pt">${esc(store.name)}</div>` : ''}
      ${brand}${o.name ? nameH : ''}${attrs}
      <div class="grow"></div>
      ${t.h >= 30 ? `${priceH}${barH_}${codeH}` : `<div class="row">${barH_ ? `<div class="bcw">${barH_}${codeH}</div>` : codeH}${priceH}</div>`}
    </div>`
}

/** Documento completo para imprimir (folhas ou rolo). skip = etiquetas já usadas no começo da primeira folha. */
export function labelsDocument(items: LabelItem[], t: LabelTemplate, o: LabelOptions, store: { name: string; logo?: string | null }, skip = 0, preview = false) {
  const cells: (LabelItem | null)[] = [...Array(t.kind === 'sheet' ? Math.max(0, skip) : 0).fill(null), ...items]
  const per = perPage(t)
  const pages: (LabelItem | null)[][] = []
  for (let i = 0; i < cells.length; i += per) pages.push(cells.slice(i, i + per))
  if (!pages.length) pages.push([])
  const pw = t.kind === 'sheet' ? t.pageW! : rollWidth(t)
  const ph = t.kind === 'sheet' ? t.pageH! : t.h + t.gapY
  const pageHtml = (cs: (LabelItem | null)[]) => `<div class="pg">${Array.from({ length: per }, (_, k) => {
    const c = k % t.cols, r = Math.floor(k / t.cols)
    const x = t.left + c * (t.w + t.gapX), y = (t.kind === 'sheet' ? t.top : 0) + r * (t.h + t.gapY)
    return `<div class="cell" style="left:${x}mm;top:${y}mm">${labelHtml(cs[k] ?? null, t, o, store)}</div>`
  }).join('')}</div>`
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Etiquetas</title><style>
    @page { size: ${pw}mm ${ph}mm; margin: 0; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { background: #fff; }
    body { font-family: Arial, Helvetica, sans-serif; color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .pg { position: relative; width: ${pw}mm; height: ${ph}mm; overflow: hidden; page-break-after: always; break-after: page; }
    .pg:last-child { page-break-after: auto; break-after: auto; }
    .cell { position: absolute; width: ${t.w}mm; height: ${t.h}mm; }
    .l { width: 100%; height: 100%; display: flex; flex-direction: column; padding: ${Math.min(2, t.h * 0.07)}mm ${Math.min(2.2, t.w * 0.05)}mm; overflow: hidden;
         ${o.outline || t.cut ? `outline: 0.2mm ${t.cut ? 'dashed' : 'solid'} #999; outline-offset: -0.1mm;` : ''} }
    .l.empty { outline: ${preview ? '0.2mm dotted #ccc' : 'none'}; }
    .st { text-transform: uppercase; letter-spacing: .04em; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .br { text-transform: uppercase; letter-spacing: .03em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .nm { font-weight: 700; line-height: 1.12; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; }
    .nm.one { -webkit-line-clamp: 1; white-space: nowrap; display: block; text-overflow: ellipsis; }
    .tag .nm { -webkit-line-clamp: 3; text-align: center; }
    .at { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .grow { flex: 1; min-height: 0; }
    .pr { font-weight: 800; line-height: 1; white-space: nowrap; }
    .bc { width: 100%; margin-top: .6mm; } .bc svg { display: block; }
    .cd { font-family: 'Courier New', monospace; letter-spacing: .04em; line-height: 1.1; white-space: nowrap; overflow: hidden; }
    .row { display: flex; align-items: flex-end; justify-content: space-between; gap: 1.2mm; }
    .row .pr { text-align: right; }
    .bcw { flex: 1; min-width: 0; }
    .tiny { padding: .6mm 1mm; } .tiny .bc { margin-top: .3mm; }
    .tag { align-items: center; text-align: center; padding-top: 0; }
    .tag .hole { width: 100%; height: ${Math.min(12, t.h * 0.18)}mm; flex-shrink: 0; display: flex; align-items: center; justify-content: center; border-bottom: 0.3mm dashed #000; margin-bottom: 1.5mm; }
    .tag .hole span { width: 3.2mm; height: 3.2mm; border-radius: 50%; border: 0.3mm solid #000; }
    .tag .logo { max-width: 70%; max-height: 9mm; object-fit: contain; filter: grayscale(1) contrast(1.3); margin-bottom: 1mm; }
    .tag .st { margin-bottom: .8mm; }
    .tag .pr { margin: 1mm 0 .5mm; }
    .tag .bc { width: 92%; }
    .tag .sz { font-weight: 800; line-height: 1; min-width: 60%; padding: 1mm 1.5mm; border: 0.5mm solid #000; border-radius: 1mm; }
    @media screen { body { background: ${preview ? '#e5e7eb' : '#fff'}; padding: ${preview ? '10px' : '0'}; } .pg { background: #fff; margin: 0 auto ${preview ? '10px' : '0'}; box-shadow: ${preview ? '0 1px 4px rgba(0,0,0,.2)' : 'none'}; } }
  </style></head><body>${pages.map(pageHtml).join('')}</body></html>`
}

/** Modelo personalizado salvo neste aparelho. */
export const CUSTOM_STORE = 'zh.labels.custom'
export const LAST_STORE = 'zh.labels.last'
