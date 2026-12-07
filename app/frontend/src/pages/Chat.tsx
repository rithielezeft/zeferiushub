import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowLeftRight, Bell, BellOff, Bot, Check, CheckCheck, ChevronLeft, Clock, ExternalLink, FileText, Hash, Inbox, Lock, MessageSquarePlus,
  MessagesSquare, Paperclip, PanelRightClose, PanelRightOpen, Phone, Plus, RotateCcw, Search, Send, StickyNote, Tag, UserCheck, UserRound, X, XCircle, Zap,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { useClientOptions } from '../lib/hooks'
import { notifyPermission, notifyPrefs, setNotifyPrefs, useChatCounts } from '../lib/notify'
import { whatsapp as waLink } from '../lib/format'
import { Avatar } from '../components/UserBits'
import { Alert, Button, Field, Input, Modal, Select, Spinner, Textarea } from '../components/ui'
import TeamChat from './TeamChat'

type Status = 'automation' | 'waiting' | 'active' | 'closed'
interface Conv {
  id: string; tenant_id: string; number: number | null; client_id: string | null; channel: string
  contact_name: string | null; contact_phone: string | null; status: Status; assigned_to: string | null; sector_id: string | null
  protocol: string; tags: string[]; notes: string | null; last_message: string | null; last_message_at: string
  last_inbound_at: string | null; unread: number; started_at: string; accepted_at: string | null; closed_at: string | null
}
interface Msg {
  id: string; direction: 'in' | 'out' | 'internal' | 'system'; author_id: string | null; body: string | null
  media: { type?: string; id?: string; mime?: string; filename?: string; latitude?: number; longitude?: number } | null
  status: string; error: string | null; created_at: string
}
interface Person { id: string; name: string; avatar: string | null }
interface Sector { id: string; name: string; color: string | null }

const COLS = 'id, tenant_id, number, client_id, channel, contact_name, contact_phone, status, assigned_to, sector_id, protocol, tags, notes, last_message, last_message_at, last_inbound_at, unread, started_at, accepted_at, closed_at'
const QUEUES: { id: Status; label: string; icon: typeof Inbox; key: 'active' | 'waiting' | 'automation' | null }[] = [
  { id: 'active', label: 'Andamento', icon: MessagesSquare, key: 'active' },
  { id: 'waiting', label: 'Espera', icon: Clock, key: 'waiting' },
  { id: 'automation', label: 'Automação', icon: Bot, key: 'automation' },
  { id: 'closed', label: 'Encerrados', icon: Inbox, key: null },
]
const TAG_SUGGESTIONS = ['AGENDAMENTO', 'ORÇAMENTO', 'SUPORTE', 'FINANCEIRO', 'URGENTE', 'VENDA', 'GARANTIA', 'RETORNO']
const TAG_TONES = ['bg-sky-50 text-sky-700 ring-sky-200', 'bg-violet-50 text-violet-700 ring-violet-200', 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  'bg-amber-50 text-amber-700 ring-amber-200', 'bg-rose-50 text-rose-700 ring-rose-200', 'bg-teal-50 text-teal-700 ring-teal-200']
const tagTone = (t: string) => TAG_TONES[[...t].reduce((a, c) => a + c.charCodeAt(0), 0) % TAG_TONES.length]
const QR_KEY = 'zh.chat.quick'
const DEFAULT_QUICK = ['Olá! Tudo bem? Como posso ajudar?', 'Um momento, por favor, já verifico para você.', 'Pode me enviar uma foto ou o endereço completo?', 'Obrigado pelo contato! Qualquer coisa é só chamar.']

