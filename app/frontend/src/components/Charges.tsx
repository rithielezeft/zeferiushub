import { useCallback, useEffect, useState } from 'react'
import { publicBase } from '../lib/env'
import { Link } from 'react-router-dom'
import { Ban, CheckCircle2, Copy, ExternalLink, MessageCircle, QrCode, RefreshCw, Wallet } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { api } from '../lib/api'
import { useAuth } from '../auth/AuthProvider'
import { brl, fmtDateTime, localDate, num, whatsapp } from '../lib/format'
import { qrDataUrl } from '../lib/qr'
import { Alert, Badge, Button, Field, Input, Modal, Select } from './ui'

export type Provider = 'pix' | 'mercadopago' | 'infinitepay' | 'asaas'
export type Method = 'pix' | 'link' | 'boleto' | 'card'

export interface Charge {
  id: string
  number: number
  provider: Provider
  method: Method
  amount: number
  description: string
  status: 'pending' | 'paid' | 'cancelled' | 'expired' | 'error'
  pix_code: string | null
  pix_qr_base64: string | null
  payment_url: string | null
  due_date: string | null
  paid_at: string | null
  paid_via: string | null
  paid_amount?: number | null
  error: string | null
  public_token: string
  client_id: string | null
  order_id: string | null
  created_at: string
}

export const PROVIDERS: Record<Provider, { label: string; short: string; methods: { value: Method; label: string }[]; auto: boolean }> = {
  pix: { label: 'Pix na chave da empresa', short: 'Pix direto', methods: [{ value: 'pix', label: 'Pix (QR Code e copia e cola)' }], auto: false },
  mercadopago: { label: 'Mercado Pago', short: 'Mercado Pago', methods: [{ value: 'pix', label: 'Pix' }, { value: 'link', label: 'Link de pagamento (Pix, cartão ou boleto)' }], auto: true },
  infinitepay: { label: 'InfinitePay', short: 'InfinitePay', methods: [{ value: 'link', label: 'Link de pagamento (Pix ou cartão)' }], auto: true },
  asaas: { label: 'Asaas', short: 'Asaas', methods: [{ value: 'pix', label: 'Pix' }, { value: 'boleto', label: 'Boleto (com Pix)' }, { value: 'link', label: 'Fatura: o cliente escolhe Pix, boleto ou cartão' }], auto: true },
}

export const CHARGE_STATUS = {
  pending: { label: 'Aguardando', tone: 'amber' },
  paid: { label: 'Pago', tone: 'green' },
  cancelled: { label: 'Cancelada', tone: 'slate' },
  expired: { label: 'Expirada', tone: 'slate' },
  error: { label: 'Erro', tone: 'red' },
} as const

export const publicChargeUrl = (token: string) =>
  `${publicBase()}/pagar/${token}`

export function usePaymentProviders() {
  const { current } = useAuth()
  const [list, setList] = useState<{ provider: Provider; environment: string }[] | undefined>(undefined)
  useEffect(() => {
    if (!current) return
    supabase.rpc('list_payment_providers', { p_tenant: current.tenant.id }).then(({ data }) => {
      const order: Provider[] = ['pix', 'mercadopago', 'infinitepay', 'asaas']
      setList(((data as { provider: Provider; environment: string }[]) ?? []).sort((a, b) => order.indexOf(a.provider) - order.indexOf(b.provider)))
    })
  }, [current])
  return list
}

/** Quem pode gerar cobrança: financeiro (edição) ou, a partir de uma OS, quem edita OS. Plano pago. */
export function useCanCharge(fromOrder: boolean) {
  const { access, hasPaidPlan } = useAuth()
  return hasPaidPlan && (access('finance') === 'edit' || (fromOrder && access('orders') === 'edit'))
}

async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

