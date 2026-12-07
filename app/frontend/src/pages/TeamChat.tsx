import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ChevronLeft, Hash, MessageSquarePlus, Search, Send, Users, UsersRound } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { Avatar } from '../components/UserBits'
import { Alert, Button, Field, Input, Modal, Spinner } from '../components/ui'

interface Thread { id: string; kind: 'general' | 'sector' | 'direct' | 'group'; sector_id: string | null; name: string | null; last_message: string | null; last_author: string | null; last_message_at: string; members: string[] | null; unread: number }
interface Msg { id: string; author_id: string | null; body: string; created_at: string }
interface Person { id: string; name: string; avatar: string | null; sector: string | null }
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
const dayLabel = (iso: string) => {
  const d = new Date(iso), t = new Date(), y = new Date(); y.setDate(t.getDate() - 1)
  if (d.toDateString() === t.toDateString()) return 'Hoje'
  if (d.toDateString() === y.toDateString()) return 'Ontem'
  return d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })
}
const when = (iso: string) => { const d = new Date(iso); return d.toDateString() === new Date().toDateString() ? hhmm(iso) : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) }
const errText = (e: { message?: string } | null) => (e?.message || 'Não foi possível concluir.').replace(/^.*?ERROR:\s*/, '')

/** Atendimento › Equipe: chat interno entre as pessoas da empresa, canal Geral, canais dos setores e grupos. */
export default function TeamChat({ switcher, height }: { switcher: ReactNode; height: string }) {
  const { current, session } = useAuth()
  const tenant = current?.tenant.id
  const me = session?.user.id
  const [threads, setThreads] = useState<Thread[] | null>(null)
  const [people, setPeople] = useState<Map<string, Person>>(new Map())
  const [openId, setOpenId] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [newOpen, setNewOpen] = useState<'direct' | 'group' | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!tenant) return
    ;(async () => {
      const { data: ms } = await supabase.from('memberships').select('user_id, sector_id').eq('tenant_id', tenant)
      const rows = (ms ?? []) as { user_id: string; sector_id: string | null }[]
      const ids = rows.map((m) => m.user_id)
      const [{ data: ps }, { data: ss }] = await Promise.all([
        ids.length ? supabase.from('profiles').select('id, email, full_name, avatar_url').in('id', ids) : Promise.resolve({ data: [] }),
        supabase.from('sectors').select('id, name').eq('tenant_id', tenant),
      ])
      const sec = new Map(((ss ?? []) as { id: string; name: string }[]).map((s) => [s.id, s.name]))
      const secOf = new Map(rows.map((r) => [r.user_id, r.sector_id ? sec.get(r.sector_id) ?? null : null]))
      setPeople(new Map(((ps ?? []) as { id: string; email: string; full_name: string | null; avatar_url: string | null }[])
        .map((p) => [p.id, { id: p.id, name: p.full_name || p.email.split('@')[0], avatar: p.avatar_url, sector: secOf.get(p.id) ?? null }])))
    })()
  }, [tenant])

  const loadThreads = useCallback(async () => {
    if (!tenant) return
    const { data, error } = await supabase.rpc('team_inbox', { p_tenant: tenant })
    if (error) return setError(errText(error))
    setThreads((data as Thread[]) ?? [])
  }, [tenant])
  useEffect(() => { loadThreads(); const id = window.setInterval(loadThreads, 6000); return () => window.clearInterval(id) }, [loadThreads])

  const titleOf = useCallback((t: Thread) => {
    if (t.kind === 'direct') { const other = (t.members ?? []).find((u) => u !== me); return people.get(other ?? '')?.name ?? 'Conversa' }
    return t.name ?? (t.kind === 'general' ? 'Geral' : 'Grupo')
  }, [people, me])
  const shown = useMemo(() => (threads ?? []).filter((t) => !q.trim() || titleOf(t).toLowerCase().includes(q.trim().toLowerCase())), [threads, q, titleOf])
  const groups: [string, Thread[]][] = [
    ['Canais', shown.filter((t) => t.kind === 'general' || t.kind === 'sector')],
    ['Conversas', shown.filter((t) => t.kind === 'direct' || t.kind === 'group')],
  ]
  // pessoas da empresa que ainda não têm conversa direta comigo: um toque abre a conversa
  const withDirect = new Set((threads ?? []).filter((t) => t.kind === 'direct').flatMap((t) => t.members ?? []))
  const others = [...people.values()].filter((p) => p.id !== me && !withDirect.has(p.id) && (!q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase())))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  const open = threads?.find((t) => t.id === openId) ?? null
  const unread = (threads ?? []).reduce((s, t) => s + t.unread, 0)

  async function startDirect(user: string) {
    if (!tenant) return
    const { data, error } = await supabase.rpc('team_open_direct', { p_tenant: tenant, p_user: user })
    setNewOpen(null)
    if (error) return setError(errText(error))
    await loadThreads(); setOpenId(data as string)
  }

  if (!current) return <Spinner />
  return (
    <div style={{ height }} className="flex flex-col overflow-hidden bg-white sm:rounded-2xl sm:border sm:border-slate-200 sm:shadow-sm" data-testid="team-chat">
      <div className={`${openId ? 'hidden md:flex' : 'flex'} flex-wrap items-center gap-2 border-b border-slate-200 px-3 py-2.5 sm:px-4`}>
        <div className="mr-auto flex items-center gap-2">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-indigo-600 text-white shadow-sm"><UsersRound size={18} /></span>
          <div className="leading-tight"><p className="font-semibold">Equipe</p><p className="text-xs text-slate-500">{unread ? `${unread} mensagem(ns) não lida(s)` : 'Chat interno da empresa e dos setores'}</p></div>
        </div>
        {switcher}
        <Button variant="secondary" onClick={() => setNewOpen('group')} data-testid="team-new-group"><Users size={16} /> <span className="hidden sm:inline">Novo grupo</span></Button>
        <Button onClick={() => setNewOpen('direct')} data-testid="team-new"><MessageSquarePlus size={16} /> <span className="hidden sm:inline">Nova conversa</span></Button>
      </div>
      {error && <div className="p-2"><Alert>{error}</Alert></div>}
      <div className="flex min-h-0 flex-1">
        <aside className={`${openId ? 'hidden md:flex' : 'flex'} w-full flex-col border-r border-slate-200 md:w-80 lg:w-[22rem]`}>
          <div className="border-b border-slate-200 p-2">
            <label className="flex items-center gap-2 rounded-lg bg-slate-100 px-2.5 py-1.5"><Search size={15} className="shrink-0 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar canal ou pessoa" className="min-w-0 flex-1 bg-transparent text-sm outline-none" style={{ background: 'transparent' }} /></label>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto" data-testid="team-threads">
            {!threads ? <Spinner /> : groups.map(([label, list]) => (
              <div key={label}>
                <p className="px-3 pb-1 pt-3 text-[11px] font-bold uppercase tracking-wide text-slate-400">{label}</p>
                {list.length === 0 && label === 'Conversas' && <p className="px-3 pb-2 text-xs text-slate-500">Escolha uma pessoa abaixo para conversar.</p>}
                {list.map((t) => {
                  const other = t.kind === 'direct' ? people.get((t.members ?? []).find((u) => u !== me) ?? '') : undefined
                  return (
                    <button key={t.id} onClick={() => setOpenId(t.id)} data-testid="team-thread"
                      className={`flex w-full items-center gap-3 px-3 py-2 text-left transition ${openId === t.id ? 'bg-violet-50' : 'hover:bg-slate-50'}`}>
                      {t.kind === 'direct' ? <Avatar src={other?.avatar} name={other?.name} size={36} />
                        : <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${t.kind === 'group' ? 'bg-sky-100 text-sky-700' : t.kind === 'general' ? 'bg-violet-100 text-violet-700' : 'bg-amber-100 text-amber-700'}`}>{t.kind === 'group' ? <Users size={16} /> : <Hash size={16} />}</span>}
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2"><span className={`truncate text-sm ${t.unread ? 'font-bold' : 'font-medium'}`}>{titleOf(t)}</span>
                          {t.kind === 'sector' && <span className="shrink-0 rounded bg-amber-50 px-1 text-[10px] font-semibold text-amber-700">setor</span>}
                          <span className="ml-auto shrink-0 text-[11px] text-slate-400">{t.last_message ? when(t.last_message_at) : ''}</span></span>
                        <span className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate text-xs text-slate-500">{t.last_message ? `${t.last_author === me ? 'Você' : people.get(t.last_author ?? '')?.name?.split(' ')[0] ?? ''}: ${t.last_message}` : t.kind === 'general' ? 'Todos da empresa' : t.kind === 'sector' ? 'Pessoas do setor' : 'Sem mensagens'}</span>
                          {t.unread > 0 && <span className="shrink-0 rounded-full bg-violet-600 px-1.5 text-[10px] font-bold leading-4 text-white" data-testid="team-unread">{t.unread}</span>}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            ))}
            {threads && (
              <div data-testid="team-people">
                <p className="px-3 pb-1 pt-3 text-[11px] font-bold uppercase tracking-wide text-slate-400">Pessoas da empresa</p>
                {others.length === 0 && people.size <= 1 && <p className="px-3 pb-3 text-xs text-slate-500">Você ainda é a única pessoa da empresa. Cadastre os usuários em <b>Empresa › Equipe</b> para conversar com eles aqui.</p>}
                {others.map((p) => (
                  <button key={p.id} onClick={() => startDirect(p.id)} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-slate-50" data-testid="team-people-item">
                    <Avatar src={p.avatar} name={p.name} size={36} />
                    <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{p.name}</span><span className="block truncate text-xs text-slate-500">{p.sector ?? 'Toque para conversar'}</span></span>
                    <MessageSquarePlus size={15} className="shrink-0 text-slate-400" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </aside>
        <section className={`${openId ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col`}>
          {open ? <Room key={open.id} t={open} title={titleOf(open)} me={me} people={people} onBack={() => setOpenId(null)} onSent={loadThreads} />
            : <div className="m-auto max-w-sm p-6 text-center"><span className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-50 text-violet-600"><UsersRound size={26} /></span><p className="font-semibold">Converse com a equipe</p><p className="text-sm text-slate-500">Use o canal <b>Geral</b> para avisos para todos, o canal do seu <b>setor</b> para combinar o trabalho, ou fale direto com uma pessoa.</p></div>}
        </section>
      </div>
      {newOpen === 'direct' && <PickPerson people={[...people.values()].filter((p) => p.id !== me)} onPick={startDirect} onClose={() => setNewOpen(null)} />}
      {newOpen === 'group' && tenant && <NewGroup tenant={tenant} people={[...people.values()].filter((p) => p.id !== me)} onClose={async (id) => { setNewOpen(null); if (id) { await loadThreads(); setOpenId(id) } }} />}
    </div>
  )
}

function Room({ t, title, me, people, onBack, onSent }: { t: Thread; title: string; me?: string; people: Map<string, Person>; onBack: () => void; onSent: () => void }) {
  const [msgs, setMsgs] = useState<Msg[] | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const last = useRef('')
  const load = useCallback(async () => {
    const { data } = await supabase.from('team_messages').select('id, author_id, body, created_at').eq('thread_id', t.id).order('created_at', { ascending: false }).limit(200)
    const list = ((data as Msg[]) ?? []).reverse()
    const key = list.length ? list[list.length - 1].id : ''
    if (key !== last.current) { last.current = key; setMsgs(list); supabase.rpc('team_mark_read', { p_thread: t.id }).then(() => onSent()) } else setMsgs((m) => m ?? list)
  }, [t.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); const id = window.setInterval(load, 3000); return () => window.clearInterval(id) }, [load])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [msgs?.length])

  async function send(e?: FormEvent) {
    e?.preventDefault()
    const body = text.trim()
    if (!body || busy) return
    setBusy(true); setError('')
    const { error } = await supabase.rpc('team_send', { p_thread: t.id, p_body: body })
    setBusy(false)
    if (error) return setError(errText(error))
    setText(''); await load(); onSent()
  }
  const members = t.kind === 'group' ? (t.members ?? []).map((u) => people.get(u)?.name.split(' ')[0]).filter(Boolean).join(', ') : ''
  let lastDay = ''
  return (
    <>
      <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2.5">
        <button onClick={onBack} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 md:hidden" aria-label="Voltar"><ChevronLeft size={20} /></button>
        <div className="min-w-0 leading-tight"><p className="truncate font-semibold" data-testid="team-room-title">{t.kind === 'direct' ? title : `# ${title}`}</p>
          <p className="truncate text-xs text-slate-500">{t.kind === 'general' ? 'Todos da empresa' : t.kind === 'sector' ? 'Pessoas do setor (dono e administradores também veem)' : t.kind === 'group' ? members : people.get((t.members ?? []).find((u) => u !== me) ?? '')?.sector ?? 'Conversa direta'}</p></div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50 px-3 py-3" data-testid="team-messages">
        {!msgs ? <Spinner /> : msgs.length === 0 ? <p className="py-10 text-center text-sm text-slate-500">Nenhuma mensagem ainda. Diga oi 👋</p> : msgs.map((m, i) => {
          const mine = m.author_id === me
          const a = people.get(m.author_id ?? '')
          const d = dayLabel(m.created_at)
          const showDay = d !== lastDay; lastDay = d
          const sameAsPrev = i > 0 && msgs[i - 1].author_id === m.author_id && !showDay
          return (
            <div key={m.id}>
              {showDay && <p className="my-3 text-center"><span className="rounded-full bg-white px-3 py-1 text-[11px] font-medium capitalize text-slate-500 ring-1 ring-slate-200">{d}</span></p>}
              <div className={`flex items-end gap-2 ${mine ? 'justify-end' : ''} ${sameAsPrev ? 'mt-0.5' : 'mt-2'}`} data-testid="team-msg">
                {!mine && <span className="w-7 shrink-0">{!sameAsPrev && <Avatar src={a?.avatar} name={a?.name} size={28} />}</span>}
                <div className={`max-w-[78%] rounded-2xl px-3 py-1.5 text-sm shadow-sm ${mine ? 'rounded-br-md bg-violet-600 text-white' : 'rounded-bl-md bg-white text-slate-800 ring-1 ring-slate-200'}`}>
                  {!mine && !sameAsPrev && t.kind !== 'direct' && <p className="text-[11px] font-semibold text-violet-700">{a?.name ?? 'Ex-membro'}</p>}
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  <p className={`text-right text-[10px] ${mine ? 'text-violet-200' : 'text-slate-400'}`}>{hhmm(m.created_at)}</p>
                </div>
              </div>
            </div>
          )
        })}
        <div ref={end} />
      </div>
      {error && <div className="px-3 pt-2"><Alert>{error}</Alert></div>}
      <form onSubmit={send} className="flex items-end gap-2 border-t border-slate-200 p-2">
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={1} maxLength={4000} placeholder={`Mensagem para ${t.kind === 'direct' ? title : `#${title}`}`}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
          className="max-h-32 min-h-[42px] flex-1 resize-none rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-violet-500" data-testid="team-input" />
        <Button type="submit" loading={busy} disabled={!text.trim()} className="bg-violet-600 hover:bg-violet-700" aria-label="Enviar" data-testid="team-send"><Send size={16} /></Button>
      </form>
    </>
  )
}

function PickPerson({ people, onPick, onClose }: { people: Person[]; onPick: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const list = people.filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  return (
    <Modal open title="Conversar com" onClose={onClose}>
      <div className="flex flex-col gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar pessoa" autoFocus />
        {people.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Ainda não tem outras pessoas na equipe. Convide em <b>Empresa › Equipe</b>.</p> : (
          <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
            {list.map((p) => <li key={p.id}><button onClick={() => onPick(p.id)} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-slate-50" data-testid="team-person"><Avatar src={p.avatar} name={p.name} size={32} /><span className="min-w-0"><span className="block truncate text-sm font-medium">{p.name}</span>{p.sector && <span className="block text-xs text-slate-500">{p.sector}</span>}</span></button></li>)}
          </ul>
        )}
      </div>
    </Modal>
  )
}

function NewGroup({ tenant, people, onClose }: { tenant: string; people: Person[]; onClose: (id?: string) => void }) {
  const [name, setName] = useState('')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save() {
    setBusy(true); setError('')
    const { data, error } = await supabase.rpc('team_create_group', { p_tenant: tenant, p_name: name, p_users: [...sel] })
    setBusy(false)
    if (error) return setError(errText(error))
    onClose(data as string)
  }
  return (
    <Modal open title="Novo grupo" onClose={() => onClose()}>
      <div className="flex flex-col gap-3">
        {error && <Alert>{error}</Alert>}
        <Field label="Nome do grupo"><Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Turno da noite, Compras" autoFocus data-testid="team-group-name" /></Field>
        <p className="text-sm font-medium text-slate-700">Quem participa</p>
        <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
          {people.map((p) => (
            <li key={p.id}><label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-slate-50">
              <input type="checkbox" checked={sel.has(p.id)} onChange={() => setSel((s) => { const n = new Set(s); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n })} data-testid="team-group-person" />
              <Avatar src={p.avatar} name={p.name} size={28} /><span className="text-sm">{p.name}</span>{p.sector && <span className="text-xs text-slate-500">· {p.sector}</span>}
            </label></li>
          ))}
          {people.length === 0 && <li className="p-4 text-center text-sm text-slate-500">Ainda não tem outras pessoas na equipe.</li>}
        </ul>
        <Button onClick={save} loading={busy} disabled={!name.trim() || !sel.size} data-testid="team-group-save">Criar grupo</Button>
      </div>
    </Modal>
  )
}
