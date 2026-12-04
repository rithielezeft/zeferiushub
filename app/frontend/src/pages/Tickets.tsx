import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ClipboardList, LifeBuoy, Plus } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { fmtDateTime } from '../lib/format'
import { useClientOptions } from '../lib/hooks'
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Spinner, Textarea } from '../components/ui'

interface Ticket { id: string; number: number; client_id: string; subject: string; description: string | null; status: 'open' | 'in_progress' | 'closed'; source: string; order_id: string | null; created_at: string; closed_at: string | null }
const ST = { open: { label: 'Aberto', tone: 'red' }, in_progress: { label: 'Em atendimento', tone: 'amber' }, closed: { label: 'Resolvido', tone: 'green' } } as const

export default function Tickets() {
  const { current, access, segment } = useAuth()
  const canEdit = access('orders') === 'edit'
  const { clients } = useClientOptions()
  const name = useMemo(() => new Map(clients.map((c) => [c.id, c.name])), [clients])
  const [list, setList] = useState<Ticket[] | null>(null)
  const [filter, setFilter] = useState<'active' | 'closed' | 'all'>('active')
  const [open, setOpen] = useState<Ticket | null>(null)
  const [creating, setCreating] = useState(false)

  const load = useCallback(async () => {
    if (!current) return
    let q = supabase.from('tickets').select('*').eq('tenant_id', current.tenant.id).order('created_at', { ascending: false }).limit(300)
    if (filter === 'active') q = q.in('status', ['open', 'in_progress'])
    if (filter === 'closed') q = q.eq('status', 'closed')
    const { data } = await q
    setList((data as Ticket[]) ?? [])
  }, [current, filter])
  useEffect(() => { load() }, [load])

  return (
    <>
      <PageHeader title="Chamados" subtitle="Pedidos de atendimento abertos pelos clientes no portal ou pela equipe"
        action={canEdit && <Button onClick={() => setCreating(true)}><Plus size={16} /> Novo chamado</Button>} />
      <div className="mb-3 flex gap-2">
        {(['active', 'closed', 'all'] as const).map((k) => <Button key={k} variant={filter === k ? 'primary' : 'secondary'} onClick={() => setFilter(k)}>{{ active: 'Em aberto', closed: 'Resolvidos', all: 'Todos' }[k]}</Button>)}
      </div>
      {!list ? <Spinner /> : list.length === 0 ? <Empty title="Nenhum chamado" text="Envie o link do portal para seus clientes (no cadastro do cliente → Ações → Portal do cliente)." /> : (
        <Card className="p-0">
          <ul className="divide-y divide-slate-100">
            {list.map((t) => (
              <li key={t.id}>
                <button className="flex w-full items-center gap-3 p-4 text-left hover:bg-slate-50" onClick={() => setOpen(t)} data-testid="ticket-row">
                  <LifeBuoy size={18} className="shrink-0 text-slate-400" />
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium">{t.subject}</span><span className="block text-xs text-slate-500">nº {t.number} · {name.get(t.client_id) ?? 'Cliente'} · {fmtDateTime(t.created_at)} · {t.source === 'portal' ? 'pelo portal' : 'pela equipe'}</span></span>
                  <Badge tone={ST[t.status].tone}>{ST[t.status].label}</Badge>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {open && <TicketModal ticket={open} clientName={name.get(open.client_id) ?? ''} canEdit={canEdit} orderLabel={segment.orderLabel} onClose={(c) => { setOpen(null); if (c) load() }} />}
      {creating && <NewTicket clients={clients} onClose={(c) => { setCreating(false); if (c) load() }} />}
    </>
  )
}

function TicketModal({ ticket: t, clientName, canEdit, orderLabel, onClose }: { ticket: Ticket; clientName: string; canEdit: boolean; orderLabel: string; onClose: (changed?: boolean) => void }) {
  const { current } = useAuth()
  const [err, setErr] = useState('')
  async function setStatus(status: Ticket['status']) {
    const { error } = await supabase.from('tickets').update({ status, closed_at: status === 'closed' ? new Date().toISOString() : null }).eq('id', t.id)
    if (error) return setErr(error.message)
    onClose(true)
  }
  async function toOrder() {
    if (!current) return
    const id = crypto.randomUUID()
    const { error } = await supabase.from('service_orders').insert({ id, tenant_id: current.tenant.id, client_id: t.client_id, title: t.subject.slice(0, 160), description: t.description, status: 'open' })
    if (error) return setErr(error.message)
    await supabase.from('tickets').update({ order_id: id, status: 'in_progress' }).eq('id', t.id)
    onClose(true)
  }
  return (
    <Modal open title={`Chamado nº ${t.number}`} onClose={() => onClose()}>
      <div className="flex flex-col gap-3 text-sm">
        <div><div className="text-xs text-slate-500">{clientName} · {fmtDateTime(t.created_at)}</div><div className="text-base font-semibold">{t.subject}</div></div>
        {t.description && <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3">{t.description}</p>}
        {t.order_id && <Link to="/clientes/ordens" className="flex items-center gap-1 text-brand-600"><ClipboardList size={14} /> {orderLabel} criada a partir deste chamado</Link>}
        {err && <Alert>{err}</Alert>}
        {canEdit && (
          <div className="grid gap-2 sm:grid-cols-3">
            {!t.order_id && t.status !== 'closed' && <Button onClick={toOrder} data-testid="ticket-to-order"><ClipboardList size={16} /> Abrir {orderLabel.toLowerCase()}</Button>}
            {t.status === 'open' && <Button variant="secondary" onClick={() => setStatus('in_progress')}>Em atendimento</Button>}
            {t.status !== 'closed' ? <Button variant="secondary" onClick={() => setStatus('closed')}>Marcar resolvido</Button> : <Button variant="secondary" onClick={() => setStatus('open')}>Reabrir</Button>}
          </div>
        )}
      </div>
    </Modal>
  )
}

function NewTicket({ clients, onClose }: { clients: { id: string; name: string }[]; onClose: (changed?: boolean) => void }) {
  const { current } = useAuth()
  const [f, setF] = useState({ client_id: '', subject: '', description: '' })
  const [err, setErr] = useState('')
  async function save() {
    if (!current) return
    const { error } = await supabase.from('tickets').insert({ id: crypto.randomUUID(), tenant_id: current.tenant.id, client_id: f.client_id, subject: f.subject.trim(), description: f.description.trim() || null, source: 'internal' })
    if (error) return setErr(error.message)
    onClose(true)
  }
  return (
    <Modal open title="Novo chamado" onClose={() => onClose()}>
      <div className="flex flex-col gap-3">
        <Field label="Cliente"><Select value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value })}><option value="">Escolha…</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        <Field label="Assunto"><Input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field>
        <Field label="Descrição"><Textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        {err && <Alert>{err}</Alert>}
        <Button disabled={!f.client_id || f.subject.trim().length < 3} onClick={save}>Abrir chamado</Button>
      </div>
    </Modal>
  )
}
