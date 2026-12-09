import { SupportContactCard } from '../components/SupportContact'
import { PlanUsage } from '../components/PlanUsage'
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Clock, Copy, ExternalLink, Lock, RefreshCw } from 'lucide-react'
import { supabase, type Plan } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { PLAN_LABEL, brl, daysUntil, fmtDate } from '../lib/format'
import { api } from '../lib/api'
import { qrDataUrl } from '../lib/qr'
import { Alert, Button, Card, PageHeader } from '../components/ui'

export interface PlatformPlan {
  plan: Exclude<Plan, 'gratis'>; name: string; who: string; price_monthly: number; price_yearly: number | null
  user_limit: number; features: string[]; highlight: boolean; active: boolean; position: number; api_access?: boolean
}

/** Planos e preços definidos pelo admin da plataforma. */
export function usePlatformPlans(includeInactive = false) {
  const [plans, setPlans] = useState<PlatformPlan[] | null>(null)
  const reload = useCallback(async () => {
    let q = supabase.from('platform_plans').select('*').order('position')
    if (!includeInactive) q = q.eq('active', true)
    const { data } = await q
    setPlans((data as PlatformPlan[]) ?? [])
  }, [includeInactive])
  useEffect(() => { reload() }, [reload])
  return { plans, reload }
}

interface Checkout {
  request_id: string; plan: Plan; cycle: 'monthly' | 'yearly'; amount: number; created_at: string
  charge: { id: string; provider: string; status: string; public_token: string; pix_code: string | null; pix_qr_base64: string | null; payment_url: string | null; error: string | null } | null
}

/** Datas do plano grátis: bloqueio no fim do teste, exclusão 4 dias depois. */
export function freeDeadlines(trialEndsAt: string | null) {
  const block = trialEndsAt
  const del = trialEndsAt ? new Date(new Date(trialEndsAt).getTime() + 4 * 86400000).toISOString() : null
  return { block, del, daysToBlock: daysUntil(block), daysToDelete: daysUntil(del) }
}