// ---------------------------------------------------------------------
// Criar cobrança
// ---------------------------------------------------------------------
export function ChargeModal({ amount, description, orderId, clientId: fixedClient, entryId, clientPhone, pickClient, onClose }: {
  amount?: number; description: string; orderId?: string | null; clientId?: string | null; entryId?: string | null
  clientPhone?: string | null; pickClient?: { id: string; name: string; phone?: string | null }[]; onClose: (changed?: boolean) => void
}) {
  const [picked, setPicked] = useState('')
  const clientId = fixedClient ?? (picked || null)
  const phone = clientPhone ?? pickClient?.find((c) => c.id === picked)?.phone
  const { current, can } = useAuth()
  const providers = usePaymentProviders()
  const [form, setForm] = useState({ provider: '' as Provider | '', method: 'pix' as Method, amount: amount ? String(amount.toFixed(2)).replace('.', ',') : '', description, due: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState<Charge | null>(null)

  useEffect(() => {
    if (providers?.length && !form.provider) {
      const p = providers[0].provider
      setForm((f) => ({ ...f, provider: p, method: PROVIDERS[p].methods[0].value }))
    }
  }, [providers])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!current || !form.provider) return
    const value = num(form.amount)
    if (!value || value <= 0) return setError('Informe o valor.')
    setBusy(true)
    setError('')
    try {
      let charge: Charge
      if (form.provider === 'pix') {
        const { data, error } = await supabase.rpc('create_charge', {
          p_tenant: current.tenant.id, p_provider: 'pix', p_method: 'pix', p_amount: value, p_description: form.description.trim(),
          p_order: orderId ?? null, p_client: clientId ?? null, p_entry: entryId ?? null, p_due: form.due || null,
        })
        if (error) throw new Error(error.message)
        charge = data as Charge
      } else {
        charge = await api<Charge>(`/api/tenants/${current.tenant.id}/charges`, {
          method: 'POST',
          body: JSON.stringify({ provider: form.provider, method: form.method, amount: value, description: form.description.trim(), order_id: orderId ?? null, client_id: clientId ?? null, financial_entry_id: entryId ?? null, due_date: form.due || null }),
        })
      }
      setCreated(charge)
    } catch (err) {
      setError((err as Error).message || 'Não foi possível gerar a cobrança.')
    } finally {
      setBusy(false)
    }
  }

  if (created) return <ChargeViewModal charge={created} clientPhone={phone} onClose={() => onClose(true)} />

  return (
    <Modal open title="Cobrar cliente" onClose={() => onClose()}>
      {providers === undefined ? (
        <p className="text-sm text-slate-500">Carregando…</p>
      ) : providers.length === 0 ? (
        <div className="flex flex-col gap-3">
          <Alert kind="info">Nenhuma forma de pagamento conectada ainda.</Alert>
          <p className="text-sm text-slate-600">
            Conecte o Pix da sua chave, Mercado Pago, InfinitePay ou Asaas para gerar QR Code e link de pagamento para o cliente. O dinheiro cai direto na sua conta.
          </p>
          {can('owner', 'admin')
            ? <Link to="/empresa/recebimentos?aba=formas" className="text-sm font-medium text-brand-600 hover:underline">Conectar em Empresa → Recebimentos</Link>
            : <p className="text-sm text-slate-500">Peça ao administrador da empresa para conectar.</p>}
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4">
          {error && <Alert kind="error">{error}</Alert>}
          {pickClient && !fixedClient && (
            <Field label="Cliente">
              <Select value={picked} onChange={(e) => setPicked(e.target.value)}>
                <option value="">Sem cliente vinculado</option>
                {pickClient.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Receber por">
              <Select value={form.provider} onChange={(e) => { const p = e.target.value as Provider; setForm({ ...form, provider: p, method: PROVIDERS[p].methods[0].value }) }}>
                {providers.map((p) => <option key={p.provider} value={p.provider}>{PROVIDERS[p.provider].label}{p.environment === 'sandbox' && p.provider === 'asaas' ? ' (teste)' : ''}</option>)}
              </Select>
            </Field>
            <Field label="Forma">
              <Select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value as Method })}>
                {form.provider && PROVIDERS[form.provider].methods.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </Select>
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Valor (R$) *"><Input money inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} required /></Field>
            <Field label="Vencimento"><Input type="date" min={localDate()} value={form.due} onChange={(e) => setForm({ ...form, due: e.target.value })} /></Field>
          </div>
          <Field label="Descrição *"><Input maxLength={300} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} required /></Field>
          <p className="text-xs text-slate-500">
            {form.provider && PROVIDERS[form.provider].auto
              ? 'A baixa é automática quando o cliente pagar. O valor cai direto na sua conta.'
              : 'Pix direto na sua chave: funciona com qualquer banco. Confirme o recebimento no app do banco e clique em "Marcar como pago".'}
            {' '}A cobrança também entra como conta a receber no Financeiro.
          </p>
          <Button type="submit" loading={busy}><QrCode size={18} /> Gerar cobrança</Button>
        </form>
      )}
    </Modal>
  )
}

