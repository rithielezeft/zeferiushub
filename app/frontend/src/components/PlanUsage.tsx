import { useEffect, useState } from 'react'
import { CalendarClock, ClipboardList, Crown, Package, RefreshCw, ShoppingCart, Users, UsersRound } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { PLAN_LABEL, fmtDate } from '../lib/format'
import { freeDeadlines } from '../pages/Plans'
import { Card } from './ui'

interface Usage { plan: string; status: string; trial_ends_at: string | null; paid_until: string | null; users: number; user_limit: number; clients: number; products: number; orders_month: number; sales_month: number }

const daysTo = (iso: string) => Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000)

/** "Minha assinatura": plano, vencimento e uso (usuários, clientes, produtos, movimento do mês). */
export function PlanUsage() {
  const { current, isFree } = useAuth()
  const [u, setU] = useState<Usage | null>(null)
  useEffect(() => { if (current) supabase.rpc('plan_usage', { p_tenant: current.tenant.id }).then(({ data }) => setU(data as Usage)) }, [current])
  if (!current || !u) return null
  const free = isFree
  const end = free ? freeDeadlines(u.trial_ends_at).block.toISOString() : u.paid_until
  const left = end ? daysTo(end) : null
  const pctUsers = Math.min(100, Math.round((u.users / Math.max(1, u.user_limit)) * 100))
  const tiles = [
    { icon: Users, label: 'Usuários', value: `${u.users}`, of: `/ ${u.user_limit}`, pct: pctUsers, warn: pctUsers >= 100 },
    { icon: UsersRound, label: 'Clientes', value: String(u.clients), of: '/ ∞', pct: 100, full: true },
    { icon: Package, label: 'Produtos', value: String(u.products), of: '/ ∞', pct: 100, full: true },
    { icon: ClipboardList, label: 'OS no mês', value: String(u.orders_month) },
    { icon: ShoppingCart, label: 'Vendas no mês', value: String(u.sales_month) },
  ]
  return (
    <Card className="mb-5 overflow-hidden p-0" data-testid="plan-usage">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 px-5 py-4">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl text-white" style={{ background: 'linear-gradient(135deg, #2f6fed, #6a4ce2)' }}><Crown size={20} /></span>
        <div className="mr-auto">
          <p className="flex items-center gap-2 font-semibold">Plano {PLAN_LABEL[current.tenant.plan]}
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${u.status === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{u.status === 'active' ? 'Ativo' : u.status === 'trial' ? 'Em teste' : u.status}</span>
          </p>
          <p className="text-xs text-slate-500">Acompanhe o uso da sua assinatura</p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 p-5 sm:grid-cols-3 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 p-3">
          <p className="flex items-center gap-1.5 text-xs text-slate-500"><CalendarClock size={14} /> {free ? 'Acesso até' : 'Vencimento'}</p>
          <p className="mt-1 text-xl font-bold">{end ? fmtDate(end) : '—'}</p>
        </div>
        <div className="rounded-xl border border-slate-200 p-3">
          <p className="flex items-center gap-1.5 text-xs text-slate-500"><RefreshCw size={14} /> {free ? 'Restam' : 'Renovação em'}</p>
          <p className={`mt-1 text-xl font-bold ${left != null && left <= 5 ? 'text-red-600' : ''}`} data-testid="plan-days-left">{left == null ? '—' : left <= 0 ? 'Hoje' : `${left} dia${left > 1 ? 's' : ''}`}</p>
        </div>
        {tiles.map((t) => (
          <div key={t.label} className="rounded-xl border border-slate-200 p-3">
            <p className="flex items-center gap-1.5 text-xs text-slate-500"><t.icon size={14} /> {t.label}</p>
            <p className="mt-1 text-xl font-bold">{t.value} {t.of && <span className="text-sm font-normal text-slate-400">{t.of}</span>}</p>
            {t.pct != null && (
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
                <div className={`h-full rounded-full ${t.warn ? 'bg-amber-500' : t.full ? 'bg-emerald-500' : 'bg-brand-600'}`} style={{ width: `${Math.max(4, t.pct)}%` }} />
              </div>
            )}
          </div>
        ))}
      </div>
    </Card>
  )
}
