import { useEffect, useState } from 'react'
import { Boxes, Check, Layers } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { MODULE_LABEL } from '../lib/format'
import { useAuth } from '../auth/AuthProvider'
import { SEGMENT_LIST, segmentAdds, segmentOf, type SegmentId } from '../lib/segments'
import { Alert, Badge, Button, Card, Field, Modal, Select, Spinner } from './ui'

export const CORE_MODULES = ['clients', 'quotes', 'orders', 'contracts', 'agenda', 'finance', 'stock', 'sales', 'chat'] as const
type Mod = (typeof CORE_MODULES)[number]
const MOD_DESC: Record<Mod, string> = {
  clients: 'Cadastro de clientes, bens e histórico',
  quotes: 'Orçamentos com link de aprovação',
  orders: 'Ordens de serviço, fechamento e recibo',
  contracts: 'Contratos, modelos e planos para clientes',
  agenda: 'Agenda da equipe e lembretes',
  finance: 'Contas a pagar e receber, cobranças',
  stock: 'Produtos, estoque, leitor e compras',
  sales: 'Frente de caixa (PDV)',
  chat: 'Atendimento WhatsApp com filas, transferência e notas',
}
const FREE: Mod[] = ['clients', 'orders', 'contracts', 'quotes']
type OverrideState = 'plan' | 'on' | 'off'

interface TenantMods { id: string; name: string; plan: string; segment: string; extra_segments: string[]; module_overrides: Record<string, boolean> }

