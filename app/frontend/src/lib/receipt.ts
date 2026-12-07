import { brl } from './format'
import type { ReceiptModel, ReceiptSettings } from './pos'

export interface ReceiptData {
  company: { name: string; document?: string | null; phone?: string | null; address?: string | null; logo?: string | null }
  number: number; created_at: string; status?: string
  items: { description: string; qty: number; unit_price: number; total: number; returned_qty?: number }[]
  subtotal: number; discount: number; total: number; change: number
  payments: { label: string; amount: number; detail?: string }[]
  client?: string | null; seller?: string | null
  clientInfo?: { document?: string | null; phone?: string | null; address?: string | null } | null
}

/** Modelos de notinha. Os de folha (pedido A4 e meia folha A5) ignoram o papel da térmica. */
export const RECEIPT_MODELS: { id: ReceiptModel; name: string; desc: string; paper?: 'a4' | 'a5' }[] = [
  { id: 'classico', name: 'Clássico detalhado', desc: 'Cabeçalho completo, item a item com quantidade e valor e o total em destaque.' },
  { id: 'compacto', name: 'Compacto (economiza papel)', desc: 'Um item por linha e cabeçalho curto. Gasta até metade do papel.' },
  { id: 'grande', name: 'Letra grande', desc: 'Letras maiores e mais fortes, para impressora fraca ou leitura fácil.' },
  { id: 'troca', name: 'Cupom de troca (presente)', desc: 'Sem preços: só os produtos e o prazo para trocar. Para quem compra presente.' },
  { id: 'pedido', name: 'Pedido de venda (folha A4)', desc: 'Folha inteira com tabela dos itens, dados do cliente e campo de assinatura.', paper: 'a4' },
  { id: 'meia', name: 'Meia folha (A5)', desc: 'O pedido em meia folha, bom para impressora comum e bloco A5.', paper: 'a5' },
]
export type PrintPaper = ReceiptSettings['paper'] | 'a5'
export const paperOf = (cfg: ReceiptSettings, model: ReceiptModel = cfg.model): PrintPaper => RECEIPT_MODELS.find((m) => m.id === model)?.paper ?? cfg.paper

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
export const PAPER_MM = { '58': 58, '80': 80, a4: 210, a5: 148 } as const