function since(iso: string | null, now: number) {
  if (!iso) return ''
  const s = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000))
  if (s < 60) return 'agora'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} h`
  const d = Math.floor(h / 24)
  return d === 1 ? 'ontem' : `${d} d`
}
function clock(iso: string | null, now: number) {
  if (!iso) return '—'
  const s = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60
  return `${h > 0 ? `${h}:` : ''}${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`
}
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
const dayLabel = (iso: string) => {
  const d = new Date(iso), t = new Date()
  const y = new Date(); y.setDate(t.getDate() - 1)
  if (d.toDateString() === t.toDateString()) return 'Hoje'
  if (d.toDateString() === y.toDateString()) return 'Ontem'
  return d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })
}
const fmtPhone = (p: string | null) => {
  if (!p) return ''
  const d = p.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '')
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : p
}
const errText = (e: { message?: string } | null) => (e?.message || 'Não foi possível concluir.').replace(/^.*?ERROR:\s*/, '')

/** Atendimento: "Clientes" (WhatsApp) e "Equipe" (chat interno entre as pessoas e os setores da empresa). */
export default function Chat({ standalone = false }: { standalone?: boolean }) {
  const { current } = useAuth()
  const [params, setParams] = useSearchParams()
  const tab = params.get('aba') === 'equipe' ? 'equipe' : 'clientes'
  const [teamUnread, setTeamUnread] = useState(0)
  useEffect(() => {
    if (!current) return
    const f = () => supabase.rpc('team_unread', { p_tenant: current.tenant.id }).then(({ data }) => setTeamUnread(Number(data) || 0), () => {})
    f(); const id = window.setInterval(f, 10000); return () => window.clearInterval(id)
  }, [current, tab])
  const go = (t: 'clientes' | 'equipe') => { const p = new URLSearchParams(params); if (t === 'equipe') p.set('aba', 'equipe'); else p.delete('aba'); p.delete('c'); setParams(p, { replace: true }) }
  const switcher = (
    <div className="flex rounded-xl bg-slate-100 p-0.5 text-sm" role="tablist" data-testid="chat-switch">
      <button role="tab" aria-selected={tab === 'clientes'} onClick={() => go('clientes')} className={`rounded-lg px-3 py-1.5 font-medium ${tab === 'clientes' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`} data-testid="chat-tab-clientes">Clientes</button>
      <button role="tab" aria-selected={tab === 'equipe'} onClick={() => go('equipe')} className={`relative rounded-lg px-3 py-1.5 font-medium ${tab === 'equipe' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`} data-testid="chat-tab-equipe">
        Equipe{teamUnread > 0 && tab !== 'equipe' && <span className="ml-1 rounded-full bg-violet-600 px-1.5 text-[10px] font-bold text-white" data-testid="chat-team-badge">{teamUnread}</span>}
      </button>
    </div>
  )
  const wideScreen = window.innerWidth >= 1024
  const height = standalone ? '100dvh' : wideScreen ? 'calc(100dvh - 2rem)' : 'calc(100dvh - 57px - 4.5rem - env(safe-area-inset-bottom))'
  return tab === 'equipe' ? <TeamChat switcher={switcher} height={height} /> : <ClientChat standalone={standalone} switcher={switcher} />
}

/** Atendimento (WhatsApp): filas, conversa, notas internas, transferência e painel do contato. */
function ClientChat({ standalone = false, switcher }: { standalone?: boolean; switcher: ReactNode }) {
  const { current, session, access, profile } = useAuth()
  const tenant = current?.tenant.id
  const canEdit = access('chat') === 'edit'
  const me = session?.user.id
  const counts = useChatCounts(tenant, true, 6000)
  const [params, setParams] = useSearchParams()
  const [queue, setQueue] = useState<Status>('active')
  const [scope, setScope] = useState<'mine' | 'all'>('all')
  const [q, setQ] = useState('')
  const [convs, setConvs] = useState<Conv[] | null>(null)
  const [openId, setOpenId] = useState<string | null>(params.get('c'))
  const [people, setPeople] = useState<Map<string, Person>>(new Map())
  const [sectors, setSectors] = useState<Sector[]>([])
  const [now, setNow] = useState(Date.now())
  const [panel, setPanel] = useState(() => window.innerWidth >= 1536)
  const [newOpen, setNewOpen] = useState(false)
  const [np, setNp] = useState(notifyPrefs)

  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(id) }, [])

  // equipe e setores (nomes, fotos, transferência)
  useEffect(() => {
    if (!tenant) return
    ;(async () => {
      const { data: ms } = await supabase.from('memberships').select('user_id').eq('tenant_id', tenant)
      const ids = ((ms ?? []) as { user_id: string }[]).map((m) => m.user_id)
      const { data: ps } = ids.length ? await supabase.from('profiles').select('id, email, full_name, avatar_url').in('id', ids) : { data: [] }
      setPeople(new Map(((ps ?? []) as { id: string; email: string; full_name: string | null; avatar_url: string | null }[])
        .map((p) => [p.id, { id: p.id, name: p.full_name || p.email.split('@')[0], avatar: p.avatar_url }])))
      const { data: ss } = await supabase.from('sectors').select('id, name, color').eq('tenant_id', tenant).order('name')
      setSectors((ss as Sector[]) ?? [])
    })()
  }, [tenant])

  const loadConvs = useCallback(async () => {
    if (!tenant) return
    let query = supabase.from('conversations').select(COLS).eq('tenant_id', tenant).eq('status', queue).order('last_message_at', { ascending: false }).limit(queue === 'closed' ? 60 : 200)
    if (scope === 'mine' && me && queue !== 'waiting' && queue !== 'automation') query = query.eq('assigned_to', me)
    const { data } = await query
    setConvs((data as Conv[]) ?? [])
  }, [tenant, queue, scope, me])

  useEffect(() => { setConvs(null); loadConvs(); const id = window.setInterval(loadConvs, 4000); return () => window.clearInterval(id) }, [loadConvs])

  const open = useCallback((id: string | null) => {
    setOpenId(id)
    const p = new URLSearchParams(params)
    if (id) p.set('c', id); else p.delete('c')
    setParams(p, { replace: true })
  }, [params, setParams])

  const list = useMemo(() => {
    const t = q.trim().toLowerCase()
    const digits = t.replace(/\D/g, '')
    return (convs ?? []).filter((c) => !t || (c.contact_name ?? '').toLowerCase().includes(t) || (digits && (c.contact_phone ?? '').includes(digits))
      || c.protocol.includes(t) || c.tags.some((x) => x.toLowerCase().includes(t)) || String(c.number ?? '') === t)
  }, [convs, q])

  const popout = () => {
    const tail = `/atendimento/janela${openId ? `?c=${openId}` : ''}`
    const url = window.location.hash.startsWith('#/') ? `${window.location.pathname}${window.location.search}#${tail}` : tail
    window.open(url, 'zh-atendimento', 'popup=no')
  }
  const toggleBell = async () => {
    const next = { ...np, desktop: !np.desktop, sound: !np.desktop ? true : np.sound }
    if (next.desktop && (await notifyPermission()) !== 'granted') next.desktop = false
    setNp(next); setNotifyPrefs(next)
  }

  if (!current) return <Spinner />
  const wideScreen = window.innerWidth >= 1024
  // celular: desconta a barra do topo (≈57px) e a barra inferior (4.5rem); computador: só a margem
  const height = standalone ? '100dvh' : wideScreen ? 'calc(100dvh - 2rem)' : 'calc(100dvh - 57px - 4.5rem - env(safe-area-inset-bottom))'

  return (
    <div style={{ height }} className={`flex flex-col overflow-hidden bg-white sm:rounded-2xl sm:border sm:border-slate-200 sm:shadow-sm`} data-testid="chat-page">
      {/* topo */}
      <div className={`${openId ? 'hidden md:flex' : 'flex'} flex-wrap items-center gap-2 border-b border-slate-200 px-3 py-2.5 sm:px-4`}>
        <div className="mr-auto flex items-center gap-2">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-sm"><MessagesSquare size={18} /></span>
          <div className="leading-tight">
            <p className="font-semibold">Atendimento</p>
            <p className="text-xs text-slate-500">{counts ? `${counts.active} em andamento · ${counts.waiting} na espera${counts.mine ? ` · ${counts.mine} com você` : ''}` : current.tenant.name}</p>
          </div>
        </div>
        {switcher}
        <button onClick={toggleBell} className={`rounded-lg p-2 ${np.desktop ? 'text-emerald-600 hover:bg-emerald-50' : 'text-slate-500 hover:bg-slate-100'}`} title={np.desktop ? 'Notificações ligadas' : 'Ligar notificações'} data-testid="chat-bell">
          {np.desktop ? <Bell size={18} /> : <BellOff size={18} />}
        </button>
        {!standalone && (
          <button onClick={popout} className="hidden items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm text-slate-600 hover:bg-slate-50 sm:inline-flex" data-testid="chat-popout" title="Abrir em nova guia para acompanhar">
            <ExternalLink size={15} /> Nova guia
          </button>
        )}
        {canEdit && <Button onClick={() => setNewOpen(true)} data-testid="chat-new"><MessageSquarePlus size={16} /> <span className="hidden sm:inline">Nova conversa</span></Button>}
      </div>

      <div className="flex min-h-0 flex-1">
        {/* lista */}
        <aside className={`${openId ? 'hidden md:flex' : 'flex'} w-full flex-col border-r border-slate-200 md:w-80 lg:w-[22rem]`}>
          <div className="grid grid-cols-4 gap-1 border-b border-slate-200 p-2" role="tablist">
            {QUEUES.map((x) => {
              const n = x.key && counts ? counts[x.key] : null
              const on = queue === x.id
              return (
                <button key={x.id} role="tab" aria-selected={on} onClick={() => setQueue(x.id)} data-testid={`queue-${x.id}`}
                  className={`relative flex flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[11px] font-medium transition ${on ? 'bg-brand-50 text-brand-700' : 'text-slate-500 hover:bg-slate-100'}`}>
                  <x.icon size={16} />
                  {x.label}
                  {!!n && <span className={`absolute right-1 top-0.5 min-w-[1.1rem] rounded-full px-1 text-[10px] font-bold leading-4 ${x.id === 'waiting' ? 'bg-amber-500 text-white' : 'bg-slate-200 text-slate-700'}`}>{n}</span>}
                </button>
              )
            })}
          </div>
          <div className="flex items-center gap-2 border-b border-slate-200 p-2">
            <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg bg-slate-100 px-2.5 py-1.5">
              <Search size={15} className="shrink-0 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome, telefone, protocolo, etiqueta" className="min-w-0 flex-1 bg-transparent text-sm outline-none" style={{ background: 'transparent' }} data-testid="chat-search" />
            </label>
            {(queue === 'active' || queue === 'closed') && (
              <div className="flex rounded-lg border border-slate-200 text-xs">
                {(['all', 'mine'] as const).map((s) => (
                  <button key={s} onClick={() => setScope(s)} className={`px-2 py-1.5 ${scope === s ? 'bg-slate-100 font-semibold text-slate-800' : 'text-slate-500'}`}>{s === 'all' ? 'Todos' : 'Meus'}</button>
                ))}
              </div>
            )}
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto" data-testid="chat-list">
            {convs === null && <li className="p-6"><Spinner /></li>}
            {convs !== null && list.length === 0 && (
              <li className="flex flex-col items-center gap-2 px-6 py-14 text-center text-sm text-slate-500">
                <Inbox size={28} className="text-slate-300" />
                {queue === 'waiting' ? 'Ninguém esperando. Quando um cliente mandar mensagem no WhatsApp, ele aparece aqui.' : 'Nenhuma conversa nesta fila.'}
              </li>
            )}
            {list.map((c) => {
              const who = c.assigned_to ? people.get(c.assigned_to) : null
              const waitMin = c.status === 'waiting' && c.last_inbound_at ? (now - new Date(c.last_inbound_at).getTime()) / 60000 : 0
              return (
                <li key={c.id}>
                  <button onClick={() => open(c.id)} data-testid="chat-item"
                    className={`group flex w-full gap-3 border-b border-slate-100 px-3 py-3 text-left transition ${openId === c.id ? 'bg-brand-50' : 'hover:bg-slate-50'}`}>
                    <span className="relative">
                      <Avatar name={c.contact_name || c.contact_phone} size={42} />
                      {c.channel === 'whatsapp' && <span className="absolute -bottom-0.5 -right-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 ring-2 ring-white"><Phone size={9} className="text-white" /></span>}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className={`truncate text-sm ${c.unread ? 'font-bold' : 'font-semibold'}`}>{c.contact_name || fmtPhone(c.contact_phone) || 'Sem nome'}</span>
                        <span className={`shrink-0 text-[11px] ${c.unread ? 'font-semibold text-emerald-600' : 'text-slate-400'}`}>{since(c.last_message_at, now)}</span>
                      </span>
                      <span className="flex items-center justify-between gap-2">
                        <span className={`truncate text-xs ${c.unread ? 'text-slate-700' : 'text-slate-500'}`}>{c.last_message || 'Sem mensagens ainda'}</span>
                        {c.unread > 0 && <span className="shrink-0 rounded-full bg-emerald-500 px-1.5 text-[10px] font-bold leading-4 text-white">{c.unread}</span>}
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-1">
                        {c.tags.slice(0, 2).map((t) => <span key={t} className={`rounded px-1.5 text-[10px] font-semibold ring-1 ${tagTone(t)}`}>{t}</span>)}
                        {waitMin >= 10 && <span className={`rounded px-1.5 text-[10px] font-semibold ${waitMin >= 30 ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}>esperando {Math.floor(waitMin)} min</span>}
                        {who && <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-slate-400"><Avatar src={who.avatar} name={who.name} size={14} />{who.id === me ? 'você' : who.name.split(' ')[0]}</span>}
                      </span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </aside>

        {/* conversa */}
        {openId ? (
          <Conversation key={openId} id={openId} now={now} me={me} myName={profile?.full_name || profile?.email || ''} canEdit={canEdit} people={people} sectors={sectors}
            panel={panel} setPanel={setPanel} onBack={() => open(null)} onChanged={loadConvs} onOpen={open} />
        ) : (
          <div className="hidden flex-1 flex-col items-center justify-center gap-3 bg-slate-50 p-8 text-center md:flex">
            <div className="relative">
              <div className="absolute inset-0 animate-pulse rounded-full bg-emerald-200 blur-2xl" />
              <span className="relative inline-flex h-20 w-20 items-center justify-center rounded-3xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-lg"><MessagesSquare size={36} /></span>
            </div>
            <p className="text-lg font-semibold">Escolha uma conversa</p>
            <p className="max-w-sm text-sm text-slate-500">As mensagens do WhatsApp da empresa chegam na fila <b>Espera</b>. Assuma, responda, deixe notas internas e transfira para a pessoa ou setor certo.</p>
            {!standalone && <button onClick={popout} className="inline-flex items-center gap-1.5 text-sm text-brand-600 hover:underline"><ExternalLink size={14} /> Acompanhar em uma nova guia</button>}
          </div>
        )}
      </div>

      {newOpen && <NewConversation tenant={current.tenant.id} onClose={(id) => { setNewOpen(false); if (id) { setQueue('active'); open(id); loadConvs() } }} />}
    </div>
  )
}

function Conversation({ id, now, me, myName, canEdit, people, sectors, panel, setPanel, onBack, onChanged, onOpen }: {
  id: string; now: number; me?: string; myName: string; canEdit: boolean; people: Map<string, Person>; sectors: Sector[]
  panel: boolean; setPanel: (v: boolean) => void; onBack: () => void; onChanged: () => void; onOpen: (id: string) => void
}) {
  const [conv, setConv] = useState<Conv | null>(null)
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [mode, setMode] = useState<'reply' | 'note'>('reply')
  const [text, setText] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [transfer, setTransfer] = useState(false)
  const [template, setTemplate] = useState(false)
  const [acceptMsg, setAcceptMsg] = useState<string | null>(null)
  const [quickOpen, setQuickOpen] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const lastCount = useRef(0)
  const lastInbound = useRef<string | null>(null)

  const load = useCallback(async () => {
    const [c, m] = await Promise.all([
      supabase.from('conversations').select(COLS).eq('id', id).maybeSingle(),
      supabase.from('chat_messages').select('id, direction, author_id, body, media, status, error, created_at').eq('conversation_id', id).order('created_at', { ascending: true }).limit(500),
    ])
    const cv = c.data as Conv | null
    setConv(cv)
    setMsgs((m.data as Msg[]) ?? [])
    if (cv && cv.unread > 0 && cv.last_inbound_at !== lastInbound.current) supabase.rpc('chat_mark_read', { p_conv: id }).then(() => undefined)
    lastInbound.current = cv?.last_inbound_at ?? null
  }, [id])

  useEffect(() => { load(); const t = window.setInterval(load, 3000); return () => window.clearInterval(t) }, [load])
  useEffect(() => {
    if (msgs.length !== lastCount.current) {
      lastCount.current = msgs.length
      requestAnimationFrame(() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' }))
    }
  }, [msgs.length])

  const windowOpen = !!conv?.last_inbound_at && now - new Date(conv.last_inbound_at).getTime() < 24 * 3600 * 1000
  const isWa = conv?.channel === 'whatsapp' && !!conv.contact_phone
  const mineOrFree = !!conv && (!conv.assigned_to || conv.assigned_to === me)
  const pendingAccept = !!conv && (conv.status === 'waiting' || conv.status === 'automation')

  async function call(label: string, fn: () => PromiseLike<{ error: { message?: string; hint?: string } | null }>) {
    setErr(''); setBusy(label)
    const { error } = await fn()
    setBusy('')
    if (error) {
      if (error.hint === 'template' || /24h/.test(error.message ?? '')) setTemplate(true)
      setErr(errText(error))
      return false
    }
    await load(); onChanged()
    return true
  }

  async function send(e?: FormEvent) {
    e?.preventDefault()
    const body = text.trim()
    if (!body || !conv) return
    if (mode === 'reply' && isWa && !windowOpen) { setTemplate(true); return }
    if (await call('send', () => supabase.rpc('chat_send', { p_conv: conv.id, p_body: body, p_internal: mode === 'note' }))) setText('')
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() }
  }

  if (!conv) return <div className="flex flex-1 items-center justify-center"><Spinner /></div>
  const who = conv.assigned_to ? people.get(conv.assigned_to) : null
  const sector = sectors.find((s) => s.id === conv.sector_id)

  // agrupa por dia
  const rows: ({ day: string } | Msg)[] = []
  let lastDay = ''
  for (const m of msgs) {
    const d = new Date(m.created_at).toDateString()
    if (d !== lastDay) { rows.push({ day: m.created_at }); lastDay = d }
    rows.push(m)
  }

  return (
    <div className="flex min-w-0 flex-1">
      <section className="flex min-w-0 flex-1 flex-col" data-testid="chat-thread">
        {/* cabeçalho da conversa */}
        <header className="flex items-center gap-2 border-b border-slate-200 px-2 py-2 sm:px-3">
          <button onClick={onBack} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 md:hidden" aria-label="Voltar"><ChevronLeft size={20} /></button>
          <Avatar name={conv.contact_name || conv.contact_phone} size={38} />
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate font-semibold">{conv.contact_name || fmtPhone(conv.contact_phone)}</p>
            <p className="flex items-center gap-x-2 overflow-hidden whitespace-nowrap text-xs text-slate-500">
              {conv.contact_phone && <span>{fmtPhone(conv.contact_phone)}</span>}
              <span className="hidden items-center gap-0.5 xl:inline-flex"><Hash size={11} />{conv.protocol}</span>
              <span className="inline-flex items-center gap-1 font-mono tabular-nums text-slate-600" title="Tempo de atendimento"><Clock size={11} />{clock(conv.accepted_at || conv.started_at, conv.closed_at ? new Date(conv.closed_at).getTime() : now)}</span>
            </p>
          </div>
          {canEdit && conv.status !== 'closed' && (
            <>
              <button onClick={() => setTransfer(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm text-slate-600 hover:bg-slate-50" data-testid="chat-transfer"><ArrowLeftRight size={15} /><span className="hidden lg:inline">Transferir</span></button>
              <button onClick={() => call('close', () => supabase.rpc('chat_close', { p_conv: conv.id, p_reopen: false }))} className="inline-flex items-center gap-1.5 rounded-lg bg-red-50 px-2.5 py-1.5 text-sm font-medium text-red-700 hover:bg-red-100" data-testid="chat-close"><XCircle size={15} /><span className="hidden lg:inline">Encerrar</span></button>
            </>
          )}
          {canEdit && conv.status === 'closed' && (
            <button onClick={() => call('reopen', () => supabase.rpc('chat_close', { p_conv: conv.id, p_reopen: true }))} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm text-slate-600 hover:bg-slate-50" data-testid="chat-reopen"><RotateCcw size={15} /> Reabrir</button>
          )}
          <button onClick={() => setPanel(!panel)} className="hidden rounded-lg p-2 text-slate-500 hover:bg-slate-100 md:inline-flex" title={panel ? 'Esconder detalhes' : 'Mostrar detalhes'}>
            {panel ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
          </button>
        </header>

        {/* mensagens */}
        <div ref={scroller} className="chat-wallpaper min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6" data-testid="chat-messages">
          <div className="mx-auto flex max-w-3xl flex-col gap-1.5">
            {rows.map((r, i) => 'day' in r ? (
              <div key={`d${i}`} className="sticky top-0 z-10 my-2 flex justify-center"><span className="rounded-full bg-white/90 px-3 py-1 text-[11px] font-medium capitalize text-slate-500 shadow-sm ring-1 ring-slate-200 backdrop-blur">{dayLabel(r.day)}</span></div>
            ) : <Bubble key={r.id} m={r} author={r.author_id ? people.get(r.author_id) : undefined} />)}
            {msgs.length === 0 && <p className="py-10 text-center text-sm text-slate-500">Nenhuma mensagem ainda.</p>}
          </div>
        </div>

        {/* rodapé: assumir / responder */}
        <div className="border-t border-slate-200 bg-white p-2 sm:p-3">
          {err && <div className="mb-2"><Alert>{err}</Alert></div>}
          {!canEdit ? (
            <p className="flex items-center justify-center gap-2 py-2 text-sm text-slate-500"><Lock size={14} /> Você pode ver, mas não responder neste módulo.</p>
          ) : conv.status === 'closed' ? (
            <p className="flex items-center justify-center gap-2 py-2 text-sm text-slate-500">Atendimento encerrado{conv.closed_at ? ` às ${hhmm(conv.closed_at)}` : ''}. Reabra para responder.</p>
          ) : pendingAccept && acceptMsg === null ? (
            <div className="flex flex-col items-center gap-2 py-1" data-testid="chat-accept-bar">
              <span className="text-sm text-slate-500">{conv.status === 'automation' ? 'Na automação.' : 'Aguardando atendimento.'} {who ? `Encaminhado para ${who.id === me ? 'você' : who.name}.` : ''}</span>
              <div className="flex flex-wrap justify-center gap-2 whitespace-nowrap">
                <Button onClick={() => setAcceptMsg(`Olá${conv.contact_name ? `, ${conv.contact_name.split(' ')[0]}` : ''}! Aqui é ${myName.split(' ')[0] || 'a equipe'}, vou continuar seu atendimento. 😊`)} data-testid="chat-accept-msg"><UserCheck size={16} /> Assumir com mensagem</Button>
                <Button variant="secondary" loading={busy === 'accept'} onClick={() => call('accept', () => supabase.rpc('chat_accept', { p_conv: conv.id, p_message: null }))} data-testid="chat-accept-silent">Assumir em silêncio</Button>
              </div>
            </div>
          ) : acceptMsg !== null && pendingAccept ? (
            <div className="flex flex-col gap-2">
              <Textarea rows={2} value={acceptMsg} onChange={(e) => setAcceptMsg(e.target.value)} data-testid="chat-accept-text" />
              <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={() => setAcceptMsg(null)}>Cancelar</Button>
                <Button loading={busy === 'accept'} onClick={async () => { if (await call('accept', () => supabase.rpc('chat_accept', { p_conv: conv.id, p_message: isWa && !windowOpen ? null : acceptMsg }))) setAcceptMsg(null) }} data-testid="chat-accept-send"><Send size={15} /> Assumir e enviar</Button>
              </div>
            </div>
          ) : (
            <form onSubmit={send} className="flex flex-col gap-2">
              {!mineOrFree && <p className="rounded-lg bg-amber-50 px-3 py-1.5 text-xs text-amber-800">Esta conversa está com {who?.name ?? 'outra pessoa'}. Se responder, você também fica como responsável.</p>}
              {mode === 'reply' && isWa && !windowOpen && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800">
                  <span>Passaram 24 h desde a última mensagem do cliente. Pelo WhatsApp só dá para iniciar com um <b>modelo aprovado</b>.</span>
                  <button type="button" onClick={() => setTemplate(true)} className="font-semibold underline">Enviar modelo</button>
                </div>
              )}
              <div className="flex items-center gap-1 text-xs">
                <button type="button" onClick={() => setMode('reply')} className={`rounded-md px-2.5 py-1 font-medium ${mode === 'reply' ? 'bg-emerald-50 text-emerald-700' : 'text-slate-500 hover:bg-slate-100'}`} data-testid="mode-reply">Mensagem</button>
                <button type="button" onClick={() => setMode('note')} className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium ${mode === 'note' ? 'bg-amber-100 text-amber-800' : 'text-slate-500 hover:bg-slate-100'}`} data-testid="mode-note"><StickyNote size={12} /> Nota interna</button>
                <div className="relative ml-auto">
                  <button type="button" onClick={() => setQuickOpen(!quickOpen)} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-slate-500 hover:bg-slate-100" data-testid="quick-toggle"><Zap size={13} /> Respostas rápidas</button>
                  {quickOpen && <QuickReplies onPick={(t) => { setText((x) => (x ? `${x} ${t}` : t)); setQuickOpen(false) }} onClose={() => setQuickOpen(false)} />}
                </div>
                {isWa && <button type="button" onClick={() => setTemplate(true)} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-slate-500 hover:bg-slate-100"><FileText size={13} /> Modelo</button>}
              </div>
              <div className={`flex items-end gap-2 rounded-xl border p-1.5 transition ${mode === 'note' ? 'border-amber-300 bg-amber-50' : 'border-slate-200 focus-within:border-brand-500'}`}>
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={onKey}
                  rows={Math.min(6, Math.max(1, text.split('\n').length))}
                  placeholder={mode === 'note' ? 'Nota interna — só a equipe vê' : 'Escreva uma mensagem (Enter envia, Shift+Enter quebra linha)'}
                  className="max-h-40 min-h-[2.25rem] flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none"
                  style={{ background: 'transparent' }}
                  data-testid="chat-input"
                />
                <button type="submit" disabled={!text.trim() || busy === 'send'} className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white transition disabled:opacity-40 ${mode === 'note' ? 'bg-amber-500 hover:bg-amber-600' : 'bg-emerald-600 hover:bg-emerald-700'}`} aria-label="Enviar" data-testid="chat-send">
                  {mode === 'note' ? <StickyNote size={16} /> : <Send size={16} />}
                </button>
              </div>
            </form>
          )}
        </div>
      </section>

      {panel && <ContactPanel conv={conv} who={who} sector={sector} canEdit={canEdit} now={now} onSaved={() => { load(); onChanged() }} onOpen={onOpen} />}

      {transfer && <TransferModal conv={conv} me={me} people={[...people.values()]} sectors={sectors} onClose={async (done) => { setTransfer(false); if (done) { await load(); onChanged() } }} />}
      {template && <TemplateModal conv={conv} onClose={async (done) => { setTemplate(false); if (done) { setErr(''); await load(); onChanged() } }} />}
    </div>
  )
}

function Ticks({ s }: { s: string }) {
  if (s === 'pending') return <Clock size={12} className="text-slate-400" aria-label="Enviando" />
  if (s === 'sent') return <Check size={13} className="text-slate-400" aria-label="Enviada" />
  if (s === 'delivered') return <CheckCheck size={13} className="text-slate-400" aria-label="Entregue" />
  if (s === 'read') return <CheckCheck size={13} className="text-sky-500" aria-label="Lida" />
  if (s === 'failed') return <XCircle size={13} className="text-red-500" aria-label="Falhou" />
  return null
}

function Bubble({ m, author }: { m: Msg; author?: Person }) {
  if (m.direction === 'system') {
    return (
      <div className="my-1 flex justify-center" data-testid="msg-system">
        <span className="inline-flex max-w-[90%] items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-center text-[11px] text-slate-600 ring-1 ring-slate-200">
          <ArrowLeftRight size={11} className="shrink-0" /> {m.body} · {hhmm(m.created_at)}
        </span>
      </div>
    )
  }
  const out = m.direction === 'out'
  const note = m.direction === 'internal'
  const side = m.direction === 'in' ? 'justify-start' : 'justify-end'
  const tone = note
    ? 'bg-amber-50 text-amber-900 border border-dashed border-amber-300'
    : out ? 'bg-emerald-50 text-slate-800 ring-1 ring-emerald-200' : 'bg-white text-slate-800 ring-1 ring-slate-200'
  return (
    <div className={`flex ${side}`} data-testid={`msg-${m.direction}`}>
      <div className={`group relative max-w-[85%] rounded-2xl px-3 py-2 shadow-sm sm:max-w-[70%] ${tone} ${m.direction === 'in' ? 'rounded-bl-md' : 'rounded-br-md'}`}>
        {(note || (out && author)) && (
          <p className={`mb-0.5 flex items-center gap-1 text-[11px] font-semibold ${note ? 'text-amber-700' : 'text-emerald-700'}`}>
            {note && <StickyNote size={11} />}{note ? 'Nota interna · ' : ''}{author?.name ?? 'Equipe'}
          </p>
        )}
        {m.media && <Media m={m} />}
        {m.body && <p className="whitespace-pre-wrap break-words text-sm">{m.body}</p>}
        <p className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-slate-400">
          {hhmm(m.created_at)} {out && <Ticks s={m.status} />}
        </p>
        {m.status === 'failed' && <p className="mt-1 text-[11px] text-red-600">Não enviada{m.error ? `: ${m.error}` : ''}</p>}
      </div>
    </div>
  )
}

/** Anexo recebido: o arquivo fica na Meta e é buscado pelo servidor só para quem pode ver a conversa. */
function Media({ m }: { m: Msg }) {
  const [url, setUrl] = useState<string | null>(null)
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle')
  const media = m.media!
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  if (media.latitude != null && media.longitude != null) {
    return <a href={`https://www.google.com/maps?q=${media.latitude},${media.longitude}`} target="_blank" rel="noreferrer" className="mb-1 inline-flex items-center gap-1 text-sm font-medium text-brand-600 underline">📍 Ver localização</a>
  }
  if (!media.id) return null
  const fetchIt = async () => {
    setState('loading')
    try {
      const { data } = await supabase.auth.getSession()
      const { apiBase } = await import('../lib/env')
      const res = await fetch(`${apiBase()}/api/chat/media/${m.id}`, { headers: { Authorization: `Bearer ${data.session?.access_token ?? ''}` } })
      if (!res.ok) throw new Error()
      setUrl(URL.createObjectURL(await res.blob()))
      setState('idle')
    } catch { setState('error') }
  }
  const isImg = media.type === 'image' || media.type === 'sticker' || media.mime?.startsWith('image/')
  if (url && isImg) return <img src={url} alt="" className="mb-1 max-h-72 rounded-lg object-contain" />
  if (url && media.type === 'audio') return <audio src={url} controls className="mb-1 max-w-full" />
  if (url && media.type === 'video') return <video src={url} controls className="mb-1 max-h-72 rounded-lg" />
  if (url) return <a href={url} download={media.filename || 'arquivo'} className="mb-1 inline-flex items-center gap-1 text-sm font-medium text-brand-600 underline"><Paperclip size={14} /> {media.filename || 'Baixar arquivo'}</a>
  return (
    <button type="button" onClick={fetchIt} className="mb-1 inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200">
      <Paperclip size={13} /> {state === 'loading' ? 'Carregando…' : state === 'error' ? 'Não carregou — tentar de novo' : `${{ image: 'Imagem', audio: 'Áudio', video: 'Vídeo', document: 'Documento', sticker: 'Figurinha' }[media.type ?? ''] ?? 'Anexo'}${media.filename ? ` · ${media.filename}` : ''}`}
    </button>
  )
}

function QuickReplies({ onPick, onClose }: { onPick: (t: string) => void; onClose: () => void }) {
  const [items, setItems] = useState<string[]>(() => { try { const v = JSON.parse(localStorage.getItem(QR_KEY) || 'null'); return Array.isArray(v) ? v : DEFAULT_QUICK } catch { return DEFAULT_QUICK } })
  const [add, setAdd] = useState('')
  const save = (v: string[]) => { setItems(v); try { localStorage.setItem(QR_KEY, JSON.stringify(v)) } catch { /* sem armazenamento */ } }
  return (
    <div className="absolute bottom-8 right-0 z-30 w-80 rounded-xl border border-slate-200 bg-white p-2 shadow-xl" data-testid="quick-menu">
      <div className="mb-1 flex items-center justify-between px-1"><p className="text-xs font-semibold text-slate-600">Respostas rápidas</p><button type="button" onClick={onClose} className="rounded p-0.5 text-slate-400 hover:bg-slate-100"><X size={14} /></button></div>
      <ul className="max-h-56 overflow-y-auto">
        {items.map((t, i) => (
          <li key={i} className="group flex items-start gap-1">
            <button type="button" onClick={() => onPick(t)} className="flex-1 rounded-lg px-2 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-100">{t}</button>
            <button type="button" onClick={() => save(items.filter((_, j) => j !== i))} className="invisible rounded p-1 text-slate-400 hover:text-red-600 group-hover:visible" aria-label="Remover"><X size={12} /></button>
          </li>
        ))}
      </ul>
      <div className="mt-1 flex gap-1 border-t border-slate-100 pt-2">
        <input value={add} onChange={(e) => setAdd(e.target.value)} placeholder="Nova resposta" className="min-w-0 flex-1 rounded-md border border-slate-200 px-2 py-1 text-xs" />
        <button type="button" onClick={() => { if (add.trim()) { save([...items, add.trim().slice(0, 500)]); setAdd('') } }} className="rounded-md bg-brand-600 px-2 text-white"><Plus size={14} /></button>
      </div>
    </div>
  )
}

function ContactPanel({ conv, who, sector, canEdit, now, onSaved, onOpen }: { conv: Conv; who: Person | null | undefined; sector?: Sector; canEdit: boolean; now: number; onSaved: () => void; onOpen: (id: string) => void }) {
  const { clients } = useClientOptions()
  const [tags, setTags] = useState(conv.tags)
  const [notes, setNotes] = useState(conv.notes ?? '')
  const [tagInput, setTagInput] = useState('')
  const [history, setHistory] = useState<Conv[]>([])
  const [linking, setLinking] = useState(false)
  const [msg, setMsg] = useState('')
  const client = clients.find((c) => c.id === conv.client_id)

  useEffect(() => { setTags(conv.tags) }, [conv.tags])
  useEffect(() => {
    const ors = [conv.contact_phone ? `contact_phone.eq.${conv.contact_phone}` : null, conv.client_id ? `client_id.eq.${conv.client_id}` : null].filter(Boolean).join(',')
    if (!ors) { setHistory([]); return }
    supabase.from('conversations').select(COLS).eq('tenant_id', conv.tenant_id).or(ors).neq('id', conv.id).order('started_at', { ascending: false }).limit(8)
      .then(({ data }) => setHistory((data as Conv[]) ?? []))
  }, [conv.id, conv.contact_phone, conv.client_id, conv.tenant_id])

  const save = async (next: { tags?: string[]; notes?: string; client?: string | null }) => {
    const { error } = await supabase.rpc('chat_update', { p_conv: conv.id, p_tags: next.tags ?? tags, p_notes: next.notes ?? notes, p_client: next.client ?? null })
    if (error) return setMsg(errText(error))
    setMsg(''); onSaved()
  }
  const addTag = (t: string) => {
    const v = t.trim().toUpperCase().slice(0, 40)
    if (!v || tags.includes(v)) return
    const next = [...tags, v]; setTags(next); setTagInput(''); save({ tags: next })
  }
  const removeTag = (t: string) => { const next = tags.filter((x) => x !== t); setTags(next); save({ tags: next }) }

  const STATUS_TXT: Record<Status, string> = { active: 'Em andamento', waiting: 'Na espera', automation: 'Automação', closed: 'Encerrado' }
  const info: [string, string][] = [
    ['Protocolo', conv.protocol],
    ['Número', conv.number ? `#${conv.number}` : '—'],
    ['Situação', STATUS_TXT[conv.status]],
    ['Responsável', who?.name ?? 'Ninguém (fila)'],
    ['Setor', sector?.name ?? '—'],
    ['Canal', conv.channel === 'whatsapp' ? 'WhatsApp' : conv.channel === 'internal' ? 'Interno' : conv.channel],
    ['Início', new Date(conv.started_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })],
    ['Espera até assumir', conv.accepted_at ? clock(conv.started_at, new Date(conv.accepted_at).getTime()) : clock(conv.started_at, now)],
  ]

  return (
    <aside className="hidden w-80 shrink-0 flex-col overflow-y-auto border-l border-slate-200 bg-slate-50 md:flex" data-testid="chat-panel">
      <div className="flex flex-col items-center gap-2 border-b border-slate-200 bg-white px-4 py-5 text-center">
        <Avatar name={conv.contact_name || conv.contact_phone} size={72} />
        <p className="font-semibold">{conv.contact_name || 'Sem nome'}</p>
        {conv.contact_phone && (
          <a href={waLink(conv.contact_phone)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-emerald-700 hover:underline"><Phone size={13} /> {fmtPhone(conv.contact_phone)}</a>
        )}
        {client ? (
          <Link to={`/clientes/c/${client.id}`} className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700 hover:bg-brand-100"><UserRound size={12} /> Ver cadastro do cliente</Link>
        ) : canEdit && (
          linking ? (
            <Select defaultValue="" onChange={(e) => { if (e.target.value) { save({ client: e.target.value }); setLinking(false) } }} aria-label="Vincular cliente">
              <option value="">Escolha o cliente…</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          ) : <button onClick={() => setLinking(true)} className="text-xs font-medium text-brand-600 hover:underline">Vincular a um cliente</button>
        )}
      </div>

      {msg && <div className="p-3"><Alert>{msg}</Alert></div>}

      <section className="border-b border-slate-200 p-4">
        <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500"><Tag size={12} /> Etiquetas</p>
        <div className="flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <span key={t} className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ring-1 ${tagTone(t)}`}>
              {t}{canEdit && <button onClick={() => removeTag(t)} aria-label={`Remover ${t}`} className="opacity-60 hover:opacity-100"><X size={11} /></button>}
            </span>
          ))}
          {tags.length === 0 && <span className="text-xs text-slate-400">Sem etiquetas</span>}
        </div>
        {canEdit && (
          <>
            <form onSubmit={(e) => { e.preventDefault(); addTag(tagInput) }} className="mt-2 flex gap-1">
              <input value={tagInput} onChange={(e) => setTagInput(e.target.value)} placeholder="Nova etiqueta" className="min-w-0 flex-1 rounded-md border border-slate-200 px-2 py-1 text-xs" data-testid="tag-input" />
              <button className="rounded-md bg-slate-200 px-2 text-slate-700 hover:bg-slate-300"><Plus size={14} /></button>
            </form>
            <div className="mt-2 flex flex-wrap gap-1">
              {TAG_SUGGESTIONS.filter((t) => !tags.includes(t)).slice(0, 6).map((t) => (
                <button key={t} onClick={() => addTag(t)} className="rounded border border-dashed border-slate-300 px-1.5 text-[10px] text-slate-500 hover:border-brand-400 hover:text-brand-600">+ {t}</button>
              ))}
            </div>
          </>
        )}
      </section>

      <section className="border-b border-slate-200 p-4">
        <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500"><StickyNote size={12} /> Anotações do contato</p>
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== (conv.notes ?? '') && save({ notes })} disabled={!canEdit} rows={3}
          placeholder="Ex.: prefere contato à tarde" className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm" data-testid="chat-notes" />
      </section>

      <section className="border-b border-slate-200 p-4">
        <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500"><FileText size={12} /> Atendimento</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
          {info.flatMap(([k, v]) => [<dt key={`k${k}`} className="text-slate-500">{k}</dt>, <dd key={`v${k}`} className="truncate text-right font-medium text-slate-700">{v}</dd>])}
        </dl>
        {client && (
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Link to="/clientes/ordens?novo=1" className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-center text-xs font-medium hover:bg-slate-50">Nova OS</Link>
            <Link to="/clientes/orcamentos?novo=1" className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-center text-xs font-medium hover:bg-slate-50">Novo orçamento</Link>
          </div>
        )}
      </section>

      <section className="p-4">
        <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500"><Clock size={12} /> Histórico</p>
        {history.length === 0 ? <p className="text-xs text-slate-400">Primeiro atendimento deste contato.</p> : (
          <ol className="relative ml-1 flex flex-col gap-2 border-l border-slate-200 pl-3">
            {history.map((h) => (
              <li key={h.id} className="relative">
                <span className={`absolute -left-[17px] top-1.5 h-2 w-2 rounded-full ring-2 ring-slate-50 ${h.status === 'closed' ? 'bg-slate-300' : 'bg-emerald-500'}`} />
                <button onClick={() => onOpen(h.id)} className="w-full rounded-lg px-1.5 py-1 text-left hover:bg-white">
                  <span className="block text-xs font-medium text-slate-700">{new Date(h.started_at).toLocaleDateString('pt-BR')} · #{h.protocol.slice(-6)}</span>
                  <span className="block truncate text-[11px] text-slate-500">{h.last_message || '—'}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </section>
    </aside>
  )
}

function TransferModal({ conv, me, people, sectors, onClose }: { conv: Conv; me?: string; people: Person[]; sectors: Sector[]; onClose: (done?: boolean) => void }) {
  const [user, setUser] = useState<string>('')
  const [sector, setSector] = useState<string>(conv.sector_id ?? '')
  const [note, setNote] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async () => {
    setBusy(true)
    const { error } = await supabase.rpc('chat_transfer', { p_conv: conv.id, p_user: user || null, p_sector: sector || null, p_note: note || null })
    setBusy(false)
    if (error) return setErr(errText(error))
    onClose(true)
  }
  return (
    <Modal open title="Transferir atendimento" onClose={() => onClose()}>
      <div className="flex flex-col gap-4">
        {err && <Alert>{err}</Alert>}
        <div>
          <p className="mb-2 text-sm font-medium">Para quem</p>
          <div className="grid max-h-56 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2" data-testid="transfer-people">
            <button type="button" onClick={() => setUser('')} className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-sm ${user === '' ? 'border-brand-500 bg-brand-50' : 'border-slate-200 hover:bg-slate-50'}`}>
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-slate-200 text-slate-600"><Inbox size={14} /></span> Fila (qualquer pessoa)
            </button>
            {people.filter((p) => p.id !== conv.assigned_to).map((p) => (
              <button type="button" key={p.id} onClick={() => setUser(p.id)} className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-sm ${user === p.id ? 'border-brand-500 bg-brand-50' : 'border-slate-200 hover:bg-slate-50'}`}>
                <Avatar src={p.avatar} name={p.name} size={28} /> <span className="truncate">{p.name}{p.id === me ? ' (você)' : ''}</span>
              </button>
            ))}
          </div>
        </div>
        {sectors.length > 0 && (
          <Field label="Setor">
            <Select value={sector} onChange={(e) => setSector(e.target.value)}>
              <option value="">Sem setor</option>
              {sectors.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Recado para quem recebe (opcional)"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: cliente quer agendar visita para sexta" /></Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => onClose()}>Cancelar</Button>
          <Button onClick={go} loading={busy} data-testid="transfer-confirm"><ArrowLeftRight size={15} /> Transferir</Button>
        </div>
      </div>
    </Modal>
  )
}

function TemplateModal({ conv, onClose }: { conv: Conv; onClose: (done?: boolean) => void }) {
  const [name, setName] = useState(() => { try { return localStorage.getItem('zh.chat.tpl') || '' } catch { return '' } })
  const [paramsTxt, setParamsTxt] = useState(conv.contact_name?.split(' ')[0] ?? '')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async (e: FormEvent) => {
    e.preventDefault()
    const p = paramsTxt.split('\n').map((x) => x.trim()).filter(Boolean)
    setBusy(true)
    const { error } = await supabase.rpc('chat_send_template', { p_conv: conv.id, p_template: name.trim(), p_params: p, p_preview: null })
    setBusy(false)
    if (error) return setErr(errText(error))
    try { localStorage.setItem('zh.chat.tpl', name.trim()) } catch { /* sem armazenamento */ }
    onClose(true)
  }
  return (
    <Modal open title="Enviar modelo do WhatsApp" onClose={() => onClose()}>
      <form onSubmit={go} className="flex flex-col gap-4">
        <p className="text-sm text-slate-500">Depois de 24 h sem mensagem do cliente, a Meta só permite iniciar a conversa com um modelo aprovado na sua conta. Quando o cliente responder, a conversa volta ao normal.</p>
        {err && <Alert>{err}</Alert>}
        <Field label="Nome do modelo (exatamente como na Meta)"><Input value={name} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder="ex.: retomar_atendimento" required /></Field>
        <Field label="Variáveis, uma por linha ({{1}}, {{2}}…)"><Textarea rows={3} value={paramsTxt} onChange={(e) => setParamsTxt(e.target.value)} /></Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={() => onClose()}>Cancelar</Button>
          <Button type="submit" loading={busy}><Send size={15} /> Enviar modelo</Button>
        </div>
      </form>
    </Modal>
  )
}

function NewConversation({ tenant, onClose }: { tenant: string; onClose: (id?: string) => void }) {
  const { clients } = useClientOptions()
  const [client, setClient] = useState('')
  const [phone, setPhone] = useState('')
  const [name, setName] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async (e: FormEvent) => {
    e.preventDefault()
    if (!client && !phone.trim() && !name.trim()) return setErr('Escolha um cliente ou informe um telefone.')
    setBusy(true)
    const { data, error } = await supabase.rpc('chat_start', { p_tenant: tenant, p_client: client || null, p_phone: phone.replace(/\D/g, '') || null, p_name: name || null })
    setBusy(false)
    if (error) return setErr(errText(error))
    onClose((data as { id: string }).id)
  }
  return (
    <Modal open title="Nova conversa" onClose={() => onClose()}>
      <form onSubmit={go} className="flex flex-col gap-4">
        {err && <Alert>{err}</Alert>}
        <Field label="Cliente">
          <Select value={client} onChange={(e) => setClient(e.target.value)} data-testid="new-client">
            <option value="">— Sem cadastro —</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ''}</option>)}
          </Select>
        </Field>
        {!client && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Telefone (WhatsApp)"><Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(11) 98888-7777" data-testid="new-phone" /></Field>
            <Field label="Nome"><Input value={name} onChange={(e) => setName(e.target.value)} data-testid="new-name" /></Field>
          </div>
        )}
        <p className="text-xs text-slate-500">Sem telefone, a conversa fica interna (só para a equipe registrar). Se já houver uma conversa aberta com este contato, ela é reaproveitada.</p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={() => onClose()}>Cancelar</Button>
          <Button type="submit" loading={busy} data-testid="new-start"><MessageSquarePlus size={15} /> Iniciar</Button>
        </div>
      </form>
    </Modal>
  )
}
