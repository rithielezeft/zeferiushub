import { waPlanAllowed } from './WhatsAppIntegration'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, Circle, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { Card } from './ui'

interface Step { key: string; label: string; to: string; done: boolean }

/** Primeiros passos da empresa (só para dono/admin, some quando tudo estiver feito ou ao fechar). */
export function OnboardingChecklist() {
  const { current, can, segment } = useAuth()
  const key = current ? `zh.onboarding.hide.${current.tenant.id}` : ''
  const [hidden, setHidden] = useState(() => { try { return !!key && localStorage.getItem(key) === '1' } catch { return false } })
  const [steps, setSteps] = useState<Step[] | null>(null)
  const admin = can('owner', 'admin')

  useEffect(() => {
    if (!current || !admin || hidden) return
    const t = current.tenant.id
    const one = (table: string) => supabase.from(table).select('id').eq('tenant_id', t).limit(1).then(({ data }) => (data ?? []).length > 0)
    Promise.all([
      supabase.from('tenants').select('document, phone').eq('id', t).maybeSingle().then(({ data }) => !!(data as { document?: string; phone?: string } | null)?.document || !!(data as { phone?: string } | null)?.phone),
      one('clients'),
      segment.retail ? one('products') : one('service_orders'),
      supabase.rpc('list_payment_providers', { p_tenant: t }).then(({ data }) => Array.isArray(data) && data.length > 0),
      supabase.from('memberships').select('user_id').eq('tenant_id', t).limit(2).then(({ data }) => (data ?? []).length > 1),
      supabase.rpc('get_integration', { p_tenant: t, p_provider: 'whatsapp' }).then(({ data }) => !!(data as { has_key?: boolean } | null)?.has_key),
    ]).then(([company, client, first, pay, team, wa]) => setSteps([
      { key: 'company', label: 'Complete os dados da empresa (CNPJ, telefone, logo)', to: '/empresa/dados', done: company },
      { key: 'client', label: 'Cadastre ou importe seus clientes', to: '/clientes/novo', done: client },
      segment.retail
        ? { key: 'first', label: 'Cadastre ou importe seus produtos', to: '/estoque/produtos', done: first }
        : { key: 'first', label: `Abra a primeira ${segment.orderLabel.toLowerCase()}`, to: '/clientes/ordens?novo=1', done: first },
      { key: 'pay', label: 'Escolha como receber (Pix, cartão, boleto)', to: '/empresa/recebimentos', done: pay },
      { key: 'team', label: 'Convide sua equipe', to: '/empresa/equipe', done: team },
      ...(waPlanAllowed(current.tenant.plan) ? [{ key: 'wa', label: 'Conecte o WhatsApp da empresa', to: '/empresa/integracoes', done: wa }] : []),
    ]))
  }, [current, admin, hidden, segment])

  if (!admin || hidden || !steps || steps.every((s) => s.done)) return null
  const done = steps.filter((s) => s.done).length
  const hide = () => { try { localStorage.setItem(key, '1') } catch { /* sem armazenamento */ } setHidden(true) }

  return (
    <Card className="p-4 mb-4" data-testid="onboarding">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div><p className="font-semibold">Primeiros passos</p><p className="text-xs text-slate-500">{done} de {steps.length} concluídos</p></div>
        <button onClick={hide} className="text-slate-400 hover:text-slate-600" aria-label="Ocultar primeiros passos"><X size={18} /></button>
      </div>
      <div className="mb-3 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-600" style={{ width: `${(done / steps.length) * 100}%` }} /></div>
      <ul className="grid gap-1 sm:grid-cols-2">
        {steps.map((s) => (
          <li key={s.key}>
            <Link to={s.to} className={`flex items-center gap-2 rounded-lg p-2 text-sm hover:bg-slate-50 ${s.done ? 'text-slate-400 line-through' : ''}`}>
              {s.done ? <CheckCircle2 size={16} className="shrink-0 text-emerald-600" /> : <Circle size={16} className="shrink-0 text-slate-300" />}{s.label}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  )
}
