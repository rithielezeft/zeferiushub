import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  CalendarClock, Camera, CheckSquare, ChevronLeft, CloudOff, LogIn, LogOut, MapPin, Navigation, Phone, Plus, RefreshCw, Square, Trash2,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { fmtDateTime, fmtTime, whatsapp } from '../lib/format'
import { resizeImage } from '../lib/image'
import { Alert, Badge, Button, Card, Empty, Field, PageHeader, Spinner, Textarea } from '../components/ui'

interface CheckItem { text: string; done: boolean }
interface Photo { src: string; at: string; caption?: string }
interface TechOrder {
  id: string; number: number; title: string; description: string | null; status: string; scheduled_at: string | null; client_id: string
  checkin_at: string | null; checkout_at: string | null; checklist: CheckItem[]; photos: Photo[]; closing_notes: string | null
  client?: { name: string; phone: string | null; street: string | null; street_number: string | null; district: string | null; city: string | null; state: string | null; address: string | null }
}

// ---------- fila offline: alterações feitas sem internet são enviadas quando a conexão volta
const QUEUE_KEY = 'zh.tech.queue'
type Pending = { id: string; values: Record<string, unknown>; at: number }
const readQueue = (): Pending[] => { try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]') } catch { return [] } }
const writeQueue = (q: Pending[]) => { try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q)) } catch { /* sem espaço */ } }
const CACHE_KEY = 'zh.tech.cache'

async function flushQueue(): Promise<number> {
  const q = readQueue()
  if (!q.length || !navigator.onLine) return q.length
  const rest: Pending[] = []
  for (const p of q) {
    const { error } = await supabase.from('service_orders').update(p.values).eq('id', p.id)
    if (error && /fetch|network|Failed/i.test(error.message)) rest.push(p)
  }
  writeQueue(rest)
  return rest.length
}

function getPosition(): Promise<{ lat: number; lng: number } | null> {
  return new Promise((ok) => {
    if (!navigator.geolocation) return ok(null)
    navigator.geolocation.getCurrentPosition(
      (p) => ok({ lat: Math.round(p.coords.latitude * 1e6) / 1e6, lng: Math.round(p.coords.longitude * 1e6) / 1e6 }),
      () => ok(null), { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 })
  })
}

const addressOf = (c?: TechOrder['client']) => c ? (c.street ? [c.street, c.street_number, c.district, c.city, c.state].filter(Boolean).join(', ') : c.address ?? '') : ''
const STATUS: Record<string, { label: string; tone: 'slate' | 'blue' | 'amber' | 'green' }> = {
  open: { label: 'Aberta', tone: 'slate' }, scheduled: { label: 'Agendada', tone: 'blue' }, in_progress: { label: 'Em andamento', tone: 'amber' }, done: { label: 'Concluída', tone: 'green' },
}
const DEFAULT_CHECKLIST = ['Conferir o problema com o cliente', 'Executar o serviço', 'Testar com o cliente', 'Deixar o local limpo']

