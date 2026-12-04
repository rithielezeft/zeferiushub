import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactElement } from 'react'
import { ChevronLeft, ChevronRight, ClipboardList, Plus, RefreshCw, StickyNote, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { useClientOptions, usePeople, useTeams, useMembers, type Person, type TeamOption } from '../lib/hooks'
import { ORDER_STATUS, cap, fmtTime, fromLocalInput, localDate, toLocalInput } from '../lib/format'
import { OrderEditor, type Order } from './Orders'
import { Alert, Badge, Button, Card, Field, Input, Modal, Select, Spinner, Textarea } from '../components/ui'

interface Appointment {
  id: string
  tenant_id: string
  client_id: string | null
  order_id: string | null
  title: string
  starts_at: string
  ends_at: string | null
  assigned_to: string | null
  team_id: string | null
  notes: string | null
}
interface Note { id: string; day: string; text: string; color: string | null; assigned_to: string | null; team_id: string | null }
interface Ev {
  key: string
  kind: 'order' | 'appt'
  at: string
  day: string
  label: string
  color: string
  assigned_to: string | null
  team_id: string | null
  done: boolean
  order?: Order
  appt?: Appointment
}

type View = 'month' | 'week' | 'day' | 'list'
type By = 'all' | 'tech' | 'team' | 'sector'

const DOW = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const NOTE_COLORS = ['#fde68a', '#fdba74', '#fca5a5', '#f9a8d4', '#c4b5fd', '#93c5fd', '#86efac', '#e2e8f0']
const sod = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const fromKey = (k: string) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d) }
const daysBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 86400000)
const shortTime = (iso: string) => {
  const d = new Date(iso)
  const h = d.getHours(), m = d.getMinutes()
  return m ? `${h}:${String(m).padStart(2, '0')}` : `${h}h`
}

function rangeFor(view: View, anchor: Date) {
  if (view === 'day') return [sod(anchor), addDays(sod(anchor), 1)] as const
  if (view === 'week') { const s = addDays(sod(anchor), -anchor.getDay()); return [s, addDays(s, 7)] as const }
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1)
  const start = addDays(first, -first.getDay())
  const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0)
  return [start, addDays(last, 7 - last.getDay())] as const
}

