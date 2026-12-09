import { Link, Navigate, useLocation } from 'react-router-dom'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  ArrowLeft, Boxes, Building2, CalendarClock, Check, Clock, Download, Globe, Layers, Lightbulb, Megaphone, RotateCcw, Search, Shield, Sparkles, Users, Wallet,
  TrendingUp, UserPlus, AlertTriangle, Phone, Mail, Activity,
} from 'lucide-react'
import { TenantModulesModal } from '../components/AdminModules'
import { api } from '../lib/api'
import { supabase, type Module, type Plan, type TenantStatus } from '../lib/supabase'
import { MODULE_LABEL, PLAN_LABEL, STATUS_LABEL, brl, daysUntil, fmtDate } from '../lib/format'
import { SEGMENT_LIST, segmentModules, segmentOf, ALL_MODULES } from '../lib/segments'
import { saveFile } from '../lib/download'
import { freeDeadlines } from './Plans'
import { PlatformBilling } from '../components/PlatformBilling'
import { EnvironmentSettings } from '../components/EnvironmentSettings'
import { AdminSuggestions } from '../components/AdminSuggestions'
import { useFeedbackCounts } from '../components/Feedback'
import { IllustratedTile, TILE_COLORS } from '../components/IllustratedTile'
import { useAuth } from '../auth/AuthProvider'
import { Alert, Badge, Button, Card, Field, Input, Modal, PageHeader, Select, Spinner, Textarea } from '../components/ui'

interface Stats { tenants: number; tenants_active: number; tenants_trial: number; tenants_free: number; users: number; requests_pending: number }
interface Overview { by_plan: Record<string, number>; by_status: Record<string, number>; by_segment: Record<string, number>; new_30d: number; expiring_7d: number; mrr: number }
interface TenantRow {
  id: string; name: string; document: string | null; plan: Plan; status: TenantStatus; trial_ends_at: string | null; plan_paid_until?: string | null
  billing_cycle?: 'monthly' | 'yearly'; protected: boolean; created_at: string; members_count: number; segment?: string | null; phone?: string | null; extra_segments?: string[] | null
  owner_name?: string | null; owner_email?: string | null; owner_last_access?: string | null; last_access?: string | null; emails?: string[]
}
interface RequestRow { id: string; tenant_id: string; plan: Plan; created_at: string; status: string; cycle?: string; amount?: number | null; charge_id?: string | null }

const statusTone = { trial: 'amber', active: 'green', suspended: 'red', cancelled: 'slate' } as const
/** "há 5 min", "há 3 h", "há 12 dias" */
function ago(iso?: string | null) {
  if (!iso) return 'nunca acessou'
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (m < 2) return 'agora há pouco'
  if (m < 60) return `há ${m} min`
  const h = Math.round(m / 60)
  if (h < 24) return `há ${h} h`
  const d = Math.round(h / 24)
  return d < 60 ? `há ${d} dia${d === 1 ? '' : 's'}` : `em ${fmtDate(iso)}`
}
const daysSince = (iso?: string | null) => (iso ? (Date.now() - new Date(iso).getTime()) / 86_400_000 : Infinity)
const PLAN_COLOR: Record<string, string> = { gratis: 'bg-slate-100 text-slate-700', inicial: 'bg-sky-100 text-sky-800', profissional: 'bg-violet-100 text-violet-800', negocios: 'bg-amber-100 text-amber-800', empresarial: 'bg-emerald-100 text-emerald-800' }
const PLANS = Object.keys(PLAN_LABEL) as Plan[]

function Back({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <>
      <Link to="/admin" className="mb-1 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft size={15} /> Admin da plataforma</Link>
      <PageHeader title={title} subtitle={subtitle} action={action} />
    </>
  )
}

function useStats() {
  const [stats, setStats] = useState<Stats | null>(null)
  const [ov, setOv] = useState<Overview | null>(null)
  useEffect(() => {
    api<Stats>('/api/admin/stats').then(setStats).catch(() => setStats(null))
    supabase.rpc('admin_overview').then(({ data }) => setOv((data as Overview) ?? null))
  }, [])
  return { stats, ov }
}