export default function Technician() {
  const { current, session, segment } = useAuth()
  const [orders, setOrders] = useState<TechOrder[] | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [online, setOnline] = useState(navigator.onLine)
  const [pending, setPending] = useState(readQueue().length)
  const [day, setDay] = useState<'today' | 'next' | 'all'>('today')

  const load = useCallback(async () => {
    if (!current || !session) return
    if (!navigator.onLine) {
      try { setOrders(JSON.parse(localStorage.getItem(CACHE_KEY) || '[]')) } catch { setOrders([]) }
      return
    }
    const { data } = await supabase.from('service_orders')
      .select('id, number, title, description, status, scheduled_at, client_id, checkin_at, checkout_at, checklist, photos, closing_notes, client:clients(name, phone, street, street_number, district, city, state, address)')
      .eq('tenant_id', current.tenant.id).eq('assigned_to', session.user.id).in('status', ['open', 'scheduled', 'in_progress'])
      .order('scheduled_at', { ascending: true, nullsFirst: false }).limit(100)
    const list = (data as unknown as TechOrder[]) ?? []
    setOrders(list)
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(list.map((o) => ({ ...o, photos: [] })))) } catch { /* sem espaço */ }
  }, [current, session])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    const up = async () => { setOnline(true); setPending(await flushQueue()); load() }
    const down = () => setOnline(false)
    window.addEventListener('online', up); window.addEventListener('offline', down)
    flushQueue().then(setPending)
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down) }
  }, [load])

  async function patch(o: TechOrder, values: Partial<TechOrder> & Record<string, unknown>) {
    setOrders((list) => (list ?? []).map((x) => (x.id === o.id ? { ...x, ...values } : x)))
    if (!navigator.onLine) {
      const q = readQueue()
      const ex = q.find((p) => p.id === o.id)
      if (ex) ex.values = { ...ex.values, ...values }; else q.push({ id: o.id, values, at: Date.now() })
      writeQueue(q); setPending(q.length)
      return null
    }
    const { error } = await supabase.from('service_orders').update(values).eq('id', o.id)
    return error?.message ?? null
  }

  const today = new Date().toDateString()
  const visible = useMemo(() => (orders ?? []).filter((o) => {
    if (day === 'all') return true
    if (!o.scheduled_at) return day === 'today'
    const d = new Date(o.scheduled_at)
    return day === 'today' ? d.toDateString() === today || d < new Date() : d.toDateString() !== today && d > new Date()
  }), [orders, day, today])

  const opened = orders?.find((o) => o.id === openId)
  if (opened) return <OrderVisit order={opened} onBack={() => setOpenId(null)} patch={patch} online={online} />

  return (
    <>
      <PageHeader title="Minha agenda" subtitle={`${segment.orderPlural} atribuídas a você`}
        action={<Button variant="secondary" onClick={load} aria-label="Atualizar"><RefreshCw size={16} /></Button>} />
      {!online && <div className="mb-3"><Alert kind="info"><span className="inline-flex items-center gap-2"><CloudOff size={16} /> Sem internet. Você pode continuar: as alterações são enviadas quando a conexão voltar.</span></Alert></div>}
      {pending > 0 && online && <div className="mb-3"><Alert kind="info">{pending} alteração(ões) aguardando envio…</Alert></div>}
      <div className="mb-3 flex gap-2">
        {(['today', 'next', 'all'] as const).map((k) => (
          <Button key={k} variant={day === k ? 'primary' : 'secondary'} onClick={() => setDay(k)}>{{ today: 'Hoje', next: 'Próximos dias', all: 'Todas' }[k]}</Button>
        ))}
      </div>
      {!orders ? <Spinner /> : visible.length === 0 ? <Empty title="Nada por aqui" text="Quando uma OS for atribuída a você, ela aparece nesta lista." /> : (
        <div className="flex flex-col gap-3">
          {visible.map((o) => (
            <button key={o.id} onClick={() => setOpenId(o.id)} className="text-left" data-testid="tech-order">
              <Card className="p-4 transition hover:border-brand-300">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs text-slate-500">OS nº {o.number}{o.scheduled_at ? ` · ${fmtDateTime(o.scheduled_at)}` : ''}</div>
                    <div className="truncate font-semibold">{o.title}</div>
                    <div className="truncate text-sm text-slate-600">{o.client?.name}</div>
                    {addressOf(o.client) && <div className="mt-1 flex items-center gap-1 truncate text-xs text-slate-500"><MapPin size={12} /> {addressOf(o.client)}</div>}
                  </div>
                  <Badge tone={STATUS[o.status]?.tone ?? 'slate'}>{o.checkin_at && !o.checkout_at ? 'No local' : STATUS[o.status]?.label}</Badge>
                </div>
              </Card>
            </button>
          ))}
        </div>
      )}
    </>
  )
}

