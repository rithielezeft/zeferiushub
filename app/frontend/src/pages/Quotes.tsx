import { DiscountInput, discountValue, type DiscountMode } from '../components/DiscountInput'
import { examplesOf } from '../lib/segments'
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { publicBase } from '../lib/env'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ClipboardList, Copy, Eye, Lock, MessageCircle, Plus, Search, Send, Trash2, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { useClientOptions } from '../lib/hooks'
import { QUOTE_STATUS, brl, fmtDate, localDate, num, whatsapp } from '../lib/format'
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Spinner, Textarea } from '../components/ui'

type Status = keyof typeof QUOTE_STATUS
interface Quote {
  id: string
  tenant_id: string
  client_id: string
  number: number
  title: string
  status: Exclude<Status, 'expired'>
  total: number
  discount: number
  valid_until: string | null
  notes: string | null
  public_token: string
  customer_note: string | null
  created_at: string
  approved_at: string | null
}
interface Item { description: string; quantity: string; unit_price: string }

const FILTERS: { key: 'all' | Status; label: string }[] = [
  { key: 'all', label: 'Todos' },
  { key: 'draft', label: 'Rascunhos' },
  { key: 'sent', label: 'Aguardando' },
  { key: 'approved', label: 'Aprovados' },
  { key: 'rejected', label: 'Recusados' },
]

const emptyItem = (): Item => ({ description: '', quantity: '1', unit_price: '' })
const plusDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return localDate(d) }
const effective = (q: Quote): Status => (q.status === 'sent' && q.valid_until && q.valid_until < localDate() ? 'expired' : q.status)
export const publicQuoteUrl = (token: string) =>
  `${publicBase()}/orcamento/${token}`

export default function Quotes() {
  const { current, can, access } = useAuth()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { clients } = useClientOptions()
  const clientName = useMemo(() => new Map(clients.map((c) => [c.id, c.name])), [clients])
  const [items, setItems] = useState<Quote[] | null>(null)
  const [filter, setFilter] = useState<'all' | Status>('all')
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Quote | null | 'new'>(params.get('novo') ? 'new' : null)
  const [presetClient] = useState(() => params.get('cliente') ?? undefined)
  const tenantId = current?.tenant.id

  const load = useCallback(async () => {
    if (!tenantId) return
    const { data } = await supabase.from('quotes').select('*').eq('tenant_id', tenantId).order('number', { ascending: false }).limit(300)
    setItems((data as Quote[]) ?? [])
  }, [tenantId])
  useEffect(() => { load() }, [load])

  const visible = (items ?? []).filter((x) => {
    if (filter !== 'all' && effective(x) !== filter) return false
    const t = q.trim().toLowerCase()
    return !t || x.title.toLowerCase().includes(t) || (clientName.get(x.client_id) ?? '').toLowerCase().includes(t) || String(x.number) === t
  })

  function close(changed?: boolean) {
    setEditing(null)
    if (params.get('novo')) setParams({}, { replace: true })
    if (changed) load()
  }

  return (
    <>
      <PageHeader
        title="Orçamentos"
        subtitle="Crie, envie pelo WhatsApp e acompanhe a aprovação"
        action={access('quotes') === 'edit' && <Button onClick={() => setEditing('new')} className="w-full sm:w-auto"><Plus size={18} /> Novo orçamento</Button>}
      />

      <div className="mb-3 flex gap-2 overflow-x-auto pb-1">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => setFilter(f.key)}
            className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium ${filter === f.key ? 'bg-brand-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}
          >
            {f.label}
          </button>
        ))}
      </div>
      <div className="relative mb-4">
        <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <Input placeholder="Buscar por título, cliente ou número" value={q} onChange={(e) => setQ(e.target.value)} className="pl-10" />
      </div>

      {!items ? (
        <Spinner />
      ) : visible.length === 0 ? (
        <Empty
          title={items.length ? 'Nenhum orçamento neste filtro' : 'Nenhum orçamento ainda'}
          text={items.length ? undefined : 'Monte o primeiro orçamento com os itens do serviço e envie o link para o cliente aprovar.'}
          action={!items.length && <Button onClick={() => setEditing('new')}><Plus size={18} /> Criar orçamento</Button>}
        />
      ) : (
        <div className="grid gap-2">
          {visible.map((x) => {
            const st = QUOTE_STATUS[effective(x)]
            return (
              <Card key={x.id} className="cursor-pointer p-4 transition hover:border-brand-500">
                <button onClick={() => setEditing(x)} className="flex w-full flex-col gap-1 text-left sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-xs text-slate-400">Nº {x.number} · {fmtDate(x.created_at)}</p>
                    <p className="truncate font-medium">{x.title}</p>
                    <p className="truncate text-sm text-slate-500">{clientName.get(x.client_id) ?? '—'}</p>
                  </div>
                  <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-end">
                    <span className="text-lg font-semibold">{brl(Number(x.total))}</span>
                    <Badge tone={st.tone}>{st.label}</Badge>
                  </div>
                </button>
              </Card>
            )
          })}
        </div>
      )}

      {editing && (
        <QuoteEditor
          quote={editing === 'new' ? null : editing}
          clients={clients}
          canDelete={can('owner', 'admin')}
          onClose={close}
          onOpenOrder={() => navigate('/clientes/ordens')}
          onPreview={(token) => navigate(`/orcamento/${token}`)}
          presetClientId={presetClient}
        />
      )}
    </>
  )
}

