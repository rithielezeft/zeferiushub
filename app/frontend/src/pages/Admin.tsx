import { useLocation } from 'react-router-dom'
import { useCallback, useEffect, useState } from 'react'
import { Boxes, CalendarClock, Clock, Search, Shield, Sparkles } from 'lucide-react'
import { ModulesCatalog, TenantModulesModal } from '../components/AdminModules'
import { api } from '../lib/api'
import { supabase, type Plan, type TenantStatus } from '../lib/supabase'
import { PLAN_LABEL, STATUS_LABEL, brl, daysUntil, fmtDate } from '../lib/format'
import { freeDeadlines } from './Plans'
import { PlatformBilling } from '../components/PlatformBilling'
import { EnvironmentSettings } from '../components/EnvironmentSettings'
import { AdminSuggestions } from '../components/AdminSuggestions'
import { useFeedbackCounts } from '../components/Feedback'
import { Alert, Badge, Button, Card, Field, Input, Modal, PageHeader, Select, Spinner } from '../components/ui'

interface Stats { tenants: number; tenants_active: number; tenants_trial: number; tenants_free: number; users: number; requests_pending: number }
interface TenantRow {
  id: string
  name: string
  document: string | null
  plan: Plan
  status: TenantStatus
  trial_ends_at: string | null
  plan_paid_until?: string | null
  billing_cycle?: 'monthly' | 'yearly'
  protected: boolean
  created_at: string
  members_count: number
}
interface RequestRow { id: string; tenant_id: string; plan: Plan; created_at: string; status: string; cycle?: string; amount?: number | null; charge_id?: string | null }

const statusTone = { trial: 'amber', active: 'green', suspended: 'red', cancelled: 'slate' } as const

