import { useEffect, useRef, useState } from 'react'
import { Download, MessageCircle, Package, Plus, Printer, Share2, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { api } from '../lib/api'
import { useAuth } from '../auth/AuthProvider'
import { brl, fmtDate, fmtDateTime, num, whatsapp } from '../lib/format'
import SignaturePad from './SignaturePad'
import { receiptPdf } from '../lib/pdf'
import { examplesOf } from '../lib/segments'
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
  protocol?: string | null
  receipt_issued_at?: string | null
  receipt_payer?: string | null
  receipt_method?: string | null
  receipt_notes?: string | null
  receipt_sent_at?: string | null
}

export const RECEIPT_METHODS = ['Dinheiro', 'Pix', 'Cartão de crédito', 'Cartão de débito', 'Boleto', 'Transferência', 'A prazo']

/** Texto do recibo para mandar no WhatsApp. */
export function receiptText(o: ClosableOrder, company: string, clientName: string) {
  const t = orderTotals(o)
  const lines = [
    ...(t.service > 0 ? [`• ${[o.order_type, o.service_type].filter(Boolean).join(' · ') || 'Serviço'} — ${o.title}: ${brl(t.service)}`] : []),
    ...(o.costs ?? []).filter((l) => num(l.price) > 0).map((l) => `• ${l.description} (${num(l.qty).toLocaleString('pt-BR')}x): ${brl(num(l.qty) * num(l.price))}`),
  ]
  return [
    `*Recibo nº ${o.number}* — ${company}`,
    o.protocol ? `Protocolo: ${o.protocol}` : null,
    `Data: ${fmtDate(o.receipt_issued_at ?? o.finished_at ?? new Date().toISOString())}`,
    `Cliente: ${o.receipt_payer || clientName}`,
    '',
    ...lines,
    '',
    `*Total: ${brl(t.total)}*`,
    o.receipt_method ? `Forma de pagamento: ${o.receipt_method}` : null,
    o.receipt_notes ? `\n${o.receipt_notes}` : null,
    '',
    `Declaramos que recebemos de ${o.receipt_payer || clientName} a importância de ${brl(t.total)} referente aos serviços acima. Obrigado pela confiança!`,
  ].filter((x) => x !== null).join('\n')
}