export default function Plans({ blocked = false }: { blocked?: boolean }) {
  const { current, can, signOut, refresh, trialUntil } = useAuth()
  const { plans } = usePlatformPlans()
  const [cycle, setCycle] = useState<'monthly' | 'yearly'>('monthly')
  const [checkout, setCheckout] = useState<Checkout | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const isOwner = can('owner', 'admin')
  const d = freeDeadlines(current?.tenant.trial_ends_at ?? null)

  const loadCheckout = useCallback(async () => {
    if (!current || !isOwner) return
    const { data } = await supabase.rpc('my_plan_checkout', { p_tenant: current.tenant.id })
    setCheckout((data as Checkout | null) ?? null)
  }, [current, isOwner])
  useEffect(() => { loadCheckout() }, [loadCheckout])

  async function buy(plan: Plan) {
    if (!current) return
    setBusy(plan)
    setError('')
    const { data, error } = await supabase.rpc('buy_plan', { p_tenant: current.tenant.id, p_plan: plan, p_cycle: cycle })
    if (error) { setBusy(''); return setError(error.message || 'Não foi possível iniciar a contratação.') }
    const res = data as { charge: { id: string; needs_backend: boolean } | null }
    if (res.charge?.needs_backend) {
      try {
        await api(`/api/tenants/${current.tenant.id}/plan-checkout/${res.charge.id}`, { method: 'POST' })
      } catch (e) {
        setError((e as Error).message)
      }
    }
    setBusy('')
    loadCheckout()
  }

  async function checkPaid() {
    await loadCheckout()
    await refresh()
  }

  // plano grátis ou teste grátis do Profissional (sem pagamento)
  const isFreePlan = current?.tenant.plan === 'gratis' || (!!current?.tenant.trial_ends_at && !current?.tenant.plan_paid_until && current?.tenant.status !== 'active')
  const paidUntil = current?.tenant.plan_paid_until
  const ch = checkout?.charge
  const qr = ch?.pix_qr_base64 ? `data:image/png;base64,${ch.pix_qr_base64}` : ch?.pix_code ? qrDataUrl(ch.pix_code) : null
  const hasYearly = (plans ?? []).some((p) => p.price_yearly)

  return (
    <div className={blocked ? 'mx-auto max-w-5xl p-4 sm:p-8' : ''}>
      {blocked ? (
        <div className="mb-6 rounded-2xl bg-slate-900 p-6 text-white">
          <div className="flex items-center gap-2 text-amber-300"><Lock size={18} /> <span className="text-sm font-medium">{isFreePlan ? 'Período gratuito encerrado' : 'Plano vencido'}</span></div>
          <h1 className="mt-2 text-2xl font-semibold">Escolha um plano para continuar usando {current?.tenant.name}</h1>
          {isFreePlan && (
            <p className="mt-2 text-sm text-slate-300">
              Seu acesso está bloqueado. Se nenhum plano for contratado até <b className="text-white">{fmtDate(d.del)}</b>, a conta e todos os dados
              (clientes, ordens de serviço, contratos e orçamentos) serão excluídos automaticamente.
            </p>
          )}
        </div>
      ) : (
        <PageHeader title="Planos" subtitle={trialUntil ? `Você está testando o plano ${PLAN_LABEL[current!.tenant.plan]} grátis até ${fmtDate(trialUntil)}` : current?.tenant.plan === 'gratis' ? 'Você está no plano grátis, com acesso limitado' : `Seu plano atual: ${current ? PLAN_LABEL[current.tenant.plan] : ''}${paidUntil ? ` · pago até ${fmtDate(paidUntil)}` : ''}`} />
      )}

      {!blocked && <PlanUsage />}
      {!blocked && isFreePlan && (
        <div className="mb-5" data-testid="trial-plan-note"><Alert kind="info">{trialUntil ? <>Seu teste grátis tem todos os recursos do plano {PLAN_LABEL[current!.tenant.plan]}. </> : null}O acesso será bloqueado em {fmtDate(d.block)} e a conta excluída em {fmtDate(d.del)} se nenhum plano for contratado.</Alert></div>
      )}
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {!isOwner && <div className="mb-5"><Alert kind="info">Só o dono ou um administrador da empresa pode contratar um plano.</Alert></div>}

      {checkout && (
        <Card className="mb-5 p-5" data-testid="plan-checkout">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            {qr && ch?.status === 'pending' && <img src={qr} alt="QR Code Pix do plano" className="h-44 w-44 self-center rounded-lg border border-slate-200" />}
            <div className="flex-1">
              <p className="flex items-center gap-2 font-semibold"><Clock size={16} className="text-amber-500" /> Contratação do plano {PLAN_LABEL[checkout.plan]} ({checkout.cycle === 'yearly' ? 'anual' : 'mensal'})</p>
              <p className="mt-1 text-2xl font-bold">{brl(Number(checkout.amount))}</p>
              {!ch ? (
                <p className="mt-2 text-sm text-slate-600">Pedido recebido em {fmtDate(checkout.created_at)}. Vamos entrar em contato para concluir a contratação.</p>
              ) : ch.status === 'error' ? (
                <p className="mt-2 text-sm text-red-600">{ch.error || 'Não foi possível gerar o pagamento. Tente de novo.'}</p>
              ) : (
                <>
                  <p className="mt-2 text-sm text-slate-600">
                    {ch.pix_code ? 'Pague com Pix pelo QR Code ou copia e cola.' : 'Pague pela página de pagamento.'} O acesso completo é liberado assim que o pagamento for confirmado.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {ch.pix_code && <Button variant="secondary" onClick={async () => { try { await navigator.clipboard.writeText(ch.pix_code!); setCopied(true) } catch { /* bloqueado */ } }}><Copy size={16} /> {copied ? 'Copiado!' : 'Copiar Pix'}</Button>}
                    {ch.payment_url && <a href={ch.payment_url} target="_blank" rel="noreferrer" className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-medium text-white"><ExternalLink size={16} /> Pagar agora</a>}
                    <Button variant="ghost" onClick={checkPaid}><RefreshCw size={16} /> Já paguei</Button>
                  </div>
                </>
              )}
            </div>
          </div>
        </Card>
      )}

      {hasYearly && (
        <div className="mb-4 flex justify-center">
          <div className="flex rounded-lg bg-slate-100 p-1 text-sm">
            {(['monthly', 'yearly'] as const).map((c) => (
              <button key={c} onClick={() => setCycle(c)} className={`rounded-md px-4 py-1.5 font-medium ${cycle === c ? 'bg-white shadow-sm' : 'text-slate-500'}`}>{c === 'monthly' ? 'Mensal' : 'Anual'}</button>
            ))}
          </div>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {(plans ?? []).map((p) => {
          const currentPlan = current?.tenant.plan === p.plan && !isFreePlan && current?.tenant.status === 'active'
          const price = cycle === 'yearly' ? p.price_yearly : p.price_monthly
          return (
            <Card key={p.plan} className={`flex flex-col p-5 ${p.highlight ? 'border-brand-500 ring-2 ring-brand-100' : ''}`}>
              {p.highlight && <span className="mb-2 w-fit rounded-full bg-brand-600 px-2 py-0.5 text-xs font-medium text-white">Mais escolhido</span>}
              <p className="text-lg font-semibold">{p.name}</p>
              <p className="text-sm text-slate-500">{p.who}</p>
              <p className="mt-3">
                {price ? <><span className="text-2xl font-semibold">{brl(Number(price))}</span><span className="text-sm text-slate-500">/{cycle === 'yearly' ? 'ano' : 'mês'}</span></> : <span className="text-sm text-slate-400">Só no mensal</span>}
              </p>
              {cycle === 'yearly' && p.price_yearly && <p className="text-xs text-emerald-700">Equivale a {brl(Number(p.price_yearly) / 12)}/mês</p>}
              <ul className="mt-4 flex flex-1 flex-col gap-2 text-sm">
                {p.features.map((f) => <li key={f} className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-emerald-600" /> {f}</li>)}
              </ul>
              <Button
                className="mt-5"
                variant={p.highlight ? 'primary' : 'secondary'}
                disabled={!isOwner || !price || (currentPlan && !blocked)}
                loading={busy === p.plan}
                onClick={() => buy(p.plan)}
              >
                {currentPlan && !blocked ? 'Plano atual' : checkout?.plan === p.plan ? 'Gerar pagamento de novo' : isFreePlan || blocked ? 'Contratar' : 'Mudar para este'}
              </Button>
            </Card>
          )
        })}
      </div>

      {blocked ? (
<>
        <div className="mx-auto mt-6 max-w-md"><SupportContactCard reason={isFreePlan ? 'período gratuito encerrado' : 'plano vencido'} company={current?.tenant.name} /></div>
        <button onClick={signOut} className="mt-6 w-full text-center text-sm text-slate-500 hover:underline">Sair</button>
        </>
      ) : (
        <p className="mt-6 text-center text-sm text-slate-500"><Link to="/" className="text-brand-600 hover:underline">Voltar para a Central</Link></p>
      )}
    </div>
  )
}
