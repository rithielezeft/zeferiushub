import { brl, fmtDateTime } from './format'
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
const qty = (n: number) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 })

/** HTML do cupom (não fiscal) na largura da impressora térmica: 58 mm, 80 mm ou folha A4. */
export function receiptHtml(d: ReceiptData, cfg: ReceiptSettings): string {
  const width = cfg.paper === '58' ? 48 : 72
  const fs = cfg.paper === '58' ? 9 : 10.5
  const body = `
    <div class="r">
      ${cfg.show_logo && d.company.logo ? `<div class="c"><img src="${esc(d.company.logo)}" alt="" class="logo"></div>` : ''}
      <div class="c b big">${esc(d.company.name)}</div>
      ${cfg.show_document && d.company.document ? `<div class="c">CNPJ/CPF ${esc(d.company.document)}</div>` : ''}
      ${cfg.show_address && d.company.address ? `<div class="c">${esc(d.company.address)}</div>` : ''}
      ${d.company.phone ? `<div class="c">${esc(d.company.phone)}</div>` : ''}
      <div class="hr"></div>
      <div class="c b">CUPOM NÃO FISCAL</div>
      <div class="row"><span>Venda nº ${d.number}</span><span>${esc(fmtDateTime(d.created_at))}</span></div>
      ${d.client ? `<div>Cliente: ${esc(d.client)}</div>` : ''}
      ${cfg.show_seller && d.seller ? `<div>Vendedor: ${esc(d.seller)}</div>` : ''}
      ${d.status === 'cancelled' ? '<div class="c b">*** VENDA CANCELADA ***</div>' : ''}
      <div class="hr"></div>
      ${d.items.map((i) => `
        <div class="item">${esc(i.description)}</div>
        <div class="row sm"><span>${qty(i.qty)} x ${esc(brl(Number(i.unit_price)))}${Number(i.returned_qty) > 0 ? ` (dev. ${qty(Number(i.returned_qty))})` : ''}</span><span>${esc(brl(Number(i.total)))}</span></div>`).join('')}
      <div class="hr"></div>
      ${Number(d.discount) > 0 ? `<div class="row"><span>Subtotal</span><span>${esc(brl(Number(d.subtotal)))}</span></div><div class="row"><span>Desconto</span><span>- ${esc(brl(Number(d.discount)))}</span></div>` : ''}
      <div class="row b big"><span>TOTAL</span><span>${esc(brl(Number(d.total)))}</span></div>
      <div class="hr"></div>
      ${d.payments.map((p) => `<div class="row"><span>${esc(p.label)}</span><span>${esc(brl(Number(p.amount)))}</span></div>${p.detail ? `<div class="sm">${esc(p.detail)}</div>` : ''}`).join('')}
      ${Number(d.change) > 0 ? `<div class="row b"><span>Troco</span><span>${esc(brl(Number(d.change)))}</span></div>` : ''}
      <div class="hr"></div>
      ${cfg.footer ? `<div class="c">${esc(cfg.footer).replace(/\n/g, '<br>')}</div>` : ''}
      <div class="c sm">Este documento não tem valor fiscal.</div>
    </div>`
  const copies = Array.from({ length: Math.max(1, Math.min(3, cfg.copies || 1)) }, () => body).join('<div class="cut"></div>')
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Cupom ${d.number}</title><style>
    @page { margin: ${cfg.paper === 'a4' ? '12mm' : '0'}; ${cfg.paper === 'a4' ? '' : `size: ${cfg.paper}mm auto;`} }
    * { box-sizing: border-box; } body { margin: 0; color: #000; font-family: 'Courier New', ui-monospace, monospace; font-size: ${fs}pt; }
    .r { width: ${width}mm; margin: ${cfg.paper === 'a4' ? '0 auto' : '0'}; padding: 2mm ${cfg.paper === 'a4' ? '0' : '2mm'}; line-height: 1.3; }
    .c { text-align: center; } .b { font-weight: bold; } .big { font-size: 1.15em; } .sm { font-size: .88em; }
    .row { display: flex; justify-content: space-between; gap: 2mm; } .row span:last-child { white-space: nowrap; }
    .item { margin-top: 1mm; word-break: break-word; }
    .hr { border-top: 1px dashed #000; margin: 1.5mm 0; }
    .logo { max-width: 60%; max-height: 18mm; margin-bottom: 1mm; filter: grayscale(1); }
    .cut { page-break-after: always; height: 6mm; }
  </style></head><body>${copies}</body></html>`
}

/** Imprime sem sair da tela (iframe escondido). Devolve false se o navegador bloquear. */
export function printHtml(html: string): boolean {
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  frame.setAttribute('data-receipt-frame', '1')
  document.body.appendChild(frame)
  const doc = frame.contentDocument
  if (!doc || !frame.contentWindow) { frame.remove(); return false }
  doc.open(); doc.write(html); doc.close()
  const go = () => { try { frame.contentWindow?.focus(); frame.contentWindow?.print() } catch { /* bloqueado */ } setTimeout(() => frame.remove(), 60000) }
  const imgs = Array.from(doc.images)
  if (imgs.length) Promise.all(imgs.map((i) => (i.complete ? null : new Promise((ok) => { i.onload = ok; i.onerror = ok })))).then(() => setTimeout(go, 50))
  else setTimeout(go, 150)
  return true
}