/** Editar os dados do recibo: quem pagou, forma de pagamento, observações e data. */
export function ReceiptEditModal({ order, clientName, onClose }: { order: ClosableOrder; clientName?: string; onClose: (changed?: boolean) => void }) {
  const [f, setF] = useState({
    payer: order.receipt_payer ?? clientName ?? '',
    method: order.receipt_method ?? '',
    notes: order.receipt_notes ?? '',
    date: (order.receipt_issued_at ?? order.finished_at ?? new Date().toISOString()).slice(0, 10),
  })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    const { error } = await supabase.from('service_orders').update({
      receipt_payer: f.payer.trim() || null, receipt_method: f.method || null, receipt_notes: f.notes.trim() || null,
      receipt_issued_at: new Date(`${f.date}T12:00:00`).toISOString(),
    }).eq('id', order.id)
    setBusy(false)
    if (error) return setErr('Não foi possível salvar o recibo.')
    onClose(true)
  }
  return (
    <Modal open title={`Editar recibo · nº ${order.number}`} onClose={() => onClose()}>
      <div className="flex flex-col gap-4">
        {err && <Alert>{err}</Alert>}
        <Field label="Recebido de"><Input value={f.payer} onChange={(e) => setF({ ...f, payer: e.target.value })} data-testid="receipt-payer" /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Forma de pagamento">
            <Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} data-testid="receipt-method">
              <option value="">Não informar</option>
              {RECEIPT_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
            </Select>
          </Field>
          <Field label="Data do recibo"><Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        </div>
        <Field label="Observações no recibo"><Textarea rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Ex.: Garantia de 90 dias para o serviço executado." data-testid="receipt-notes" /></Field>
        <p className="text-xs text-slate-500">Os itens e valores vêm do fechamento da OS. Para mudá-los, use "Editar fechamento".</p>
        <Button onClick={save} loading={busy} data-testid="receipt-save">Salvar recibo</Button>
      </div>
    </Modal>
  )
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
export function CloseOrderModal({ order, clientName, onClose }: { order: ClosableOrder; clientName?: string; onClose: (changed?: boolean, paid?: boolean) => void }) {
  const { current, access, segment } = useAuth()
  const ex = examplesOf(segment)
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
  const [received, setReceived] = useState(false)
  const [method, setMethod] = useState(order.receipt_method ?? 'Pix')

  // linha vale se tiver descrição ou algum valor (sem descrição, usa o tipo do custo)
  const clean: CostLine[] = lines
    .filter((l) => l.description.trim() || num(l.cost) > 0 || num(l.price) > 0)
    .map((l) => ({ description: l.description.trim() || l.kind, kind: l.kind, qty: num(l.qty) || 1, cost: num(l.cost), price: num(l.price), ...(l.product_id ? { product_id: l.product_id } : {}) }))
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
    if (error) { setBusy(false); return setError('Não foi possível fechar. Tente novamente.') }
    if (received && t.total > 0) await supabase.rpc('order_mark_received', { p_order: order.id, p_method: method })
    setBusy(false)
    onClose(true, received && t.total > 0)
  }

  return (
    <Modal open title={`Fechar nº ${order.number}`} onClose={() => onClose()}>
      <div className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <p className="-mt-2 text-sm text-slate-500">{order.title}{clientName ? ` · ${clientName}` : ''}</p>

        <Field label="Valor do serviço / mão de obra (R$)">
          <Input money type="number" inputMode="decimal" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>

        <div>
          <p className="mb-1 text-sm font-medium text-slate-700">Custos e materiais</p>
          <p className="mb-2 text-xs text-slate-500"><b>Custo</b> é o que você pagou; <b>cobrado</b> é o que vai para o cliente (deixe 0 se for custo interno).</p>
          <div className="flex flex-col gap-2">
            {lines.map((l, i) => (
              <div key={i} className="rounded-lg border border-slate-200 p-2">
                <div className="flex gap-2">
                  <Input placeholder={products.length ? 'Descrição ou produto do estoque' : `Descrição (ex.: ${ex.material})`} value={l.description} onChange={(e) => describe(i, e.target.value)} list={products.length ? 'os-stock-products' : undefined} />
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
                  <label className="text-xs text-slate-500">Custo un.<Input money type="number" inputMode="decimal" min="0" step="0.01" value={l.cost} onChange={(e) => set(i, { cost: e.target.value })} /></label>
                  <label className="text-xs text-slate-500">Cobrado un.<Input money type="number" inputMode="decimal" min="0" step="0.01" value={l.price} onChange={(e) => set(i, { price: e.target.value })} data-testid={`cost-price-${i}`} /></label>
                </div>
                {(num(l.cost) > 0 || num(l.price) > 0) && (
                  <p className="mt-1.5 text-right text-xs text-slate-500">
                    Subtotal: custo <b className="text-red-700">{brl((num(l.qty) || 1) * num(l.cost))}</b> · cobrado <b className="text-emerald-700">{brl((num(l.qty) || 1) * num(l.price))}</b>
                  </p>
                )}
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

        {(t.total > 0 || t.cost > 0) && (
          <div className="-mt-2 rounded-lg border border-brand-100 bg-brand-50 p-3 text-xs text-brand-700" data-testid="close-finance-note">
            Ao concluir, vai para o <b>Financeiro</b>:
            {t.total > 0 && <> a receber <b>{brl(t.total)}</b> (cobrado do cliente)</>}
            {t.total > 0 && t.cost > 0 && ' e'}
            {t.cost > 0 && <> a pagar <b>{brl(t.cost)}</b> (custos)</>}. Dá para editar depois.
          </div>
        )}
        {t.total > 0 && (
          <div className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={received} onChange={(e) => setReceived(e.target.checked)} className="h-5 w-5" data-testid="close-received" />
              O cliente já pagou {brl(t.total)}
            </label>
            {received ? (
              <Select value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Forma de pagamento" data-testid="close-method">
                {RECEIPT_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
              </Select>
            ) : <p className="text-xs text-slate-500">Se não marcar, o valor fica em aberto em Financeiro → A receber (você pode cobrar por Pix/link depois).</p>}
          </div>
        )}
        <Field label="Observações do fechamento (aparecem no recibo)">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={ex.closing} />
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
export function ReceiptModal({ order, onClose, onChanged }: { order: ClosableOrder; onClose: () => void; onChanged?: () => void }) {
  const { current, segment } = useAuth()
  const [company, setCompany] = useState<CompanyInfo | null>(null)
  const [client, setClient] = useState<ClientInfo | null>(null)
  const [assetTitle, setAssetTitle] = useState<string | null>(null)
  const [printMsg, setPrintMsg] = useState('')
  const [pdfBusy, setPdfBusy] = useState(false)
  const [waBusy, setWaBusy] = useState(false)
  const [waLinkUrl, setWaLinkUrl] = useState('')
  const pdfRef = useRef<Blob | null>(null)
  const [sentMsg, setSentMsg] = useState('')
  const issuedAt = order.receipt_issued_at ?? order.finished_at ?? new Date().toISOString()
  const payer = order.receipt_payer || client?.name || ''

  // abrir o recibo pela primeira vez = recibo gerado (fica registrado na OS)
  useEffect(() => {
    if (order.receipt_issued_at) return
    supabase.from('service_orders').update({ receipt_issued_at: new Date().toISOString() }).eq('id', order.id).then(({ error }) => { if (!error) onChanged?.() })
  }, [order.id, order.receipt_issued_at, onChanged])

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

  const fileName = `Recibo ${order.number}.pdf`
  const shortMsg = `Olá${client?.name ? `, ${client.name.split(' ')[0]}` : ''}! Segue o recibo nº ${order.number} em PDF. Obrigado pela confiança!`
  const canShareFiles = () => {
    try { return !!navigator.canShare?.({ files: [new File([new Blob(['%PDF'])], 'x.pdf', { type: 'application/pdf' })] }) } catch { return false }
  }
  async function markSent() {
    await supabase.from('service_orders').update({ receipt_sent_at: new Date().toISOString() }).eq('id', order.id)
    onChanged?.()
  }

  /** Envia o PDF do recibo, exatamente como gerado, como documento no WhatsApp do cliente. */
  async function sendWhatsApp() {
    setWaBusy(true); setSentMsg(''); setWaLinkUrl(''); setPrintMsg('')
    let blob: Blob
    try { blob = await buildPdf() } catch (e) { setWaBusy(false); return setPrintMsg((e as Error).message || 'Não foi possível gerar o PDF.') }
    pdfRef.current = blob
    try {
      const b64 = await new Promise<string>((ok, fail) => {
        const fr = new FileReader()
        fr.onload = () => ok(String(fr.result).split(',')[1] ?? '')
        fr.onerror = () => fail(new Error('Falha ao ler o PDF'))
        fr.readAsDataURL(blob)
      })
      await api(`/api/orders/${order.id}/receipt/whatsapp`, { method: 'POST', body: JSON.stringify({ pdf_base64: b64, filename: fileName, caption: shortMsg }) })
      setWaBusy(false)
      setSentMsg('PDF do recibo enviado para o WhatsApp do cliente.')
      onChanged?.()
    } catch (e) {
      // WhatsApp da empresa não conectado (ou fora da janela de 24h): manda o PDF pelo WhatsApp do aparelho
      setWaBusy(false)
      const m = (e as Error).message || ''
      setWaLinkUrl(whatsapp(client?.phone ?? '', shortMsg))
      if (/24h/.test(m)) setPrintMsg(m)
    }
  }

  /** Abre o compartilhamento do aparelho com o PDF (escolha o WhatsApp). Sem suporte, baixa o PDF e abre a conversa. */
  async function sharePdfToWhatsApp() {
    const blob = pdfRef.current ?? await buildPdf()
    const file = new File([blob], fileName, { type: 'application/pdf' })
    if (canShareFiles()) {
      try { await navigator.share({ files: [file], text: shortMsg }); await markSent(); return } catch (e) { if ((e as Error).name === 'AbortError') return }
    }
    await saveFile(fileName, blob)
    window.open(waLinkUrl || whatsapp(client?.phone ?? '', shortMsg), '_blank', 'noopener')
    await markSent()
  }

  async function sharePdf() {
    try {
      const blob = await buildPdf()
      const file = new File([blob], `Recibo ${order.number}.pdf`, { type: 'application/pdf' })
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: `Recibo ${order.number}` })
      else await saveFile(`Recibo ${order.number}.pdf`, blob)
    } catch (e) { if ((e as Error).name !== 'AbortError') setPrintMsg('Não foi possível compartilhar o PDF.') }
  }

  async function buildPdf() {
    const items = [
      ...(t.service > 0 ? [{ description: `${[order.order_type, order.service_type].filter(Boolean).join(' · ') || 'Serviço'} — ${order.title}`, qty: '1', value: brl(t.service) }] : []),
      ...charged.map((l) => ({ description: l.description, qty: num(l.qty).toLocaleString('pt-BR'), value: brl(num(l.qty) * num(l.price)) })),
    ]
    return receiptPdf({
      company: { name: company?.name ?? current?.tenant.name ?? '', document: company?.document, address: company?.address, phone: company?.phone, email: company?.email, logo: company?.logo },
      number: order.number,
      date: fmtDate(issuedAt),
      client: { name: client?.name ?? '', code: client?.number ? `#${String(client.number).padStart(6, '0')}` : undefined, document: client?.document, address: client?.address },
      assetLabel: segment.asset?.label, assetTitle,
      items, total: brl(t.total),
      notes: [order.protocol ? `Protocolo: ${order.protocol}` : null, order.receipt_method ? `Forma de pagamento: ${order.receipt_method}` : null, order.receipt_notes, order.closing_notes].filter(Boolean).join('\n') || null,
      declaration: `Declaro que recebi de ${payer} a importância de ${brl(t.total)} referente aos serviços acima.`,
      signature: order.signature, signedLine: order.signed_by ? `${order.signed_by} · ${fmtDateTime(order.signed_at)}` : client?.name,
    })
  }

  async function downloadPdf() {
    setPdfBusy(true)
    setPrintMsg('')
    try {
      await saveFile(`Recibo ${order.number}.pdf`, await buildPdf())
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
            <p className="text-xs text-slate-500">{fmtDate(issuedAt)}</p>
            {order.protocol && <p className="text-[10px] text-slate-400">Protocolo {order.protocol}</p>}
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

        {order.receipt_method && <p className="text-xs"><span className="text-slate-500">Forma de pagamento:</span> {order.receipt_method}</p>}
        {order.receipt_notes && <p className="whitespace-pre-line rounded bg-slate-50 p-2 text-xs text-slate-600">{order.receipt_notes}</p>}
        {order.closing_notes && <p className="whitespace-pre-line rounded bg-slate-50 p-2 text-xs text-slate-600">{order.closing_notes}</p>}

        <p className="text-xs text-slate-600">
          Declaro que recebi de <b>{payer}</b> a importância de <b>{brl(t.total)}</b> referente aos serviços acima.
        </p>

        {order.signature?.startsWith('data:image/') && (
          <div className="mt-2">
            <img src={order.signature} alt="Assinatura do cliente" className="sig-img h-16 object-contain" />
            <p className="border-t border-slate-300 pt-1 text-xs text-slate-500">{order.signed_by} · {fmtDateTime(order.signed_at)}</p>
          </div>
        )}
      </div>
      {printMsg && <div className="no-print mt-3"><Alert kind="info">{printMsg}</Alert></div>}
      {sentMsg && <div className="no-print mt-3"><Alert kind="success">{sentMsg}</Alert></div>}
      {waLinkUrl && (
        <div className="no-print mt-3 flex flex-col gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800" data-testid="receipt-wa-link">
          {canShareFiles()
            ? 'O WhatsApp da empresa não está conectado. Toque abaixo e escolha o WhatsApp: o PDF do recibo vai como arquivo, sem mudanças.'
            : 'O WhatsApp da empresa não está conectado. O PDF será baixado e a conversa do cliente vai abrir: é só anexar o arquivo baixado.'}
          <button type="button" onClick={sharePdfToWhatsApp} className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 font-medium text-white hover:bg-emerald-700" data-testid="receipt-share-wa">
            <MessageCircle size={16} /> {canShareFiles() ? 'Enviar PDF pelo WhatsApp' : 'Baixar PDF e abrir o WhatsApp'}
          </button>
          <a href={waLinkUrl} target="_blank" rel="noreferrer" className="text-center text-xs underline">só abrir a conversa</a>
        </div>
      )}
      <div className="no-print mt-3 grid grid-cols-2 gap-2">
        <Button onClick={sendWhatsApp} loading={waBusy} className="col-span-2 bg-emerald-600 hover:bg-emerald-700" data-testid="receipt-send-wa"><MessageCircle size={16} /> Enviar PDF para o WhatsApp do cliente</Button>
        <Button variant="secondary" onClick={downloadPdf} loading={pdfBusy}><Download size={16} /> Baixar PDF</Button>
        <Button variant="secondary" onClick={print}><Printer size={16} /> Imprimir</Button>
        {typeof navigator !== 'undefined' && 'share' in navigator && <Button variant="secondary" className="col-span-2" onClick={sharePdf}><Share2 size={16} /> Compartilhar PDF (WhatsApp, e-mail…)</Button>}
      </div>
      {order.receipt_sent_at && <p className="no-print mt-2 text-center text-xs text-slate-500">Último envio: {fmtDateTime(order.receipt_sent_at)}</p>}
    </Modal>
  )
}