/** Admin → empresa → Módulos: ramo principal, ramos adicionais e módulos liberados/bloqueados. */
export function TenantModulesModal({ tenantId, tenantName, onClose }: { tenantId: string; tenantName: string; onClose: (changed?: boolean) => void }) {
  const [t, setT] = useState<TenantMods | null>(null)
  const [segment, setSegment] = useState('geral')
  const [extras, setExtras] = useState<string[]>([])
  const [over, setOver] = useState<Record<string, OverrideState>>({})
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const { rules } = useAuth()

  useEffect(() => {
    supabase.from('tenants').select('id, name, plan, segment, extra_segments, module_overrides').eq('id', tenantId).maybeSingle().then(({ data, error }) => {
      if (error || !data) return setErr(error?.message ?? 'Empresa não encontrada')
      const d = data as TenantMods
      setT(d); setSegment(d.segment || 'geral'); setExtras(d.extra_segments ?? [])
      setOver(Object.fromEntries(CORE_MODULES.map((m) => [m, m in (d.module_overrides ?? {}) ? (d.module_overrides[m] ? 'on' : 'off') : 'plan'])))
    })
  }, [tenantId])

  async function save() {
    setBusy(true); setErr('')
    const overrides = Object.fromEntries(Object.entries(over).filter(([, v]) => v !== 'plan').map(([k, v]) => [k, v === 'on']))
    const { error } = await supabase.rpc('admin_set_tenant_modules', { p_tenant: tenantId, p_segment: segment, p_extra_segments: extras.filter((x) => x !== segment), p_overrides: overrides })
    setBusy(false)
    if (error) return setErr(error.message)
    onClose(true)
  }

  const planAllows = (m: Mod) => { const l = t ? rules.plan_modules[t.plan] : undefined; return l ? l.includes(m) : true }
  return (
    <Modal open title={`Módulos · ${tenantName}`} onClose={() => onClose()}>
      {!t ? (err ? <Alert>{err}</Alert> : <Spinner />) : (
        <div className="flex flex-col gap-5" data-testid="tenant-modules">
          <div>
            <p className="mb-1 flex items-center gap-2 text-sm font-semibold"><Layers size={16} className="text-brand-600" /> Ramo de atividade</p>
            <Field label="Ramo principal (nomes, menu e Central seguem este)">
              <Select value={segment} onChange={(e) => { setSegment(e.target.value); setExtras((x) => x.filter((s) => s !== e.target.value)) }} data-testid="tm-segment">
                {SEGMENT_LIST.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </Select>
            </Field>
            <p className="mb-2 mt-3 text-sm text-slate-600">Ramos adicionais: a empresa passa a ter também os campos, tipos de OS, bens e campos de produto desses ramos.</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {SEGMENT_LIST.filter((s) => s.id !== segment).map((s) => {
                const on = extras.includes(s.id)
                return (
                  <label key={s.id} className={`flex cursor-pointer gap-2 rounded-lg border p-2.5 text-sm ${on ? 'border-brand-500 bg-brand-50' : 'border-slate-200 hover:bg-slate-50'}`}>
                    <input type="checkbox" className="mt-0.5 h-4 w-4" checked={on} onChange={(e) => setExtras((x) => (e.target.checked ? [...x, s.id] : x.filter((y) => y !== s.id)))} data-testid={`tm-extra-${s.id}`} />
                    <span className="min-w-0"><span className="block font-medium">{s.label}</span><span className="block text-xs text-slate-500">{segmentAdds(s).join(' · ') || s.description}</span></span>
                  </label>
                )
              })}
            </div>
          </div>

          <div>
            <p className="mb-1 flex items-center gap-2 text-sm font-semibold"><Boxes size={16} className="text-brand-600" /> Módulos</p>
            <p className="mb-2 text-xs text-slate-500">"Pelo plano" segue o plano contratado ({t.plan}). Liberado ou bloqueado vale para esta empresa, independente do plano.</p>
            <div className="flex flex-col divide-y divide-slate-100 rounded-lg border border-slate-200">
              {CORE_MODULES.map((m) => (
                <div key={m} className="flex flex-col gap-2 p-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-sm"><b>{MODULE_LABEL[m]}</b><span className="block text-xs text-slate-500">{MOD_DESC[m]}</span></span>
                  <div className="flex overflow-hidden rounded-lg border border-slate-200 text-xs" role="radiogroup" aria-label={MODULE_LABEL[m]}>
                    {(['plan', 'on', 'off'] as OverrideState[]).map((v) => (
                      <button key={v} type="button" role="radio" aria-checked={over[m] === v} onClick={() => setOver({ ...over, [m]: v })} data-testid={`tm-${m}-${v}`}
                        className={`px-2.5 py-1.5 ${over[m] === v ? (v === 'off' ? 'bg-red-600 text-white' : v === 'on' ? 'bg-emerald-600 text-white' : 'bg-slate-700 text-white') : 'bg-white text-slate-600 hover:bg-slate-50'}`}>
                        {v === 'plan' ? `Pelo plano${planAllows(m) ? ' (sim)' : ' (não)'}` : v === 'on' ? 'Liberado' : 'Bloqueado'}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
          {err && <Alert>{err}</Alert>}
          <Button onClick={save} loading={busy} data-testid="tm-save"><Check size={16} /> Salvar módulos da empresa</Button>
        </div>
      )}
    </Modal>
  )
}

/** Aba Módulos do admin: catálogo de módulos e ramos, com quantas empresas usam cada um. */
export function ModulesCatalog() {
  const [u, setU] = useState<{ segments: Record<string, number>; extras: Record<string, number>; overrides: Record<string, { on: number; off: number }> } | null>(null)
  useEffect(() => { supabase.rpc('admin_module_usage').then(({ data }) => setU((data as typeof u) ?? { segments: {}, extras: {}, overrides: {} })) }, [])
  if (!u) return <Spinner />
  return (
    <div className="flex flex-col gap-4" data-testid="modules-catalog">
      <Card className="p-5">
        <p className="mb-1 flex items-center gap-2 font-semibold"><Boxes size={18} className="text-brand-600" /> Módulos do sistema</p>
        <p className="mb-3 text-sm text-slate-500">No plano Grátis ficam liberados só Clientes, Orçamentos, Ordens de serviço e Contratos. Para liberar ou bloquear um módulo numa empresa específica, use o botão "Módulos" dela na aba Empresas.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {CORE_MODULES.map((m) => (
            <div key={m} className="rounded-lg border border-slate-200 p-3 text-sm">
              <div className="flex items-center justify-between gap-2"><b>{MODULE_LABEL[m]}</b>{FREE.includes(m) ? <Badge tone="green">No grátis</Badge> : <Badge>Planos pagos</Badge>}</div>
              <p className="text-xs text-slate-500">{MOD_DESC[m]}</p>
              {(u.overrides[m]?.on || u.overrides[m]?.off) ? <p className="mt-1 text-xs text-slate-600">{u.overrides[m]?.on ? `${u.overrides[m].on} empresa(s) com liberação especial` : ''}{u.overrides[m]?.on && u.overrides[m]?.off ? ' · ' : ''}{u.overrides[m]?.off ? `${u.overrides[m].off} bloqueada(s)` : ''}</p> : null}
            </div>
          ))}
        </div>
      </Card>
      <Card className="p-5">
        <p className="mb-1 flex items-center gap-2 font-semibold"><Layers size={18} className="text-brand-600" /> Ramos de atividade</p>
        <p className="mb-3 text-sm text-slate-500">Cada ramo traz seus campos, tipos de OS, bens do cliente e campos de produto. Um ramo pode ser o principal de uma empresa ou ser somado a outra como adicional.</p>
        <div className="flex flex-col divide-y divide-slate-100">
          {SEGMENT_LIST.map((s) => (
            <div key={s.id} className="flex flex-col gap-1 py-2.5 text-sm sm:flex-row sm:items-start sm:justify-between">
              <span className="min-w-0"><b>{s.label}</b>{s.retail && <span className="ml-1"><Badge tone="blue">Comércio</Badge></span>}<span className="block text-xs text-slate-500">{segmentAdds(segmentOf(s.id as SegmentId)).join(' · ') || s.description}</span></span>
              <span className="shrink-0 text-xs text-slate-600">{u.segments[s.id] ?? 0} principal · {u.extras[s.id] ?? 0} adicional</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}
