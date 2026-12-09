// Leitura de planilhas no navegador, sem bibliotecas: CSV (vírgula, ponto e vírgula ou tab) e Excel .xlsx.
// O .xlsx é um zip de XMLs: lemos o diretório do zip, descompactamos com DecompressionStream
// e pegamos a primeira aba (sheet1) com os textos compartilhados.

export type Rows = string[][]

export async function readSpreadsheet(file: File): Promise<Rows> {
  const name = file.name.toLowerCase()
  const buf = new Uint8Array(await file.arrayBuffer())
  if (name.endsWith('.xlsx') || (buf[0] === 0x50 && buf[1] === 0x4b)) return readXlsx(buf)
  if (name.endsWith('.xls')) throw new Error('Arquivo .xls antigo: abra no Excel e salve como .xlsx ou .csv.')
  return parseCsv(decodeText(buf))
}

function decodeText(buf: Uint8Array) {
  const utf8 = new TextDecoder('utf-8').decode(buf)
  // planilhas salvas pelo Excel em português costumam vir em Windows-1252
  return utf8.includes('�') ? new TextDecoder('windows-1252').decode(buf) : utf8.replace(/^﻿/, '')
}

export function parseCsv(text: string, forceSep?: string): Rows {
  const first = text.split(/\r?\n/, 5).join('\n')
  const count = (ch: string) => first.split(ch).length - 1
  const sep = forceSep ?? [';', ',', '\t', '|'].sort((a, b) => count(b) - count(a))[0]
  const rows: Rows = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === sep) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += c
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some((x) => x !== ''))
}

// ---------------------------------------------------------------- zip / xlsx
async function unzip(buf: Uint8Array, wanted: (name: string) => boolean): Promise<Map<string, string>> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) throw new Error('Arquivo .xlsx inválido.')
  const entries = dv.getUint16(eocd + 10, true)
  let p = dv.getUint32(eocd + 16, true)
  const out = new Map<string, string>()
  for (let n = 0; n < entries; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break
    const method = dv.getUint16(p + 10, true)
    const csize = dv.getUint32(p + 20, true)
    const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true)
    const local = dv.getUint32(p + 42, true)
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nlen))
    p += 46 + nlen + elen + clen
    if (!wanted(name)) continue
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true)
    const data = buf.subarray(start, start + csize)
    let bytes: Uint8Array
    if (method === 0) bytes = data
    else if (method === 8) {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
      bytes = new Uint8Array(await new Response(stream).arrayBuffer())
    } else throw new Error('Compactação do .xlsx não suportada. Salve como .csv.')
    out.set(name, new TextDecoder().decode(bytes))
  }
  return out
}

const colIndex = (ref: string) => {
  const letters = ref.replace(/[0-9]/g, '')
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

async function readXlsx(buf: Uint8Array): Promise<Rows> {
  const files = await unzip(buf, (n) => n === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n) || n === 'xl/workbook.xml' || n === 'xl/_rels/workbook.xml.rels')
  const parser = new DOMParser()
  const shared: string[] = []
  const ss = files.get('xl/sharedStrings.xml')
  if (ss) {
    const doc = parser.parseFromString(ss, 'application/xml')
    for (const si of Array.from(doc.getElementsByTagName('si'))) shared.push(Array.from(si.getElementsByTagName('t')).map((t) => t.textContent ?? '').join(''))
  }
  // primeira aba visível do livro
  let sheetPath = ''
  const wb = files.get('xl/workbook.xml'), rels = files.get('xl/_rels/workbook.xml.rels')
  if (wb && rels) {
    const first = parser.parseFromString(wb, 'application/xml').getElementsByTagName('sheet')[0]
    const rid = first?.getAttribute('r:id') ?? first?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')
    const rel = Array.from(parser.parseFromString(rels, 'application/xml').getElementsByTagName('Relationship')).find((r) => r.getAttribute('Id') === rid)
    const target = rel?.getAttribute('Target')
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`
  }
  const sheetXml = files.get(sheetPath) ?? [...files.entries()].filter(([k]) => k.startsWith('xl/worksheets/')).sort()[0]?.[1]
  if (!sheetXml) throw new Error('Não encontramos nenhuma aba na planilha.')
  const doc = parser.parseFromString(sheetXml, 'application/xml')
  const rows: Rows = []
  for (const r of Array.from(doc.getElementsByTagName('row'))) {
    const row: string[] = []
    for (const c of Array.from(r.getElementsByTagName('c'))) {
      const idx = colIndex(c.getAttribute('r') ?? '')
      const t = c.getAttribute('t')
      const v = c.getElementsByTagName('v')[0]?.textContent ?? ''
      const val = t === 's' ? shared[Number(v)] ?? '' : t === 'inlineStr' ? Array.from(c.getElementsByTagName('t')).map((x) => x.textContent ?? '').join('') : t === 'b' ? (v === '1' ? 'Sim' : 'Não') : v
      if (idx >= 0) row[idx] = val
    }
    rows.push(Array.from(row, (x) => (x ?? '').trim()))
  }
  return rows.filter((r) => r.some((x) => x !== ''))
}

/** "1.234,56" / "1234.56" / "R$ 12,90" → "1234.56" (texto, para o banco). */
export function normalizeNumber(v: string): string {
  let s = (v ?? '').replace(/[^\d,.-]/g, '')
  if (!s) return ''
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  else if (s.includes(',')) s = s.replace(',', '.')
  return /^-?\d+(\.\d+)?$/.test(s) ? s : ''
}

export function toCsv(rows: string[][]) {
  return rows.map((r) => r.map((v) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(';')).join('\r\n')
}
