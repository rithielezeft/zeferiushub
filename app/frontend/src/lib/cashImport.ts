// Importar o caixa de outro sistema: reconhece as colunas (data, descrição, entrada, saída, valor, tipo,
// forma de pagamento) de qualquer planilha ou CSV e transforma em lançamentos pagos no financeiro.
import { normalizeNumber, type Rows } from './sheet'
import { norm } from './productImport'

export type CashField = 'date' | 'description' | 'in' | 'out' | 'amount' | 'kind' | 'method' | 'category' | 'doc'
export const CASH_FIELDS: { key: CashField; label: string; aliases: string[] }[] = [
  { key: 'date', label: 'Data', aliases: ['data', 'dt', 'data movimento', 'data mov', 'data lancamento', 'data do movimento', 'dia', 'data hora', 'emissao', 'data emissao', 'data venda', 'data pagamento', 'data caixa', 'date'] },
  { key: 'description', label: 'Descrição / histórico', aliases: ['descricao', 'historico', 'hist', 'observacao', 'obs', 'movimento', 'lancamento', 'detalhe', 'detalhes', 'motivo', 'referente', 'complemento', 'produto', 'cliente', 'description'] },
  { key: 'in', label: 'Entrada', aliases: ['entrada', 'entradas', 'credito', 'creditos', 'recebido', 'recebimento', 'receita', 'suprimento', 'valor entrada', 'vlr entrada', 'e'] },
  { key: 'out', label: 'Saída', aliases: ['saida', 'saidas', 'debito', 'debitos', 'pago', 'pagamento', 'despesa', 'retirada', 'sangria', 'valor saida', 'vlr saida', 's'] },
  { key: 'amount', label: 'Valor (um só, com sinal ou com tipo)', aliases: ['valor', 'vlr', 'total', 'valor total', 'vl', 'quantia', 'montante', 'amount', 'valor liquido', 'vlr total'] },
  { key: 'kind', label: 'Tipo (entrada/saída)', aliases: ['tipo', 'natureza', 'operacao', 'tipo movimento', 'tipo mov', 'es', 'e s', 'cd', 'c d', 'movimentacao', 'especie', 'tipo lancamento'] },
  { key: 'method', label: 'Forma de pagamento', aliases: ['forma pagamento', 'forma de pagamento', 'forma pgto', 'forma pag', 'pagamento forma', 'fp', 'meio pagamento', 'meio', 'modalidade', 'finalizadora', 'forma'] },
  { key: 'category', label: 'Categoria / conta', aliases: ['categoria', 'conta', 'plano de contas', 'plano contas', 'centro de custo', 'grupo', 'classificacao'] },
  { key: 'doc', label: 'Documento / nº', aliases: ['documento', 'doc', 'numero', 'n', 'nº', 'cupom', 'nota', 'pedido', 'venda', 'id', 'codigo'] },
]

export function findCashHeader(rows: Rows): number {
  let best = 0, bestScore = -1
  for (let i = 0; i < Math.min(15, rows.length - 1); i++) {
    const s = rows[i].reduce((t, h) => t + (CASH_FIELDS.some((f) => f.aliases.includes(norm(h))) ? 1 : 0), 0)
    if (s > bestScore) { best = i; bestScore = s }
  }
  return best
}

export function guessCashMapping(header: string[], data: Rows): Partial<Record<CashField, number>> {
  const cands: { f: CashField; i: number; s: number }[] = []
  header.forEach((h, i) => {
    const n = norm(h), toks = new Set(n.split(' '))
    if (!n) return
    for (const f of CASH_FIELDS) {
      let s = 0
      f.aliases.forEach((a, k) => {
        if (n === a) s = Math.max(s, 200 - k)
        else if (a.includes(' ') && a.split(' ').every((t) => toks.has(t))) s = Math.max(s, 100 - k)
        else if (!a.includes(' ') && a.length >= 4 && toks.has(a)) s = Math.max(s, 80 - k)
      })
      if (s > 0) cands.push({ f: f.key, i, s })
    }
  })
  cands.sort((a, b) => b.s - a.s)
  const map: Partial<Record<CashField, number>> = {}
  const used = new Set<number>()
  for (const c of cands) if (map[c.f] === undefined && !used.has(c.i)) { map[c.f] = c.i; used.add(c.i) }
  // pelo conteúdo: coluna com datas; coluna com valores
  const sample = data.slice(0, 30)
  if (map.date === undefined) header.forEach((_, i) => { if (map.date === undefined && !used.has(i) && sample.filter((r) => parseDate(r[i] ?? '')).length >= Math.max(2, sample.length * 0.7)) { map.date = i; used.add(i) } })
  if (map.amount === undefined && map.in === undefined && map.out === undefined) header.forEach((_, i) => {
    if (map.amount === undefined && !used.has(i) && sample.filter((r) => /[\d]/.test(r[i] ?? '') && normalizeNumber(r[i] ?? '') !== '' && /[,.]\d{2}\b/.test(r[i] ?? '')).length >= Math.max(2, sample.length * 0.7)) { map.amount = i; used.add(i) }
  })
  return map
}

