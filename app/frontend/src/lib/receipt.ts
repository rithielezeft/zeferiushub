import { brl } from './format'
import type { ReceiptSettings } from './pos'

export interface ReceiptData {
  company: { name: string; document?: string | null; phone?: string | null; address?: string | null; logo?: string | null }
  number: number; created_at: string; status?: string
  items: { description: string; qty: number; unit_price: number; total: number; returned_qty?: number }[]
  subtotal: number; discount: number; total: number; change: number
  payments: { label: string; amount: number; detail?: string }[]
  client?: string | null; seller?: string | null
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))
const fullDate = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '')
const qty = (n: number) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 })
const money = (n: number) => esc(brl(Number(n)))
const docFmt = (d: string) => {
  const n = d.replace(/\D/g, '')
  if (n.length === 14) return `CNPJ ${n.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')}`
  if (n.length === 11) return `CPF ${n.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')}`
  return d
}
const phoneFmt = (p: string) => {
  const n = p.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '')
  if (n.length === 11) return n.replace(/^(\d{2})(\d{5})(\d{4})$/, '($1) $2-$3')
  if (n.length === 10) return n.replace(/^(\d{2})(\d{4})(\d{4})$/, '($1) $2-$3')
  return p
}

/** Larguras úteis do papel (a impressora térmica perde ~4 mm de cada lado). */
export const PAPER_MM = { '58': 58, '80': 80, a4: 210 } as const

