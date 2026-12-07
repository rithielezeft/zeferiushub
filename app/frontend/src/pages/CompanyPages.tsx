import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Calendar, Check, ClipboardList, FileSignature, FileText, Layers, Lock, MessagesSquare, Package, RotateCcw, ShoppingCart, Sparkles, Users, Wallet } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { ALL_MODULES, SEGMENT_LIST, segmentAdds, segmentModules, segmentOf, type ModuleKey } from '../lib/segments'
import { Alert, Button, Card, PageHeader } from '../components/ui'

const INFO: Record<ModuleKey, { label: string; desc: string; icon: typeof Users }> = {
  clients: { label: 'Clientes', desc: 'Cadastro e ficha dos clientes', icon: Users },
  orders: { label: 'Ordens de serviço', desc: 'Atendimentos com técnico, custos e recibo', icon: ClipboardList },
  quotes: { label: 'Orçamentos', desc: 'Propostas enviadas para aprovação', icon: FileText },
  contracts: { label: 'Contratos e planos', desc: 'Contratos e mensalidades dos clientes', icon: FileSignature },
  agenda: { label: 'Agenda', desc: 'Compromissos e visitas da equipe', icon: Calendar },
  finance: { label: 'Financeiro', desc: 'Contas a receber e a pagar', icon: Wallet },
  stock: { label: 'Estoque', desc: 'Produtos, entradas e saídas', icon: Package },
  sales: { label: 'Frente de caixa', desc: 'Vendas no balcão e caixa', icon: ShoppingCart },
  chat: { label: 'Atendimento (WhatsApp)', desc: 'Conversas com os clientes', icon: MessagesSquare },
}

/** A empresa escolhe as páginas que usa e soma ramos de atividade (planos Negócios e Empresarial). */
export default function CompanyPages() {
  const { current, segment, refresh, isPlatformAdmin, rules } = useAuth()
  const primary = segmentOf(current?.tenant.segment)
  const allowedPlan = isPlatformAdmin || ['negocios', 'empresarial'].includes(current?.tenant.plan ?? '')
  const [pages, setPages] = useState<Record<string, boolean>>({})
  const [extras, setExtras] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  useEffect(() => {
    setPages({ ...(current?.tenant.page_settings ?? {}) })
    setExtras([...(current?.tenant.extra_segments ?? [])])
  }, [current])

  // padrão do ramo considerando os ramos somados na tela (antes de salvar)
  const defaults = useMemo(() => {
    const ids = [primary.id, ...extras]
    return new Set(ids.flatMap((id) => rules.segment_modules[id] ?? segmentModules(segmentOf(id))))
  }, [primary.id, extras, rules])
  const isOn = (m: ModuleKey) => pages[m] ?? defaults.has(m)
  const toggle = (m: ModuleKey) => {
    const next = !isOn(m)
    setPages((p) => { const c = { ...p }; if (next === defaults.has(m)) delete c[m]; else c[m] = next; return c })
  }

  async function save() {
    if (!current) return
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc('set_company_pages', { p_tenant: current.tenant.id, p_pages: pages, p_extra_segments: extras })
    setBusy(false)
    if (error) return setMsg({ kind: 'error', text: error.message.replace(/^.*?ERROR:\s*/, '') })
    await refresh()
    setMsg({ kind: 'success', text: 'Páginas atualizadas. O menu já mostra as novas escolhas.' })
  }

  return (
    <>
      <PageHeader title="Páginas e ramos" subtitle={`Ramo principal: ${primary.label}`} />
      {!allowedPlan && (
        <Card className="mb-5 flex flex-col gap-3 border-amber-200 bg-amber-50 p-5 sm:flex-row sm:items-center" data-testid="pages-locked">
          <Lock className="shrink-0 text-amber-600" />
          <p className="flex-1 text-sm text-amber-900">
            O sistema já mostra só as páginas do seu ramo. Para <b>ligar páginas de outros ramos</b> ou <b>somar ramos</b> (ex.: oficina que também vende peças no balcão), contrate o plano <b>Negócios</b> ou <b>Empresarial</b>.
          </p>
          <Link to="/empresa/planos" className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700"><Sparkles size={16} /> Ver planos</Link>
        </Card>
      )}
      {msg && <div className="mb-4"><Alert kind={msg.kind}>{msg.text}</Alert></div>}

      <Card className="mb-5 p-5">
        <p className="mb-1 font-semibold">Páginas do sistema</p>
        <p className="mb-4 text-sm text-slate-500">Ligue só o que a empresa usa. As desligadas somem do menu, da Central e da busca para todos.</p>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="pages-grid">
          {ALL_MODULES.map((m) => {
            const on = isOn(m)
            const custom = pages[m] !== undefined
            const I = INFO[m].icon
            return (
              <button key={m} type="button" disabled={!allowedPlan} onClick={() => toggle(m)} data-testid={`page-${m}`} aria-pressed={on}
                className={`flex items-start gap-3 rounded-xl border p-3 text-left transition disabled:cursor-not-allowed ${on ? 'border-brand-500 bg-brand-50' : 'border-slate-200 opacity-70 hover:opacity-100'} ${!allowedPlan ? 'hover:opacity-70' : ''}`}>
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${on ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-500'}`}><I size={18} /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-sm font-medium">{m === 'orders' ? segment.orderPlural : INFO[m].label}{on && <Check size={14} className="text-brand-600" />}</span>
                  <span className="block text-xs text-slate-500">{INFO[m].desc}</span>
                  <span className={`mt-1 inline-block rounded px-1.5 text-[10px] font-semibold ${custom ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-500'}`}>
                    {custom ? (on ? 'Ligada pela empresa' : 'Desligada pela empresa') : defaults.has(m) ? 'Padrão do ramo' : 'Fora do ramo'}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
        {allowedPlan && Object.keys(pages).length > 0 && (
          <button type="button" onClick={() => setPages({})} className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"><RotateCcw size={12} /> Voltar ao padrão do ramo</button>
        )}
      </Card>

      <Card className="mb-5 p-5">
        <p className="mb-1 flex items-center gap-2 font-semibold"><Layers size={16} /> Somar outros ramos</p>
        <p className="mb-4 text-sm text-slate-500">Traz os campos, tipos de atendimento, bens do cliente e páginas de outro ramo, sem perder os do seu.</p>
        <div className="grid gap-2 sm:grid-cols-2" data-testid="extra-segments">
          {SEGMENT_LIST.filter((s) => s.id !== primary.id).map((s) => {
            const on = extras.includes(s.id)
            return (
              <label key={s.id} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${on ? 'border-brand-500 bg-brand-50' : 'border-slate-200'} ${!allowedPlan ? 'cursor-not-allowed opacity-70' : ''}`}>
                <input type="checkbox" className="mt-0.5 h-4 w-4" disabled={!allowedPlan} checked={on} onChange={() => setExtras((x) => (on ? x.filter((i) => i !== s.id) : [...x, s.id]))} data-testid={`extra-${s.id}`} />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{s.label}</span>
                  <span className="block text-xs text-slate-500">{segmentAdds(segmentOf(s.id)).join(' · ') || s.description}</span>
                </span>
              </label>
            )
          })}
        </div>
      </Card>

      {allowedPlan && <Button onClick={save} loading={busy} data-testid="pages-save">Salvar páginas e ramos</Button>}
    </>
  )
}