function OrderVisit({ order: o, onBack, patch, online }: {
  order: TechOrder; onBack: () => void; online: boolean
  patch: (o: TechOrder, v: Partial<TechOrder> & Record<string, unknown>) => Promise<string | null>
}) {
  const [msg, setMsg] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [newItem, setNewItem] = useState('')
  const [notes, setNotes] = useState(o.closing_notes ?? '')
  const checklist = o.checklist?.length ? o.checklist : []
  const addr = addressOf(o.client)

  async function checkIn() {
    setBusy(true); setMsg(null)
    const pos = await getPosition()
    const err = await patch(o, { checkin_at: new Date().toISOString(), checkin_lat: pos?.lat ?? null, checkin_lng: pos?.lng ?? null, status: 'in_progress',
      ...(checklist.length ? {} : { checklist: DEFAULT_CHECKLIST.map((text) => ({ text, done: false })) }) })
    setBusy(false)
    setMsg(err ? { kind: 'error', text: err } : { kind: 'success', text: pos ? 'Chegada registrada com a localização.' : 'Chegada registrada (sem localização: permita o GPS para registrar onde você está).' })
  }
  async function checkOut() {
    setBusy(true); setMsg(null)
    const pos = await getPosition()
    const err = await patch(o, { checkout_at: new Date().toISOString(), checkout_lat: pos?.lat ?? null, checkout_lng: pos?.lng ?? null, closing_notes: notes || null })
    setBusy(false)
    setMsg(err ? { kind: 'error', text: err } : { kind: 'success', text: 'Saída registrada. Agora feche a OS com os custos e a assinatura do cliente.' })
  }
  const setChecklist = (list: CheckItem[]) => patch(o, { checklist: list })
  async function addPhotos(files: FileList | null) {
    if (!files?.length) return
    const room = 12 - (o.photos?.length ?? 0)
    if (room <= 0) return setMsg({ kind: 'error', text: 'Limite de 12 fotos por OS.' })
    setBusy(true)
    try {
      const added: Photo[] = []
      for (const f of Array.from(files).slice(0, room)) added.push({ src: await resizeImage(f, 1024, 320_000), at: new Date().toISOString() })
      const err = await patch(o, { photos: [...(o.photos ?? []), ...added] })
      if (err) setMsg({ kind: 'error', text: err })
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message })
    }
    setBusy(false)
  }

  return (
    <>
      <button onClick={onBack} className="mb-3 flex items-center gap-1 text-sm text-slate-600"><ChevronLeft size={16} /> Minha agenda</button>
      <Card className="p-4 mb-3">
        <div className="text-xs text-slate-500">OS nº {o.number}{o.scheduled_at ? ` · ${fmtDateTime(o.scheduled_at)}` : ''}</div>
        <h1 className="text-lg font-semibold">{o.title}</h1>
        {o.description && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{o.description}</p>}
        <div className="mt-3 border-t border-slate-100 pt-3 text-sm">
          <div className="font-medium">{o.client?.name}</div>
          {addr && <div className="text-slate-600">{addr}</div>}
          <div className="mt-2 flex flex-wrap gap-2">
            {addr && <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}`} target="_blank" rel="noreferrer"><Button variant="secondary"><Navigation size={16} /> Rota</Button></a>}
            {o.client?.phone && <a href={`tel:${o.client.phone.replace(/\D/g, '')}`}><Button variant="secondary"><Phone size={16} /> Ligar</Button></a>}
            {o.client?.phone && <a href={whatsapp(o.client.phone, `Olá ${o.client.name.split(' ')[0]}, estou a caminho para o atendimento.`)} target="_blank" rel="noreferrer"><Button variant="secondary">WhatsApp</Button></a>}
          </div>
        </div>
      </Card>

      {msg && <div className="mb-3"><Alert kind={msg.kind}>{msg.text}</Alert></div>}

      <Card className="p-4 mb-3">
        <div className="flex items-center gap-2 text-sm font-semibold"><CalendarClock size={16} /> Presença no local</div>
        <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
          <div className="rounded-lg bg-slate-50 p-2"><div className="text-xs text-slate-500">Chegada</div>{o.checkin_at ? fmtTime(o.checkin_at) : '—'}</div>
          <div className="rounded-lg bg-slate-50 p-2"><div className="text-xs text-slate-500">Saída</div>{o.checkout_at ? fmtTime(o.checkout_at) : '—'}</div>
        </div>
        <div className="mt-3">
          {!o.checkin_at ? <Button className="w-full" onClick={checkIn} disabled={busy} data-testid="tech-checkin"><LogIn size={16} /> Cheguei no cliente</Button>
            : !o.checkout_at ? <Button className="w-full" onClick={checkOut} disabled={busy} data-testid="tech-checkout"><LogOut size={16} /> Terminei, registrar saída</Button>
              : <Link to={`/clientes/ordens?fechar=${o.id}`}><Button className="w-full">Fechar OS (custos e assinatura)</Button></Link>}
        </div>
      </Card>

      <Card className="p-4 mb-3">
        <div className="mb-2 flex items-center gap-2 text-sm font-semibold"><CheckSquare size={16} /> Checklist</div>
        {checklist.length === 0 && <p className="text-sm text-slate-500">Sem itens. {o.checkin_at ? '' : 'Ao registrar a chegada, criamos uma lista padrão.'}</p>}
        <ul className="flex flex-col gap-1">
          {checklist.map((it, i) => (
            <li key={i} className="flex items-center gap-2">
              <button className="flex flex-1 items-center gap-2 rounded-lg p-2 text-left text-sm hover:bg-slate-50" onClick={() => setChecklist(checklist.map((x, j) => (j === i ? { ...x, done: !x.done } : x)))}>
                {it.done ? <CheckSquare size={18} className="text-emerald-600" /> : <Square size={18} className="text-slate-400" />}
                <span className={it.done ? 'text-slate-400 line-through' : ''}>{it.text}</span>
              </button>
              <button className="p-1 text-slate-300 hover:text-red-600" onClick={() => setChecklist(checklist.filter((_, j) => j !== i))} aria-label="Remover item"><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
        <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (newItem.trim()) { setChecklist([...checklist, { text: newItem.trim().slice(0, 140), done: false }]); setNewItem('') } }}>
          <input className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Novo item" value={newItem} onChange={(e) => setNewItem(e.target.value)} />
          <Button variant="secondary" type="submit" aria-label="Adicionar item"><Plus size={16} /></Button>
        </form>
      </Card>

      <Card className="p-4 mb-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="flex items-center gap-2 text-sm font-semibold"><Camera size={16} /> Fotos ({o.photos?.length ?? 0}/12)</span>
          <label className="cursor-pointer rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50">
            Tirar/escolher foto
            <input type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => { addPhotos(e.target.files); e.target.value = '' }} />
          </label>
        </div>
        {!online && <p className="mb-2 text-xs text-amber-600">Sem internet: as fotos ficam guardadas aqui e sobem quando a conexão voltar.</p>}
        <div className="grid grid-cols-3 gap-2">
          {(o.photos ?? []).map((p, i) => (
            <div key={i} className="relative">
              <img src={p.src} alt={`Foto ${i + 1}`} className="aspect-square w-full rounded-lg object-cover" />
              <button className="absolute right-1 top-1 rounded-full bg-white/90 p-1 text-red-600" onClick={() => patch(o, { photos: o.photos.filter((_, j) => j !== i) })} aria-label="Apagar foto"><Trash2 size={12} /></button>
            </div>
          ))}
        </div>
      </Card>

      <Card className="p-4">
        <Field label="Observações do atendimento"><Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== (o.closing_notes ?? '') && patch(o, { closing_notes: notes || null })} /></Field>
      </Card>
    </>
  )
}