/** HTML do cupom (não fiscal): térmica 58/80 mm ou folha A4. Preto puro, fonte firme e espaçamento para ler bem. */
export function receiptHtml(d: ReceiptData, cfg: ReceiptSettings, model: ReceiptModel = cfg.model || 'classico'): string {
  if (model === 'pedido' || model === 'meia') return orderSheetHtml(d, cfg, model === 'meia')
  if (model === 'compacto') return compactHtml(d, cfg)
  if (model === 'troca') return exchangeHtml(d, cfg)
  const big = model === 'grande'
  const small = cfg.paper === '58'
  const a4 = cfg.paper === 'a4'
  const base = (small ? 8.6 : a4 ? 11 : 9.8) * (big ? 1.22 : 1)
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
    ${big ? '.items .desc td, .info td, .pay td { font-weight: 700; } .items .nums td { font-size: 1em; } .total { font-size: 1.6em; }' : ''}
    @media screen { body { background: #e5e7eb; padding: 16px 0; } .r { background: #fff; box-shadow: 0 1px 6px rgba(0,0,0,.18); } }
  </style></head><body>${copies}</body></html>`
}

const copiesOf = (body: string, cfg: ReceiptSettings) => Array.from({ length: Math.max(1, Math.min(3, cfg.copies || 1)) }, () => body).join('<div class="cut">✂ - - - - - - - - - - - -</div>')
const thermalCss = (cfg: ReceiptSettings, base: number) => {
  const small = cfg.paper === '58', a4 = cfg.paper === 'a4'
  return `@page { margin: ${a4 ? '15mm' : '0'}; ${a4 ? 'size: A4;' : ''} }
    * { box-sizing: border-box; margin: 0; padding: 0; } html, body { background: #fff; }
    body { color: #000; font-family: Arial, Helvetica, sans-serif; font-size: ${base}pt; line-height: 1.3; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .r { width: ${a4 ? 120 : small ? 50 : 72}mm; margin: 0 auto; padding: ${small ? '3mm 2mm' : a4 ? '0' : '3mm 3.5mm'}; }
    table { width: 100%; border-collapse: collapse; } td { vertical-align: top; } .v { text-align: right; white-space: nowrap; padding-left: 2mm; } .b { font-weight: 700; }
    .cut { text-align: center; font-size: .8em; padding: 5mm 0; page-break-after: always; break-after: page; }
    @media screen { body { background: #e5e7eb; padding: 16px 0; } .r { background: #fff; box-shadow: 0 1px 6px rgba(0,0,0,.18); } }`
}

/** Compacto: cabeçalho de 2 linhas, um item por linha, sem caixas. */
function compactHtml(d: ReceiptData, cfg: ReceiptSettings) {
  const small = cfg.paper === '58'
  const base = small ? 7.8 : cfg.paper === 'a4' ? 10 : 8.8
  const body = `<section class="r">
    <div class="c b up">${esc(d.company.name || '')}</div>
    <div class="c sm">${[cfg.show_document && d.company.document ? docFmt(d.company.document) : '', d.company.phone ? phoneFmt(d.company.phone) : ''].filter(Boolean).map(esc).join(' · ')}</div>
    <div class="line"></div>
    <div class="row sm"><span>Venda nº ${d.number}</span><span>${esc(fullDate(d.created_at))}</span></div>
    ${d.client ? `<div class="sm">Cliente: ${esc(d.client)}</div>` : ''}
    ${d.status === 'cancelled' ? '<div class="c b">*** VENDA CANCELADA ***</div>' : ''}
    <div class="line"></div>
    <table>${d.items.map((i) => `<tr><td>${qty(i.qty)}× ${esc(i.description)}${Number(i.returned_qty) > 0 ? ' <i>(dev.)</i>' : ''}</td><td class="v">${money(i.total)}</td></tr>`).join('')}</table>
    <div class="line"></div>
    ${Number(d.discount) > 0 ? `<div class="row"><span>Desconto</span><span>− ${money(d.discount)}</span></div>` : ''}
    <div class="row tot"><span>TOTAL</span><span>${money(d.total)}</span></div>
    ${d.payments.map((p) => `<div class="row sm"><span>${esc(p.label)}</span><span>${money(p.amount)}</span></div>`).join('')}
    ${Number(d.change) > 0 ? `<div class="row sm b"><span>Troco</span><span>${money(d.change)}</span></div>` : ''}
    ${cfg.footer ? `<div class="line"></div><div class="c sm b">${esc(cfg.footer).replace(/\n/g, '<br>')}</div>` : ''}
    <div class="c xs">Sem valor fiscal${cfg.show_seller && d.seller ? ` · ${esc(d.seller)}` : ''}</div>
  </section>`
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Venda ${d.number}</title><style>${thermalCss(cfg, base)}
    .c { text-align: center; } .up { text-transform: uppercase; font-size: 1.15em; } .sm { font-size: .9em; } .xs { font-size: .75em; margin-top: 1mm; }
    .line { border-top: 0.3mm dashed #000; margin: 1.2mm 0; } .row { display: flex; justify-content: space-between; gap: 2mm; }
    .tot { font-weight: 800; font-size: 1.25em; margin: .5mm 0 1mm; } td { padding: .2mm 0; }
  </style></head><body>${copiesOf(body, cfg)}</body></html>`
}

/** Cupom de troca: sem preços, com o prazo para trocar. */
function exchangeHtml(d: ReceiptData, cfg: ReceiptSettings) {
  const small = cfg.paper === '58'
  const base = small ? 8.6 : cfg.paper === 'a4' ? 11 : 9.8
  const days = Math.max(1, Math.min(365, Number(cfg.exchange_days) || 30))
  const until = new Date(new Date(d.created_at).getTime() + days * 86_400_000).toLocaleDateString('pt-BR')
  const body = `<section class="r">
    ${cfg.show_logo && d.company.logo ? `<img src="${esc(d.company.logo)}" alt="" class="logo">` : ''}
    <div class="c name">${esc(d.company.name || '')}</div>
    ${d.company.phone ? `<div class="c sm">Tel. ${esc(phoneFmt(d.company.phone))}</div>` : ''}
    <div class="title">CUPOM DE TROCA</div>
    <div class="c sm">Venda nº ${String(d.number).padStart(6, '0')} · ${esc(fullDate(d.created_at))}</div>
    <div class="line"></div>
    <table>${d.items.map((i) => `<tr><td class="q">${qty(i.qty)}×</td><td>${esc(i.description)}</td></tr>`).join('')}</table>
    <div class="line"></div>
    <div class="box">Troca até <b>${until}</b><br><span class="sm">(${days} dias) com este cupom e o produto com etiqueta.</span></div>
    ${cfg.footer ? `<div class="c sm b" style="margin-top:2mm">${esc(cfg.footer).replace(/\n/g, '<br>')}</div>` : ''}
  </section>`
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Troca ${d.number}</title><style>${thermalCss(cfg, base)}
    .c { text-align: center; } .sm { font-size: .88em; } .name { font-weight: 800; font-size: 1.4em; text-transform: uppercase; }
    .logo { display: block; max-width: 50%; max-height: 16mm; margin: 0 auto 1.5mm; object-fit: contain; filter: grayscale(1) contrast(1.4); }
    .title { text-align: center; font-weight: 800; letter-spacing: .12em; margin: 3mm 0 1mm; font-size: 1.15em; border: 0.5mm solid #000; padding: 1.2mm; }
    .line { border-top: 0.35mm dashed #000; margin: 2mm 0; } td { padding: .6mm 0; font-weight: 600; } .q { width: 9mm; }
    .box { text-align: center; border: 0.4mm dashed #000; padding: 2mm; border-radius: 1mm; }
  </style></head><body>${copiesOf(body, cfg)}</body></html>`
}

/** Pedido de venda em folha A4 (ou meia folha A5): tabela de itens, cliente e assinatura. */
function orderSheetHtml(d: ReceiptData, cfg: ReceiptSettings, half: boolean) {
  const ci = d.clientInfo ?? {}
  const itemsQty = d.items.reduce((s, i) => s + Number(i.qty), 0)
  const body = `<section class="sheet">
    <header class="top">
      <div class="co">
        ${cfg.show_logo && d.company.logo ? `<img src="${esc(d.company.logo)}" alt="" class="logo">` : ''}
        <div>
          <div class="name">${esc(d.company.name || '')}</div>
          ${cfg.show_document && d.company.document ? `<div>${esc(docFmt(d.company.document))}</div>` : ''}
          ${cfg.show_address && d.company.address ? `<div>${esc(d.company.address)}</div>` : ''}
          ${d.company.phone ? `<div>Tel. ${esc(phoneFmt(d.company.phone))}</div>` : ''}
        </div>
      </div>
      <div class="num"><div class="lbl">PEDIDO DE VENDA</div><div class="n">nº ${String(d.number).padStart(6, '0')}</div><div>${esc(fullDate(d.created_at))}</div></div>
    </header>
    ${d.status === 'cancelled' ? '<div class="stamp">VENDA CANCELADA</div>' : ''}
    <table class="cli">
      <tr><td><span class="k">Cliente</span>${esc(d.client || 'Consumidor')}</td><td><span class="k">CPF/CNPJ</span>${esc(ci.document ? docFmt(ci.document) : '—')}</td><td><span class="k">Telefone</span>${esc(ci.phone ? phoneFmt(ci.phone) : '—')}</td></tr>
      ${ci.address ? `<tr><td colspan="3"><span class="k">Endereço</span>${esc(ci.address)}</td></tr>` : ''}
    </table>
    <table class="it">
      <thead><tr><th class="n">#</th><th class="l">Descrição</th><th>Qtd</th><th>Valor un.</th><th>Total</th></tr></thead>
      <tbody>${d.items.map((i, k) => `<tr><td class="n">${k + 1}</td><td class="l">${esc(i.description)}${Number(i.returned_qty) > 0 ? ` <i>(devolvido ${qty(Number(i.returned_qty))})</i>` : ''}</td><td>${qty(i.qty)}</td><td>${money(i.unit_price)}</td><td class="b">${money(i.total)}</td></tr>`).join('')}</tbody>
    </table>
    <div class="bottom">
      <div class="pays">
        <div class="k">Pagamento</div>
        ${d.payments.map((p) => `<div>${esc(p.label)}: <b>${money(p.amount)}</b>${p.detail ? ` <span class="det">(${esc(p.detail)})</span>` : ''}</div>`).join('')}
        ${Number(d.change) > 0 ? `<div>Troco: <b>${money(d.change)}</b></div>` : ''}
        ${cfg.show_seller && d.seller ? `<div class="sel">Vendedor: ${esc(d.seller)}</div>` : ''}
      </div>
      <table class="sum">
        <tr><td>${qty(itemsQty)} ${itemsQty === 1 ? 'item' : 'itens'} · Subtotal</td><td class="v">${money(d.subtotal)}</td></tr>
        ${Number(d.discount) > 0 ? `<tr><td>Desconto</td><td class="v">− ${money(d.discount)}</td></tr>` : ''}
        <tr class="t"><td>TOTAL</td><td class="v">${money(d.total)}</td></tr>
      </table>
    </div>
    ${cfg.footer ? `<div class="msg">${esc(cfg.footer).replace(/\n/g, '<br>')}</div>` : ''}
    <div class="sign"><div><span></span>Assinatura do cliente</div><div><span></span>${esc(d.company.name || 'Loja')}</div></div>
    <div class="legal">Documento sem valor fiscal</div>
  </section>`
  const copies = Array.from({ length: Math.max(1, Math.min(3, cfg.copies || 1)) }, () => body).join('<div class="pb"></div>')
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Pedido ${d.number}</title><style>
    @page { size: ${half ? 'A5' : 'A4'}; margin: ${half ? '8mm' : '12mm'}; }
    * { box-sizing: border-box; margin: 0; padding: 0; } html, body { background: #fff; }
    body { color: #000; font-family: Arial, Helvetica, sans-serif; font-size: ${half ? 8.6 : 10}pt; line-height: 1.35; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .sheet { width: 100%; max-width: ${half ? 132 : 186}mm; margin: 0 auto; }
    .top { display: flex; justify-content: space-between; gap: 6mm; padding-bottom: 3mm; border-bottom: 0.6mm solid #000; }
    .co { display: flex; gap: 3mm; align-items: center; } .logo { max-height: ${half ? 14 : 20}mm; max-width: ${half ? 28 : 40}mm; object-fit: contain; }
    .name { font-size: 1.4em; font-weight: 800; text-transform: uppercase; }
    .num { text-align: right; white-space: nowrap; } .num .lbl { font-size: .8em; font-weight: 800; letter-spacing: .1em; } .num .n { font-size: 1.5em; font-weight: 800; }
    .stamp { margin-top: 3mm; text-align: center; font-weight: 800; border: 0.6mm solid #000; padding: 1.5mm; letter-spacing: .1em; }
    table { width: 100%; border-collapse: collapse; }
    .cli { margin: 3mm 0; } .cli td { border: 0.3mm solid #000; padding: 1.4mm 2mm; } .k { display: block; font-size: .72em; text-transform: uppercase; letter-spacing: .06em; color: #333; }
    .it th { background: #000; color: #fff; font-size: .78em; text-transform: uppercase; letter-spacing: .05em; padding: 1.5mm 2mm; text-align: right; }
    .it td { padding: 1.4mm 2mm; text-align: right; border-bottom: 0.25mm solid #999; white-space: nowrap; }
    .it .l { text-align: left; white-space: normal; } .it .n { text-align: center; width: 8mm; } .b { font-weight: 700; }
    .bottom { display: flex; justify-content: space-between; gap: 6mm; margin-top: 3mm; } .pays { flex: 1; } .det { font-size: .85em; } .sel { margin-top: 1.5mm; }
    .sum { width: ${half ? 62 : 80}mm; } .sum td { padding: .8mm 0; } .v { text-align: right; white-space: nowrap; }
    .sum .t td { border-top: 0.5mm solid #000; padding-top: 1.5mm; font-size: 1.3em; font-weight: 800; }
    .msg { margin-top: 4mm; text-align: center; font-weight: 700; }
    .sign { display: flex; gap: 10mm; margin-top: ${half ? 9 : 14}mm; } .sign div { flex: 1; text-align: center; font-size: .85em; } .sign span { display: block; border-top: 0.3mm solid #000; margin-bottom: 1mm; }
    .legal { margin-top: 3mm; text-align: center; font-size: .75em; }
    .pb { page-break-after: always; break-after: page; }
    @media screen { body { background: #e5e7eb; padding: 16px; } .sheet { background: #fff; padding: 10mm; box-shadow: 0 1px 6px rgba(0,0,0,.18); margin-bottom: 16px; } }
  </style></head><body>${copies}</body></html>`
}

/** Imprime sem sair da tela. Na térmica (58/80 mm) a página fica do tamanho exato do cupom, então "Salvar como PDF"
 *  e a impressora térmica saem só com o cupom, sem folha branca em volta. Devolve false se o navegador bloquear. */
export function printHtml(html: string, paper: PrintPaper = '80'): boolean {
  const frame = document.createElement('iframe')
  // fora da tela, mas com largura para o navegador medir a altura do cupom
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:420px;height:800px;border:0;visibility:hidden'
  frame.setAttribute('data-receipt-frame', '1')
  document.body.appendChild(frame)
  const doc = frame.contentDocument
  if (!doc || !frame.contentWindow) { frame.remove(); return false }
  doc.open(); doc.write(html); doc.close()
  const go = () => {
    if (paper === '58' || paper === '80') {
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
