import { useEffect, useState } from 'react'
import { Download, Package, Plus, Printer, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { brl, fmtDate, fmtDateTime, num } from '../lib/format'
import SignaturePad from './SignaturePad'
import { receiptPdf } from '../lib/pdf'
import { saveFile } from '../lib/download'
import { Alert, Button, Field, Input, Modal, Select, Textarea } from './ui'

export interface CostLine { description: string; kind: string; qty: number; cost: number; price: number; product_id?: string | null }
export const COST_KINDS = ['Material / peça', 'Mão de obra terceirizada', 'Deslocamento', 'Outros']

export interface ClosableOrder {
  id: string
  number: number
  title: string
  description: string | null
  client_id: string
  order_type: string | null
  service_type?: string | null
  asset_id: string | null
  amount: number | null
  costs?: CostLine[] | null
  closing_notes?: string | null
  signature: string | null
  signed_by: string | null
  signed_at: string | null
  finished_at: string | null
  materials: string | null
}

/** Valor cobrado = serviço (amount) + itens repassados ao cliente; custo = soma dos custos internos. */
export function orderTotals(o: { amount: number | null; costs?: CostLine[] | null }) {
  const lines = o.costs ?? []
  const charged = lines.reduce((s, l) => s + num(l.qty) * num(l.price), 0)
  const cost = lines.reduce((s, l) => s + num(l.qty) * num(l.cost), 0)
  const service = Number(o.amount ?? 0)
  return { service, charged, total: service + charged, cost, margin: service + charged - cost }
}

/** Fechar a OS: custos, valor do serviço, observações e assinatura opcional. */
export function CloseOrderModal({ order, clientName, onClose }: { order: ClosableOrder; clientName?: string; onClose: (changed?: boolean) => void }) {
  const { current, access } = useAuth()
  const [lines, setLines] = useState<{ description: string; kind: string; qty: string; cost: string; price: string; product_id?: string | null }[]>(
    (order.costs ?? []).length
      ? (order.costs ?? []).map((l) => ({ description: l.description, kind: l.kind, qty: String(l.qty), cost: String(l.cost), price: String(l.price), product_id: l.product_id ?? null }))
      : [{ description: '', kind: COST_KINDS[0], qty: '1', cost: '', price: '' }],
  )
  // peças e materiais do Estoque: ao escolher, preenche custo/preço e dá baixa quando a OS for concluída
  const [products, setProducts] = useState<{ id: string; number: number; name: string; cost: number; price: number; stock_qty: number; unit: string }[]>([])
  useEffect(() => {
    if (!current || access('stock') === 'none' || access('stock') === 'locked') return
    supabase.from('products').select('id, number, name, cost, price, stock_qty, unit').eq('tenant_id', current.tenant.id).eq('active', true).order('name').limit(2000)
      .then(({ data }) => setProducts((data as typeof products) ?? []))
  }, [current])
  const productLabel = (p: (typeof products)[number]) => `${p.name} — P${String(p.number).padStart(5, '0')}`
  function describe(i: number, value: string) {
    const p = products.find((x) => productLabel(x) === value)
    if (p) set(i, { description: p.name, product_id: p.id, cost: String(p.cost), price: String(p.price), kind: COST_KINDS[0] })
    else set(i, { description: value, product_id: lines[i].product_id && lines[i].description === value ? lines[i].product_id : null })
  }
  const [amount, setAmount] = useState(order.amount != null ? String(order.amount) : '')
  const [notes, setNotes] = useState(order.closing_notes ?? '')
  const [withSignature, setWithSignature] = useState(!order.signature)
  const [signature, setSignature] = useState<string | null>(null)
  const [signedBy, setSignedBy] = useState(order.signed_by ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const clean: CostLine[] = lines
    .filter((l) => l.description.trim())
    .map((l) => ({ description: l.description.trim(), kind: l.kind, qty: num(l.qty) || 1, cost: num(l.cost), price: num(l.price), ...(l.product_id ? { product_id: l.product_id } : {}) }))
  const t = orderTotals({ amount: num(amount), costs: clean })
  const set = (i: number, patch: Partial<(typeof lines)[number]>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)))

  async function save() {
    setError('')
    if (withSignature && signature && !signedBy.trim()) return setError('Informe o nome de quem assinou.')
    setBusy(true)
    const now = new Date().toISOString()
    const patch: Record<string, unknown> = {
      status: 'done', finished_at: order.finished_at ?? now, costs: clean, amount: amount.trim() ? num(amount) : null, closing_notes: notes.trim() || null,
    }
    if (withSignature && signature) Object.assign(patch, { signature, signed_by: signedBy.trim(), signed_at: now })
    const { error } = await supabase.from('service_orders').update(patch).eq('id', order.id)
    setBusy(false)
    if (error) return setError('Não foi possível fechar. Tente novamente.')
    onClose(true)
  }

  return (
    <Modal open title={`Fechar nº ${order.number}`} onClose={() => onClose()}>
      <div className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <p className="-mt-2 text-sm text-slate-500">{order.title}{clientName ? ` · ${clientName}` : ''}</p>

        <Field label="Valor do serviço / mão de obra (R$)">
          <Input type="number" inputMode="decimal" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>

        <div>
          <p className="mb-1 text-sm font-medium text-slate-700">Custos e materiais</p>
          <p className="mb-2 text-xs text-slate-500"><b>Custo</b> é o que você pagou; <b>cobrado</b> é o que vai para o cliente (deixe 0 se for custo interno).</p>
          <div className="flex flex-col gap-2">
            {lines.map((l, i) => (
              <div key={i} className="rounded-lg border border-slate-200 p-2">
                <div className="flex gap-2">
                  <Input placeholder={products.length ? 'Descrição ou produto do estoque' : 'Descrição (ex.: Disjuntor 20A)'} value={l.description} onChange={(e) => describe(i, e.target.value)} list={products.length ? 'os-stock-products' : undefined} />
                  {lines.length > 1 && (
                    <button type="button" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Remover linha"><X size={18} /></button>
                  )}
                </div>
                {l.product_id && (() => { const p = products.find((x) => x.id === l.product_id); return p ? <p className="mt-1 flex items-center gap-1 text-xs text-brand-700"><Package size={12} /> Do estoque · saldo {Number(p.stock_qty).toLocaleString('pt-BR')} {p.unit} (baixa ao concluir)</p> : null })()}
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Select value={l.kind} onChange={(e) => set(i, { kind: e.target.value })} aria-label="Tipo de custo" className="col-span-2 sm:col-span-1">
                    {COST_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
                  </Select>
                  <label className="text-xs text-slate-500">Qtd.<Input type="number" inputMode="decimal" min="0" step="any" value={l.qty} onChange={(e) => set(i, { qty: e.target.value })} /></label>
                  <label className="text-xs text-slate-500">Custo un.<Input type="number" inputMode="decimal" min="0" step="0.01" value={l.cost} onChange={(e) => set(i, { cost: e.target.value })} /></label>
                  <label className="text-xs text-slate-500">Cobrado un.<Input type="number" inputMode="decimal" min="0" step="0.01" value={l.price} onChange={(e) => set(i, { price: e.target.value })} /></label>
                </div>
              </div>
            ))}
          </div>
          {products.length > 0 && <datalist id="os-stock-products">{products.map((p) => <option key={p.id} value={productLabel(p)} />)}</datalist>}
          <button type="button" onClick={() => setLines((ls) => [...ls, { description: '', kind: COST_KINDS[0], qty: '1', cost: '', price: '' }])} className="mt-2 flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline">
            <Plus size={16} /> Adicionar linha
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3 text-sm sm:grid-cols-4">
          <div><p className="text-xs text-slate-500">Cobrado do cliente</p><p className="font-semibold">{brl(t.total)}</p></div>
          <div><p className="text-xs text-slate-500">Custos</p><p className="font-semibold text-red-700">{brl(t.cost)}</p></div>
          <div><p className="text-xs text-slate-500">Margem</p><p className={`font-semibold ${t.margin < 0 ? 'text-red-700' : 'text-emerald-700'}`}>{brl(t.margin)}</p></div>
          <div><p className="text-xs text-slate-500">Margem %</p><p className="font-semibold">{t.total > 0 ? `${Math.round((t.margin / t.total) * 100)}%` : '—'}</p></div>
        </div>

        {t.cost > 0 && <p className="-mt-2 text-xs text-slate-500">Ao concluir, os custos ({brl(t.cost)}) entram sozinhos no Financeiro como conta a pagar, e você pode editar depois.</p>}
        <Field label="Observações do fechamento (aparecem no recibo)">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Serviço realizado, garantia, recomendações…" />
        </Field>

        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={withSignature} onChange={(e) => setWithSignature(e.target.checked)} className="h-5 w-5" />
          Colher assinatura do cliente agora
        </label>
        {withSignature && (
          <>
            <SignaturePad onChange={setSignature} />
            <Field label="Nome de quem assinou"><Input value={signedBy} onChange={(e) => setSignedBy(e.target.value)} placeholder={clientName} /></Field>
          </>
        )}

        <Button onClick={save} loading={busy} className="bg-emerald-600 hover:bg-emerald-700">Fechar e concluir</Button>
      </div>
    </Modal>
  )
}

interface CompanyInfo { name: string; document: string | null; phone: string | null; email: string | null; address: string | null; logo: string | null }
interface ClientInfo { name: string; document: string | null; phone: string | null; address: string | null; number: number }

/** Recibo de prestação de serviço com a marca da empresa. */
export function ReceiptModal({ order, onClose }: { order: ClosableOrder; onClose: () => void }) {
  const { current, segment } = useAuth()
  const [company, setCompany] = useState<CompanyInfo | null>(null)
  const [client, setClient] = useState<ClientInfo | null>(null)
  const [assetTitle, setAssetTitle] = useState<string | null>(null)
  const [printMsg, setPrintMsg] = useState('')
  const [pdfBusy, setPdfBusy] = useState(false)

  useEffect(() => {
    if (!current) return
    supabase.from('tenants').select('name, document, phone, email, address, logo').eq('id', current.tenant.id).maybeSingle().then(({ data }) => setCompany(data as CompanyInfo))
    supabase.from('clients').select('name, document, phone, address, number').eq('id', order.client_id).maybeSingle().then(({ data }) => setClient(data as ClientInfo))
    if (order.asset_id) supabase.from('client_assets').select('title').eq('id', order.asset_id).maybeSingle().then(({ data }) => setAssetTitle((data as { title: string } | null)?.title ?? null))
  }, [current, order])

  const t = orderTotals(order)
  const charged = (order.costs ?? []).filter((l) => num(l.price) > 0)

  function print() {
    try {
      window.print()
    } catch {
      setPrintMsg('A impressão foi bloqueada nesta visualização. Use "Baixar PDF" e imprima o arquivo.')
    }
  }

  async function downloadPdf() {
    setPdfBusy(true)
    setPrintMsg('')
    try {
      const items = [
        ...(t.service > 0 ? [{ description: `${[order.order_type, order.service_type].filter(Boolean).join(' · ') || 'Serviço'} — ${order.title}`, qty: '1', value: brl(t.service) }] : []),
        ...charged.map((l) => ({ description: l.description, qty: num(l.qty).toLocaleString('pt-BR'), value: brl(num(l.qty) * num(l.price)) })),
      ]
      const blob = await receiptPdf({
        company: { name: company?.name ?? current?.tenant.name ?? '', document: company?.document, address: company?.address, phone: company?.phone, email: company?.email, logo: company?.logo },
        number: order.number,
        date: fmtDate(order.finished_at ?? new Date().toISOString()),
        client: { name: client?.name ?? '', code: client?.number ? `#${String(client.number).padStart(6, '0')}` : undefined, document: client?.document, address: client?.address },
        assetLabel: segment.asset?.label, assetTitle,
        items, total: brl(t.total), notes: order.closing_notes,
        declaration: `Declaro que recebi de ${client?.name ?? ''} a importância de ${brl(t.total)} referente aos serviços acima.`,
        signature: order.signature, signedLine: order.signed_by ? `${order.signed_by} · ${fmtDateTime(order.signed_at)}` : client?.name,
      })
      await saveFile(`Recibo ${order.number}.pdf`, blob)
    } catch (e) {
      setPrintMsg((e as Error).message || 'Não foi possível gerar o PDF.')
    } finally {
      setPdfBusy(false)
    }
  }

  return (
    <Modal open title={`Recibo · nº ${order.number}`} onClose={onClose}>
      <div className="print-area flex flex-col gap-4 rounded-lg border border-slate-200 bg-white p-4 text-sm">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="flex items-start gap-3">
            {company?.logo && <img src={company.logo} alt="" className="h-14 w-14 rounded object-contain" />}
            <div>
              <p className="text-base font-semibold">{company?.name ?? current?.tenant.name}</p>
              {company?.document && <p className="text-xs text-slate-500">CPF/CNPJ {company.document}</p>}
              {company?.address && <p className="text-xs text-slate-500">{company.address}</p>}
              <p className="text-xs text-slate-500">{[company?.phone, company?.email].filter(Boolean).join(' · ')}</p>
            </div>
          </div>
          <div className="text-right">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Recibo de serviço</p>
            <p className="text-lg font-semibold">Nº {order.number}</p>
            <p className="text-xs text-slate-500">{fmtDate(order.finished_at ?? new Date().toISOString())}</p>
          </div>
        </div>

        <div className="grid gap-1">
          <p><span className="text-slate-500">Cliente:</span> <b>{client?.name}</b>{client?.number ? <span className="text-slate-400"> (#{String(client.number).padStart(6, '0')})</span> : null}</p>
          {client?.document && <p><span className="text-slate-500">CPF/CNPJ:</span> {client.document}</p>}
          {client?.address && <p><span className="text-slate-500">Endereço:</span> {client.address}</p>}
          {assetTitle && <p><span className="text-slate-500">{segment.asset?.label ?? 'Item'}:</span> {assetTitle}</p>}
        </div>

        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 text-left text-xs text-slate-500">
            <tr><th className="py-1">Descrição</th><th className="py-1 text-right">Qtd.</th><th className="py-1 text-right">Valor</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {t.service > 0 && (
              <tr><td className="py-1.5">{[order.order_type, order.service_type].filter(Boolean).join(' · ') || 'Serviço'} — {order.title}</td><td className="py-1.5 text-right">1</td><td className="whitespace-nowrap py-1.5 text-right">{brl(t.service)}</td></tr>
            )}
            {charged.map((l, i) => (
              <tr key={i}><td className="py-1.5">{l.description}</td><td className="py-1.5 text-right">{num(l.qty).toLocaleString('pt-BR')}</td><td className="whitespace-nowrap py-1.5 text-right">{brl(num(l.qty) * num(l.price))}</td></tr>
            ))}
          </tbody>
        </table>
        <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-semibold"><span>Total</span><span>{brl(t.total)}</span></div>

        {order.closing_notes && <p className="whitespace-pre-line rounded bg-slate-50 p-2 text-xs text-slate-600">{order.closing_notes}</p>}

        <p className="text-xs text-slate-600">
          Declaro que recebi de <b>{client?.name}</b> a importância de <b>{brl(t.total)}</b> referente aos serviços acima.
        </p>

        {order.signature?.startsWith('data:image/') && (
          <div className="mt-2">
            <img src={order.signature} alt="Assinatura do cliente" className="h-16 object-contain" />
            <p className="border-t border-slate-300 pt-1 text-xs text-slate-500">{order.signed_by} · {fmtDateTime(order.signed_at)}</p>
          </div>
        )}
      </div>
      {printMsg && <div className="no-print mt-3"><Alert kind="info">{printMsg}</Alert></div>}
      <div className="no-print mt-3 grid grid-cols-2 gap-2">
        <Button onClick={downloadPdf} loading={pdfBusy}><Download size={16} /> Baixar PDF</Button>
        <Button variant="secondary" onClick={print}><Printer size={16} /> Imprimir</Button>
      </div>
    </Modal>
  )
}
