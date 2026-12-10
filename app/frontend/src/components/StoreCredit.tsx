import { useCallback, useEffect, useState } from 'react'
import { Ban, Copy, MessageCircle, Plus, Printer, Search, Ticket } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { brl, fmtDate, fmtDateTime, whatsapp } from '../lib/format'
import { useClientOptions } from '../lib/hooks'
import { Alert, Badge, Button, Empty, Field, Input, Modal, Select, Spinner } from './ui'

export interface StoreCredit {
  id: string; code: string; client_id: string | null; holder_name: string | null; amount: number; balance: number
  status: 'active' | 'used' | 'cancelled'; expires_at: string | null; origin: 'cancel' | 'return' | 'manual'; origin_sale_id: string | null; created_at: string; notes?: string | null
}
export interface CreditLookup { id: string; code: string; balance: number; amount: number; status: string; expires_at: string | null; expired: boolean; holder: string | null; client_id: string | null }

export const VALIDITY = [
  { v: '', label: 'Sem validade' }, { v: '30', label: '30 dias' }, { v: '60', label: '60 dias' }, { v: '90', label: '90 dias' }, { v: '180', label: '6 meses' }, { v: '365', label: '1 ano' },
]
const STATUS: Record<StoreCredit['status'], { label: string; tone: 'green' | 'slate' | 'red' }> = {
  active: { label: 'Disponível', tone: 'green' }, used: { label: 'Usado', tone: 'slate' }, cancelled: { label: 'Cancelado', tone: 'red' },
}
const ORIGIN = { cancel: 'Venda cancelada', return: 'Devolução', manual: 'Emitido à mão' }

/** Comprovante do vale-compra (para imprimir ou mandar no WhatsApp). */
export function VoucherCard({ credit, holder, phone }: { credit: Pick<StoreCredit, 'code' | 'amount' | 'balance' | 'expires_at'> & { created_at?: string }; holder?: string | null; phone?: string | null }) {
  const { current } = useAuth()
  const [copied, setCopied] = useState(false)
  const text = `${current?.tenant.name ?? ''}\nVale-compra ${credit.code}\nValor: ${brl(Number(credit.balance))}${credit.expires_at ? `\nVálido até ${fmtDate(credit.expires_at)}` : ''}\nApresente este código no caixa para usar.`
  return (
    <div className="flex flex-col gap-3" data-testid="voucher-card">
      <div className="print-area relative overflow-hidden rounded-2xl border-2 border-dashed border-emerald-400 p-5 text-center" style={{ background: 'linear-gradient(135deg, color-mix(in oklab, #10b981 10%, transparent), transparent)' }}>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-700">Vale-compra</p>
        <p className="mt-1 text-sm text-slate-600">{current?.tenant.name}</p>
        <p className="my-3 font-mono text-3xl font-bold tracking-[0.25em] text-slate-900" data-testid="voucher-code">{credit.code}</p>
        <p className="text-2xl font-bold text-emerald-700">{brl(Number(credit.balance))}</p>
        {holder && <p className="mt-1 text-sm text-slate-600">Para: <b>{holder}</b></p>}
        <p className="mt-2 text-xs text-slate-500">{credit.expires_at ? `Válido até ${fmtDate(credit.expires_at)}` : 'Sem prazo de validade'} · use no caixa informando o código</p>
      </div>
      <div className="no-print grid grid-cols-3 gap-2">
        <Button type="button" variant="secondary" onClick={async () => { try { await navigator.clipboard.writeText(credit.code); setCopied(true) } catch { /* sem área de transferência */ } }}><Copy size={16} /> {copied ? 'Copiado' : 'Copiar'}</Button>
        <Button type="button" variant="secondary" onClick={() => { try { window.print() } catch { /* bloqueado */ } }}><Printer size={16} /> Imprimir</Button>
        <a href={whatsapp(phone ?? '', text)} target="_blank" rel="noreferrer" className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3 text-sm font-medium text-white hover:bg-emerald-700"><MessageCircle size={16} /> WhatsApp</a>
      </div>
    </div>
  )
}