export default function Admin() {
  const [stats, setStats] = useState<Stats | null>(null)
  const [rows, setRows] = useState<TenantRow[] | null>(null)
  const [requests, setRequests] = useState<RequestRow[]>([])
  const [q, setQ] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [tab, setTab] = useState<'empresas' | 'sugestoes' | 'modulos' | 'planos' | 'ambiente'>('empresas')
  const frCounts = useFeedbackCounts()
  const loc = useLocation()
  useEffect(() => { if (new URLSearchParams(loc.search).get('aba') === 'sugestoes') setTab('sugestoes') }, [loc.search])
  const [modsOf, setModsOf] = useState<TenantRow | null>(null)
  const [expiryFilter, setExpiryFilter] = useState<'all' | 'soon' | 'none'>('all')
  const [editDue, setEditDue] = useState<TenantRow | null>(null)

  const load = useCallback(async () => {
    try {
      const [s, t, r] = await Promise.all([
        api<Stats>('/api/admin/stats'),
        api<TenantRow[]>(`/api/admin/tenants${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`),
        supabase.from('plan_requests').select('id, tenant_id, plan, created_at, status, cycle, amount, charge_id').eq('status', 'pending').order('created_at', { ascending: false }).limit(50),
      ])
      setStats(s)
      setRows(t)
      setRequests((r.data as RequestRow[]) ?? [])
    } catch (err) {
      setError((err as Error).message)
    }
  }, [q])

  useEffect(() => {
    const t = setTimeout(load, 300)
    return () => clearTimeout(t)
  }, [load])

  async function patch(id: string, values: { plan?: Plan; status?: TenantStatus; protected?: boolean; extend_days?: number; billing_cycle?: 'monthly' | 'yearly'; paid_until?: string; renew?: 'month' | 'year'; no_expiry?: boolean }) {
    setError('')
    try {
      const updated = await api<TenantRow>(`/api/admin/tenants/${id}`, { method: 'PATCH', body: JSON.stringify(values) })
      setRows((r) => r?.map((x) => (x.id === id ? { ...x, ...updated, members_count: x.members_count } : x)) ?? null)
      return true
    } catch (err) {
      setError((err as Error).message)
      return false
    }
  }

  async function activate(req: RequestRow) {
    setError('')
    const { error } = await supabase.rpc('admin_activate_plan_request', { p_request: req.id })
    if (error) return setError(error.message)
    setNotice(`Plano ${PLAN_LABEL[req.plan]} ativado por ${req.cycle === 'yearly' ? '1 ano' : '1 mês'}.`)
    load()
  }

  async function dismiss(req: RequestRow) {
    await supabase.from('plan_requests').update({ status: 'dismissed' }).eq('id', req.id)
    load()
  }

  const tenantName = (id: string) => rows?.find((t) => t.id === id)?.name ?? '—'

  return (
    <>
      <PageHeader title="Admin da plataforma" subtitle="Empresas, módulos, planos e ambiente" />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {notice && <div className="mb-4"><Alert kind="success">{notice}</Alert></div>}

      <div className="mb-5 flex gap-1 overflow-x-auto border-b border-slate-200" role="tablist">
        {([['empresas', 'Empresas'], ['sugestoes', 'Sugestões'], ['modulos', 'Módulos'], ['planos', 'Planos e cobrança'], ['ambiente', 'Ambiente']] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-testid={`admin-tab-${k}`}
            className={`-mb-px shrink-0 border-b-2 px-4 py-2.5 text-sm font-medium ${tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
            {l}{k === 'sugestoes' && frCounts.admin_unread > 0 && <span className="ml-1.5 rounded-full bg-brand-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">{frCounts.admin_unread}</span>}
          </button>
        ))}
      </div>

      {tab === 'sugestoes' && <AdminSuggestions />}
      {tab === 'modulos' && <ModulesCatalog />}
      {tab === 'planos' && <PlatformBilling />}
      {tab === 'ambiente' && <EnvironmentSettings />}
      {editDue && <DueDateModal t={editDue} onSave={async (v) => { if (await patch(editDue.id, v)) { setNotice(`Vencimento de ${editDue.name} atualizado.`); setEditDue(null) } }} onClose={() => setEditDue(null)} />}
      {modsOf && <TenantModulesModal tenantId={modsOf.id} tenantName={modsOf.name} onClose={(c) => { setModsOf(null); if (c) setNotice(`Módulos de ${modsOf.name} salvos. A empresa vê as mudanças no próximo acesso.`) }} />}
      {tab === 'empresas' && <>

      {stats && (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
          {[
            ['Empresas', stats.tenants],
            ['Com plano ativo', stats.tenants_active],
            ['No grátis', stats.tenants_free],
            ['Usuários', stats.users],
            ['Pedidos de plano', stats.requests_pending],
          ].map(([label, value]) => (
            <Card key={label} className="p-4">
              <p className="text-2xl font-semibold">{value}</p>
              <p className="text-sm text-slate-500">{label}</p>
            </Card>
          ))}
        </div>
      )}

      {requests.length > 0 && (
        <Card className="mb-5 p-4">
          <p className="mb-3 flex items-center gap-2 font-medium"><Sparkles size={18} className="text-brand-600" /> Pedidos de plano</p>
          <div className="flex flex-col divide-y divide-slate-100">
            {requests.map((r) => (
              <div key={r.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="font-medium">{tenantName(r.tenant_id)}</p>
                  <p className="text-sm text-slate-500">
                    Quer o plano <b>{PLAN_LABEL[r.plan]}</b> {r.cycle === 'yearly' ? 'anual' : 'mensal'}{r.amount ? ` · ${brl(Number(r.amount))}` : ''} · {fmtDate(r.created_at)}
                    {r.charge_id ? ' · pagamento gerado, aguardando' : ''}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button variant="ghost" onClick={() => dismiss(r)}>Descartar</Button>
                  <Button onClick={() => activate(r)}>Ativar plano</Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {rows && (() => {
        const paid = rows.filter((t) => t.plan !== 'gratis')
        const soon = paid.filter((t) => t.plan_paid_until && daysLeft(t.plan_paid_until) <= 7).length
        const none = paid.filter((t) => !t.plan_paid_until).length
        return paid.length > 0 && (
          <div className="mb-3 flex flex-wrap gap-2" data-testid="expiry-chips">
            {([['all', 'Todas'], ['soon', `Vencem em 7 dias ou vencidos (${soon})`], ['none', `Plano pago sem vencimento (${none})`]] as const).map(([k, l]) => (
              <button key={k} onClick={() => setExpiryFilter(k)} data-testid={`expiry-${k}`}
                className={`rounded-full px-3 py-1.5 text-sm font-medium ${expiryFilter === k ? 'bg-brand-600 text-white' : k === 'soon' && soon ? 'bg-amber-50 text-amber-800 ring-1 ring-amber-200' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>{l}</button>
            ))}
          </div>
        )
      })()}

      <div className="relative mb-4">
        <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <Input placeholder="Buscar empresa" value={q} onChange={(e) => setQ(e.target.value)} className="pl-10" />
      </div>

      {!rows ? (
        <Spinner />
      ) : (
        <div className="flex flex-col gap-2">
          {rows.filter((t) => expiryFilter === 'all' || (t.plan !== 'gratis' && (expiryFilter === 'none' ? !t.plan_paid_until : !!t.plan_paid_until && daysLeft(t.plan_paid_until) <= 7))).map((t) => {
            const free = t.plan === 'gratis'
            const d = freeDeadlines(t.trial_ends_at)
            return (
              <Card key={t.id} className="flex flex-col gap-3 p-4 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-medium">{t.name}</p>
                    <Badge tone={statusTone[t.status]}>{STATUS_LABEL[t.status]}</Badge>
                    {t.protected && <Badge tone="blue"><Shield size={11} className="mr-1 inline" />Protegida</Badge>}
                  </div>
                  <p className="text-sm text-slate-500">{t.members_count} usuário(s) · desde {fmtDate(t.created_at)}</p>
                  {!free && <PaidExpiry t={t} />}
                  {free && !t.protected && (
                    <p className="mt-1 flex items-center gap-1 text-xs text-amber-700">
                      <Clock size={12} />
                      {t.status === 'suspended'
                        ? `Bloqueada · exclusão em ${fmtDate(d.del)} (${daysUntil(d.del)} dia(s))`
                        : `Bloqueio em ${fmtDate(d.block)} · exclusão em ${fmtDate(d.del)}`}
                    </p>
                  )}
                </div>
                <div className="flex flex-col gap-2 md:w-96">
                  <div className="grid grid-cols-2 gap-2">
                    <Select value={t.plan} onChange={(e) => patch(t.id, { plan: e.target.value as Plan, ...(e.target.value !== 'gratis' && t.status !== 'active' ? { status: 'active' as TenantStatus } : {}) })} aria-label="Plano">
                      {Object.entries(PLAN_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </Select>
                    <Select value={t.status} onChange={(e) => patch(t.id, { status: e.target.value as TenantStatus })} aria-label="Status">
                      {Object.entries(STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </Select>
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs">
                    {free && <button onClick={() => patch(t.id, { extend_days: 7, status: 'trial' })} className="rounded-full bg-slate-100 px-3 py-1.5 font-medium hover:bg-slate-200">+7 dias de teste</button>}
                    {!free && <>
                      <button onClick={async () => { if (await patch(t.id, { renew: 'month' })) setNotice(`${t.name}: plano renovado por 1 mês.`) }} className="rounded-full bg-emerald-50 px-3 py-1.5 font-medium text-emerald-700 hover:bg-emerald-100" data-testid="renew-month">+1 mês</button>
                      <button onClick={async () => { if (await patch(t.id, { renew: 'year' })) setNotice(`${t.name}: plano renovado por 1 ano.`) }} className="rounded-full bg-emerald-50 px-3 py-1.5 font-medium text-emerald-700 hover:bg-emerald-100" data-testid="renew-year">+1 ano</button>
                      <button onClick={() => setEditDue(t)} className="flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1.5 font-medium hover:bg-slate-200" data-testid="edit-due"><CalendarClock size={12} /> Vencimento</button>
                    </>}
                    <button onClick={() => setModsOf(t)} className="flex items-center gap-1 rounded-full bg-brand-50 px-3 py-1.5 font-medium text-brand-700 hover:bg-brand-100" data-testid="tenant-modules-btn"><Boxes size={12} /> Módulos e ramos</button>
                    <button onClick={() => patch(t.id, { protected: !t.protected })} className="rounded-full bg-slate-100 px-3 py-1.5 font-medium hover:bg-slate-200">
                      {t.protected ? 'Remover proteção' : 'Proteger contra exclusão'}
                    </button>
                  </div>
                </div>
              </Card>
            )
          })}
          {rows.length === 0 && <p className="py-8 text-center text-sm text-slate-500">Nenhuma empresa encontrada.</p>}
        </div>
      )}
      </>}
    </>
  )
}

/** Vencimento do plano pago no cartão da empresa. */
function PaidExpiry({ t }: { t: TenantRow }) {
  if (!t.plan_paid_until) return (
    <p className="mt-1 flex items-center gap-1 text-xs text-slate-500" data-testid="paid-expiry"><CalendarClock size={12} /> Plano sem vencimento definido · use "+1 mês" para começar a contar</p>
  )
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
        <Field label="Cobrança">
          <Select value={cycle} onChange={(e) => setCycle(e.target.value as 'monthly' | 'yearly')}><option value="monthly">Mensal</option><option value="yearly">Anual</option></Select>
        </Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={none} onChange={(e) => setNone(e.target.checked)} data-testid="due-none" /> Sem vencimento (cortesia / uso interno)</label>
        {!none && <Field label="Vence em"><Input type="date" value={due} onChange={(e) => setDue(e.target.value)} data-testid="due-date" /></Field>}
        <Button disabled={!none && !due} onClick={() => onSave(none ? { no_expiry: true, billing_cycle: cycle } : { paid_until: due, billing_cycle: cycle })} data-testid="due-save">Salvar vencimento</Button>
      </div>
    </Modal>
  )
}

/** Dias até a data (negativo = já passou), pelo calendário local. */
function daysLeft(d: string) {
  const [y, m, dd] = d.slice(0, 10).split('-').map(Number)
  const now = new Date()
  return Math.round((Date.UTC(y, m - 1, dd) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000)
}
