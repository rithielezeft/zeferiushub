// PDFs gerados no navegador (pdf-lib): recibo da OS e contrato. Funciona sem servidor
// e sem a janela de impressão — o arquivo é baixado direto.
import { appName } from './env'
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib'

const A4: [number, number] = [595.28, 841.89]
const M = 42 // margem
const SLATE = rgb(0.39, 0.45, 0.55)
const DARK = rgb(0.06, 0.09, 0.16)
const LINE = rgb(0.85, 0.87, 0.9)

// As fontes padrão do PDF usam WinAnsi: troca o que não existe nela
const safe = (s: string) => (s ?? '')
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/−/g, '-')
  .replace(/[^\x09\x0A\x0D\x20-\x7E -ÿ–—•…€·]/g, '')

async function embedImage(doc: PDFDocument, dataUrl: string | null | undefined): Promise<PDFImage | null> {
  if (!dataUrl?.startsWith('data:image/')) return null
  try {
    if (dataUrl.startsWith('data:image/png')) return await doc.embedPng(dataUrl)
    if (dataUrl.startsWith('data:image/jpeg') || dataUrl.startsWith('data:image/jpg')) return await doc.embedJpg(dataUrl)
    // webp e outros: converte para PNG pelo canvas
    const img = await new Promise<HTMLImageElement>((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = dataUrl })
    const c = document.createElement('canvas')
    c.width = img.naturalWidth; c.height = img.naturalHeight
    c.getContext('2d')!.drawImage(img, 0, 0)
    return await doc.embedPng(c.toDataURL('image/png'))
  } catch {
    return null
  }
}

class Writer {
  page!: PDFPage
  y = 0
  constructor(public doc: PDFDocument, public font: PDFFont, public bold: PDFFont) { this.newPage() }
  newPage() { this.page = this.doc.addPage(A4); this.y = A4[1] - M }
  ensure(h: number) { if (this.y - h < M) this.newPage() }
  width(t: string, size: number, b = false) { return (b ? this.bold : this.font).widthOfTextAtSize(safe(t), size) }
  wrap(t: string, size: number, maxW: number, b = false): string[] {
    const out: string[] = []
    for (const para of safe(t).split('\n')) {
      if (!para.trim()) { out.push(''); continue }
      let line = ''
      for (const word of para.split(/(\s+)/)) {
        const tryLine = line + word
        if (this.width(tryLine, size, b) > maxW && line.trim()) { out.push(line.trimEnd()); line = word.trimStart() }
        else line = tryLine
      }
      out.push(line.trimEnd())
    }
    return out
  }
  text(t: string, o: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; x?: number; maxW?: number; align?: 'left' | 'right' | 'center'; gap?: number } = {}) {
    const size = o.size ?? 10, x = o.x ?? M, maxW = o.maxW ?? A4[0] - M - x
    for (const line of this.wrap(t, size, maxW, o.bold)) {
      this.ensure(size + 4)
      const w = this.width(line, size, o.bold)
      const lx = o.align === 'right' ? x + maxW - w : o.align === 'center' ? x + (maxW - w) / 2 : x
      this.page.drawText(line, { x: lx, y: this.y - size, size, font: o.bold ? this.bold : this.font, color: o.color ?? DARK })
      this.y -= size + (o.gap ?? 4)
    }
  }
  rule(color = LINE, dashed = false) {
    this.ensure(8)
    this.page.drawLine({ start: { x: M, y: this.y - 3 }, end: { x: A4[0] - M, y: this.y - 3 }, thickness: 0.7, color, dashArray: dashed ? [3, 3] : undefined })
    this.y -= 10
  }
  space(h: number) { this.y -= h }
}

async function newDoc(title: string) {
  const doc = await PDFDocument.create()
  doc.setTitle(safe(title))
  doc.setProducer(appName())
  const w = new Writer(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold))
  return { doc, w }
}

export interface ReceiptPdf {
  company: { name: string; document?: string | null; address?: string | null; phone?: string | null; email?: string | null; logo?: string | null }
  number: number
  date: string
  client: { name: string; code?: string; document?: string | null; address?: string | null }
  assetLabel?: string
  assetTitle?: string | null
  items: { description: string; qty: string; value: string }[]
  total: string
  notes?: string | null
  declaration: string
  signature?: string | null
  signedLine?: string
}