/** Lista e controle dos vales-compra: saldo, origem, uso em cada venda, emissão avulsa e cancelamento. */
export function StoreCreditsModal({ onClose }: { onClose: () => void }) {
  const { current, can } = useAuth()
  const { clients } = useClientOptions()
  const admin = can('owner', 'admin')
  const [list, setList] = useState<StoreCredit[] | null>(null)
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<'active' | 'all'>('active')
  const [open, setOpen] = useState<StoreCredit | null>(null)
  const [creating, setCreating] = useState(false)
  const name = (c: StoreCredit) => c.holder_name || clients.find((x) => x.id === c.client_id)?.name || 'Consumidor'

  const load = useCallback(async () => {
    if (!current) return
    let qy = supabase.from('store_credits').select('*').eq('tenant_id', current.tenant.id).order('created_at', { ascending: false }).limit(300)
    if (status === 'active') qy = qy.eq('status', 'active')
    const { data } = await qy
    setList((data as StoreCredit[]) ?? [])
  }, [current, status])
  useEffect(() => { load() }, [load])

  const t = q.trim().toLowerCase()
  const shown = (list ?? []).filter((c) => !t || c.code.toLowerCase().includes(t) || name(c).toLowerCase().includes(t))
  const totalOpen = (list ?? []).filter((c) => c.status === 'active').reduce((s, c) => s + Number(c.balance), 0)

  return (
    <Modal open wide title="Vales-compra" onClose={onClose}>
      <div className="flex flex-col gap-3" data-testid="credits-modal">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <div className="rounded-xl bg-emerald-50 p-3"><p className="text-xs text-emerald-700">Saldo em vales disponíveis</p><p className="text-xl font-bold text-emerald-800" data-testid="credits-total">{brl(totalOpen)}</p></div>
          <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Vales nesta lista</p><p className="text-xl font-bold">{shown.length}</p></div>
          {admin && <Button className="col-span-2 sm:col-span-1" onClick={() => setCreating(true)} data-testid="credit-new"><Plus size={16} /> Emitir vale avulso</Button>}
        </div>
        <div className="flex gap-2">
          <label className="flex flex-1 items-center gap-2 rounded-lg border border-slate-300 px-3"><Search size={16} className="text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Código ou nome" className="min-h-[44px] flex-1 bg-transparent text-sm outline-none" style={{ background: 'transparent' }} /></label>
          <Select value={status} onChange={(e) => setStatus(e.target.value as 'active' | 'all')} aria-label="Situação"><option value="active">Disponíveis</option><option value="all">Todos</option></Select>
        </div>
        {!list ? <Spinner /> : shown.length === 0 ? <Empty title="Nenhum vale" text="Os vales aparecem aqui quando uma venda é cancelada ou devolvida como vale-compra." /> : (
          <ul className="divide-y divide-slate-100">
            {shown.map((c) => (
              <li key={c.id}>
                <button onClick={() => setOpen(c)} className="flex w-full items-center gap-3 py-2.5 text-left" data-testid="credit-item">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700"><Ticket size={18} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-mono text-sm font-semibold">{c.code}</span>
                    <span className="block truncate text-xs text-slate-500">{name(c)} · {ORIGIN[c.origin]} · {fmtDate(c.created_at)}{c.expires_at ? ` · vence ${fmtDate(c.expires_at)}` : ''}</span>
                  </span>
                  <span className="text-right">
                    <span className="block font-semibold">{brl(Number(c.balance))}</span>
                    {Number(c.balance) !== Number(c.amount) && <span className="block text-[11px] text-slate-400">de {brl(Number(c.amount))}</span>}
                  </span>
                  <Badge tone={STATUS[c.status].tone}>{STATUS[c.status].label}</Badge>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {open && <CreditDetail credit={open} holder={name(open)} phone={clients.find((x) => x.id === open.client_id)?.phone} onClose={(ch) => { setOpen(null); if (ch) load() }} />}
      {creating && <NewCreditModal onClose={(c) => { setCreating(false); if (c) { load(); setOpen(c) } }} />}
    </Modal>
  )
}

function CreditDetail({ credit, holder, phone, onClose }: { credit: StoreCredit; holder: string; phone?: string | null; onClose: (changed?: boolean) => void }) {
  const { can } = useAuth()
  const [moves, setMoves] = useState<{ id: string; kind: string; amount: number; note: string | null; created_at: string; sale_id: string | null }[]>([])
  const [reason, setReason] = useState('')
  const [cancelling, setCancelling] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    supabase.from('store_credit_moves').select('id, kind, amount, note, created_at, sale_id').eq('credit_id', credit.id).order('created_at').then(({ data }) => setMoves((data as typeof moves) ?? []))
  }, [credit.id])
  const KIND: Record<string, string> = { issue: 'Emitido', use: 'Usado', cancel: 'Cancelado' }
  return (
    <Modal open title={`Vale ${credit.code}`} onClose={() => onClose()}>
      <div className="flex flex-col gap-4">
        {err && <Alert>{err}</Alert>}
        {credit.status === 'active' ? <VoucherCard credit={credit} holder={holder} phone={phone} /> : (
          <Alert kind="info">Este vale está {credit.status === 'used' ? 'totalmente usado' : 'cancelado'}.</Alert>
        )}
        <div>
          <p className="mb-2 text-sm font-semibold">Histórico</p>
          <ul className="flex flex-col gap-1.5 text-sm" data-testid="credit-moves">
            {moves.map((m) => (
              <li key={m.id} className="flex justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
                <span><b>{KIND[m.kind] ?? m.kind}</b> · {m.note}<span className="block text-xs text-slate-500">{fmtDateTime(m.created_at)}</span></span>
                <span className={m.kind === 'use' ? 'text-red-600' : m.kind === 'issue' ? 'text-emerald-700' : 'text-slate-500'}>{m.kind === 'use' ? '−' : m.kind === 'issue' ? '+' : ''} {brl(Number(m.amount))}</span>
              </li>
            ))}
          </ul>
        </div>
        {credit.status === 'active' && can('owner', 'admin') && (
          cancelling ? (
            <div className="flex flex-col gap-2">
              <Field label="Motivo do cancelamento do vale"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
              <Button variant="danger" disabled={!reason.trim()} onClick={async () => {
                const { error } = await supabase.rpc('cancel_store_credit', { p_credit: credit.id, p_reason: reason })
                if (error) return setErr(error.message.replace(/^.*?ERROR:\s*/, ''))
                onClose(true)
              }}>Confirmar cancelamento</Button>
            </div>
          ) : <button onClick={() => setCancelling(true)} className="inline-flex items-center gap-1 self-start text-sm text-red-600 hover:underline"><Ban size={14} /> Cancelar este vale</button>
        )}
      </div>
    </Modal>
  )
}

function NewCreditModal({ onClose }: { onClose: (c?: StoreCredit) => void }) {
  const { current } = useAuth()
  const { clients } = useClientOptions()
  const [f, setF] = useState({ amount: '', client: '', holder: '', days: '', notes: '' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <Modal open title="Emitir vale avulso" onClose={() => onClose()}>
      <div className="flex flex-col gap-3">
        {err && <Alert>{err}</Alert>}
        <Field label="Valor (R$)"><Input money inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} data-testid="credit-amount" /></Field>
        <Field label="Cliente">
          <Select value={f.client} onChange={(e) => setF({ ...f, client: e.target.value })}><option value="">— Sem cadastro —</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
        </Field>
        {!f.client && <Field label="Nome de quem recebe"><Input value={f.holder} onChange={(e) => setF({ ...f, holder: e.target.value })} /></Field>}
        <Field label="Validade"><Select value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })}>{VALIDITY.map((v) => <option key={v.v} value={v.v}>{v.label}</option>)}</Select></Field>
        <Field label="Observação"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Ex.: brinde, acordo com o cliente" /></Field>
        <Button loading={busy} data-testid="credit-save" onClick={async () => {
          if (!current) return
          setBusy(true)
          const { data, error } = await supabase.rpc('issue_store_credit', {
            p_tenant: current.tenant.id, p_amount: Number(f.amount.replace(/\./g, '').replace(',', '.')) || 0, p_client: f.client || null, p_holder: f.holder || null,
            p_valid_days: f.days ? Number(f.days) : null, p_notes: f.notes || null,
          })
          setBusy(false)
          if (error) return setErr(error.message.replace(/^.*?ERROR:\s*/, ''))
          onClose(data as StoreCredit)
        }}>Emitir vale</Button>
      </div>
    </Modal>
  )
}
