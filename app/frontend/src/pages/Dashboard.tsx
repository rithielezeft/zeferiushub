import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Bike, Calendar, ShoppingCart, CheckCircle2, ClipboardList, DollarSign, Eye, EyeOff, FileText, Lock, Plus, Users } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { OnboardingChecklist } from '../components/OnboardingChecklist'
import { DupCodesAlert } from '../components/DupCodes'
import { useAuth } from '../auth/AuthProvider'
import { useClientOptions } from '../lib/hooks'
import { QUOTE_STATUS, brl, fmtTime, localDate } from '../lib/format'
import { Alert, Badge, Card, Spinner } from '../components/ui'
import { DashboardAnalytics } from '../components/DashboardAnalytics'
import { Avatar } from '../components/UserBits'

interface Summary {
  quotes_pending: number
  orders_active: number
  overdue_receivables: number
  appointments_today: number
  kpis_allowed?: boolean
  revenue_month: number | null
  clients_total: number | null
  quotes_approved_month: number | null
}
const SHOW_KEY = 'gestao.kpis.show'
interface TodayItem { at: string; title: string; sub: string; to: string; kind: 'appt' | 'order' }
interface PendingQuote { id: string; number: number; title: string; total: number; client_id: string; valid_until: string | null }

export default function Dashboard() {
  const { current, profile, access, segment } = useAuth()
  const ok = (m: Parameters<typeof access>[0]) => access(m) === 'view' || access(m) === 'edit'
  const { clients } = useClientOptions()
  const clientName = useMemo(() => new Map(clients.map((c) => [c.id, c.name])), [clients])
  const [data, setData] = useState<Summary | null>(null)
  const [today, setToday] = useState<TodayItem[]>([])
  const [pending, setPending] = useState<PendingQuote[]>([])
  const [salesToday, setSalesToday] = useState<{ id: string; number: number; total: number; created_at: string; client_id: string | null; status: string }[]>([])
  const [error, setError] = useState('')
  const [dlActive, setDlActive] = useState<number | null>(null)
  useEffect(() => {
    if (!current || !segment.delivery || !ok('sales')) return
    supabase.from('delivery_orders').select('id').eq('tenant_id', current.tenant.id).in('status', ['novo', 'preparo', 'pronto', 'saiu']).limit(500)
      .then(({ data }) => setDlActive((data ?? []).length))
  }, [current, segment.delivery]) // eslint-disable-line react-hooks/exhaustive-deps
  // valores ficam com "olho fechado" por padrão; quem tem permissão pode abrir
  const [show, setShow] = useState(() => { try { return localStorage.getItem(SHOW_KEY) === '1' } catch { return false } })
  const toggleShow = () => setShow((v) => { try { localStorage.setItem(SHOW_KEY, v ? '0' : '1') } catch { /* sem armazenamento */ } return !v })

  useEffect(() => {
    if (!current) return
    const t = current.tenant.id
    setData(null)
    const start = new Date(); start.setHours(0, 0, 0, 0)
    const end = new Date(start); end.setDate(end.getDate() + 1)
    Promise.all([
      supabase.rpc('operations_summary', { p_tenant: t }),
      supabase.from('appointments').select('title, starts_at, client_id').eq('tenant_id', t).gte('starts_at', start.toISOString()).lt('starts_at', end.toISOString()).order('starts_at'),
      supabase.from('service_orders').select('number, title, scheduled_at, client_id, status').eq('tenant_id', t).gte('scheduled_at', start.toISOString()).lt('scheduled_at', end.toISOString()).order('scheduled_at'),
      supabase.from('quotes').select('id, number, title, total, client_id, valid_until').eq('tenant_id', t).eq('status', 'sent').order('created_at', { ascending: false }).limit(5),
      supabase.from('sales').select('id, number, total, created_at, client_id, status').eq('tenant_id', t).gte('created_at', start.toISOString()).lt('created_at', end.toISOString()).order('created_at', { ascending: false }).limit(50),
    ]).then(([s, a, o, q, sl]) => {
      setSalesToday((sl.data as typeof salesToday) ?? [])
      if (s.error) return setError('Não foi possível carregar a Central.')
      setData(s.data as Summary)
      const appts = ((a.data ?? []) as { title: string; starts_at: string; client_id: string | null }[]).map((x) => ({ at: x.starts_at, title: x.title, sub: x.client_id ?? '', to: '/agenda', kind: 'appt' as const }))
      const orders = ((o.data ?? []) as { number: number; title: string; scheduled_at: string; client_id: string; status: string }[])
        .filter((x) => !['done', 'cancelled'].includes(x.status))
        .map((x) => ({ at: x.scheduled_at, title: `OS ${x.number} · ${x.title}`, sub: x.client_id, to: '/clientes/ordens', kind: 'order' as const }))
      setToday([...appts, ...orders].sort((x, y) => x.at.localeCompare(y.at)))
      setPending((q.data as PendingQuote[]) ?? [])
    })
  }, [current])

  const hour = new Date().getHours()
  const greet = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite'
  const firstName = profile?.full_name?.split(' ')[0]

  const cards = data
    ? [
        { label: 'Pedidos de delivery em andamento', value: dlActive ?? 0, icon: Bike, to: '/delivery', tone: 'text-red-600 bg-red-50', hide: !segment.delivery || !ok('sales') },
        { label: 'Orçamentos aguardando aprovação', value: data.quotes_pending, icon: FileText, to: '/clientes/orcamentos', tone: 'text-brand-600 bg-brand-50', hide: !ok('quotes') },
        { label: 'Serviços em andamento', value: data.orders_active, icon: ClipboardList, to: '/clientes/ordens', tone: 'text-violet-600 bg-violet-50', hide: !ok('orders') },
        { label: 'Cobranças vencidas', value: data.overdue_receivables, icon: AlertTriangle, to: '/financeiro/contas?tipo=receber', tone: 'text-red-600 bg-red-50', hide: !ok('finance') },
        { label: 'Compromissos hoje', value: data.appointments_today, icon: Calendar, to: '/agenda', tone: 'text-amber-600 bg-amber-50', hide: !ok('agenda') },
      ].filter((c) => !c.hide)
    : []

  return (
    <>
      <div className="relative mb-5 overflow-hidden rounded-2xl bg-slate-950 p-5 text-white shadow-lg sm:p-7" data-testid="hero" style={{ background: '#0b1120' }}>
        <div className="aurora-blob pointer-events-none absolute -left-16 -top-24 h-64 w-64 rounded-full opacity-60 blur-3xl" style={{ background: 'radial-gradient(circle, #257de0, transparent 70%)' }} />
        <div className="aurora-blob pointer-events-none absolute -right-10 top-0 h-56 w-72 rounded-full opacity-50 blur-3xl" style={{ background: 'radial-gradient(circle, #6a4ce2, transparent 70%)', animationDelay: '-5s' }} />
        <div className="aurora-blob pointer-events-none absolute bottom-[-6rem] left-1/3 h-56 w-80 rounded-full opacity-40 blur-3xl" style={{ background: 'radial-gradient(circle, #00b894, transparent 70%)', animationDelay: '-9s' }} />
        <div className="pointer-events-none absolute inset-0 opacity-[0.07]" style={{ backgroundImage: 'linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px)', backgroundSize: '28px 28px' }} />
        <div className="relative flex flex-wrap items-center gap-4">
          <Avatar src={profile?.avatar_url} name={profile?.full_name || profile?.email} size={56} className="ring-2 ring-white/30" />
          <div className="min-w-0 flex-1">
            <p className="text-[11px] uppercase tracking-[0.12em] sm:text-xs sm:tracking-[0.2em]" style={{ color: 'rgb(255 255 255 / 0.6)' }}>{new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })}</p>
            <h1 className="text-2xl font-bold sm:truncate sm:text-3xl" style={{ color: '#fff' }}>{greet}{firstName ? `, ${firstName}` : ''}</h1>
            <p className="text-sm" style={{ color: 'rgb(255 255 255 / 0.7)' }}>{current?.tenant.name} · veja o que precisa da sua atenção hoje</p>
          </div>
          {data?.kpis_allowed && (
            <button type="button" onClick={toggleShow} className="inline-flex w-full items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-sm backdrop-blur sm:w-auto" style={{ background: 'rgb(255 255 255 / 0.12)', color: '#fff' }} data-testid="hero-eye">
              {show ? <EyeOff size={15} /> : <Eye size={15} />} {show ? 'Ocultar valores' : 'Mostrar valores'}
            </button>
          )}
        </div>
      </div>
      <OnboardingChecklist />
      <DupCodesAlert />
      {error && <Alert>{error}</Alert>}
      {!data && !error && <Spinner />}

      {data && (
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {cards.map(({ label, value, icon: Icon, to, tone }) => (
              <Link key={label} to={to}>
                <Card className="h-full p-4 transition hover:border-brand-500">
                  <div className={`mb-3 inline-flex rounded-lg p-2 ${tone}`}><Icon size={20} /></div>
                  <p className="text-2xl font-semibold sm:text-3xl">{value}</p>
                  <p className="text-xs text-slate-500 sm:text-sm">{label}</p>
                </Card>
              </Link>
            ))}
          </div>

          {current && <DashboardAnalytics tenantId={current.tenant.id} show={show && !!data.kpis_allowed} onShow={() => !show && toggleShow()} can={(m) => ok(m)} />}

          <div className="grid gap-3 lg:grid-cols-2">
            {ok('agenda') ? <Card className="p-4">
              <div className="mb-3 flex items-center justify-between">
                <p className="font-medium">Hoje</p>
                <Link to="/agenda" className="text-sm text-brand-600 hover:underline">Ver agenda</Link>
              </div>
              {today.length === 0 ? (
                <p className="py-4 text-center text-sm text-slate-500">Nenhum compromisso para hoje.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {today.map((t, i) => (
                    <li key={i}>
                      <Link to={t.to} className="flex gap-3 rounded-lg p-2 hover:bg-slate-50">
                        <span className={`w-12 shrink-0 font-semibold ${t.kind === 'order' ? 'text-violet-700' : 'text-brand-700'}`}>{fmtTime(t.at)}</span>
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">{t.title}</span>
                          {t.sub && <span className="block truncate text-xs text-slate-500">{clientName.get(t.sub)}</span>}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card> : ok('sales') ? <Card className="p-4" data-testid="dash-sales-today">
              <div className="mb-3 flex items-center justify-between">
                <p className="font-medium">Vendas de hoje</p>
                <Link to="/vendas/caixa" className="text-sm text-brand-600 hover:underline">Abrir caixa</Link>
              </div>
              {(() => {
                const done = salesToday.filter((x) => x.status !== 'cancelled')
                if (!done.length) return <p className="py-4 text-center text-sm text-slate-500">Nenhuma venda hoje ainda.</p>
                return (
                  <>
                    <div className="mb-2 flex items-baseline justify-between rounded-lg bg-slate-50 px-3 py-2">
                      <span className="text-sm text-slate-500">{done.length} {done.length === 1 ? 'venda' : 'vendas'}</span>
                      <span className="text-lg font-semibold">{show ? brl(done.reduce((t, x) => t + Number(x.total), 0)) : '••••'}</span>
                    </div>
                    <ul className="flex flex-col gap-1">
                      {done.slice(0, 5).map((x) => (
                        <li key={x.id} className="flex items-center gap-3 rounded-lg p-2 text-sm">
                          <span className="w-12 shrink-0 font-semibold text-brand-700">{fmtTime(x.created_at)}</span>
                          <span className="min-w-0 flex-1 truncate">Venda nº {x.number}{x.client_id && clientName.get(x.client_id) ? ` · ${clientName.get(x.client_id)}` : ''}</span>
                          <span className="font-medium">{show ? brl(Number(x.total)) : '••••'}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )
              })()}
            </Card> : (access('agenda') === 'locked' || access('sales') === 'locked') ? (
              <Link to="/empresa/planos">
                <Card className="flex h-full items-center gap-3 border-dashed p-4 text-sm text-slate-500 hover:border-brand-500" data-testid="dash-plan-lock">
                  <Lock size={18} className="shrink-0 text-amber-600" /> {access('agenda') === 'locked' ? 'A agenda' : 'A frente de caixa'} faz parte dos planos pagos. Toque para ver os planos.
                </Card>
              </Link>
            ) : <Card className="p-4"><div className="flex items-center gap-2 font-medium"><ShoppingCart size={18} className="text-slate-400" /> Tudo em dia</div><p className="mt-1 text-sm text-slate-500">Os atalhos do seu ramo ficam no menu.</p></Card>}

            {ok('quotes') && <Card className="p-4">
              <div className="mb-3 flex items-center justify-between">
                <p className="font-medium">Aguardando o cliente</p>
                <Link to="/clientes/orcamentos" className="text-sm text-brand-600 hover:underline">Ver todos</Link>
              </div>
              {pending.length === 0 ? (
                <p className="py-4 text-center text-sm text-slate-500">Nenhum orçamento pendente.</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {pending.map((q) => {
                    const expired = !!q.valid_until && q.valid_until < localDate()
                    return (
                      <li key={q.id}>
                        <Link to="/clientes/orcamentos" className="flex items-center justify-between gap-3 rounded-lg p-2 hover:bg-slate-50">
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium">Nº {q.number} · {q.title}</span>
                            <span className="block truncate text-xs text-slate-500">{clientName.get(q.client_id)}</span>
                          </span>
                          <span className="flex shrink-0 flex-col items-end gap-0.5">
                            <span className="text-sm font-semibold">{brl(Number(q.total))}</span>
                            {expired && <Badge tone={QUOTE_STATUS.expired.tone}>{QUOTE_STATUS.expired.label}</Badge>}
                          </span>
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              )}
            </Card>}
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-sm font-medium text-slate-600">Resultados do mês</p>
              {data.kpis_allowed ? (
                <button type="button" onClick={toggleShow} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100" aria-label={show ? 'Ocultar valores' : 'Mostrar valores'} data-testid="kpi-eye">
                  {show ? <EyeOff size={16} /> : <Eye size={16} />} {show ? 'Ocultar' : 'Mostrar'}
                </button>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs text-slate-400"><Lock size={13} /> Visível só para quem tem permissão</span>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-3" data-testid="kpis">
              {[
                { label: 'Recebido no mês', icon: DollarSign, tone: 'bg-emerald-50 text-emerald-600', v: data.revenue_month == null ? null : brl(Number(data.revenue_month)) },
                { label: 'Aprovados no mês', icon: CheckCircle2, tone: 'bg-brand-50 text-brand-600', v: data.quotes_approved_month == null ? null : String(data.quotes_approved_month) },
                { label: 'Clientes (total)', icon: Users, tone: 'bg-slate-100 text-slate-600', v: data.clients_total == null ? null : String(data.clients_total) },
              ].map(({ label, icon: Icon, tone, v }) => (
                <Card key={label} className="flex items-center gap-4 p-4">
                  <div className={`rounded-lg p-3 ${tone}`}><Icon size={22} /></div>
                  <div>
                    <p className="text-sm text-slate-500">{label}</p>
                    <p className="text-xl font-semibold tracking-wide">{v != null && show ? v : <span className="text-slate-300">••••</span>}</p>
                  </div>
                </Card>
              ))}
            </div>
          </div>

        </div>
      )}
    </>
  )
}