export async function receiptPdf(r: ReceiptPdf): Promise<Blob> {
  const { doc, w } = await newDoc(`Recibo ${r.number} - ${r.company.name}`)
  const logo = await embedImage(doc, r.company.logo)
  const top = w.y
  let textX = M
  if (logo) {
    const s = Math.min(56 / logo.width, 56 / logo.height)
    w.page.drawImage(logo, { x: M, y: top - logo.height * s, width: logo.width * s, height: logo.height * s })
    textX = M + 66
  }
  w.text(r.company.name, { size: 14, bold: true, x: textX, maxW: 300 })
  for (const l of [r.company.document ? `CPF/CNPJ ${r.company.document}` : '', r.company.address ?? '', [r.company.phone, r.company.email].filter(Boolean).join(' · ')])
    if (l) w.text(l, { size: 9, color: SLATE, x: textX, maxW: 300, gap: 2 })
  const leftBottom = w.y
  w.y = top
  w.text('RECIBO DE SERVIÇO', { size: 9, bold: true, color: SLATE, align: 'right' })
  w.text(`Nº ${r.number}`, { size: 16, bold: true, align: 'right' })
  w.text(r.date, { size: 9, color: SLATE, align: 'right' })
  w.y = Math.min(leftBottom, w.y, top - 62)
  w.rule()

  w.text(`Cliente: ${r.client.name}${r.client.code ? ` (${r.client.code})` : ''}`, { size: 10, bold: true })
  if (r.client.document) w.text(`CPF/CNPJ: ${r.client.document}`, { size: 10 })
  if (r.client.address) w.text(`Endereço: ${r.client.address}`, { size: 10 })
  if (r.assetTitle) w.text(`${r.assetLabel ?? 'Item'}: ${r.assetTitle}`, { size: 10 })
  w.space(6)

  // tabela de itens
  const colQ = A4[0] - M - 150, colV = A4[0] - M - 80
  w.ensure(20)
  w.page.drawText('Descrição', { x: M, y: w.y - 9, size: 9, font: w.bold, color: SLATE })
  w.page.drawText('Qtd.', { x: colQ + 30, y: w.y - 9, size: 9, font: w.bold, color: SLATE })
  w.page.drawText('Valor', { x: A4[0] - M - w.width('Valor', 9, true), y: w.y - 9, size: 9, font: w.bold, color: SLATE })
  w.y -= 14
  w.rule()
  for (const it of r.items) {
    const lines = w.wrap(it.description, 10, colQ - M - 10)
    w.ensure(lines.length * 14 + 4)
    const y0 = w.y
    lines.forEach((ln, i) => w.page.drawText(ln, { x: M, y: y0 - 10 - i * 14, size: 10, font: w.font, color: DARK }))
    w.page.drawText(safe(it.qty), { x: colQ + 30, y: y0 - 10, size: 10, font: w.font, color: DARK })
    w.page.drawText(safe(it.value), { x: A4[0] - M - w.width(it.value, 10), y: y0 - 10, size: 10, font: w.font, color: DARK })
    w.y = y0 - lines.length * 14 - 4
    void colV
  }
  w.rule()
  w.ensure(20)
  w.page.drawText('Total', { x: M, y: w.y - 12, size: 13, font: w.bold, color: DARK })
  w.page.drawText(safe(r.total), { x: A4[0] - M - w.width(r.total, 13, true), y: w.y - 12, size: 13, font: w.bold, color: DARK })
  w.y -= 26

  if (r.notes) { w.text(r.notes, { size: 9, color: SLATE }); w.space(4) }
  w.text(r.declaration, { size: 10 })
  w.space(18)

  const sig = await embedImage(doc, r.signature)
  if (sig) {
    const s = Math.min(180 / sig.width, 50 / sig.height)
    w.ensure(sig.height * s + 30)
    w.page.drawImage(sig, { x: M, y: w.y - sig.height * s, width: sig.width * s, height: sig.height * s })
    w.y -= sig.height * s + 4
  } else {
    w.space(24)
  }
  w.ensure(24)
  w.page.drawLine({ start: { x: M, y: w.y }, end: { x: M + 220, y: w.y }, thickness: 0.7, color: SLATE })
  w.y -= 4
  w.text(r.signedLine || r.client.name, { size: 9, color: SLATE })
  return new Blob([await doc.save()], { type: 'application/pdf' })
}

/** Documento de texto corrido (contrato) com logo opcional no topo. */
export async function textPdf(title: string, body: string, logo?: string | null): Promise<Blob> {
  const { doc, w } = await newDoc(title)
  const img = await embedImage(doc, logo)
  if (img) {
    const s = Math.min(140 / img.width, 48 / img.height)
    w.page.drawImage(img, { x: M, y: w.y - img.height * s, width: img.width * s, height: img.height * s })
    w.y -= img.height * s + 14
  }
  const lines = body.split('\n')
  for (const ln of lines) {
    const isHeading = /^[0-9]+\.\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ ]+$/.test(ln.trim()) || (ln.trim().length > 0 && ln.trim() === ln.trim().toUpperCase() && /[A-Z]/.test(ln) && ln.trim().length < 90)
    if (!ln.trim()) { w.space(6); continue }
    w.text(ln, { size: isHeading ? 10.5 : 10, bold: isHeading, gap: 3.5 })
  }
  // numera as páginas
  const pages = doc.getPages()
  pages.forEach((p, i) => p.drawText(`${i + 1}/${pages.length}`, { x: A4[0] - M - 20, y: 20, size: 8, font: w.font, color: SLATE }))
  return new Blob([await doc.save()], { type: 'application/pdf' })
}