function QuoteEditor({
  quote, clients, canDelete, onClose, onOpenOrder, onPreview, presetClientId,
}: {
  presetClientId?: string
  quote: Quote | null
  clients: { id: string; name: string; phone?: string | null }[]
  canDelete: boolean
  onClose: (changed?: boolean) => void
  onOpenOrder: () => void
  onPreview: (token: string) => void
}) {
  const { current, hasPaidPlan, access, segment } = useAuth()
  const navigate = useNavigate()
  const canEdit = access('quotes') === 'edit'
  const [saved, setSaved] = useState<Quote | null>(quote)
  const [form, setForm] = useState({
    client_id: quote?.client_id ?? presetClientId ?? '',
    title: quote?.title ?? '',
    valid_until: quote?.valid_until ?? plusDays(15),
    notes: quote?.notes ?? '',
    discount: quote ? String(quote.discount ?? 0) : '0',
  })
  const [lines, setLines] = useState<Item[]>([emptyItem()])
  const [loadingItems, setLoadingItems] = useState(!!quote)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [changed, setChanged] = useState(false)
  const [share, setShare] = useState(false)
  const [copied, setCopied] = useState(false)

  const locked = saved?.status === 'approved' || !canEdit

  useEffect(() => {
    if (!quote) return
    supabase.from('quote_items').select('description, quantity, unit_price').eq('quote_id', quote.id).order('position').then(({ data }) => {
      const rows = (data ?? []) as { description: string; quantity: number; unit_price: number }[]
      setLines(rows.length ? rows.map((r) => ({ description: r.description, quantity: String(Number(r.quantity)), unit_price: String(Number(r.unit_price)) })) : [emptyItem()])
      setLoadingItems(false)
    })
  }, [quote])

  const subtotal = lines.reduce((s, l) => s + Math.round(num(l.quantity) * num(l.unit_price) * 100) / 100, 0)
  const [discMode, setDiscMode] = useState<DiscountMode>('brl')
  const discountBrl = discountValue(form.discount, discMode, subtotal)
  const total = Math.max(subtotal - discountBrl, 0)
  const client = clients.find((c) => c.id === form.client_id)

  const setLine = (i: number, patch: Partial<Item>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)))

  async function reloadQuote(id: string) {
    const { data } = await supabase.from('quotes').select('*').eq('id', id).maybeSingle()
    if (data) setSaved(data as Quote)
    return data as Quote | null
  }

  async function save(e?: FormEvent) {
    e?.preventDefault()
    if (!current) return null
    setError('')
    if (!form.client_id) { setError('Escolha o cliente.'); return null }
    const valid = lines.filter((l) => l.description.trim())
    if (!valid.length) { setError('Adicione pelo menos um item com descrição.'); return null }
    if (valid.some((l) => num(l.quantity) <= 0)) { setError('A quantidade de cada item precisa ser maior que zero.'); return null }
    setBusy('save')
    const { data, error } = await supabase.rpc('save_quote', {
      p_quote: { id: saved?.id ?? null, tenant_id: current.tenant.id, ...form, discount: discountBrl },
      p_items: valid.map((l) => ({ description: l.description.trim(), quantity: num(l.quantity), unit_price: num(l.unit_price) })),
    })
    setBusy('')
    if (error) { setError(error.message || 'Não foi possível salvar.'); return null }
    setChanged(true)
    return reloadQuote(data as string)
  }

  async function send() {
    const q = await save()
    if (!q) return
    setBusy('send')
    const { error } = await supabase.from('quotes').update({ status: 'sent', sent_at: new Date().toISOString() }).eq('id', q.id)
    setBusy('')
    if (error) return setError('Não foi possível marcar como enviado.')
    await reloadQuote(q.id)
    setShare(true)
  }

  async function toOrder() {
    if (!saved || !current) return
    setBusy('order')
    const { data: existing } = await supabase.from('service_orders').select('id').eq('quote_id', saved.id).limit(1)
    if (!existing?.length) {
      const desc = lines.filter((l) => l.description.trim()).map((l) => `${num(l.quantity)}× ${l.description}`).join('\n')
      const { error } = await supabase.from('service_orders').insert({
        tenant_id: current.tenant.id, client_id: saved.client_id, quote_id: saved.id, title: saved.title, description: desc, amount: Number(saved.total), status: 'open',
      })
      if (error) { setBusy(''); return setError('Não foi possível gerar a ordem de serviço.') }
    }
    setBusy('')
    onOpenOrder()
  }

  async function remove() {
    if (!saved || !confirm(`Excluir o orçamento nº ${saved.number}?`)) return
    const { error } = await supabase.from('quotes').delete().eq('id', saved.id)
    if (error) return setError('Não é possível excluir: há uma ordem de serviço ligada a este orçamento.')
    onClose(true)
  }

  const link = saved ? publicQuoteUrl(saved.public_token) : ''
  const message = saved
    ? `Olá${client ? `, ${client.name.split(' ')[0]}` : ''}! Segue o orçamento nº ${saved.number} (${saved.title}) de ${current?.tenant.name}: ${brl(Number(saved.total))}. Para ver os detalhes e aprovar: ${link}`
    : ''

  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setError('Não foi possível copiar. Selecione o link e copie manualmente.')
    }
  }

  const st = saved ? QUOTE_STATUS[effective(saved)] : null

  return (
    <Modal open title={saved ? `Orçamento nº ${saved.number}` : 'Novo orçamento'} onClose={() => onClose(changed)}>
      {loadingItems ? (
        <Spinner />
      ) : (
        <form onSubmit={save} className="flex flex-col gap-4">
          {st && (
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={st.tone}>{st.label}</Badge>
              {saved?.approved_at && <span className="text-xs text-slate-500">Aprovado em {fmtDate(saved.approved_at)}</span>}
            </div>
          )}
          {saved?.customer_note && <Alert kind="info">Comentário do cliente: “{saved.customer_note}”</Alert>}
          {error && <Alert>{error}</Alert>}

          <Field label="Cliente *">
            <Select value={form.client_id} onChange={(e) => setForm({ ...form, client_id: e.target.value })} disabled={locked}>
              <option value="">Selecione…</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          {!clients.length && <p className="-mt-2 text-xs text-slate-500">Cadastre um cliente primeiro em Clientes.</p>}

          <Field label="Título *">
            <Input placeholder={`Ex.: ${examplesOf(segment).quote}`} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} disabled={locked} />
          </Field>

          <div>
            <p className="mb-2 text-sm font-medium text-slate-700">Itens</p>
            <div className="flex flex-col gap-2">
              {lines.map((l, i) => (
                <div key={i} className="rounded-lg border border-slate-200 p-3">
                  <div className="flex gap-2">
                    <Input placeholder={`Ex.: ${examplesOf(segment).material}`} value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} disabled={locked} />
                    {!locked && lines.length > 1 && (
                      <button type="button" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Remover item">
                        <X size={18} />
                      </button>
                    )}
                  </div>
                  <div className="mt-2 grid grid-cols-3 items-end gap-2">
                    <label className="text-xs text-slate-500">Qtd.
                      <Input type="number" inputMode="decimal" min="0" step="any" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} disabled={locked} />
                    </label>
                    <label className="text-xs text-slate-500">Valor unit.
                      <Input money type="number" inputMode="decimal" min="0" step="0.01" placeholder="0,00" value={l.unit_price} onChange={(e) => setLine(i, { unit_price: e.target.value })} disabled={locked} />
                    </label>
                    <p className="pb-3 text-right text-sm font-medium">{brl(num(l.quantity) * num(l.unit_price))}</p>
                  </div>
                </div>
              ))}
            </div>
            {!locked && (
              <button type="button" onClick={() => setLines((ls) => [...ls, emptyItem()])} className="mt-2 flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline">
                <Plus size={16} /> Adicionar item
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Desconto">
              <DiscountInput className="items-start" value={form.discount} mode={discMode} base={subtotal} disabled={locked} testid="quote-discount"
                onChange={(v, m) => { setForm({ ...form, discount: v }); setDiscMode(m) }} />
            </Field>
            <Field label="Válido até">
              <Input type="date" value={form.valid_until} onChange={(e) => setForm({ ...form, valid_until: e.target.value })} disabled={locked} />
            </Field>
          </div>

          <div className="rounded-lg bg-slate-50 p-3 text-sm">
            <div className="flex justify-between text-slate-500"><span>Subtotal</span><span>{brl(subtotal)}</span></div>
            {discountBrl > 0 && <div className="flex justify-between text-slate-500"><span>Desconto{discMode === 'pct' ? ` (${form.discount}%)` : ''}</span><span>− {brl(discountBrl)}</span></div>}
            <div className="mt-1 flex justify-between text-base font-semibold"><span>Total</span><span>{brl(total)}</span></div>
          </div>

          <Field label="Observações para o cliente">
            <Textarea placeholder="Prazo de execução, forma de pagamento, garantia…" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} disabled={locked} />
          </Field>

          {share && saved && (
            <Card className="border-brand-100 bg-brand-50 p-3">
              <p className="mb-2 text-sm font-medium text-brand-700">Envie o link para o cliente aprovar</p>
              <p className="mb-3 break-all rounded bg-white px-2 py-1.5 text-xs text-slate-600">{link}</p>
              <div className="grid grid-cols-2 gap-2">
                <a href={whatsapp(client?.phone, message)} target="_blank" rel="noreferrer" className="flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3 text-sm font-medium text-white hover:bg-emerald-700">
                  <MessageCircle size={18} /> WhatsApp
                </a>
                <Button type="button" variant="secondary" onClick={copy}><Copy size={16} /> {copied ? 'Copiado!' : 'Copiar link'}</Button>
              </div>
            </Card>
          )}

          <div className="flex flex-col gap-2 border-t border-slate-100 pt-4">
            {!locked && (
              <div className="grid gap-2 sm:grid-cols-2">
                <Button type="submit" variant="secondary" loading={busy === 'save'}>Salvar</Button>
                {hasPaidPlan ? (
                  <Button type="button" onClick={send} loading={busy === 'send'}><Send size={16} /> {saved?.status === 'sent' ? 'Reenviar ao cliente' : 'Salvar e enviar'}</Button>
                ) : (
                  <Button type="button" variant="secondary" onClick={() => navigate('/empresa/planos')} className="text-amber-700"><Lock size={16} /> Enviar e baixar PDF: requer plano</Button>
                )}
              </div>
            )}
            {hasPaidPlan && saved && saved.status !== 'draft' && (
              <Button type="button" variant="ghost" onClick={() => onPreview(saved.public_token)}><Eye size={16} /> Ver como o cliente</Button>
            )}
            {hasPaidPlan && saved?.status === 'sent' && !share && (
              <Button type="button" variant="ghost" onClick={() => setShare(true)}><MessageCircle size={16} /> Compartilhar link</Button>
            )}
            {saved?.status === 'approved' && access('orders') === 'edit' && <Button type="button" onClick={toOrder} loading={busy === 'order'}><ClipboardList size={16} /> Gerar ordem de serviço</Button>}
            {saved && canDelete && saved.status !== 'approved' && (
              <Button type="button" variant="ghost" onClick={remove} className="text-red-600"><Trash2 size={16} /> Excluir orçamento</Button>
            )}
          </div>
        </form>
      )}
    </Modal>
  )
}
