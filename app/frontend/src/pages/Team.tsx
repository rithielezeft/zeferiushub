import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { HardHat, Pencil, Plus, SlidersHorizontal, Trash2, UserPlus } from 'lucide-react'
import { supabase, type Level, type Module, type Role } from '../lib/supabase'
import { api } from '../lib/api'
import { useAuth } from '../auth/AuthProvider'
import { useTeams, type SectorOption, type TeamOption } from '../lib/hooks'
import { ITEM_PERMS, MODULE_LABEL, PLAN_LABEL, ROLE_LABEL, SETTING_PERMS } from '../lib/format'
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Spinner } from '../components/ui'

interface Member {
  user_id: string
  role: Role
  permissions: Record<string, Level>
  is_technician: boolean
  job_title: string | null
  color: string | null
  sector_id: string | null
  team_id: string | null
  email: string
  full_name: string | null
}

export const PALETTE = ['#2f6fed', '#7c3aed', '#db2777', '#e11d48', '#ea580c', '#d97706', '#16a34a', '#0d9488', '#0891b2', '#475569']

type Tab = 'pessoas' | 'setores' | 'equipes'

export default function Team() {
  const { current } = useAuth()
  const [tab, setTab] = useState<Tab>('pessoas')
  const { teams, sectors, reload } = useTeams()

  return (
    <>
      <PageHeader title="Equipe" subtitle={current ? `Plano ${PLAN_LABEL[current.tenant.plan]} · pessoas, técnicos, setores e equipes` : undefined} />
      <div className="mb-4 grid grid-cols-3 rounded-lg bg-slate-200/70 p-1 sm:w-96">
        {([['pessoas', 'Pessoas'], ['setores', 'Setores'], ['equipes', 'Equipes']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`rounded-md py-2 text-sm font-medium ${tab === k ? 'bg-white shadow-sm' : 'text-slate-600'}`}>{l}</button>
        ))}
      </div>
      {tab === 'pessoas' && <People teams={teams} sectors={sectors} />}
      {tab === 'setores' && <Sectors sectors={sectors} onChange={reload} />}
      {tab === 'equipes' && <Teams teams={teams} sectors={sectors} onChange={reload} />}
    </>
  )
}