export default function Agenda() {
  const { current, access, segment } = useAuth()
  const { clients } = useClientOptions()
  const members = useMembers()
  const { people } = usePeople()
  const { teams, sectors } = useTeams()
  const clientName = useMemo(() => new Map(clients.map((c) => [c.id, c.name])), [clients])
  const personById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people])
  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams])

  const [view, setView] = useState<View>(() => (typeof window !== 'undefined' && window.innerWidth < 768 ? 'week' : 'month'))
  const [anchor, setAnchor] = useState(() => sod(new Date()))
  const [by, setBy] = useState<By>('all')
  const [who, setWho] = useState('')
  const [orders, setOrders] = useState<Order[] | null>(null)
  const [appts, setAppts] = useState<Appointment[]>([])
  const [notes, setNotes] = useState<Note[]>([])
  const [dayOpen, setDayOpen] = useState<string | null>(null)
  const [editAppt, setEditAppt] = useState<Appointment | { day: string } | null>(null)
  const [editNote, setEditNote] = useState<Note | { day: string } | null>(null)
  const [editOrder, setEditOrder] = useState<Order | 'new' | null>(null)
  const tenantId = current?.tenant.id
  const canEdit = access('agenda') === 'edit'
  const [from, to] = rangeFor(view === 'list' ? 'month' : view, anchor)
  const fromMs = from.getTime(), toMs = to.getTime()

  const load = useCallback(async () => {
    if (!tenantId) return
    const f = new Date(fromMs).toISOString(), t = new Date(toMs).toISOString()
    const [a, o, n] = await Promise.all([
      supabase.from('appointments').select('*').eq('tenant_id', tenantId).gte('starts_at', f).lt('starts_at', t).order('starts_at'),
      supabase.from('service_orders').select('*').eq('tenant_id', tenantId).gte('scheduled_at', f).lt('scheduled_at', t).order('scheduled_at'),
      supabase.from('calendar_notes').select('id, day, text, color, assigned_to, team_id').eq('tenant_id', tenantId).gte('day', localDate(new Date(fromMs))).lt('day', localDate(new Date(toMs))).order('created_at'),
    ])
    setOrders(((o.data ?? []) as Order[]).filter((x) => x.status !== 'cancelled' && x.scheduled_at))
    setAppts((a.data as Appointment[]) ?? [])
    setNotes((n.data as Note[]) ?? [])
  }, [tenantId, fromMs, toMs])
  useEffect(() => { load() }, [load])

  const colorFor = (assigned: string | null, team: string | null, kind: 'order' | 'appt') =>
    (assigned && personById.get(assigned)?.color) || (team && teamById.get(team)?.color) || (kind === 'order' ? '#9333ea' : '#16a34a')

  const events: Ev[] = [
    ...(orders ?? []).map((x) => ({
      key: `o-${x.id}`, kind: 'order' as const, at: x.scheduled_at!, day: localDate(new Date(x.scheduled_at!)),
      label: `${x.order_type ? `[${x.order_type.toUpperCase()}] - ` : ''}(${x.number}) ${(clientName.get(x.client_id) ?? x.title).toUpperCase()}`,
      color: colorFor(x.assigned_to, x.team_id, 'order'), assigned_to: x.assigned_to, team_id: x.team_id, done: x.status === 'done', order: x,
    })),
    ...appts.map((x) => ({
      key: `a-${x.id}`, kind: 'appt' as const, at: x.starts_at, day: localDate(new Date(x.starts_at)),
      label: `${x.title}${x.client_id && clientName.get(x.client_id) ? ` · ${clientName.get(x.client_id)}` : ''}`,
      color: colorFor(x.assigned_to, x.team_id, 'appt'), assigned_to: x.assigned_to, team_id: x.team_id, done: false, appt: x,
    })),
  ].sort((p, q) => p.at.localeCompare(q.at))

  // filtro por técnico / equipe / setor
  const match = (assigned: string | null, team: string | null) => {
    if (by === 'all' || !who) return true
    const p = assigned ? personById.get(assigned) : undefined
    const tm = team ? teamById.get(team) : undefined
    if (by === 'tech') return assigned === who
    if (by === 'team') return team === who || p?.team_id === who
    return p?.sector_id === who || tm?.sector_id === who || (p?.team_id ? teamById.get(p.team_id)?.sector_id === who : false)
  }

  const shown = events.filter((e) => match(e.assigned_to, e.team_id))
  const shownNotes = notes.filter((n) => (!n.assigned_to && !n.team_id) || match(n.assigned_to, n.team_id))
  const pending = shown.filter((e) => e.kind === 'order' && !e.done).length
  const byDay = (k: string) => shown.filter((e) => e.day === k)
  const notesOf = (k: string) => shownNotes.filter((n) => n.day === k)

  const techs = people.filter((p) => p.is_technician)
  const whoOptions = by === 'tech' ? (techs.length ? techs : people).map((p) => ({ id: p.id, name: p.name }))
    : by === 'team' ? teams.map((t) => ({ id: t.id, name: t.name }))
    : by === 'sector' ? sectors.map((s) => ({ id: s.id, name: s.name })) : []

  function shift(n: number) {
    if (view === 'day') setAnchor(addDays(anchor, n))
    else if (view === 'week') setAnchor(addDays(anchor, 7 * n))
    else setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() + n, 1))
  }
  const label = view === 'day'
    ? cap(anchor.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))
    : view === 'week'
      ? `${from.toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' })} – ${addDays(to, -1).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' })}`
      : cap(anchor.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }))

  const openEvent = (e: Ev) => (e.kind === 'order' ? setEditOrder(e.order!) : setEditAppt(e.appt!))
  const today = localDate()

  const Chip = ({ e, big }: { e: Ev; big?: boolean }) => (
    <button
      onClick={(ev) => { ev.stopPropagation(); openEvent(e) }}
      className={`block w-full truncate rounded px-1.5 text-left font-medium text-white ${big ? 'py-2 text-sm' : 'py-0.5 text-[11px] leading-4'} ${e.done ? 'line-through opacity-50' : ''}`}
      style={{ background: e.color }}
      title={`${fmtTime(e.at)} ${e.label}`}
    >
      <b>{shortTime(e.at)}</b> {e.label}
    </button>
  )

  const NoteCard = ({ n }: { n: Note }) => (
    <button
      onClick={(ev) => { ev.stopPropagation(); setEditNote(n) }}
      className="mt-1 block w-full rounded border-l-4 bg-white px-2 py-1 text-left text-[11px] font-semibold uppercase leading-4 text-slate-800 shadow-sm"
      style={{ borderLeftColor: n.color ?? '#94a3b8' }}
      title={n.text}
    >
      {n.text}
      {n.assigned_to && <span className="block text-[10px] font-normal normal-case text-slate-500">{personById.get(n.assigned_to)?.name}</span>}
    </button>
  )

  return (
    <>
      <Card className="mb-3 p-3">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex items-center gap-1">
            <button onClick={load} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Atualizar"><RefreshCw size={18} /></button>
            <button onClick={() => shift(-1)} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Anterior"><ChevronLeft size={20} /></button>
            <p className="min-w-0 flex-1 text-center text-sm font-semibold sm:min-w-56">{label}</p>
            <button onClick={() => shift(1)} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Próximo"><ChevronRight size={20} /></button>
            <button onClick={() => setAnchor(sod(new Date()))} className="rounded-lg px-2 py-1.5 text-sm text-brand-600 hover:bg-brand-50">Hoje</button>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
            <Select value={by} onChange={(e) => { setBy(e.target.value as By); setWho('') }} aria-label="Ver por" className="sm:w-36">
              <option value="all">Ver tudo</option>
              <option value="tech">Por técnico</option>
              <option value="team">Por equipe</option>
              <option value="sector">Por setor</option>
            </Select>
            {by !== 'all' && (
              <Select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Quem" className="sm:w-52">
                <option value="">Todos</option>
                {whoOptions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </Select>
            )}
            <span className={`whitespace-nowrap rounded-lg px-3 py-2 text-center text-sm font-semibold ${pending ? 'bg-violet-50 text-violet-700' : 'bg-slate-50 text-slate-500'}`}>{pending} pendente{pending === 1 ? '' : 's'}</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="grid flex-1 grid-cols-4 rounded-lg bg-slate-100 p-0.5 text-xs sm:flex-none">
              {([['month', 'Mês'], ['week', 'Semana'], ['day', 'Dia'], ['list', 'Lista']] as const).map(([k, l]) => (
                <button key={k} onClick={() => setView(k)} className={`rounded-md px-3 py-1.5 font-medium ${view === k ? 'bg-white shadow-sm' : 'text-slate-500'}`}>{l}</button>
              ))}
            </div>
            {canEdit && <Button onClick={() => setDayOpen(view === 'day' ? localDate(anchor) : today)} className="px-3" aria-label="Novo"><Plus size={18} /><span className="hidden sm:inline">Novo</span></Button>}
          </div>
        </div>
      </Card>

      {orders === null ? <Spinner /> : (
        <>
          {view === 'month' && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-xs font-semibold text-slate-600">
                {DOW.map((d) => <div key={d} className="py-2">{d}</div>)}
              </div>
              <div className="grid grid-cols-7">
                {Array.from({ length: daysBetween(from, to) }, (_, i) => addDays(from, i)).map((d) => {
                  const k = localDate(d)
                  const evs = byDay(k)
                  const ns = notesOf(k)
                  const tint = ns.find((n) => n.color)?.color
                  const out = d.getMonth() !== anchor.getMonth()
                  return (
                    <div
                      key={k}
                      data-day={k}
                      onClick={() => setDayOpen(k)}
                      className={`relative min-h-16 min-w-0 cursor-pointer border-b border-r border-slate-100 p-1 md:min-h-32 ${out ? 'opacity-50' : ''}`}
                      style={tint ? { background: `${tint}66`, boxShadow: `inset 4px 0 0 ${tint}` } : undefined}
                    >
                      <div className="mb-0.5 flex justify-end">
                        <span className={`flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs ${k === today ? 'bg-brand-600 font-semibold text-white' : 'text-slate-500'}`}>{d.getDate()}</span>
                      </div>
                      {evs.length > 0 && <div className="flex justify-center md:hidden"><span className="rounded-full bg-violet-600 px-1.5 text-[10px] font-semibold text-white">{evs.length}</span></div>}
                      <div className="hidden flex-col gap-0.5 md:flex">
                        {evs.slice(0, 6).map((e) => <Chip key={e.key} e={e} />)}
                        {evs.length > 6 && <span className="px-1 text-[11px] font-medium text-slate-500">+{evs.length - 6} mais</span>}
                        {ns.map((n) => <NoteCard key={n.id} n={n} />)}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {view === 'week' && (
            <div className="grid gap-2 md:grid-cols-7">
              {Array.from({ length: 7 }, (_, i) => addDays(from, i)).map((d) => {
                const k = localDate(d)
                const evs = byDay(k)
                const ns = notesOf(k)
                const tint = ns.find((n) => n.color)?.color
                return (
                  <div key={k} data-day={k} onClick={() => setDayOpen(k)} className="min-h-20 min-w-0 cursor-pointer rounded-xl border border-slate-200 bg-white p-2 md:min-h-96"
                    style={tint ? { background: `${tint}55` } : undefined}>
                    <p className={`mb-2 text-xs font-semibold ${k === today ? 'text-brand-700' : 'text-slate-500'}`}>{DOW[d.getDay()]} {d.getDate()}</p>
                    <div className="flex flex-col gap-1">
                      {ns.map((n) => <NoteCard key={n.id} n={n} />)}
                      {evs.map((e) => <Chip key={e.key} e={e} />)}
                      {!evs.length && !ns.length && <p className="text-xs text-slate-400 md:hidden">Livre</p>}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {view === 'day' && (
            <DayList k={localDate(anchor)} evs={byDay(localDate(anchor))} ns={notesOf(localDate(anchor))} Chip={Chip} NoteCard={NoteCard}
              personById={personById} canEdit={canEdit} onNew={() => setDayOpen(localDate(anchor))} />
          )}

          {view === 'list' && (
            <div className="flex flex-col gap-3">
              {Array.from({ length: daysBetween(from, to) }, (_, i) => localDate(addDays(from, i)))
                .filter((k) => k >= today && (byDay(k).length || notesOf(k).length))
                .map((k) => (
                  <div key={k}>
                    <p className="mb-1 text-sm font-semibold text-slate-600">{cap(fromKey(k).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }))}</p>
                    <div className="flex flex-col gap-1">
                      {notesOf(k).map((n) => <NoteCard key={n.id} n={n} />)}
                      {byDay(k).map((e) => <Chip key={e.key} e={e} big />)}
                    </div>
                  </div>
                ))}
              {!shown.some((e) => e.day >= today) && <p className="py-8 text-center text-sm text-slate-500">Nada agendado a partir de hoje neste mês.</p>}
            </div>
          )}

          {techs.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
              {techs.map((p) => <span key={p.id} className="flex items-center gap-1"><span className="h-3 w-3 rounded-full" style={{ background: p.color ?? '#94a3b8' }} />{p.name}</span>)}
            </div>
          )}
        </>
      )}

      {dayOpen && (
        <Modal open title={cap(fromKey(dayOpen).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }))} onClose={() => setDayOpen(null)}>
          <div className="flex flex-col gap-3">
            {canEdit && (
              <div className="grid grid-cols-3 gap-2">
                <Button variant="secondary" className="px-2 text-xs" onClick={() => setEditAppt({ day: dayOpen })}><Plus size={14} /> Compromisso</Button>
                <Button variant="secondary" className="px-2 text-xs" onClick={() => setEditNote({ day: dayOpen })}><StickyNote size={14} /> Nota do dia</Button>
                {access('orders') === 'edit' && <Button variant="secondary" className="px-2 text-xs" onClick={() => setEditOrder('new')}><ClipboardList size={14} /> {segment.orderLabel === 'Atendimento' ? 'Atendimento' : 'OS'}</Button>}
              </div>
            )}
            {notesOf(dayOpen).map((n) => <NoteCard key={n.id} n={n} />)}
            {byDay(dayOpen).length === 0 ? <p className="py-4 text-center text-sm text-slate-500">Nada agendado.</p> : byDay(dayOpen).map((e) => (
              <div key={e.key} className="flex items-center gap-2">
                <div className="min-w-0 flex-1"><Chip e={e} big /></div>
                {e.kind === 'order' && e.order && <Badge tone={ORDER_STATUS[e.order.status].tone}>{ORDER_STATUS[e.order.status].label}</Badge>}
              </div>
            ))}
          </div>
        </Modal>
      )}

      {editAppt && (
        <AppointmentEditor
          appt={'id' in editAppt ? editAppt : null}
          defaultDay={'day' in editAppt ? editAppt.day : today}
          clients={clients}
          people={people.length ? people : members.map((m) => ({ id: m.id, name: m.name } as Person))}
          teams={teams}
          onClose={(c) => { setEditAppt(null); if (c) load() }}
        />
      )}
      {editNote && (
        <NoteEditor
          note={'id' in editNote ? editNote : null}
          day={editNote.day}
          people={people}
          teams={teams}
          readOnly={!canEdit}
          onClose={(c) => { setEditNote(null); if (c) load() }}
        />
      )}
      {editOrder && (
        <OrderEditor
          order={editOrder === 'new' ? null : editOrder}
          clients={clients}
          members={members}
          presetScheduledAt={editOrder === 'new' && dayOpen ? `${dayOpen}T08:00` : undefined}
          onClose={(c) => { setEditOrder(null); if (c) load() }}
        />
      )}
    </>
  )
}

function DayList({ k, evs, ns, Chip, NoteCard, personById, canEdit, onNew }: {
  k: string
  evs: Ev[]
  ns: Note[]
  Chip: (p: { e: Ev; big?: boolean }) => ReactElement
  NoteCard: (p: { n: Note }) => ReactElement
  personById: Map<string, Person>
  canEdit: boolean
  onNew: () => void
}) {
  const hours = Array.from({ length: 16 }, (_, i) => i + 6)
  const hourOf = (e: Ev) => Math.min(21, Math.max(6, new Date(e.at).getHours()))
  return (
    <Card className="p-3">
      {ns.length > 0 && <div className="mb-3 flex flex-col gap-1">{ns.map((n) => <NoteCard key={n.id} n={n} />)}</div>}
      <div className="flex flex-col">
        {hours.map((h) => (
          <div key={h} className="flex min-h-12 gap-3 border-t border-slate-100 py-1">
            <span className="w-12 shrink-0 pt-1 text-right text-xs text-slate-400">{String(h).padStart(2, '0')}:00</span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              {evs.filter((e) => hourOf(e) === h).map((e) => (
                <div key={e.key}>
                  <Chip e={e} big />
                  {e.assigned_to && <p className="px-1 text-[11px] text-slate-500">{personById.get(e.assigned_to)?.name}</p>}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      {canEdit && <Button variant="secondary" className="mt-3 w-full" onClick={onNew}><Plus size={16} /> Agendar em {k.split('-').reverse().slice(0, 2).join('/')}</Button>}
    </Card>
  )
}

function AppointmentEditor({ appt, defaultDay, clients, people, teams, onClose }: {
  appt: Appointment | null
  defaultDay: string
  clients: { id: string; name: string }[]
  people: Person[]
  teams: TeamOption[]
  onClose: (changed?: boolean) => void
}) {
  const { current, session, access } = useAuth()
  const readOnly = access('agenda') !== 'edit'
  const [form, setForm] = useState({
    title: appt?.title ?? '',
    client_id: appt?.client_id ?? '',
    starts_at: appt ? toLocalInput(appt.starts_at) : `${defaultDay}T09:00`,
    ends_at: toLocalInput(appt?.ends_at),
    assigned_to: appt?.assigned_to ?? session?.user.id ?? '',
    team_id: appt?.team_id ?? '',
    notes: appt?.notes ?? '',
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!current || readOnly) return
    if (!form.title.trim()) return setError('Informe o título.')
    if (!form.starts_at) return setError('Informe data e hora.')
    if (form.ends_at && form.ends_at < form.starts_at) return setError('O término precisa ser depois do início.')
    setBusy(true)
    const p = {
      title: form.title.trim(), client_id: form.client_id || null, starts_at: fromLocalInput(form.starts_at), ends_at: fromLocalInput(form.ends_at),
      assigned_to: form.assigned_to || null, team_id: form.team_id || null, notes: form.notes.trim() || null,
    }
    const { error } = appt
      ? await supabase.from('appointments').update(p).eq('id', appt.id)
      : await supabase.from('appointments').insert({ ...p, tenant_id: current.tenant.id })
    setBusy(false)
    if (error) return setError('Não foi possível salvar.')
    onClose(true)
  }

  async function remove() {
    if (!appt || !confirm('Excluir este compromisso?')) return
    await supabase.from('appointments').delete().eq('id', appt.id)
    onClose(true)
  }

  return (
    <Modal open title={appt ? 'Compromisso' : 'Novo compromisso'} onClose={() => onClose()}>
      <form onSubmit={save} className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <fieldset disabled={readOnly} className="flex flex-col gap-4">
          <Field label="Título *"><Input placeholder="Ex.: Visita técnica" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
          <Field label="Cliente">
            <Select value={form.client_id} onChange={(e) => setForm({ ...form, client_id: e.target.value })}>
              <option value="">Sem cliente</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Início *"><Input type="datetime-local" value={form.starts_at} onChange={(e) => setForm({ ...form, starts_at: e.target.value })} /></Field>
            <Field label="Término"><Input type="datetime-local" value={form.ends_at} onChange={(e) => setForm({ ...form, ends_at: e.target.value })} /></Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Responsável">
              <Select value={form.assigned_to} onChange={(e) => setForm({ ...form, assigned_to: e.target.value })}>
                <option value="">Ninguém</option>
                {people.map((m) => <option key={m.id} value={m.id}>{m.name}{m.is_technician ? ' (técnico)' : ''}</option>)}
              </Select>
            </Field>
            <Field label="Equipe">
              <Select value={form.team_id} onChange={(e) => setForm({ ...form, team_id: e.target.value })}>
                <option value="">Nenhuma</option>
                {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </Select>
            </Field>
          </div>
          <Field label="Observações"><Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        </fieldset>
        {!readOnly && (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            {appt ? <Button type="button" variant="ghost" onClick={remove} className="text-red-600"><Trash2 size={16} /> Excluir</Button> : <span />}
            <Button type="submit" loading={busy}>Salvar</Button>
          </div>
        )}
      </form>
    </Modal>
  )
}

function NoteEditor({ note, day, people, teams, readOnly, onClose }: {
  note: Note | null; day: string; people: Person[]; teams: TeamOption[]; readOnly: boolean; onClose: (changed?: boolean) => void
}) {
  const { current } = useAuth()
  const [form, setForm] = useState({
    text: note?.text ?? '', day: note?.day ?? day, color: note?.color ?? NOTE_COLORS[0],
    assigned_to: note?.assigned_to ?? '', team_id: note?.team_id ?? '',
  })
  const [error, setError] = useState('')

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!current || readOnly) return
    if (!form.text.trim()) return setError('Escreva a nota.')
    const p = { text: form.text.trim(), day: form.day, color: form.color, assigned_to: form.assigned_to || null, team_id: form.team_id || null }
    const { error } = note
      ? await supabase.from('calendar_notes').update(p).eq('id', note.id)
      : await supabase.from('calendar_notes').insert({ ...p, tenant_id: current.tenant.id })
    if (error) return setError('Não foi possível salvar.')
    onClose(true)
  }
  async function remove() {
    if (!note) return
    await supabase.from('calendar_notes').delete().eq('id', note.id)
    onClose(true)
  }

  return (
    <Modal open title={note ? 'Nota do dia' : 'Nova nota do dia'} onClose={() => onClose()}>
      <form onSubmit={save} className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <fieldset disabled={readOnly} className="flex flex-col gap-4">
          <Field label="Nota *"><Textarea value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} placeholder="Ex.: Uba — não marcar mais nada / 25611 é o 1º do dia" maxLength={500} /></Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Dia"><Input type="date" value={form.day} onChange={(e) => setForm({ ...form, day: e.target.value })} /></Field>
            <Field label="Técnico">
              <Select value={form.assigned_to} onChange={(e) => setForm({ ...form, assigned_to: e.target.value })}>
                <option value="">Todos</option>
                {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
            <Field label="Equipe">
              <Select value={form.team_id} onChange={(e) => setForm({ ...form, team_id: e.target.value })}>
                <option value="">Todas</option>
                {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </Select>
            </Field>
          </div>
          <div>
            <p className="mb-1 text-sm font-medium text-slate-700">Cor do dia</p>
            <div className="flex flex-wrap gap-2">
              {NOTE_COLORS.map((c) => (
                <button key={c} type="button" onClick={() => setForm({ ...form, color: c })} aria-label={`Cor ${c}`}
                  className={`h-8 w-8 rounded-full border border-slate-200 ring-offset-2 ${form.color === c ? 'ring-2 ring-slate-900' : ''}`} style={{ background: c }} />
              ))}
            </div>
          </div>
        </fieldset>
        {!readOnly && (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            {note ? <Button type="button" variant="ghost" onClick={remove} className="text-red-600"><Trash2 size={16} /> Excluir</Button> : <span />}
            <Button type="submit">Salvar nota</Button>
          </div>
        )}
      </form>
    </Modal>
  )
}