// ---------------------------------------------------------------------
// Ver cobrança (QR, copia e cola, link, WhatsApp, baixa)
// ---------------------------------------------------------------------
export function ChargeViewModal({ charge: initial, clientPhone, onClose }: { charge: Charge; clientPhone?: string | null; onClose: (changed?: boolean) => void }) {
  const { current } = useAuth()
  const [charge, setCharge] = useState(initial)
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null)
  const [changed, setChanged] = useState(false)
  const link = publicChargeUrl(charge.public_token)
  const qr = charge.pix_qr_base64 ? `data:image/png;base64,${charge.pix_qr_base64}` : charge.pix_code ? qrDataUrl(charge.pix_code) : null
  const pending = charge.status === 'pending'
  const company = current?.tenant.name ?? ''
  const waText = `Olá! Segue a cobrança de ${company}: ${charge.description} — ${brl(Number(charge.amount))}.\nPague por aqui: ${link}`

  async function doCopy(text: string, what: string) {
    setMsg((await copy(text)) ? { kind: 'success', text: `${what} copiado.` } : { kind: 'info', text: 'Selecione e copie o texto manualmente.' })
  }

  async function action(kind: 'paid' | 'cancel' | 'refresh') {
    if (!current) return
    if (kind === 'paid' && !confirm('Confirmar que o valor caiu na sua conta? A conta a receber será baixada.')) return
    if (kind === 'cancel' && !confirm('Cancelar esta cobrança?')) return
    setBusy(kind)
    setMsg(null)
    try {
      let next: Charge
      if (kind === 'refresh' || (kind === 'cancel' && charge.provider !== 'pix')) {
        next = await api<Charge>(`/api/tenants/${current.tenant.id}/charges/${charge.id}/${kind}`, { method: 'POST' })
      } else {
        const { data, error } = await supabase.rpc(kind === 'paid' ? 'mark_charge_paid' : 'cancel_charge', { p_charge: charge.id })
        if (error) throw new Error(error.message)
        next = data as Charge
      }
      setCharge({ ...charge, ...next })
      setChanged(true)
      if (kind === 'refresh') setMsg(next.status === 'paid' ? { kind: 'success', text: 'Pagamento confirmado!' } : { kind: 'info', text: 'Ainda não consta pagamento.' })
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message })
    } finally {
      setBusy('')
    }
  }

  return (
    <Modal open title={`Cobrança nº ${charge.number}`} onClose={() => onClose(changed)}>
      <div className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-2xl font-bold">{brl(Number(charge.amount))}</p>
            <p className="text-sm text-slate-500">{charge.description}</p>
            <p className="text-xs text-slate-400">{PROVIDERS[charge.provider].short}{charge.due_date ? ` · vence ${charge.due_date.split('-').reverse().join('/')}` : ''}</p>
          </div>
          <Badge tone={CHARGE_STATUS[charge.status].tone}>{CHARGE_STATUS[charge.status].label}</Badge>
        </div>
        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
        {charge.status === 'error' && <Alert kind="error">{charge.error || 'O provedor recusou a cobrança.'}</Alert>}
        {charge.status === 'paid' && (
          <Alert kind="success">Pago{charge.paid_at ? ` em ${fmtDateTime(charge.paid_at)}` : ''}{charge.paid_via === 'manual' ? ' (confirmado manualmente)' : ''}. A conta a receber foi baixada no Financeiro.</Alert>
        )}

        {pending && qr && (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-slate-200 p-4">
            <img src={qr} alt="QR Code Pix" className="h-52 w-52" />
            {charge.pix_code && (
              <>
                <p className="w-full break-all rounded-lg bg-slate-50 p-2 font-mono text-[11px] text-slate-600" data-testid="pix-code">{charge.pix_code}</p>
                <Button type="button" variant="secondary" onClick={() => doCopy(charge.pix_code!, 'Código Pix')} className="w-full"><Copy size={16} /> Copiar Pix copia e cola</Button>
              </>
            )}
          </div>
        )}
        {pending && charge.payment_url && (
          <a href={charge.payment_url} target="_blank" rel="noreferrer" className="flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-slate-200 text-sm font-medium text-brand-700 hover:bg-slate-50">
            <ExternalLink size={16} /> Abrir página de pagamento do {PROVIDERS[charge.provider].short}
          </a>
        )}

        {pending && (
          <div className="grid gap-2 rounded-xl bg-slate-50 p-3">
            <p className="text-xs font-medium text-slate-500">Enviar ao cliente</p>
            <div className="grid grid-cols-2 gap-2">
              <a href={whatsapp(clientPhone, waText)} target="_blank" rel="noreferrer" className="flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-emerald-600 text-sm font-medium text-white hover:bg-emerald-700">
                <MessageCircle size={16} /> WhatsApp
              </a>
              <Button type="button" variant="secondary" onClick={() => doCopy(link, 'Link')}><Copy size={16} /> Copiar link</Button>
            </div>
          </div>
        )}

        {pending && (
          <div className="flex flex-col gap-2 border-t border-slate-100 pt-3">
            {charge.provider !== 'pix' && <Button type="button" variant="secondary" onClick={() => action('refresh')} loading={busy === 'refresh'}><RefreshCw size={16} /> Verificar pagamento</Button>}
            <Button type="button" onClick={() => action('paid')} loading={busy === 'paid'} className="bg-emerald-600 hover:bg-emerald-700"><CheckCircle2 size={16} /> Marcar como pago</Button>
            <Button type="button" variant="ghost" onClick={() => action('cancel')} loading={busy === 'cancel'} className="text-red-600"><Ban size={16} /> Cancelar cobrança</Button>
          </div>
        )}
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------
// Lista de cobranças (na OS, no cliente)
// ---------------------------------------------------------------------
export function ChargesSection({ orderId, clientId, amount, description, clientPhone, title = 'Cobranças' }: {
  orderId?: string; clientId?: string; amount?: number; description: string; clientPhone?: string | null; title?: string
}) {
  const canCharge = useCanCharge(!!orderId)
  const [rows, setRows] = useState<Charge[]>([])
  const [creating, setCreating] = useState(false)
  const [viewing, setViewing] = useState<Charge | null>(null)

  const load = useCallback(async () => {
    let q = supabase.from('payment_charges').select('*').order('created_at', { ascending: false }).limit(20)
    q = orderId ? q.eq('order_id', orderId) : q.eq('client_id', clientId!)
    const { data } = await q
    setRows((data as Charge[]) ?? [])
  }, [orderId, clientId])
  useEffect(() => { load() }, [load])

  if (!canCharge && !rows.length) return null
  const open = rows.some((r) => r.status === 'pending')

  return (
    <div className="rounded-lg border border-slate-200 p-3" data-testid="charges-section">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-medium"><Wallet size={16} className="text-brand-600" /> {title}</p>
        {canCharge && <Button type="button" variant={open ? 'secondary' : 'primary'} onClick={() => setCreating(true)} className="min-h-[36px] px-3 py-1.5 text-sm"><QrCode size={15} /> Cobrar cliente</Button>}
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">Gere Pix, boleto ou link de pagamento e envie ao cliente pelo WhatsApp.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {rows.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => setViewing(c)} className="flex w-full items-center justify-between gap-3 py-2 text-left hover:bg-slate-50">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{brl(Number(c.amount))} · {PROVIDERS[c.provider].short}</p>
                  <p className="truncate text-xs text-slate-500">Nº {c.number} · {c.description}</p>
                </div>
                <Badge tone={CHARGE_STATUS[c.status].tone}>{CHARGE_STATUS[c.status].label}</Badge>
              </button>
            </li>
          ))}
        </ul>
      )}
      {creating && <ChargeModal amount={amount} description={description} orderId={orderId} clientId={clientId} clientPhone={clientPhone} onClose={(c) => { setCreating(false); if (c) load() }} />}
      {viewing && <ChargeViewModal charge={viewing} clientPhone={clientPhone} onClose={(c) => { setViewing(null); if (c) load() }} />}
    </div>
  )
}
