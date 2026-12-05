import { useMemo, useState } from 'react'
import { Printer, Search, Tag } from 'lucide-react'
import { useAuth } from '../auth/AuthProvider'
import { brl } from '../lib/format'
import { barcodeSvg } from '../lib/barcode'
import { productCode, type Product } from '../pages/Stock'
import { Alert, Button, Field, Input, Modal, Select } from './ui'

const SIZES = {
  p: { label: 'Pequena 50 × 30 mm (gôndola/arara)', w: 50, h: 30, bar: 11 },
  m: { label: 'Média 60 × 40 mm', w: 60, h: 40, bar: 15 },
  g: { label: 'Grande 100 × 50 mm', w: 100, h: 50, bar: 20 },
} as const
type Size = keyof typeof SIZES
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))

/** Etiquetas com código de barras e preço, impressas em folha A4 ou impressora de etiqueta. */
export function LabelPrintModal({ products, initial, onClose }: { products: Product[]; initial?: Product | null; onClose: () => void }) {
  const { current } = useAuth()
  const [q, setQ] = useState('')
  const [qty, setQty] = useState<Record<string, string>>(() => (initial ? { [initial.id]: '1' } : {}))
  const [size, setSize] = useState<Size>('p')
  const [showPrice, setShowPrice] = useState(true)
  const [showStore, setShowStore] = useState(true)
  const [err, setErr] = useState('')
  const active = products.filter((p) => p.active)
  const t = q.trim().toLowerCase()
  const shown = useMemo(() => active.filter((p) => !t || p.name.toLowerCase().includes(t) || p.barcode?.includes(t) || p.sku?.toLowerCase().includes(t)).slice(0, 80), [active, t])
  const chosen = active.filter((p) => Math.floor(Number(qty[p.id] || 0)) > 0)
  const total = chosen.reduce((s, p) => s + Math.floor(Number(qty[p.id])), 0)
  const codeOf = (p: Product) => p.barcode || productCode(p.number)
  const attrs = (p: Product) => Object.entries(p.attributes ?? {}).filter(([, v]) => v).map(([, v]) => v).slice(0, 2).join(' · ')

  function print() {
    if (!chosen.length) return setErr('Escolha a quantidade de etiquetas de pelo menos um produto.')
    if (total > 2000) return setErr('No máximo 2.000 etiquetas por vez.')
    const s = SIZES[size]
    const labels = chosen.flatMap((p) => Array.from({ length: Math.floor(Number(qty[p.id])) }, () => p)).map((p) => `
      <div class="l">
        ${showStore ? `<div class="s">${esc(current?.tenant.name ?? '')}</div>` : ''}
        <div class="n">${esc(p.name)}</div>
        ${attrs(p) ? `<div class="a">${esc(attrs(p))}</div>` : ''}
        <div class="b">${barcodeSvg(codeOf(p), 40)}</div>
        <div class="f"><span class="c">${esc(codeOf(p))}</span>${showPrice ? `<span class="p">${esc(brl(Number(p.price)))}</span>` : ''}</div>
      </div>`).join('')
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Etiquetas</title><style>
      @page { margin: 6mm; }
      * { box-sizing: border-box; } body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #000; }
      .g { display: flex; flex-wrap: wrap; gap: 2mm; }
      .l { width: ${s.w}mm; height: ${s.h}mm; border: 0.2mm dashed #bbb; padding: 1.5mm 2mm; display: flex; flex-direction: column; overflow: hidden; break-inside: avoid; page-break-inside: avoid; }
      .s { font-size: 6pt; text-transform: uppercase; letter-spacing: .5px; color: #444; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .n { font-size: ${size === 'p' ? 7.5 : 9}pt; font-weight: bold; line-height: 1.1; max-height: 2.2em; overflow: hidden; }
      .a { font-size: 6.5pt; color: #333; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .b { flex: 1; min-height: 0; display: flex; align-items: flex-end; padding-top: .8mm; }
      .b svg { width: 100%; height: ${s.bar}mm; }
      .f { display: flex; justify-content: space-between; align-items: baseline; gap: 2mm; }
      .c { font-size: 6.5pt; font-family: monospace; } .p { font-size: ${size === 'p' ? 10 : 13}pt; font-weight: bold; }
    </style></head><body><div class="g">${labels}</div></body></html>`
    const frame = document.createElement('iframe')
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
    document.body.appendChild(frame)
    const doc = frame.contentDocument
    if (!doc || !frame.contentWindow) { frame.remove(); return setErr('O navegador bloqueou a impressão.') }
    doc.open(); doc.write(html); doc.close()
    setTimeout(() => { try { frame.contentWindow?.focus(); frame.contentWindow?.print() } catch { setErr('Não foi possível abrir a impressão.') } setTimeout(() => frame.remove(), 60000) }, 300)
  }

  return (
    <Modal open wide title="Imprimir etiquetas" onClose={onClose}>
      <div className="flex flex-col gap-3" data-testid="labels-modal">
        <div className="grid gap-2 sm:grid-cols-3">
          <Field label="Tamanho"><Select value={size} onChange={(e) => setSize(e.target.value as Size)}>{Object.entries(SIZES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select></Field>
          <label className="flex items-center gap-2 self-end rounded-lg border border-slate-200 px-3 py-2.5 text-sm"><input type="checkbox" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} /> Mostrar preço</label>
          <label className="flex items-center gap-2 self-end rounded-lg border border-slate-200 px-3 py-2.5 text-sm"><input type="checkbox" checked={showStore} onChange={(e) => setShowStore(e.target.checked)} /> Nome da loja</label>
        </div>
        <div className="flex gap-2">
          <label className="flex flex-1 items-center gap-2 rounded-lg border border-slate-300 px-3"><Search size={16} className="text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar produto ou código" className="min-h-[44px] flex-1 bg-transparent text-sm outline-none" style={{ background: 'transparent' }} /></label>
          <Button variant="secondary" onClick={() => setQty(Object.fromEntries(shown.filter((p) => Number(p.stock_qty) > 0).map((p) => [p.id, String(Math.floor(Number(p.stock_qty)))])))} title="Uma etiqueta para cada peça em estoque">Uma por peça</Button>
        </div>
        <ul className="max-h-[45vh] divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
          {shown.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-3 py-2">
              <Tag size={16} className="shrink-0 text-slate-400" />
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{p.name}</span><span className="block text-xs text-slate-500">{codeOf(p)} · {brl(Number(p.price))} · estoque {Number(p.stock_qty).toLocaleString('pt-BR')}</span></span>
              <Input className="w-20 text-right" inputMode="numeric" placeholder="0" value={qty[p.id] ?? ''} onChange={(e) => setQty((x) => ({ ...x, [p.id]: e.target.value.replace(/\D/g, '') }))} aria-label={`Etiquetas de ${p.name}`} data-testid="label-qty" />
            </li>
          ))}
          {shown.length === 0 && <li className="p-4 text-center text-sm text-slate-500">Nenhum produto.</li>}
        </ul>
        {chosen.length > 0 && (
          <div className="flex items-center gap-3 rounded-lg bg-slate-50 p-3">
            <div className="rounded border border-dashed border-slate-300 bg-white p-1.5" style={{ width: 150 }} aria-hidden dangerouslySetInnerHTML={{ __html: barcodeSvg(codeOf(chosen[0]), 34).replace('<svg ', '<svg style="width:100%;height:34px" ') }} />
            <p className="text-sm"><b data-testid="labels-total">{total}</b> {total === 1 ? 'etiqueta' : 'etiquetas'} de {chosen.length} {chosen.length === 1 ? 'produto' : 'produtos'}. O código funciona no leitor do caixa.</p>
          </div>
        )}
        {err && <Alert>{err}</Alert>}
        <Button onClick={print} disabled={!total} data-testid="labels-print"><Printer size={16} /> Imprimir etiquetas</Button>
      </div>
    </Modal>
  )
}