/* ============================== central ============================== */
export default function AdminHub() {
  const loc = useLocation()
  const fr = useFeedbackCounts()
  const { stats, ov } = useStats()
  if (new URLSearchParams(loc.search).get('aba') === 'sugestoes') return <Navigate to="/admin/sugestoes" replace />
  const tiles: { to: string; label: string; desc: string; icon: typeof Users; badge?: number }[] = [
    { to: '/admin/empresas', label: 'Empresas', desc: 'Planos, vencimentos, situação, módulos e ramos de cada empresa', icon: Building2 },
    { to: '/admin/pedidos', label: 'Pedidos de plano', desc: 'Empresas que pediram para contratar ou trocar de plano', icon: Sparkles, badge: stats?.requests_pending },
    { to: '/admin/sugestoes', label: 'Sugestões', desc: 'Ideias de melhoria enviadas pelos usuários', icon: Lightbulb, badge: fr.admin_unread },
    { to: '/admin/modulos-planos', label: 'Módulos por plano', desc: 'O que cada plano libera: estoque, caixa, financeiro…', icon: Boxes },
    { to: '/admin/modulos-ramos', label: 'Módulos por ramo', desc: 'Quais páginas cada ramo de atividade mostra', icon: Layers },
    { to: '/admin/planos', label: 'Planos e cobrança', desc: 'Preços, limites de usuários, carência e recebimento', icon: Wallet },
    { to: '/admin/comunicado', label: 'Comunicado geral', desc: 'Aviso no topo do sistema para todas as empresas', icon: Megaphone },
    { to: '/admin/ambiente', label: 'Ambiente e marca', desc: 'Nome, logo, endereços e contato de suporte', icon: Globe },
  ]
  return (
    <>
      <PageHeader title="Admin da plataforma" subtitle="Empresas, planos, módulos, ramos e comunicação" />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7" data-testid="admin-kpis">
        <Kpi icon={Building2} tone="from-sky-500 to-sky-700" label="Empresas" value={stats ? String(stats.tenants) : '…'} />
        <Kpi icon={Check} tone="from-emerald-500 to-emerald-700" label="Ativas" value={stats ? String(stats.tenants_active) : '…'} />
        <Kpi icon={Clock} tone="from-amber-500 to-amber-700" label="Em teste" value={stats ? String(stats.tenants_trial) : '…'} />
        <Kpi icon={Users} tone="from-violet-500 to-violet-700" label="Usuários" value={stats ? String(stats.users) : '…'} />
        <Kpi icon={TrendingUp} tone="from-emerald-600 to-teal-700" label="Receita mensal" value={ov ? brl(Number(ov.mrr)) : '…'} testid="admin-mrr" />
        <Kpi icon={UserPlus} tone="from-fuchsia-500 to-fuchsia-700" label="Novas em 30 dias" value={ov ? String(ov.new_30d) : '…'} />
        <Kpi icon={AlertTriangle} tone="from-red-500 to-red-700" label="Vencem em 7 dias" value={ov ? String(ov.expiring_7d) : '…'} />
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4" data-testid="admin-hub">
        {tiles.map((t, i) => (
          <div key={t.to} className="relative">
            <IllustratedTile to={t.to} label={t.label} desc={t.desc} icon={t.icon} color={TILE_COLORS[i % TILE_COLORS.length]} testid="admin-tile" />
            {!!t.badge && <span className="absolute left-3 top-3 z-10 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white shadow" data-testid="admin-tile-badge">{t.badge}</span>}
          </div>
        ))}
      </div>
      {ov && (
        <div className="mt-5 grid gap-3 lg:grid-cols-2">
          <Card className="p-4">
            <p className="mb-3 text-sm font-semibold">Empresas por plano</p>
            <Bars data={PLANS.map((p) => [PLAN_LABEL[p], ov.by_plan[p] ?? 0])} />
          </Card>
          <Card className="p-4">
            <p className="mb-3 text-sm font-semibold">Empresas por ramo</p>
            <Bars data={Object.entries(ov.by_segment).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => [segmentOf(k).label, v])} />
          </Card>
        </div>
      )}
    </>
  )
}

function Kpi({ icon: Icon, tone, label, value, testid }: { icon: typeof Users; tone: string; label: string; value: string; testid?: string }) {
  return (
    <Card className="p-3">
      <span className={`mb-2 flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br text-white shadow ${tone}`}><Icon size={16} /></span>
      <p className="truncate text-lg font-bold text-slate-900" data-testid={testid}>{value}</p>
      <p className="truncate text-xs text-slate-500">{label}</p>
    </Card>
  )
}
function Bars({ data }: { data: [string, number][] }) {
  const max = Math.max(1, ...data.map((d) => d[1]))
  return (
    <div className="flex flex-col gap-2">
      {data.map(([l, v]) => (
        <div key={l} className="flex items-center gap-2 text-sm">
          <span className="w-32 shrink-0 truncate text-slate-600">{l}</span>
          <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100"><span className="block h-full rounded-full bg-brand-500" style={{ width: `${(v / max) * 100}%` }} /></span>
          <span className="w-8 text-right font-semibold">{v}</span>
        </div>
      ))}
    </div>
  )
}