// ------------------------------------------------------------------ Pessoas
function People({ teams, sectors }: { teams: TeamOption[]; sectors: SectorOption[] }) {
  const { current, session } = useAuth()
  const [members, setMembers] = useState<Member[] | null>(null)
  const [inviting, setInviting] = useState<null | 'tech' | 'user'>(null)
  const [editing, setEditing] = useState<Member | null>(null)
  const [permsFor, setPermsFor] = useState<Member | null>(null)
  const [notice, setNotice] = useState('')
  const [filter, setFilter] = useState<'all' | 'tech'>('all')
  const tenantId = current?.tenant.id
  const me = session?.user.id

  const load = useCallback(async () => {
    if (!tenantId) return
    const { data: ms } = await supabase.from('memberships').select('user_id, role, permissions, is_technician, job_title, color, sector_id, team_id').eq('tenant_id', tenantId).order('created_at')
    const rows = (ms ?? []) as Omit<Member, 'email' | 'full_name'>[]
    const { data: ps } = rows.length ? await supabase.from('profiles').select('id, email, full_name').in('id', rows.map((m) => m.user_id)) : { data: [] }
    const byId = new Map(((ps ?? []) as { id: string; email: string; full_name: string | null }[]).map((p) => [p.id, p]))
    setMembers(rows.map((m) => ({ ...m, permissions: m.permissions ?? {}, email: byId.get(m.user_id)?.email ?? '—', full_name: byId.get(m.user_id)?.full_name ?? null })))
  }, [tenantId])
  useEffect(() => { load() }, [load])

  const teamName = (id: string | null) => teams.find((t) => t.id === id)?.name
  const sectorName = (id: string | null) => sectors.find((s) => s.id === id)?.name
  const visible = (members ?? []).filter((m) => filter === 'all' || m.is_technician)

  async function remove(m: Member) {
    if (!confirm(`Remover ${m.full_name || m.email} da empresa?`)) return
    try {
      await api(`/api/tenants/${tenantId}/members/${m.user_id}`, { method: 'DELETE' })
      load()
    } catch (err) {
      setNotice((err as Error).message)
    }
  }

  return (
    <>
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex gap-2">
          {([['all', 'Todos'], ['tech', 'Técnicos']] as const).map(([k, l]) => (
            <button key={k} onClick={() => setFilter(k)} className={`rounded-full px-3 py-1.5 text-sm font-medium ${filter === k ? 'bg-brand-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>{l}</button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <Button variant="secondary" onClick={() => setInviting('user')}><UserPlus size={16} /> Usuário</Button>
          <Button onClick={() => setInviting('tech')}><HardHat size={16} /> Novo técnico</Button>
        </div>
      </div>
      {notice && <div className="mb-3"><Alert kind="info">{notice}</Alert></div>}

      {!members ? <Spinner /> : visible.length === 0 ? (
        <Empty title="Nenhum técnico ainda" text="Cadastre técnicos com e-mail para atribuir ordens de serviço e montar a agenda por pessoa." />
      ) : (
        <Card className="divide-y divide-slate-100">
          {visible.map((m) => (
            <div key={m.user_id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white" style={{ background: m.color || '#94a3b8' }}>
                  {(m.full_name || m.email).slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <p className="truncate font-medium">{m.full_name || m.email} {m.user_id === me && <span className="text-xs text-slate-400">(você)</span>}</p>
                  <p className="truncate text-sm text-slate-500">{m.email}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <Badge tone={m.role === 'owner' ? 'blue' : 'slate'}>{ROLE_LABEL[m.role]}</Badge>
                    {m.is_technician && <Badge tone="amber">Técnico</Badge>}
                    {m.job_title && <Badge>{m.job_title}</Badge>}
                    {sectorName(m.sector_id) && <Badge>{sectorName(m.sector_id)}{m.role === 'member' && hasRules(sectors.find((x) => x.id === m.sector_id)?.permissions) ? ' · permissões do setor' : ''}</Badge>}
                    {teamName(m.team_id) && <Badge tone="green">{teamName(m.team_id)}</Badge>}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1 self-end sm:self-auto">
                <button onClick={() => setEditing(m)} className="rounded-lg p-2.5 text-slate-500 hover:bg-slate-100" aria-label="Editar" title="Editar"><Pencil size={18} /></button>
                {m.role === 'member' && (
                  <button onClick={() => setPermsFor(m)} className="rounded-lg p-2.5 text-slate-500 hover:bg-slate-100" aria-label="Permissões" title="Permissões por módulo"><SlidersHorizontal size={18} /></button>
                )}
                {m.role !== 'owner' && m.user_id !== me && (
                  <button onClick={() => remove(m)} className="rounded-lg p-2.5 text-slate-500 hover:bg-red-50 hover:text-red-600" aria-label="Remover" title="Remover"><Trash2 size={18} /></button>
                )}
              </div>
            </div>
          ))}
        </Card>
      )}

      {inviting && tenantId && (
        <InviteModal tenantId={tenantId} technician={inviting === 'tech'} teams={teams} sectors={sectors}
          onClose={(msg) => { setInviting(null); if (msg) { setNotice(msg); load() } }} />
      )}
      {editing && tenantId && (
        <MemberModal tenantId={tenantId} member={editing} isSelf={editing.user_id === me} teams={teams} sectors={sectors}
          onClose={(changed) => { setEditing(null); if (changed) load() }} />
      )}
      {permsFor && tenantId && <PermissionsModal tenantId={tenantId} member={permsFor} sector={sectors.find((x) => x.id === permsFor.sector_id)} onClose={(c) => { setPermsFor(null); if (c) load() }} />}
    </>
  )
}

function OrgFields({ v, set, teams, sectors }: {
  v: { job_title: string; sector_id: string; team_id: string; color: string; is_technician: boolean }
  set: (patch: Partial<{ job_title: string; sector_id: string; team_id: string; color: string; is_technician: boolean }>) => void
  teams: TeamOption[]
  sectors: SectorOption[]
}) {
  const teamsInSector = teams.filter((t) => !v.sector_id || !t.sector_id || t.sector_id === v.sector_id)
  return (
    <>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={v.is_technician} onChange={(e) => set({ is_technician: e.target.checked })} className="h-5 w-5" />
        É técnico de campo (aparece na agenda e pode receber ordens de serviço)
      </label>
      <Field label="Cargo / função"><Input value={v.job_title} onChange={(e) => set({ job_title: e.target.value })} placeholder="Técnico instalador, atendente, supervisor…" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Setor">
          <Select value={v.sector_id} onChange={(e) => set({ sector_id: e.target.value, team_id: '' })}>
            <option value="">Nenhum</option>
            {sectors.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        <Field label="Equipe">
          <Select value={v.team_id} onChange={(e) => set({ team_id: e.target.value })}>
            <option value="">Nenhuma</option>
            {teamsInSector.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
        </Field>
      </div>
      {!sectors.length && !teams.length && <p className="-mt-2 text-xs text-slate-500">Crie setores e equipes nas abas acima.</p>}
      <div>
        <p className="mb-1 text-sm font-medium text-slate-700">Cor na agenda</p>
        <ColorPicker value={v.color} onChange={(c) => set({ color: c })} />
      </div>
    </>
  )
}

function InviteModal({ tenantId, technician, teams, sectors, onClose }: {
  tenantId: string; technician: boolean; teams: TeamOption[]; sectors: SectorOption[]; onClose: (msg?: string) => void
}) {
  const [form, setForm] = useState({ email: '', full_name: '', role: 'member' as 'admin' | 'member' })
  const [org, setOrg] = useState({ job_title: technician ? 'Técnico' : '', sector_id: '', team_id: '', color: PALETTE[Math.floor(Math.random() * PALETTE.length)], is_technician: technician })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!form.full_name.trim()) return setError('Informe o nome.')
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())) return setError('Todo usuário precisa de um e-mail válido.')
    setBusy(true)
    setError('')
    try {
      const r = await api<{ user_id: string; invited: boolean; note?: string }>(`/api/tenants/${tenantId}/members`, {
        method: 'POST',
        body: JSON.stringify({ ...form, email: form.email.trim(), full_name: form.full_name.trim() }),
      })
      await supabase.rpc('update_member_profile', {
        p_tenant: tenantId, p_user: r.user_id, p_sector: org.sector_id || null, p_team: org.team_id || null,
        p_job_title: org.job_title, p_is_technician: org.is_technician, p_color: org.color,
      })
      onClose(r.note ?? (r.invited ? `Convite enviado para ${form.email}.` : `${form.email} já tinha conta e foi adicionado à empresa.`))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open title={technician ? 'Novo técnico' : 'Novo usuário'} onClose={() => onClose()}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <Field label="Nome *"><Input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></Field>
        <Field label="E-mail *"><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
        <Field label="Papel">
          <Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as 'admin' | 'member' })}>
            <option value="member">{ROLE_LABEL.member}</option>
            <option value="admin">{ROLE_LABEL.admin} (acesso total e gerencia a equipe)</option>
          </Select>
        </Field>
        <OrgFields v={org} set={(p) => setOrg({ ...org, ...p })} teams={teams} sectors={sectors} />
        <Button type="submit" loading={busy}>{technician ? 'Cadastrar técnico' : 'Enviar convite'}</Button>
      </form>
    </Modal>
  )
}

function MemberModal({ tenantId, member, isSelf, teams, sectors, onClose }: {
  tenantId: string; member: Member; isSelf: boolean; teams: TeamOption[]; sectors: SectorOption[]; onClose: (changed?: boolean) => void
}) {
  const [role, setRole] = useState(member.role)
  const [org, setOrg] = useState({
    job_title: member.job_title ?? '', sector_id: member.sector_id ?? '', team_id: member.team_id ?? '',
    color: member.color ?? PALETTE[0], is_technician: member.is_technician,
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    setError('')
    try {
      if (role !== member.role && member.role !== 'owner' && !isSelf) {
        await api(`/api/tenants/${tenantId}/members/${member.user_id}`, { method: 'PATCH', body: JSON.stringify({ role }) })
      }
      const { error } = await supabase.rpc('update_member_profile', {
        p_tenant: tenantId, p_user: member.user_id, p_sector: org.sector_id || null, p_team: org.team_id || null,
        p_job_title: org.job_title, p_is_technician: org.is_technician, p_color: org.color,
      })
      if (error) throw new Error(error.message)
      onClose(true)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open title={member.full_name || member.email} onClose={() => onClose()}>
      <div className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <p className="-mt-2 text-sm text-slate-500">{member.email}</p>
        <Field label="Papel">
          <Select value={role} onChange={(e) => setRole(e.target.value as Role)} disabled={member.role === 'owner' || isSelf}>
            {member.role === 'owner' && <option value="owner">{ROLE_LABEL.owner}</option>}
            <option value="member">{ROLE_LABEL.member}</option>
            <option value="admin">{ROLE_LABEL.admin}</option>
          </Select>
        </Field>
        <OrgFields v={org} set={(p) => setOrg({ ...org, ...p })} teams={teams} sectors={sectors} />
        <Button onClick={save} loading={busy}>Salvar</Button>
      </div>
    </Modal>
  )
}

// ------------------------------------------------------------------ Setores e equipes
function Sectors({ sectors, onChange }: { sectors: SectorOption[]; onChange: () => void }) {
  const { current } = useAuth()
  const [editing, setEditing] = useState<SectorOption | null | 'new'>(null)
  const [name, setName] = useState('')
  const [color, setColor] = useState(PALETTE[0])
  const [rules, setRules] = useState(false)
  const [perms, setPerms] = useState<PermMap>(fill())
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  function open(s: SectorOption | 'new') {
    setEditing(s)
    setName(s === 'new' ? '' : s.name)
    setColor(s === 'new' ? PALETTE[sectors.length % PALETTE.length] : s.color)
    setRules(s !== 'new' && hasRules(s.permissions))
    setPerms(fill(s === 'new' ? null : s.permissions))
    setError('')
  }
  async function save() {
    if (!current || !editing) return
    if (!name.trim()) return setError('Dê um nome ao setor.')
    setBusy(true)
    const id = editing === 'new' ? crypto.randomUUID() : editing.id
    const res = editing === 'new'
      ? await supabase.from('sectors').insert({ id, tenant_id: current.tenant.id, name: name.trim(), color })
      : await supabase.from('sectors').update({ name: name.trim(), color }).eq('id', editing.id)
    if (res.error) { setBusy(false); return setError(res.error.message.includes('unique') || res.error.message.includes('duplicate') ? 'Já existe um setor com esse nome.' : 'Não foi possível salvar.') }
    const p = await supabase.rpc('set_sector_permissions', { p_tenant: current.tenant.id, p_sector: id, p_permissions: rules ? perms : null })
    setBusy(false)
    if (p.error) return setError(p.error.message || 'Não foi possível salvar as permissões.')
    setEditing(null)
    onChange()
  }
  async function remove() {
    if (!editing || editing === 'new' || !confirm(`Excluir o setor "${editing.name}"? As pessoas e equipes ficam sem setor.`)) return
    await supabase.from('sectors').delete().eq('id', editing.id)
    setEditing(null)
    onChange()
  }

  return (
    <>
      <div className="mb-3 flex justify-end"><Button onClick={() => open('new')}><Plus size={16} /> Novo setor</Button></div>
      {sectors.length === 0 ? (
        <Empty title="Nenhum setor" text="Organize a empresa em setores, como Técnico, Comercial, Financeiro e Atendimento." />
      ) : (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {sectors.map((s) => (
            <Card key={s.id} className="p-0">
              <button onClick={() => open(s)} className="flex w-full items-center gap-3 p-4 text-left">
                <span className="h-4 w-4 shrink-0 rounded-full" style={{ background: s.color }} />
                <span className="flex-1">
                  <span className="block font-medium">{s.name}</span>
                  <span className="block text-xs text-slate-500">{hasRules(s.permissions) ? 'Com permissões próprias' : 'Sem regras: cada pessoa usa as suas'}</span>
                </span>
                <Pencil size={14} className="text-slate-400" />
              </button>
            </Card>
          ))}
        </div>
      )}
      {editing && (
        <Modal open title={editing === 'new' ? 'Novo setor' : 'Editar setor'} onClose={() => setEditing(null)}>
          <div className="flex flex-col gap-4">
            {error && <Alert>{error}</Alert>}
            <Field label="Nome do setor *"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Técnico, Comercial, Instalação" autoFocus /></Field>
            <div><p className="mb-1 text-sm font-medium text-slate-700">Cor</p><ColorPicker value={color} onChange={setColor} /></div>
            <div className="rounded-xl border border-slate-200 p-3">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={rules} onChange={(e) => setRules(e.target.checked)} className="mt-0.5 h-5 w-5" />
                <span><b>Definir permissões para o setor</b><span className="block text-xs text-slate-500">Todos os usuários deste setor passam a seguir estas regras (páginas, itens e configurações). Donos e administradores sempre têm acesso total.</span></span>
              </label>
              {rules && <div className="mt-4"><PermissionGrid value={perms} onChange={setPerms} /></div>}
            </div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
              {editing !== 'new' ? <Button variant="ghost" onClick={remove} className="text-red-600"><Trash2 size={16} /> Excluir</Button> : <span />}
              <Button onClick={save} loading={busy}>Salvar</Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}

function Teams({ teams, sectors, onChange }: { teams: TeamOption[]; sectors: SectorOption[]; onChange: () => void }) {
  const { current } = useAuth()
  const [editing, setEditing] = useState<TeamOption | null | 'new'>(null)
  const [form, setForm] = useState({ name: '', sector_id: '', color: PALETTE[1] })
  const [error, setError] = useState('')

  function open(t: TeamOption | 'new') {
    setEditing(t)
    setForm(t === 'new' ? { name: '', sector_id: sectors[0]?.id ?? '', color: PALETTE[(teams.length + 1) % PALETTE.length] } : { name: t.name, sector_id: t.sector_id ?? '', color: t.color })
    setError('')
  }
  async function save() {
    if (!current || !editing) return
    if (!form.name.trim()) return setError('Dê um nome à equipe.')
    const p = { name: form.name.trim(), sector_id: form.sector_id || null, color: form.color }
    const res = editing === 'new'
      ? await supabase.from('teams').insert({ ...p, tenant_id: current.tenant.id })
      : await supabase.from('teams').update(p).eq('id', editing.id)
    if (res.error) return setError(res.error.message.includes('unique') || res.error.message.includes('duplicate') ? 'Já existe uma equipe com esse nome.' : 'Não foi possível salvar.')
    setEditing(null)
    onChange()
  }
  async function remove() {
    if (!editing || editing === 'new' || !confirm(`Excluir a equipe "${editing.name}"?`)) return
    await supabase.from('teams').delete().eq('id', editing.id)
    setEditing(null)
    onChange()
  }

  return (
    <>
      <div className="mb-3 flex justify-end"><Button onClick={() => open('new')}><Plus size={16} /> Nova equipe</Button></div>
      {teams.length === 0 ? (
        <Empty title="Nenhuma equipe" text="Monte equipes internas (ex.: Equipe Fibra Norte, Equipe Manutenção) e filtre a agenda por elas." />
      ) : (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {teams.map((t) => (
            <Card key={t.id} className="p-0">
              <button onClick={() => open(t)} className="flex w-full items-center gap-3 p-4 text-left">
                <span className="h-4 w-4 shrink-0 rounded" style={{ background: t.color }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{t.name}</span>
                  <span className="block truncate text-xs text-slate-500">{sectors.find((s) => s.id === t.sector_id)?.name ?? 'Sem setor'}</span>
                </span>
                <Pencil size={14} className="text-slate-400" />
              </button>
            </Card>
          ))}
        </div>
      )}
      {editing && (
        <Modal open title={editing === 'new' ? 'Nova equipe' : 'Editar equipe'} onClose={() => setEditing(null)}>
          <div className="flex flex-col gap-4">
            {error && <Alert>{error}</Alert>}
            <Field label="Nome da equipe *"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ex.: Equipe Fibra Norte" autoFocus /></Field>
            <Field label="Setor">
              <Select value={form.sector_id} onChange={(e) => setForm({ ...form, sector_id: e.target.value })}>
                <option value="">Sem setor</option>
                {sectors.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            <div><p className="mb-1 text-sm font-medium text-slate-700">Cor na agenda</p><ColorPicker value={form.color} onChange={(c) => setForm({ ...form, color: c })} /></div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
              {editing !== 'new' ? <Button variant="ghost" onClick={remove} className="text-red-600"><Trash2 size={16} /> Excluir</Button> : <span />}
              <Button onClick={save}>Salvar</Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}

function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {PALETTE.map((c) => (
        <button key={c} type="button" onClick={() => onChange(c)} aria-label={`Cor ${c}`}
          className={`h-8 w-8 rounded-full ring-offset-2 ${value === c ? 'ring-2 ring-slate-900' : ''}`} style={{ background: c }} />
      ))}
    </div>
  )
}

// ------------------------------------------------------------------ Permissões
const MODULES: Module[] = ['clients', 'quotes', 'orders', 'contracts', 'agenda', 'finance', 'stock', 'sales', 'chat']
const LEVEL_LABEL: Record<Level, string> = { none: 'Sem acesso', view: 'Só ver', edit: 'Ver e editar' }
type PermMap = Record<string, Level>
const DEFAULTS: PermMap = { stock: 'edit', clients: 'edit', quotes: 'edit', orders: 'edit', contracts: 'edit', agenda: 'edit', finance: 'none', kpis: 'none', reports: 'none', company: 'none', order_types: 'none', contract_templates: 'none' }
const fill = (p?: Record<string, string> | null): PermMap => ({ ...DEFAULTS, ...((p ?? {}) as PermMap) })
const hasRules = (p?: Record<string, string> | null) => !!p && Object.keys(p).length > 0

/** Grade de permissões: módulos, itens e configurações. */
export function PermissionGrid({ value, onChange, disabled }: { value: PermMap; onChange: (v: PermMap) => void; disabled?: boolean }) {
  const groups: { title: string; rows: { key: string; label: string; hint?: string; levels: readonly Level[] }[] }[] = [
    { title: 'Páginas (módulos)', rows: MODULES.map((m) => ({ key: m, label: MODULE_LABEL[m], levels: ['none', 'view', 'edit'] as const })) },
    { title: 'Itens', rows: ITEM_PERMS.map((i) => ({ key: i.key, label: i.label, hint: i.hint, levels: i.levels })) },
    { title: 'Configurações', rows: SETTING_PERMS.map((i) => ({ key: i.key, label: i.label, hint: i.hint, levels: i.levels })) },
  ]
  return (
    <div className="flex flex-col gap-4" data-testid="perm-grid">
      {groups.map((g) => (
        <div key={g.title}>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{g.title}</p>
          <div className="flex flex-col gap-2">
            {g.rows.map((r) => (
              <div key={r.key} className="flex items-center justify-between gap-3">
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{r.label}</span>
                  {r.hint && <span className="block text-xs text-slate-500">{r.hint}</span>}
                </span>
                <div className="flex shrink-0 rounded-lg bg-slate-100 p-0.5 text-xs">
                  {r.levels.map((l) => (
                    <button key={l} type="button" disabled={disabled} aria-label={`${r.label}: ${LEVEL_LABEL[l]}`} onClick={() => onChange({ ...value, [r.key]: l })}
                      className={`rounded-md px-2 py-1.5 font-medium disabled:cursor-not-allowed ${value[r.key] === l ? (l === 'none' ? 'bg-white text-red-700 shadow-sm' : 'bg-white text-brand-700 shadow-sm') : 'text-slate-500'}`}>
                      {r.key === 'kpis' || r.key === 'reports' ? (l === 'none' ? 'Oculto' : 'Pode ver') : r.levels.length === 2 && l === 'edit' ? 'Pode editar' : LEVEL_LABEL[l]}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function PermissionsModal({ tenantId, member, sector, onClose }: { tenantId: string; member: Member; sector?: SectorOption; onClose: (changed?: boolean) => void }) {
  const bySector = hasRules(sector?.permissions)
  const [perms, setPerms] = useState<PermMap>(() => fill(bySector ? sector!.permissions : member.permissions))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    setError('')
    const { error } = await supabase.rpc('set_member_permissions', { p_tenant: tenantId, p_user: member.user_id, p_permissions: perms })
    setBusy(false)
    if (error) return setError(error.message || 'Não foi possível salvar.')
    onClose(true)
  }

  return (
    <Modal open title={`Permissões de ${member.full_name || member.email}`} onClose={() => onClose()}>
      <div className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        {bySector ? (
          <Alert kind="info">Esta pessoa segue as permissões do setor <b>{sector!.name}</b>. Para mudar, edite o setor em Equipe → Setores, ou tire a pessoa do setor para usar regras individuais.</Alert>
        ) : (
          <p className="text-sm text-slate-500">Defina o que esta pessoa pode ver e editar. A regra vale também no banco de dados, não só na tela.</p>
        )}
        <PermissionGrid value={perms} onChange={setPerms} disabled={bySector} />
        {!bySector && <Button onClick={save} loading={busy}>Salvar permissões</Button>}
      </div>
    </Modal>
  )
}
