// Importação de produtos de qualquer planilha: reconhece as colunas sozinho (nomes de outros sistemas,
// com ou sem acento, "preco_venda", "Preço de Venda", "PVENDA"...), acha a linha de títulos,
// monta a grade (produto pai + variações) e guarda as colunas que não têm campo próprio.
import { normalizeNumber, type Rows } from './sheet'

export type FieldKey = 'name' | 'description' | 'barcode' | 'sku' | 'category' | 'brand' | 'unit' | 'cost' | 'price' | 'stock_qty' | 'min_stock'
  | 'location' | 'expires' | 'supplier' | 'parent' | 'variant_label' | 'variant_size'

export const FIELDS: { key: FieldKey; label: string; group: 'main' | 'grade' | 'more'; aliases: string[] }[] = [
  { key: 'name', label: 'Nome do produto', group: 'main', aliases: ['nome', 'nome produto', 'nome do produto', 'produto', 'titulo', 'title', 'name', 'descricao produto', 'descricao do produto', 'item', 'mercadoria', 'descricao', 'desc', 'descricao curta'] },
  { key: 'barcode', label: 'Código de barras', group: 'main', aliases: ['codigo barras', 'codigo de barras', 'cod barras', 'cod de barras', 'codbarras', 'codigo barra', 'ean', 'ean13', 'gtin', 'barcode', 'codigo ean', 'cod ean'] },
  { key: 'sku', label: 'Código interno (SKU)', group: 'main', aliases: ['sku', 'referencia', 'ref', 'codigo interno', 'cod interno', 'codigo produto', 'cod produto', 'codigo referencia', 'reference', 'codigo', 'cod'] },
  { key: 'price', label: 'Preço de venda', group: 'main', aliases: ['preco venda', 'preco de venda', 'valor venda', 'valor de venda', 'pvenda', 'preco varejo', 'preco final', 'preco', 'valor', 'venda', 'price', 'valor unitario', 'preco unitario'] },
  { key: 'cost', label: 'Custo', group: 'main', aliases: ['custo', 'preco custo', 'preco de custo', 'valor custo', 'valor de custo', 'preco compra', 'preco de compra', 'valor compra', 'custo unitario', 'pcusto', 'cost'] },
  { key: 'stock_qty', label: 'Estoque', group: 'main', aliases: ['estoque', 'estoque atual', 'quantidade', 'qtd', 'qtde', 'quant', 'saldo', 'saldo estoque', 'qtd estoque', 'stock'] },
  { key: 'min_stock', label: 'Estoque mínimo', group: 'main', aliases: ['estoque minimo', 'estoque min', 'minimo', 'qtd minima', 'quantidade minima', 'min'] },
  { key: 'category', label: 'Categoria', group: 'main', aliases: ['categoria', 'grupo', 'departamento', 'secao', 'familia', 'subgrupo', 'category', 'linha'] },
  { key: 'brand', label: 'Marca', group: 'main', aliases: ['marca', 'fabricante', 'brand'] },
  { key: 'unit', label: 'Unidade', group: 'main', aliases: ['unidade', 'unid', 'un', 'und', 'medida', 'unidade medida', 'um'] },
  { key: 'parent', label: 'Produto pai da grade', group: 'grade', aliases: ['grade pai', 'produto pai', 'pai', 'codigo pai', 'cod pai', 'sku pai', 'ref pai', 'referencia pai', 'agrupador', 'item pai', 'parent', 'produto principal', 'grade', 'modelo pai'] },
  { key: 'variant_label', label: 'Variação / cor', group: 'grade', aliases: ['variacao', 'variante', 'nome variacao', 'cor', 'color', 'sabor', 'opcao'] },
  { key: 'variant_size', label: 'Tamanho', group: 'grade', aliases: ['tamanho', 'tam', 'size', 'numeracao'] },
  { key: 'description', label: 'Descrição / observações', group: 'more', aliases: ['descricao detalhada', 'descricao completa', 'descricao longa', 'detalhes', 'observacoes', 'observacao', 'obs', 'descricao nuvemshop', 'descricao loja', 'descricao site', 'informacoes', 'complemento', 'descricao personalizada observacoes'] },
  { key: 'location', label: 'Localização', group: 'more', aliases: ['localizacao', 'local', 'prateleira', 'endereco estoque', 'posicao'] },
  { key: 'expires', label: 'Validade', group: 'more', aliases: ['validade', 'data validade', 'data de validade', 'vencimento', 'data vencimento'] },
  { key: 'supplier', label: 'Fornecedor', group: 'more', aliases: ['fornecedor', 'supplier', 'distribuidor'] },
]