/** dd/mm/aaaa, dd/mm/aa, aaaa-mm-dd (com ou sem hora) e número de data do Excel → AAAA-MM-DD */
export function parseDate(v: string): string | null {
  const t = (v ?? '').trim()
  if (!t) return null
  let m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/)
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])
    return valid(y, Number(m[2]), Number(m[1]))
  }
  m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]))
  if (/^\d{5}(\.\d+)?$/.test(t)) { // Excel: dias desde 30/12/1899
    const n = Math.floor(Number(t))
    if (n > 20000 && n < 80000) { const d = new Date(Date.UTC(1899, 11, 30) + n * 86400000); return d.toISOString().slice(0, 10) }
  }
  return null
}
function valid(y: number, mo: number, d: number) {
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

const OUT_RX = /^(s|sa|saida|saidas|d|deb|debito|sangria|retirada|despesa|pagamento|pago|estorno|devolucao|troco|-)\b/
const IN_RX = /^(e|en|entrada|entradas|c|cred|credito|suprimento|venda|vendas|receita|recebimento|recebido|abertura|reforco|\+)\b/
export function kindOf(v: string): 'in' | 'out' | null {
  const n = norm(v).replace(/\s+/g, ' ')
  if (!n) return (v ?? '').trim() === '-' ? 'out' : (v ?? '').trim() === '+' ? 'in' : null
  if (OUT_RX.test(n)) return 'out'
  if (IN_RX.test(n)) return 'in'
  return null
}

export interface CashRow { line: number; date: string; description: string; amount: number; type: 'receivable' | 'payable'; category: string; method: string; key: string }
export interface CashAnalysis { rows: CashRow[]; skipped: { line: number; reason: string }[]; totalIn: number; totalOut: number; from: string | null; to: string | null }

/** Lê as linhas; agrupar = um lançamento por dia, tipo e forma de pagamento (para arquivos com venda por venda). */
export function analyzeCash(data: Rows, map: Partial<Record<CashField, number>>, firstLine: number, group: boolean): CashAnalysis {
  const get = (r: string[], k: CashField) => (map[k] === undefined ? '' : (r[map[k]!] ?? '').trim())
  const rows: CashRow[] = []
  const skipped: { line: number; reason: string }[] = []
  data.forEach((r, k) => {
    const line = firstLine + k
    const date = parseDate(get(r, 'date'))
    if (!date) { if (r.some((x) => x.trim())) skipped.push({ line, reason: 'sem data' }); return }
    const vin = Number(normalizeNumber(get(r, 'in')) || 0), vout = Number(normalizeNumber(get(r, 'out')) || 0)
    const raw = get(r, 'amount')
    let amount = 0, kind: 'in' | 'out' | null = null
    if (map.in !== undefined || map.out !== undefined) {
      if (Math.abs(vin) > 0.004) { amount = Math.abs(vin); kind = vin < 0 ? 'out' : 'in' }
      else if (Math.abs(vout) > 0.004) { amount = Math.abs(vout); kind = 'out' }
    }
    if (!amount && raw) {
      const n = Number(normalizeNumber(raw) || 0)
      amount = Math.abs(n)
      kind = kindOf(get(r, 'kind')) ?? (n < 0 || /^\s*\(.*\)\s*$/.test(raw) ? 'out' : 'in')
    }
    if (!amount || amount < 0.005) { skipped.push({ line, reason: 'sem valor' }); return }
    const method = get(r, 'method'), doc = get(r, 'doc')
    const desc = [get(r, 'description'), doc ? `nº ${doc}` : '', method ? `(${method})` : ''].filter(Boolean).join(' ').slice(0, 300) || (kind === 'out' ? 'Saída de caixa' : 'Entrada de caixa')
    rows.push({ line, date, description: desc, amount: Math.round(amount * 100) / 100, type: kind === 'out' ? 'payable' : 'receivable', category: get(r, 'category'), method, key: '' })
  })
  let out = rows
  if (group) {
    const by = new Map<string, CashRow>()
    for (const r of rows) {
      const g = `${r.date}|${r.type}|${norm(r.method) || '-'}|${norm(r.category) || '-'}`
      const cur = by.get(g)
      if (cur) cur.amount = Math.round((cur.amount + r.amount) * 100) / 100
      else by.set(g, { ...r, description: `${r.type === 'payable' ? 'Saídas' : 'Entradas'} do caixa${r.method ? ` · ${r.method}` : ''}`, key: '' })
    }
    out = [...by.values()]
  }
  // chave para não duplicar se importar o mesmo arquivo de novo
  const seen = new Map<string, number>()
  for (const r of out) {
    const base = `cx:${r.date}|${r.type}|${r.amount.toFixed(2)}|${norm(r.description).slice(0, 80)}`
    const n = (seen.get(base) ?? 0) + 1; seen.set(base, n)
    r.key = `${base}|${n}`
  }
  const dates = out.map((r) => r.date).sort()
  return {
    rows: out, skipped,
    totalIn: out.filter((r) => r.type === 'receivable').reduce((t, r) => t + r.amount, 0),
    totalOut: out.filter((r) => r.type === 'payable').reduce((t, r) => t + r.amount, 0),
    from: dates[0] ?? null, to: dates[dates.length - 1] ?? null,
  }
}