/* ============================== empresas ============================== */
type Filter = 'all' | 'active' | 'trial' | 'free' | 'blocked' | 'soon' | 'none' | 'protected' | 'idle'
export function AdminCompanies() {
  const [rows, setRows] = useState<TenantRow[] | null>(null)
  const [q, setQ] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [plan, setPlan] = useState('')
  const [seg, setSeg] = useState('')
  const [sort, setSort] = useState<'recent' | 'name' | 'due' | 'users' | 'access'>('recent')
  const [modsOf, setModsOf] = useState<TenantRow | null>(null)
  const [editDue, setEditDue] = useState<TenantRow | null>(null)

  // empresas + contatos (dono, e-mails da equipe e último acesso); a busca é feita aqui (nome, e-mail, documento, telefone)
  const load = useCallback(async () => {
    try {
      const [list, c] = await Promise.all([api<TenantRow[]>('/api/admin/tenants'), supabase.rpc('admin_tenant_contacts')])
      const by = new Map(((c.data ?? []) as { tenant_id: string; owner_name: string | null; owner_email: string | null; owner_last_access: string | null; last_access: string | null; emails: string[] | null }[]).map((x) => [x.tenant_id, x]))
      setRows(list.map((t) => { const x = by.get(t.id); return x ? { ...t, owner_name: x.owner_name, owner_email: x.owner_email, owner_last_access: x.owner_last_access, last_access: x.last_access, emails: x.emails ?? [] } : t }))
    } catch (err) { setError((err as Error).message) }
  }, [])
  useEffect(() => { load() }, [load])

  async function patch(id: string, values: { plan?: Plan; status?: TenantStatus; protected?: boolean; extend_days?: number; billing_cycle?: 'monthly' | 'yearly'; paid_until?: string; renew?: 'month' | 'year'; no_expiry?: boolean }) {
    setError('')
    try {
      const updated = await api<TenantRow>(`/api/admin/tenants/${id}`, { method: 'PATCH', body: JSON.stringify(values) })
      setRows((r) => r?.map((x) => (x.id === id ? { ...x, ...updated, members_count: x.members_count } : x)) ?? null)
      return true
    } catch (err) { setError((err as Error).message); return false }
  }

  const paid = (t: TenantRow) => t.plan !== 'gratis'
  const isSoon = (t: TenantRow) => paid(t) && !!t.plan_paid_until && daysLeft(t.plan_paid_until) <= 7
  const tests: Record<Filter, (t: TenantRow) => boolean> = {
    all: () => true, active: (t) => t.status === 'active' && paid(t), trial: (t) => t.status === 'trial', free: (t) => t.plan === 'gratis',
    blocked: (t) => t.status === 'suspended' || t.status === 'cancelled', soon: isSoon, none: (t) => paid(t) && !t.plan_paid_until, protected: (t) => t.protected,
    idle: (t) => daysSince(t.last_access) > 30,
  }
  const term = q.trim().toLowerCase()
  const digits = term.replace(/\D/g, '')
  const hit = (t: TenantRow) => !term || t.name.toLowerCase().includes(term) || (t.owner_name ?? '').toLowerCase().includes(term) || (t.emails ?? []).some((e) => e.toLowerCase().includes(term))
    || (!!digits && digits.length >= 3 && ((t.document ?? '').replace(/\D/g, '').includes(digits) || (t.phone ?? '').replace(/\D/g, '').includes(digits)))
  const list = useMemo(() => {
    const l = (rows ?? []).filter((t) => hit(t) && tests[filter](t) && (!plan || t.plan === plan) && (!seg || (t.segment || 'geral') === seg))
    const by = { recent: (a: TenantRow, b: TenantRow) => b.created_at.localeCompare(a.created_at), name: (a: TenantRow, b: TenantRow) => a.name.localeCompare(b.name, 'pt-BR'),
      due: (a: TenantRow, b: TenantRow) => (a.plan_paid_until ?? '9999').localeCompare(b.plan_paid_until ?? '9999'), users: (a: TenantRow, b: TenantRow) => b.members_count - a.members_count,
      access: (a: TenantRow, b: TenantRow) => (b.last_access ?? '').localeCompare(a.last_access ?? '') }
    return l.sort(by[sort])
  }, [rows, filter, plan, seg, sort, q]) // eslint-disable-line react-hooks/exhaustive-deps
  const count = (f: Filter) => (rows ?? []).filter(tests[f]).length

  async function exportCsv() {
    const clean = (s?: string | null) => (s ?? '').replace(/[\r\n;]+/g, ' ')
    const lines = list.map((t) => [clean(t.name), clean(t.document), PLAN_LABEL[t.plan], STATUS_LABEL[t.status], segmentOf(t.segment).label, t.members_count, fmtDate(t.created_at), t.plan_paid_until ? fmtDate(t.plan_paid_until) : '', t.protected ? 'sim' : 'não', clean(t.phone),
      clean(t.owner_name), clean(t.owner_email), clean((t.emails ?? []).join(', ')), t.last_access ? new Date(t.last_access).toLocaleString('pt-BR') : 'nunca'].join(';'))
    const csv = '﻿' + ['Empresa;CPF/CNPJ;Plano;Situação;Ramo;Usuários;Desde;Vencimento;Protegida;Telefone;Dono;E-mail do dono;E-mails da equipe;Último acesso', ...lines].join('\n')
    await saveFile(`empresas-${new Date().toISOString().slice(0, 10)}.csv`, new Blob([csv], { type: 'text/csv;charset=utf-8' })).catch((e) => setError((e as Error).message))
  }

  const CHIPS: [Filter, string, string][] = [
    ['all', 'Todas', 'bg-slate-700'], ['active', 'Ativas (pagas)', 'bg-emerald-600'], ['trial', 'Em teste', 'bg-amber-500'], ['free', 'Grátis', 'bg-slate-500'],
    ['blocked', 'Bloqueadas', 'bg-red-600'], ['soon', 'Vencem em 7 dias ou vencidas', 'bg-orange-600'], ['none', 'Pagas sem vencimento', 'bg-sky-600'], ['protected', 'Protegidas', 'bg-indigo-600'],
    ['idle', 'Sem acesso há 30 dias', 'bg-rose-600'],
  ]
  return (
    <>
      <Back title="Empresas" subtitle="Planos, vencimentos, situação, módulos e ramos" action={<Button variant="secondary" onClick={exportCsv} disabled={!list.length} data-testid="companies-csv"><Download size={16} /> Planilha</Button>} />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {notice && <div className="mb-4"><Alert kind="success">{notice}</Alert></div>}
      <div className="mb-3 flex flex-wrap gap-2" data-testid="expiry-chips">
        {CHIPS.map(([k, l, c]) => (
          <button key={k} onClick={() => setFilter(k)} data-testid={k === 'all' || k === 'soon' || k === 'none' ? `expiry-${k}` : `filter-${k}`}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition ${filter === k ? `${c} text-white shadow` : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'}`}>
            {l} <span className={`rounded-full px-1.5 text-xs ${filter === k ? 'bg-white/25' : 'bg-slate-100'}`}>{rows ? count(k) : '…'}</span>
          </button>
        ))}
      </div>
      <Card className="mb-4 p-3">
        <div className="flex flex-wrap gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input placeholder="Buscar por empresa, dono, e-mail, CNPJ ou telefone" value={q} onChange={(e) => setQ(e.target.value)} className="pl-10" data-testid="companies-search" />
          </div>
          <Select value={plan} onChange={(e) => setPlan(e.target.value)} className="sm:w-44" aria-label="Plano" data-testid="companies-plan"><option value="">Todos os planos</option>{PLANS.map((p) => <option key={p} value={p}>{PLAN_LABEL[p]}</option>)}</Select>
          <Select value={seg} onChange={(e) => setSeg(e.target.value)} className="sm:w-52" aria-label="Ramo" data-testid="companies-segment"><option value="">Todos os ramos</option>{SEGMENT_LIST.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Select>
          <Select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="sm:w-48" aria-label="Ordem"><option value="recent">Mais recentes</option><option value="name">Nome (A–Z)</option><option value="due">Vencimento mais próximo</option><option value="users">Mais usuários</option><option value="access">Último acesso</option></Select>
        </div>
      </Card>

      {!rows ? <Spinner /> : list.length === 0 ? <p className="py-10 text-center text-sm text-slate-500">Nenhuma empresa com esses filtros.</p> : (
        <div className="grid gap-3 xl:grid-cols-2" data-testid="companies-grid">
          {list.map((t) => <CompanyCard key={t.id} t={t} patch={patch} setNotice={setNotice} onDue={() => setEditDue(t)} onModules={() => setModsOf(t)} />)}
        </div>
      )}
      {editDue && <DueDateModal t={editDue} onSave={async (v) => { if (await patch(editDue.id, v)) { setNotice(`Vencimento de ${editDue.name} atualizado.`); setEditDue(null) } }} onClose={() => setEditDue(null)} />}
      {modsOf && <TenantModulesModal tenantId={modsOf.id} tenantName={modsOf.name} onClose={(c) => { setModsOf(null); if (c) { setNotice(`Módulos de ${modsOf.name} salvos. A empresa vê as mudanças no próximo acesso.`); load() } }} />}
    </>
  )
}

function CompanyCard({ t, patch, setNotice, onDue, onModules }: {
  t: TenantRow; patch: (id: string, v: Record<string, unknown>) => Promise<boolean>; setNotice: (s: string) => void; onDue: () => void; onModules: () => void
}) {
  // grátis ou no teste grátis do Profissional (ainda sem pagamento)
  const free = t.plan === 'gratis' || (t.status === 'trial' && !t.plan_paid_until)
  const d = freeDeadlines(t.trial_ends_at)
  const initials = t.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')
  const hue = [...t.name].reduce((h, c) => h + c.charCodeAt(0), 0) % 360
  return (
    <Card className="flex flex-col overflow-hidden" data-testid="company-card">
      <div className="flex gap-3 p-4">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-base font-bold text-white shadow" style={{ background: `linear-gradient(135deg, hsl(${hue} 70% 55%), hsl(${(hue + 40) % 360} 70% 40%))` }}>{initials || '?'}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="truncate font-semibold text-slate-900">{t.name}</p>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${PLAN_COLOR[t.plan]}`}>{PLAN_LABEL[t.plan]}</span>
            <Badge tone={statusTone[t.status]}>{STATUS_LABEL[t.status]}</Badge>
            {t.protected && <Badge tone="blue"><Shield size={11} className="mr-1 inline" />Protegida</Badge>}
          </div>
          <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-slate-500">
            <span><Layers size={11} className="mr-0.5 inline" />{segmentOf(t.segment).label}{t.extra_segments?.length ? ` +${t.extra_segments.length}` : ''}</span>
            <span><Users size={11} className="mr-0.5 inline" />{t.members_count} usuário(s)</span>
            <span>desde {fmtDate(t.created_at)}</span>
            {t.phone && <span><Phone size={11} className="mr-0.5 inline" />{t.phone}</span>}
          </p>
          <div className="mt-1.5 flex flex-col gap-0.5 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs ring-1 ring-slate-100" data-testid="company-contact">
            {t.owner_email ? (
              <span className="flex min-w-0 items-center gap-1.5 text-slate-700"><Mail size={12} className="shrink-0 text-slate-400" />
                <span className="truncate">{t.owner_name ? <b className="font-semibold">{t.owner_name} · </b> : null}<a href={`mailto:${t.owner_email}`} className="text-brand-700 hover:underline" data-testid="company-email">{t.owner_email}</a></span>
                {(t.emails?.length ?? 0) > 1 && <span className="shrink-0 rounded bg-white px-1 text-[10px] text-slate-500 ring-1 ring-slate-200" title={(t.emails ?? []).join('\n')}>+{(t.emails!.length - 1)} na equipe</span>}
              </span>
            ) : <span className="text-slate-400">Sem dono cadastrado</span>}
            <span className={`flex items-center gap-1.5 ${daysSince(t.last_access) <= 1 ? 'text-emerald-700' : daysSince(t.last_access) <= 30 ? 'text-amber-700' : 'text-red-600'}`} title={t.last_access ? new Date(t.last_access).toLocaleString('pt-BR') : undefined} data-testid="company-last-access">
              <Activity size={12} className="shrink-0" /> Último acesso: <b>{ago(t.last_access)}</b>{t.owner_last_access && t.owner_last_access !== t.last_access ? <span className="text-slate-500"> · dono {ago(t.owner_last_access)}</span> : null}
            </span>
          </div>
          {!free && <PaidExpiry t={t} />}
          {free && !t.protected && (
            <p className="mt-1 flex items-center gap-1 text-xs text-amber-700"><Clock size={12} />
              {t.status === 'suspended' ? `Bloqueada · exclusão em ${fmtDate(d.del)} (${daysUntil(d.del)} dia(s))` : `Bloqueio em ${fmtDate(d.block)} · exclusão em ${fmtDate(d.del)}`}
            </p>
          )}
        </div>
      </div>
      <div className="mt-auto flex flex-col gap-2 border-t border-slate-100 bg-slate-50/70 p-3">
        <div className="grid grid-cols-2 gap-2">
          <Select value={t.plan} onChange={(e) => patch(t.id, { plan: e.target.value as Plan, ...(e.target.value !== 'gratis' && t.status !== 'active' ? { status: 'active' as TenantStatus } : {}) })} aria-label="Plano" data-testid="company-plan">
            {Object.entries(PLAN_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
          <Select value={t.status} onChange={(e) => patch(t.id, { status: e.target.value as TenantStatus })} aria-label="Status" data-testid="company-status">
            {Object.entries(STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
        </div>
        <div className="flex flex-wrap gap-1.5 text-xs">
          {free && <Chip onClick={() => patch(t.id, { extend_days: 7, status: 'trial' })}>+7 dias de teste</Chip>}
          {!free && <>
            <Chip tone="green" onClick={async () => { if (await patch(t.id, { renew: 'month' })) setNotice(`${t.name}: plano renovado por 1 mês.`) }} testid="renew-month">+1 mês</Chip>
            <Chip tone="green" onClick={async () => { if (await patch(t.id, { renew: 'year' })) setNotice(`${t.name}: plano renovado por 1 ano.`) }} testid="renew-year">+1 ano</Chip>
            <Chip onClick={onDue} testid="edit-due"><CalendarClock size={12} /> Vencimento</Chip>
          </>}
          <Chip tone="brand" onClick={onModules} testid="tenant-modules-btn"><Boxes size={12} /> Módulos e ramos</Chip>
          <Chip onClick={() => patch(t.id, { protected: !t.protected })}><Shield size={12} /> {t.protected ? 'Remover proteção' : 'Proteger contra exclusão'}</Chip>
        </div>
      </div>
    </Card>
  )
}
function Chip({ children, onClick, tone, testid }: { children: ReactNode; onClick: () => void; tone?: 'green' | 'brand'; testid?: string }) {
  const c = tone === 'green' ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100' : tone === 'brand' ? 'bg-brand-50 text-brand-700 hover:bg-brand-100' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100'
  return <button onClick={onClick} className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 font-medium ${c}`} data-testid={testid}>{children}</button>
}

/** Vencimento do plano pago no cartão da empresa. */
function PaidExpiry({ t }: { t: TenantRow }) {
  if (!t.plan_paid_until) return <p className="mt-1 flex items-center gap-1 text-xs text-slate-500" data-testid="paid-expiry"><CalendarClock size={12} /> Plano sem vencimento definido · use "+1 mês" para começar a contar</p>
  const left = daysLeft(t.plan_paid_until)
  const tone = left < 0 ? 'text-red-700' : left <= 7 ? 'text-amber-700' : 'text-emerald-700'
  return (
    <p className={`mt-1 flex items-center gap-1 text-xs font-medium ${tone}`} data-testid="paid-expiry">
      <CalendarClock size={12} />
      {left < 0 ? `Venceu em ${fmtDate(t.plan_paid_until)} (há ${-left} dia${-left > 1 ? 's' : ''})` : left === 0 ? `Vence hoje (${fmtDate(t.plan_paid_until)})` : `Vence em ${fmtDate(t.plan_paid_until)} · faltam ${left} dia${left > 1 ? 's' : ''}`}
      <span className="font-normal text-slate-500"> · {t.billing_cycle === 'yearly' ? 'anual' : 'mensal'}{left < 0 && t.protected ? ' · protegida, não é bloqueada' : ''}</span>
    </p>
  )
}

function DueDateModal({ t, onSave, onClose }: { t: TenantRow; onSave: (v: { paid_until?: string; no_expiry?: boolean; billing_cycle?: 'monthly' | 'yearly' }) => void; onClose: () => void }) {
  const [due, setDue] = useState(t.plan_paid_until ?? '')
  const [cycle, setCycle] = useState<'monthly' | 'yearly'>(t.billing_cycle ?? 'monthly')
  const [none, setNone] = useState(!t.plan_paid_until)
  return (
    <Modal open title={`Vencimento · ${t.name}`} onClose={onClose}>
      <div className="flex flex-col gap-3" data-testid="due-modal">
        <p className="text-sm text-slate-500">Plano {PLAN_LABEL[t.plan]}. Depois do vencimento (mais a carência configurada em Planos e cobrança) a empresa é bloqueada, a não ser que esteja protegida.</p>
        <Field label="Cobrança"><Select value={cycle} onChange={(e) => setCycle(e.target.value as 'monthly' | 'yearly')}><option value="monthly">Mensal</option><option value="yearly">Anual</option></Select></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={none} onChange={(e) => setNone(e.target.checked)} data-testid="due-none" /> Sem vencimento (cortesia / uso interno)</label>
        {!none && <Field label="Vence em"><Input type="date" value={due} onChange={(e) => setDue(e.target.value)} data-testid="due-date" /></Field>}
        <Button disabled={!none && !due} onClick={() => onSave(none ? { no_expiry: true, billing_cycle: cycle } : { paid_until: due, billing_cycle: cycle })} data-testid="due-save">Salvar vencimento</Button>
      </div>
    </Modal>
  )
}

/* ============================== pedidos ============================== */
export function AdminRequests() {
  const [rows, setRows] = useState<(RequestRow & { tenant_name?: string })[] | null>(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('plan_requests').select('id, tenant_id, plan, created_at, status, cycle, amount, charge_id').eq('status', 'pending').order('created_at', { ascending: false }).limit(100)
    if (error) return setError(error.message)
    const reqs = (data ?? []) as RequestRow[]
    const ids = [...new Set(reqs.map((r) => r.tenant_id))]
    const { data: ts } = ids.length ? await supabase.from('tenants').select('id, name').in('id', ids) : { data: [] }
    const names = new Map(((ts ?? []) as { id: string; name: string }[]).map((t) => [t.id, t.name]))
    setRows(reqs.map((r) => ({ ...r, tenant_name: names.get(r.tenant_id) })))
  }, [])
  useEffect(() => { load() }, [load])
  async function activate(r: RequestRow) {
    const { error } = await supabase.rpc('admin_activate_plan_request', { p_request: r.id })
    if (error) return setError(error.message)
    setNotice(`Plano ${PLAN_LABEL[r.plan]} ativado por ${r.cycle === 'yearly' ? '1 ano' : '1 mês'}.`); load()
  }
  async function dismiss(r: RequestRow) { await supabase.from('plan_requests').update({ status: 'dismissed' }).eq('id', r.id); load() }
  return (
    <>
      <Back title="Pedidos de plano" subtitle="Empresas que pediram para contratar ou trocar de plano" />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {notice && <div className="mb-4"><Alert kind="success">{notice}</Alert></div>}
      {!rows ? <Spinner /> : rows.length === 0 ? (
        <Card className="p-10 text-center"><Sparkles size={28} className="mx-auto mb-2 text-slate-300" /><p className="text-sm text-slate-500">Nenhum pedido esperando.</p></Card>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2" data-testid="requests-list">
          {rows.map((r) => (
            <Card key={r.id} className="flex flex-col gap-3 p-4">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white"><Sparkles size={18} /></span>
                <div className="min-w-0">
                  <p className="font-semibold">{r.tenant_name ?? '—'}</p>
                  <p className="text-sm text-slate-500">Quer o plano <b className={`rounded px-1.5 ${PLAN_COLOR[r.plan]}`}>{PLAN_LABEL[r.plan]}</b> {r.cycle === 'yearly' ? 'anual' : 'mensal'}{r.amount ? ` · ${brl(Number(r.amount))}` : ''}</p>
                  <p className="text-xs text-slate-400">{fmtDate(r.created_at)}{r.charge_id ? ' · pagamento gerado, aguardando' : ''}</p>
                </div>
              </div>
              <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => dismiss(r)}>Descartar</Button><Button onClick={() => activate(r)}>Ativar plano</Button></div>
            </Card>
          ))}
        </div>
      )}
    </>
  )
}

/* ============================== módulos por plano ============================== */
function useRules() {
  const { reloadRules } = useAuth()
  const [plans, setPlans] = useState<Record<string, Module[]> | null>(null)
  const [segs, setSegs] = useState<Record<string, Module[]>>({})
  useEffect(() => {
    supabase.rpc('platform_public_rules').then(({ data }) => {
      const r = (data ?? {}) as { plan_modules?: Record<string, Module[]>; segment_modules?: Record<string, Module[]> }
      setPlans(r.plan_modules ?? { gratis: ['clients', 'orders', 'contracts', 'quotes'] }); setSegs(r.segment_modules ?? {})
    })
  }, [])
  async function save(p: Record<string, Module[]>, s: Record<string, Module[]>) {
    const { error } = await supabase.rpc('admin_set_module_rules', { p_plan_modules: p, p_segment_modules: s })
    if (!error) reloadRules()
    return error?.message ?? ''
  }
  return { plans, setPlans, segs, setSegs, save }
}
const MODS = ALL_MODULES as Module[]

export function AdminPlanModules() {
  const { plans, setPlans, segs, save } = useRules()
  const { ov } = useStats()
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  if (!plans) return <><Back title="Módulos por plano" /><Spinner /></>
  const has = (p: string, m: Module) => (plans[p] ? plans[p].includes(m) : true)
  const toggle = (p: string, m: Module) => setPlans((x) => {
    const cur = x![p] ?? [...MODS]
    const next = cur.includes(m) ? cur.filter((y) => y !== m) : [...cur, m]
    const c = { ...x! }
    if (next.length === MODS.length) delete c[p]; else c[p] = next
    return c
  })
  async function onSave() { setBusy(true); const e = await save(plans!, segs); setBusy(false); setMsg(e ? { kind: 'error', text: e } : { kind: 'success', text: 'Módulos por plano salvos. As empresas veem a mudança no próximo acesso.' }) }
  return (
    <>
      <Back title="Módulos por plano" subtitle="Marque o que cada plano libera. O que fica desmarcado aparece com cadeado e convite para trocar de plano." />
      {msg && <div className="mb-4"><Alert kind={msg.kind}>{msg.text}</Alert></div>}
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm" data-testid="plan-modules">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr><th className="px-4 py-3 text-left font-medium">Módulo</th>{PLANS.map((p) => <th key={p} className="px-3 py-3 text-center font-medium"><span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${PLAN_COLOR[p]}`}>{PLAN_LABEL[p]}</span><span className="mt-1 block text-[10px] font-normal">{ov ? `${ov.by_plan[p] ?? 0} empresa(s)` : ''}</span></th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {MODS.map((m) => (
              <tr key={m}>
                <td className="px-4 py-2.5 font-medium">{MODULE_LABEL[m]}</td>
                {PLANS.map((p) => (
                  <td key={p} className="px-3 py-2.5 text-center">
                    <button type="button" role="switch" aria-checked={has(p, m)} aria-label={`${MODULE_LABEL[m]} no ${PLAN_LABEL[p]}`} onClick={() => toggle(p, m)} data-testid={`pm-${p}-${m}`}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded-lg transition ${has(p, m) ? 'bg-emerald-500 text-white shadow' : 'bg-slate-100 text-slate-300 hover:bg-slate-200'}`}><Check size={15} /></button>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <p className="mt-2 text-xs text-slate-500">Liberação ou bloqueio feito numa empresa específica (Empresas › Módulos e ramos) vale mais que o plano.</p>
      <div className="mt-4 flex justify-end"><Button onClick={onSave} loading={busy} data-testid="pm-save"><Check size={16} /> Salvar módulos por plano</Button></div>
    </>
  )
}

/* ============================== módulos por ramo ============================== */
export function AdminSegmentModules() {
  const { plans, segs, setSegs, save } = useRules()
  const { ov } = useStats()
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  if (!plans) return <><Back title="Módulos por ramo" /><Spinner /></>
  const def = (id: string) => segmentModules(segmentOf(id)) as Module[]
  const cur = (id: string) => segs[id] ?? def(id)
  const toggle = (id: string, m: Module) => setSegs((x) => {
    const c = cur(id)
    const next = c.includes(m) ? c.filter((y) => y !== m) : [...c, m]
    const out = { ...x }
    const d = def(id)
    if (next.length === d.length && next.every((y) => d.includes(y))) delete out[id]; else out[id] = next
    return out
  })
  async function onSave() { setBusy(true); const e = await save(plans!, segs); setBusy(false); setMsg(e ? { kind: 'error', text: e } : { kind: 'success', text: 'Módulos por ramo salvos. Empresas que não mudaram as próprias páginas passam a ver este padrão.' }) }
  return (
    <>
      <Back title="Módulos por ramo" subtitle="Quais páginas cada ramo de atividade mostra por padrão. A empresa ainda pode ligar ou desligar em Empresa › Páginas e ramos." />
      {msg && <div className="mb-4"><Alert kind={msg.kind}>{msg.text}</Alert></div>}
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm" data-testid="segment-modules">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr><th className="px-4 py-3 text-left font-medium">Ramo</th>{MODS.map((m) => <th key={m} className="px-2 py-3 text-center font-medium">{MODULE_LABEL[m]}</th>)}<th /></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {SEGMENT_LIST.map((s) => (
              <tr key={s.id} className={segs[s.id] ? 'bg-amber-50/40' : ''}>
                <td className="px-4 py-2.5"><span className="font-medium">{s.label}</span><span className="block text-[11px] text-slate-500">{ov ? `${ov.by_segment[s.id] ?? 0} empresa(s)` : ''}{segs[s.id] ? ' · personalizado' : ''}</span></td>
                {MODS.map((m) => (
                  <td key={m} className="px-2 py-2.5 text-center">
                    <button type="button" role="switch" aria-checked={cur(s.id).includes(m)} aria-label={`${MODULE_LABEL[m]} em ${s.label}`} onClick={() => toggle(s.id, m)} data-testid={`sm-${s.id}-${m}`}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded-lg transition ${cur(s.id).includes(m) ? 'bg-violet-500 text-white shadow' : 'bg-slate-100 text-slate-300 hover:bg-slate-200'}`}><Check size={15} /></button>
                  </td>
                ))}
                <td className="px-2">{segs[s.id] && <button type="button" onClick={() => setSegs((x) => { const c = { ...x }; delete c[s.id]; return c })} className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800" title="Voltar ao padrão do sistema"><RotateCcw size={13} /> padrão</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <div className="mt-4 flex justify-end"><Button onClick={onSave} loading={busy} data-testid="sm-save"><Check size={16} /> Salvar módulos por ramo</Button></div>
    </>
  )
}

/* ============================== comunicado ============================== */
export function AdminAnnouncement() {
  const { rules, reloadRules } = useAuth()
  const [text, setText] = useState(rules.announcement?.text ?? '')
  const [level, setLevel] = useState<'info' | 'warning' | 'success'>(rules.announcement?.level ?? 'info')
  const [until, setUntil] = useState(rules.announcement?.until ?? '')
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  useEffect(() => { setText(rules.announcement?.text ?? ''); setLevel(rules.announcement?.level ?? 'info'); setUntil(rules.announcement?.until ?? '') }, [rules.announcement])
  async function save(clear = false) {
    const { error } = await supabase.rpc('admin_set_announcement', { p_text: clear ? '' : text, p_level: level, p_until: clear ? null : until || null })
    if (error) return setMsg({ kind: 'error', text: error.message })
    reloadRules(); setMsg({ kind: 'success', text: clear ? 'Comunicado removido.' : 'Comunicado publicado para todas as empresas.' })
    if (clear) setText('')
  }
  const TONE = { info: 'bg-sky-50 text-sky-900 ring-sky-200', warning: 'bg-amber-50 text-amber-900 ring-amber-200', success: 'bg-emerald-50 text-emerald-900 ring-emerald-200' }
  return (
    <>
      <Back title="Comunicado geral" subtitle="Um aviso no topo do sistema para todas as empresas: manutenção, novidade, mudança de preço…" />
      {msg && <div className="mb-4"><Alert kind={msg.kind}>{msg.text}</Alert></div>}
      <Card className="flex flex-col gap-4 p-5">
        <Field label="Mensagem"><Textarea rows={3} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder="Ex.: Domingo, das 2h às 4h, o sistema fica em manutenção." data-testid="ann-text" /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <p className="mb-1.5 text-sm font-medium">Tipo</p>
            <div className="flex gap-2">
              {([['info', 'Informação'], ['warning', 'Atenção'], ['success', 'Novidade']] as const).map(([k, l]) => (
                <button key={k} type="button" onClick={() => setLevel(k)} className={`rounded-lg px-3 py-2 text-sm font-medium ring-1 ${level === k ? TONE[k] + ' ring-2' : 'bg-white text-slate-600 ring-slate-200'}`} data-testid={`ann-${k}`}>{l}</button>
              ))}
            </div>
          </div>
          <Field label="Mostrar até (opcional)"><Input type="date" value={until} onChange={(e) => setUntil(e.target.value)} data-testid="ann-until" /></Field>
        </div>
        {text.trim() && <div className={`flex items-start gap-2 rounded-xl px-4 py-3 text-sm ring-1 ${TONE[level]}`}><Megaphone size={16} className="mt-0.5 shrink-0" /> {text}</div>}
        <div className="flex flex-wrap justify-end gap-2">
          {rules.announcement && <Button variant="secondary" onClick={() => save(true)} data-testid="ann-clear">Remover comunicado</Button>}
          <Button onClick={() => save()} disabled={!text.trim()} data-testid="ann-save"><Megaphone size={16} /> Publicar</Button>
        </div>
      </Card>
    </>
  )
}

/* ============================== demais páginas ============================== */
export function AdminSuggestionsPage() { return <><Back title="Sugestões" subtitle="Ideias de melhoria enviadas pelos usuários" /><AdminSuggestions /></> }
export function AdminBillingPage() { return <><Back title="Planos e cobrança" subtitle="Preços, limites, carência e onde a plataforma recebe" /><PlatformBilling /></> }
export function AdminEnvironmentPage() { return <><Back title="Ambiente e marca" subtitle="Nome, logo, endereços e contato de suporte" /><EnvironmentSettings /></> }

/** Dias até a data (negativo = já passou), pelo calendário local. */
function daysLeft(d: string) {
  const [y, m, dd] = d.slice(0, 10).split('-').map(Number)
  const now = new Date()
  return Math.round((Date.UTC(y, m - 1, dd) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000)
}