/** HTML do cupom (não fiscal): térmica 58/80 mm ou folha A4. Preto puro, fonte firme e espaçamento para ler bem. */
export function receiptHtml(d: ReceiptData, cfg: ReceiptSettings): string {
  const small = cfg.paper === '58'
  const a4 = cfg.paper === 'a4'
  const base = small ? 8.6 : a4 ? 11 : 9.8
  const cancelled = d.status === 'cancelled'
  const itemsQty = d.items.reduce((s, i) => s + Number(i.qty), 0)
  const body = `
    <section class="r">
      <header class="head">
        ${cfg.show_logo && d.company.logo ? `<img src="${esc(d.company.logo)}" alt="" class="logo">` : ''}
        <div class="name">${esc(d.company.name || '')}</div>
        ${cfg.show_document && d.company.document ? `<div class="meta">${esc(docFmt(d.company.document))}</div>` : ''}
        ${cfg.show_address && d.company.address ? `<div class="meta">${esc(d.company.address)}</div>` : ''}
        ${d.company.phone ? `<div class="meta">Tel. ${esc(phoneFmt(d.company.phone))}</div>` : ''}
      </header>

      <div class="title">COMPROVANTE DE VENDA</div>
      <div class="sub">Cupom não fiscal</div>

      <table class="info">
        <tr><td>Venda</td><td class="v b">nº ${String(d.number).padStart(6, '0')}</td></tr>
        <tr><td>Data</td><td class="v">${esc(fullDate(d.created_at))}</td></tr>
        ${d.client ? `<tr><td>Cliente</td><td class="v">${esc(d.client)}</td></tr>` : ''}
        ${cfg.show_seller && d.seller ? `<tr><td>Vendedor</td><td class="v">${esc(d.seller)}</td></tr>` : ''}
      </table>
      ${cancelled ? '<div class="stamp">VENDA CANCELADA</div>' : ''}

      <div class="rule"></div>
      <table class="items">
        <thead><tr><th class="l">Item</th><th>Qtd × Valor</th><th>Total</th></tr></thead>
        <tbody>
          ${d.items.map((i) => `
            <tr class="desc"><td colspan="3">${esc(i.description)}</td></tr>
            <tr class="nums"><td></td><td>${qty(i.qty)} × ${money(i.unit_price)}</td><td class="b">${money(i.total)}</td></tr>
            ${Number(i.returned_qty) > 0 ? `<tr class="nums ret"><td colspan="3">Devolvido: ${qty(Number(i.returned_qty))}</td></tr>` : ''}`).join('')}
        </tbody>
      </table>
      <div class="rule"></div>

      <table class="sum">
        <tr><td>${qty(itemsQty)} ${itemsQty === 1 ? 'item' : 'itens'}</td><td class="v">${Number(d.discount) > 0 ? money(d.subtotal) : ''}</td></tr>
        ${Number(d.discount) > 0 ? `<tr><td>Desconto</td><td class="v">− ${money(d.discount)}</td></tr>` : ''}
      </table>
      <div class="total"><span>TOTAL</span><span>${money(d.total)}</span></div>

      <div class="sect">Pagamento</div>
      <table class="pay">
        ${d.payments.map((p) => `<tr><td class="b">${esc(p.label)}</td><td class="v b">${money(p.amount)}</td></tr>${p.detail ? `<tr class="det"><td colspan="2">${esc(p.detail)}</td></tr>` : ''}`).join('')}
        ${Number(d.change) > 0 ? `<tr class="chg"><td class="b">Troco</td><td class="v b">${money(d.change)}</td></tr>` : ''}
      </table>

      <footer class="foot">
        ${cfg.footer ? `<div class="msg">${esc(cfg.footer).replace(/\n/g, '<br>')}</div>` : ''}
        <div class="legal">Documento sem valor fiscal</div>
      </footer>
    </section>`
  const copies = Array.from({ length: Math.max(1, Math.min(3, cfg.copies || 1)) }, () => body).join('<div class="cut">✂ - - - - - - - - - - - -</div>')
  const width = a4 ? 120 : small ? 50 : 72
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Venda ${d.number}</title><style>
    @page { margin: ${a4 ? '15mm' : '0'}; ${a4 ? 'size: A4;' : ''} }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { background: #fff; }
    body { color: #000; font-family: 'Arial', 'Helvetica Neue', Helvetica, 'Roboto', sans-serif; font-size: ${base}pt; line-height: 1.32;
           -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .r { width: ${width}mm; margin: 0 auto; padding: ${small ? '3mm 2mm' : a4 ? '0' : '4mm 3.5mm'}; }
    .head { text-align: center; padding-bottom: 2.5mm; border-bottom: 0.5mm solid #000; }
    .logo { display: block; max-width: 55%; max-height: ${small ? 14 : 18}mm; margin: 0 auto 1.8mm; object-fit: contain; filter: grayscale(1) contrast(1.4); }
    .name { font-size: 1.55em; font-weight: 800; letter-spacing: .01em; text-transform: uppercase; line-height: 1.15; word-break: break-word; }
    .meta { font-size: .9em; margin-top: .6mm; }
    .title { text-align: center; font-weight: 800; font-size: ${small ? '1em' : '1.12em'}; letter-spacing: ${small ? '.02em' : '.08em'}; margin-top: 3mm; white-space: nowrap; }
    .sub { text-align: center; font-size: .82em; margin-bottom: 2.2mm; }
    table { width: 100%; border-collapse: collapse; }
    td, th { vertical-align: top; }
    .v { text-align: right; white-space: nowrap; padding-left: 2mm; }
    .b { font-weight: 700; }
    .info td { padding: .35mm 0; }
    .info td:first-child { width: 22mm; }
    .stamp { margin: 2mm 0; text-align: center; font-weight: 800; border: 0.6mm solid #000; padding: 1.2mm; letter-spacing: .1em; }
    .rule { border-top: 0.35mm dashed #000; margin: 2.2mm 0; }
    .items th { font-size: .78em; text-transform: uppercase; letter-spacing: .05em; text-align: right; padding-bottom: 1.2mm; border-bottom: 0.3mm solid #000; }
    .items th.l { text-align: left; }
    .items .desc td { padding-top: 1.6mm; font-weight: 600; word-break: break-word; }
    .items .nums td { text-align: right; white-space: nowrap; font-size: .95em; }
    .items .nums td:nth-child(2) { padding-right: 2mm; }
    .items .ret td { text-align: left; font-style: italic; font-size: .85em; }
    .sum td { padding: .3mm 0; }
    .total { display: flex; justify-content: space-between; align-items: baseline; margin: 2mm 0 1mm; padding: 2mm 2.5mm;
             background: #000; color: #fff; font-weight: 800; font-size: 1.45em; border-radius: 1mm; }
    .sect { margin-top: 3mm; font-size: .8em; font-weight: 800; text-transform: uppercase; letter-spacing: .08em; border-bottom: 0.3mm solid #000; padding-bottom: .8mm; margin-bottom: 1mm; }
    .pay td { padding: .5mm 0; }
    .pay .det td { font-size: .86em; padding-top: 0; padding-bottom: 1mm; }
    .pay .chg td { border-top: 0.3mm dashed #000; padding-top: 1.2mm; font-size: 1.1em; }
    .foot { text-align: center; margin-top: 4mm; padding-top: 2.5mm; border-top: 0.5mm solid #000; }
    .msg { font-weight: 700; font-size: 1.02em; margin-bottom: 1.5mm; }
    .legal { font-size: .78em; letter-spacing: .03em; }
    .cut { text-align: center; font-size: .8em; padding: 5mm 0; page-break-after: always; break-after: page; }
    @media screen { body { background: #e5e7eb; padding: 16px 0; } .r { background: #fff; box-shadow: 0 1px 6px rgba(0,0,0,.18); } }
  </style></head><body>${copies}</body></html>`
}

/** Imprime sem sair da tela. Na térmica (58/80 mm) a página fica do tamanho exato do cupom, então "Salvar como PDF"
 *  e a impressora térmica saem só com o cupom, sem folha branca em volta. Devolve false se o navegador bloquear. */
export function printHtml(html: string, paper: ReceiptSettings['paper'] = '80'): boolean {
  const frame = document.createElement('iframe')
  // fora da tela, mas com largura para o navegador medir a altura do cupom
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:420px;height:800px;border:0;visibility:hidden'
  frame.setAttribute('data-receipt-frame', '1')
  document.body.appendChild(frame)
  const doc = frame.contentDocument
  if (!doc || !frame.contentWindow) { frame.remove(); return false }
  doc.open(); doc.write(html); doc.close()
  const go = () => {
    if (paper !== 'a4') {
      // sem o fundo cinza de pré-visualização e com a página do tamanho do conteúdo
      const st = doc.createElement('style')
      st.textContent = 'body{background:#fff!important;padding:0!important}.r{box-shadow:none!important}.cut{height:0;padding:0;overflow:hidden;font-size:0}'
      doc.head.appendChild(st)
      // cada via numa página do tamanho do cupom
      const one = doc.querySelector('.r') as HTMLElement | null
      const hMm = Math.ceil(((one?.getBoundingClientRect().height ?? doc.documentElement.scrollHeight) * 25.4) / 96) + 3
      const page = doc.createElement('style')
      page.textContent = `@page { size: ${PAPER_MM[paper]}mm ${Math.max(60, hMm)}mm; margin: 0; }`
      doc.head.appendChild(page)
    }
    try { frame.contentWindow?.focus(); frame.contentWindow?.print() } catch { /* bloqueado */ }
    setTimeout(() => frame.remove(), 60000)
  }
  const imgs = Array.from(doc.images)
  if (imgs.length) Promise.all(imgs.map((i) => (i.complete ? null : new Promise((ok) => { i.onload = ok; i.onerror = ok })))).then(() => setTimeout(go, 50))
  else setTimeout(go, 150)
  return true
}