export const norm = (s: string) => (s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
const isEmptyish = (v: string) => { const t = (v ?? '').trim(); return !t || /^-?0+([.,]0+)?$/.test(t) }

/** linha de títulos: a que mais casa com os nomes conhecidos entre as 10 primeiras */
export function findHeader(rows: Rows): number {
  let best = 0, bestScore = -1
  for (let i = 0; i < Math.min(10, rows.length - 1); i++) {
    const s = rows[i].reduce((t, h) => t + (FIELDS.some((f) => f.aliases.includes(norm(h))) ? 1 : 0), 0)
    if (s > bestScore) { best = i; bestScore = s }
  }
  return best
}

/** reconhece as colunas: nome exato do título, depois título que contém o nome, depois o conteúdo (EAN) */
export function guessMapping(header: string[], data: Rows): Partial<Record<FieldKey, number>> {
  const filled = header.map((_, i) => data.some((r) => !isEmptyish(r[i] ?? '')))
  const cands: { f: FieldKey; i: number; s: number }[] = []
  header.forEach((h, i) => {
    const n = norm(h), toks = new Set(n.split(' '))
    if (!n) return
    for (const f of FIELDS) {
      let s = 0
      f.aliases.forEach((a, k) => {
        if (n === a) s = Math.max(s, 200 - k)
        else if (a.includes(' ') && a.split(' ').every((t) => toks.has(t))) s = Math.max(s, 100 - k)
        else if (!a.includes(' ') && a.length >= 4 && toks.has(a)) s = Math.max(s, 80 - k)
      })
      if (s > 0) cands.push({ f: f.key, i, s: s + (filled[i] ? 50 : -60) })
    }
  })
  cands.sort((a, b) => b.s - a.s)
  const map: Partial<Record<FieldKey, number>> = {}
  const used = new Set<number>()
  for (const c of cands) if (map[c.f] === undefined && !used.has(c.i) && c.s > 0) { map[c.f] = c.i; used.add(c.i) }
  // "descrição" vira descrição longa quando existe uma coluna "nome"
  const nameH = map.name !== undefined ? norm(header[map.name]) : ''
  if (nameH && !nameH.startsWith('descricao') && map.description === undefined) {
    const d = header.findIndex((h, i) => !used.has(i) && norm(h) === 'descricao' && filled[i])
    if (d >= 0) map.description = d
  }
  // código de barras pelo conteúdo (a maioria dos valores com 8 a 14 dígitos)
  if (map.barcode === undefined) {
    header.forEach((_, i) => {
      if (map.barcode !== undefined || used.has(i)) return
      const vals = data.map((r) => (r[i] ?? '').trim()).filter(Boolean)
      if (vals.length >= 3 && vals.filter((v) => /^\d{8,14}$/.test(v)).length / vals.length >= 0.7) { map.barcode = i; used.add(i) }
    })
  }
  return map
}

export interface ImportRow {
  line: number; ref: string; parent_ref?: string; is_parent?: boolean; name: string; variant_label?: string; variant_size?: string
  barcode?: string; sku?: string; category?: string; brand?: string; unit?: string; cost?: string; price?: string; stock_qty?: string; min_stock?: string
  description?: string; location?: string; expires?: string; supplier?: string; extras?: Record<string, string>
}
export interface Analysis {
  rows: ImportRow[]; parents: number; variants: number; singles: number; continued: number; dupCodes: number; shortCodes: number; keptShort: number; noCode: number; synthetic: number
  extraCols: string[]; groups: { parent: ImportRow; kids: ImportRow[] }[]
}

const SIZE_RE = /^(tam(anho)?\b[.:\s-]*.+|pp|p|m|g|gg|xg|xgg|eg|egg|rn|u|un|unico|único|\d{1,2}([-/]\d{1,2})?\s*(m|a|anos|meses)?|\d+x\d+)$/i
/** "TAM.M" → "M"; "TAMANHO 10" → "10"; "Azul" → "Azul" */
export const cleanVariant = (s: string) => { const t = s.trim().replace(/^tam(anho)?\b[.:\s-]*/i, '').trim(); return t || s.trim() }

function toDate(v: string): string | undefined {
  const t = v.trim()
  let m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/)
  if (m) { const y = m[3].length === 2 ? `20${m[3]}` : m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` }
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  if (/^\d{5}(\.\d+)?$/.test(t)) { const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(t)) * 86400000); return d.toISOString().slice(0, 10) }
  return undefined
}

/** monta as linhas para o banco: grade, códigos repetidos, preços do pai e colunas extras */
/** keepShort: códigos curtos (1, 2, 100…) são os das etiquetas já coladas nos produtos — viram o código de barras para bipar. */
export function analyze(header: string[], data: Rows, map: Partial<Record<FieldKey, number>>, keepExtras: boolean, firstLine: number, keepShort = false, dupByStock = false): Analysis {
  const get = (r: string[], k: FieldKey) => { const i = map[k]; return i === undefined || i < 0 ? '' : (r[i] ?? '').trim() }
  const mappedCols = new Set(Object.values(map).filter((i): i is number => i !== undefined && i >= 0))
  // colunas extras úteis: com conteúdo e que não são só 0/1/-1 (marcações de outro sistema)
  const extraIdx = header.map((_, i) => i).filter((i) => {
    if (mappedCols.has(i) || !norm(header[i])) return false
    const vals = data.map((r) => (r[i] ?? '').trim()).filter((v) => !isEmptyish(v))
    return vals.length > 0 && !vals.every((v) => /^-?1(\.0+)?$/.test(v))
  })
  const extraName = (h: string) => (norm(h) === 'id' ? 'ID no sistema anterior' : h.replace(/_/g, ' ').trim())
  const rows: ImportRow[] = data.map((r, k) => {
    const o: ImportRow = { line: firstLine + k, ref: String(k), name: get(r, 'name') }
    const num = (key: 'cost' | 'price' | 'stock_qty' | 'min_stock') => { const v = normalizeNumber(get(r, key)); if (v) o[key] = v }
    num('cost'); num('price'); num('stock_qty'); num('min_stock')
    for (const key of ['barcode', 'sku', 'category', 'brand', 'unit', 'description', 'location', 'supplier'] as const) { const v = get(r, key); if (v) o[key] = v }
    const ex = get(r, 'expires'); if (ex) o.expires = toDate(ex)
    const vl = get(r, 'variant_label'); if (vl) o.variant_label = vl
    const vs = get(r, 'variant_size'); if (vs) o.variant_size = vs
    if (keepExtras) {
      const e: Record<string, string> = {}
      for (const i of extraIdx) { const v = (r[i] ?? '').trim(); if (!isEmptyish(v)) e[extraName(header[i])] = v.slice(0, 500) }
      if (Object.keys(e).length) o.extras = e
    }
    return o
  })

  // ---- grade
  let continued = 0, synthetic = 0
  const pcol = map.parent !== undefined && map.parent >= 0
  const parentOf = new Map<number, number>()
  const extraParents: ImportRow[] = []
  if (pcol) {
    const pv = data.map((r) => get(r, 'parent'))
    const byKey = new Map<string, number[]>()
    rows.forEach((o, k) => { for (const key of [o.name, o.barcode, o.sku]) if (key) { const n = norm(key); byKey.set(n, [...(byKey.get(n) ?? []), k]) } })
    const synth = new Map<string, number>()
    rows.forEach((_, k) => {
      if (!pv[k]) return
      const opts = (byKey.get(norm(pv[k])) ?? []).filter((j) => j !== k && !pv[j])
      // o pai é a linha anterior mais próxima com esse nome/código; senão a próxima
      const before = opts.filter((j) => j < k), after = opts.filter((j) => j > k)
      let p = before.length ? before[before.length - 1] : after[0]
      if (p === undefined) {
        const key = norm(pv[k])
        if (!synth.has(key)) { const ref = `p${synth.size}`; extraParents.push({ line: rows[k].line, ref, name: pv[k], is_parent: true }); synth.set(key, -1 - extraParents.length + 1); synthetic++ }
        p = synth.get(key)!
      }
      parentOf.set(k, p)
    })
    // linhas sem pai logo depois de uma variação, com nome de tamanho, continuam a mesma grade
    for (let k = 1; k < rows.length; k++) {
      if (parentOf.has(k) || pv[k] || [...parentOf.values()].includes(k)) continue
      if (parentOf.has(k - 1) && SIZE_RE.test(rows[k].name)) { parentOf.set(k, parentOf.get(k - 1)!); continued++ }
    }
  } else if (map.variant_label !== undefined || map.variant_size !== undefined) {
    // sem coluna de pai: linhas com o mesmo nome e variação/tamanho diferentes formam a grade
    const byName = new Map<string, number[]>()
    rows.forEach((o, k) => { if (o.name && (o.variant_label || o.variant_size)) byName.set(norm(o.name), [...(byName.get(norm(o.name)) ?? []), k]) })
    for (const ks of byName.values()) {
      if (ks.length < 2) continue
      extraParents.push({ line: rows[ks[0]].line, ref: `p${extraParents.length}`, name: rows[ks[0]].name, is_parent: true, category: rows[ks[0]].category, brand: rows[ks[0]].brand, unit: rows[ks[0]].unit })
      const p = -extraParents.length
      for (const k of ks) parentOf.set(k, p)
      synthetic++
    }
  }
  const parentIdx = new Set([...parentOf.values()].filter((p) => p >= 0))
  const kidsOf = new Map<number, number[]>()
  for (const [k, p] of parentOf) kidsOf.set(p, [...(kidsOf.get(p) ?? []), k])
  const refOf = (p: number) => (p >= 0 ? rows[p].ref : extraParents[-p - 1].ref)
  for (const p of parentIdx) { rows[p].is_parent = true; delete rows[p].stock_qty }
  for (const [k, p] of parentOf) {
    const o = rows[k]
    o.parent_ref = refOf(p)
    if (!o.variant_label) {
      const base = o.name && !(p >= 0 ? norm(o.name) === norm(rows[p].name) : false) ? o.name : (o.variant_size ?? '')
      if (o.variant_size && norm(base) === norm(o.variant_size)) { o.variant_label = cleanVariant(o.variant_size); delete o.variant_size }
      else o.variant_label = cleanVariant(base || 'Item')
    }
  }
  // preço/custo do pai vazio ou simbólico (0,01): menor valor das variações
  const allParents: [number, ImportRow][] = [...[...parentIdx].map((p) => [p, rows[p]] as [number, ImportRow]), ...extraParents.map((x, j) => [-j - 1, x] as [number, ImportRow])]
  for (const [p, par] of allParents) {
    const ks = (kidsOf.get(p) ?? []).map((k) => rows[k])
    for (const key of ['price', 'cost'] as const) {
      if (!par[key] || Number(par[key]) <= 0.01) {
        const vals = ks.map((x) => Number(x[key] || 0)).filter((v) => v > 0.01)
        if (vals.length) par[key] = String(Math.min(...vals)); else delete par[key]
      }
    }
  }
  // código curto (ex.: 001, a posição na grade de outro sistema) ou repetido no arquivo não vira código de barras:
  // fica guardado nas informações do produto ("Código no arquivo")
  let dupCodes = 0, shortCodes = 0, keptShort = 0
  // sem coluna de código de barras: o "Código" curto do sistema antigo (1, 2, 100…) é o que está na etiqueta
  if (map.barcode === undefined) for (const o of rows) {
    const c = (o.sku ?? '').trim()
    if (o.barcode || !c) continue
    if (/^\d{8,14}$/.test(c)) o.barcode = c // EAN na coluna "Código"
    else if (/^\d{1,7}$/.test(c)) { if (keepShort) o.barcode = c; else shortCodes++ }
  }
  const seen = new Map<string, number>()
  for (const o of [...rows, ...extraParents]) if (o.barcode) seen.set(o.barcode, (seen.get(o.barcode) ?? 0) + 1)
  // código repetido: fica com o único produto que tem estoque (os outros guardam o código nas informações)
  const owner = new Map<string, ImportRow>()
  if (dupByStock) {
    const byCode = new Map<string, ImportRow[]>()
    for (const o of rows) if (o.barcode && (seen.get(o.barcode) ?? 0) > 1) byCode.set(o.barcode, [...(byCode.get(o.barcode) ?? []), o])
    for (const [c, list] of byCode) { const withStock = list.filter((o) => Number(o.stock_qty || 0) > 0); if (withStock.length === 1) owner.set(c, withStock[0]) }
  }
  for (const o of rows) {
    if (!o.barcode) continue
    if (owner.get(o.barcode) === o) { if (o.barcode.length < 6) keptShort++; continue }
    const short = o.barcode.replace(/\D/g, '').length < 6 && o.barcode.length < 6, dup = (seen.get(o.barcode) ?? 0) > 1
    // etiqueta antiga com código curto: fica como está, mesmo repetido (no caixa, o código repetido pergunta qual produto)
    if (short && keepShort) { o.barcode = o.barcode.trim(); keptShort++; continue }
    if (short || dup) { o.extras = { ...(o.extras ?? {}), 'Código no arquivo': o.barcode }; delete o.barcode; if (dup) dupCodes++; else shortCodes++ }
  }

  const all = [...extraParents, ...rows]
  const groups = allParents.map(([p, par]) => ({ parent: par, kids: (kidsOf.get(p) ?? []).map((k) => rows[k]) }))
  return {
    rows: all, parents: allParents.length, variants: parentOf.size, singles: rows.filter((o, k) => !parentOf.has(k) && !parentIdx.has(k)).length,
    continued, dupCodes, shortCodes, keptShort, noCode: all.filter((o) => !o.barcode).length, synthetic, extraCols: extraIdx.map((i) => extraName(header[i])), groups,
  }
}

/** lotes para o banco sem separar o pai das variações */
export function chunks(rows: ImportRow[], size = 1500): ImportRow[][] {
  const kids = new Map<string, ImportRow[]>()
  for (const o of rows) if (o.parent_ref) kids.set(o.parent_ref, [...(kids.get(o.parent_ref) ?? []), o])
  const units: ImportRow[][] = []
  for (const o of rows) { if (o.parent_ref) continue; units.push(o.is_parent ? [o, ...(kids.get(o.ref) ?? [])] : [o]) }
  const out: ImportRow[][] = []
  let cur: ImportRow[] = []
  for (const u of units) { if (cur.length + u.length > size && cur.length) { out.push(cur); cur = [] } cur.push(...u) }
  if (cur.length) out.push(cur)
  return out
}
