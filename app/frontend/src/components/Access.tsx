import type { ReactNode } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { Lock, Sparkles } from 'lucide-react'
import { useAuth } from '../auth/AuthProvider'
import type { ItemKey, Module } from '../lib/supabase'
import { MODULE_LABEL, PLAN_LABEL, fmtDate } from '../lib/format'
import { freeDeadlines } from '../pages/Plans'
import { Card } from './ui'

/** Mostra a página se o usuário tiver acesso; oferta de plano se o plano não incluir; volta à Central se não tiver permissão. */
export function RequireModule({ module, children }: { module: Module; children: ReactNode }) {
  const { access } = useAuth()
  const a = access(module)
  if (a === 'none') return <Navigate to="/" replace />
  if (a === 'locked') return <Upsell title={MODULE_LABEL[module]} />
  return <>{children}</>
}

export function Upsell({ title, text }: { title: string; text?: string }) {
  return (
    <Card className="mx-auto mt-6 flex max-w-md flex-col items-center gap-3 px-6 py-10 text-center">
      <div className="rounded-full bg-amber-50 p-3 text-amber-600"><Lock size={24} /></div>
      <p className="text-lg font-semibold">{title} está disponível nos planos pagos</p>
      <p className="text-sm text-slate-500">{text ?? 'Contrate um plano para liberar este módulo e todos os recursos da plataforma.'}</p>
      <Link to="/empresa/planos" className="mt-2 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700">
        <Sparkles size={16} /> Ver planos
      </Link>
    </Card>
  )
}

/** Faixa no topo para contas no plano grátis. */
export function FreeBanner() {
  const { isFree, current, can, trialUntil } = useAuth()
  if (!current) return null
  if (trialUntil) {
    // teste grátis do plano Profissional (15 dias)
    const d = freeDeadlines(trialUntil)
    const urgent = d.daysToBlock <= 2
    return (
      <div className={`flex flex-col gap-2 px-4 py-2 text-sm sm:flex-row sm:items-center sm:justify-between ${urgent ? 'bg-red-600 text-white' : 'bg-violet-600 text-white'}`} data-testid="trial-banner">
        <p><Sparkles size={14} className="mr-1 inline" /> <b>Teste grátis do plano {PLAN_LABEL[current.tenant.plan]}</b>: {d.daysToBlock > 0 ? <>faltam <b>{d.daysToBlock} dia{d.daysToBlock > 1 ? 's' : ''}</b> (até {fmtDate(d.block)})</> : <>termina hoje</>}. Contrate um plano para continuar sem interrupção.</p>
        {can('owner', 'admin') && <Link to="/empresa/planos" className="inline-flex shrink-0 items-center justify-center gap-1 rounded-lg bg-white px-3 py-1.5 font-semibold text-violet-700"><Sparkles size={14} /> Escolher plano</Link>}
      </div>
    )
  }
  if (!isFree) {
    // plano pago perto de vencer: faixa discreta para renovar
    const until = (current.tenant as { plan_paid_until?: string | null }).plan_paid_until
    const left = until ? Math.ceil((new Date(until).getTime() - Date.now()) / 86_400_000) : null
    if (left == null || left > 7 || !can('owner', 'admin')) return null
    return (
      <div className="flex items-center justify-center gap-3 bg-slate-900 px-4 py-2 text-xs text-white sm:text-sm" data-testid="renew-banner" style={{ background: '#0f172a', color: '#fff' }}>
        <span>{left <= 0 ? 'Seu plano vence hoje' : `Seu plano vence em ${left} dia${left > 1 ? 's' : ''}`}</span>
        <Link to="/empresa/planos" className="font-semibold underline underline-offset-2" style={{ color: '#fbbf24' }}>Renovar agora</Link>
      </div>
    )
  }
  const d = freeDeadlines(current.tenant.trial_ends_at)
  const urgent = d.daysToBlock <= 1
  return (
    <div className={`flex flex-col gap-2 px-4 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between ${urgent ? 'bg-red-600 text-white' : 'bg-amber-100 text-amber-900'}`}>
      <p>
        <b>Acesso limitado.</b> Para ter acesso total, contrate um plano.{' '}
        {d.daysToBlock > 0
          ? <>Sua conta será bloqueada em <b>{d.daysToBlock} dia{d.daysToBlock > 1 ? 's' : ''}</b> ({fmtDate(d.block)}) e excluída com todos os dados em {fmtDate(d.del)}.</>
          : <>Sua conta será bloqueada hoje e excluída com todos os dados em {fmtDate(d.del)}.</>}
      </p>
      <Link to="/empresa/planos" className={`inline-flex shrink-0 items-center justify-center gap-1 rounded-lg px-3 py-1.5 font-medium ${urgent ? 'bg-white text-red-700' : 'bg-amber-900 text-white'}`}>
        <Sparkles size={14} /> Ver planos
      </Link>
    </div>
  )
}

/** Página liberada por um item/configuração (valores, relatórios, dados da empresa…). */
export function RequirePerm({ perm: key, min = 'view', children }: { perm: ItemKey; min?: 'view' | 'edit'; children: ReactNode }) {
  const { perm } = useAuth()
  const l = perm(key)
  if (l === 'none' || (min === 'edit' && l !== 'edit')) return <Navigate to="/" replace />
  return <>{children}</>
}
