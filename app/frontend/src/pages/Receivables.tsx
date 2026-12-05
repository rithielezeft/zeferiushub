import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, Search } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { useClientOptions } from '../lib/hooks'
import { brl, fmtDate } from '../lib/format'
import { CHARGE_STATUS, ChargeModal, ChargeViewModal, PROVIDERS, useCanCharge, type Charge } from '../components/Charges'
import { PaymentIntegrations } from '../components/PaymentIntegrations'
import { Badge, Button, Card, Empty, Input, PageHeader, Spinner } from '../components/ui'
import { PosSettingsModal } from '../components/PosSettingsModal'

type Filter = 'all' | Charge['status']
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'Todas' }, { key: 'pending', label: 'Aguardando' }, { key: 'paid', label: 'Pagas' },
  { key: 'cancelled', label: 'Canceladas' }, { key: 'error', label: 'Com erro' },
]

/** Recebimentos: cobranças geradas e formas de receber (Pix, Mercado Pago, InfinitePay, Asaas). */
export default function Receivables() {
  const { current, can } = useAuth()
  const admin = can('owner', 'admin')
  const [params, setParams] = useSearchParams()
  const tab = params.get('aba') === 'formas' && admin ? 'formas' : 'cobrancas'
  const setTab = (t: string) => setParams(t === 'formas' ? { aba: 'formas' } : {}, { replace: true })
  const { clients } = useClientOptions()
  const clientName = useMemo(() => new Map(clients.map((c) => [c.id, c.name])), [clients])
  const canCharge = useCanCharge(false)
  const [rows, setRows] = useState<Charge[] | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [machines, setMachines] = useState(false)
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState(false)
  const [viewing, setViewing] = useState<Charge | null>(null)

  const load = useCallback(async () => {
    if (!current) return
    const { data } = await supabase.from('payment_charges').select('*').eq('tenant_id', current.tenant.id).order('created_at', { ascending: false }).limit(500)
    setRows((data as Charge[]) ?? [])
  }, [current])
  useEffect(() => { load() }, [load])

  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0)
  const all = rows ?? []
  const pendingSum = all.filter((c) => c.status === 'pending').reduce((s, c) => s + Number(c.amount), 0)
  const paidMonth = all.filter((c) => c.status === 'paid' && c.paid_at && new Date(c.paid_at) >= monthStart).reduce((s, c) => s + Number(c.paid_amount ?? c.amount), 0)
  const visible = all.filter((c) => {
    if (filter !== 'all' && c.status !== filter) return false
    const t = q.trim().toLowerCase()
    return !t || c.description.toLowerCase().includes(t) || (clientName.get(c.client_id ?? '') ?? '').toLowerCase().includes(t) || String(c.number) === t
  })

  return (
    <>
      <PageHeader
        title="Recebimentos"
        subtitle="Cobranças enviadas aos clientes e formas de receber"
        action={tab === 'cobrancas' && canCharge && <Button onClick={() => setCreating(true)} className="w-full sm:w-auto"><Plus size={18} /> Nova cobrança</Button>}
      />
      {admin && (
        <div className="mb-4 flex gap-1 border-b border-slate-200">
          {[['cobrancas', 'Cobranças'], ['formas', 'Formas de recebimento']].map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} className={`border-b-2 px-3 pb-2 text-sm font-medium ${tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500'}`}>{l}</button>
          ))}
        </div>
      )}

      {tab === 'formas' ? <>
        <Card className="mb-4 flex flex-col gap-3 p-4 sm:flex-row sm:items-center" data-testid="machines-card">
          <div className="flex-1">
            <p className="font-semibold">Maquininhas de cartão e cupom</p>
            <p className="text-sm text-slate-500">Mercado Pago Point integrada ao caixa, maquininhas de outras marcas com taxa por venda e a notinha impressa.</p>
          </div>
          <Button variant="secondary" onClick={() => setMachines(true)} data-testid="machines-open">Configurar maquininhas</Button>
        </Card>
        <PaymentIntegrations />
        {machines && <PosSettingsModal onClose={() => setMachines(false)} />}
      </> : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Card className="p-4"><p className="text-xs text-slate-500">Aguardando pagamento</p><p className="text-lg font-semibold">{brl(pendingSum)}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Recebido no mês</p><p className="text-lg font-semibold text-emerald-700">{brl(paidMonth)}</p></Card>
          </div>
          <div className="mb-3 flex gap-2 overflow-x-auto pb-1">
            {FILTERS.map((f) => (
              <button key={f.key} onClick={() => setFilter(f.key)} className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium ${filter === f.key ? 'bg-brand-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>{f.label}</button>
            ))}
          </div>
          <div className="relative mb-4">
            <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input placeholder="Buscar por descrição, cliente ou número" value={q} onChange={(e) => setQ(e.target.value)} className="pl-10" />
          </div>
          {!rows ? <Spinner /> : visible.length === 0 ? (
            <Empty title={all.length ? 'Nenhuma cobrança neste filtro' : 'Nenhuma cobrança ainda'}
              text={all.length ? undefined : 'Gere cobranças ao fechar uma OS, no Financeiro ou aqui. O cliente recebe Pix ou link de pagamento pelo WhatsApp.'} />
          ) : (
            <Card className="divide-y divide-slate-100">
              {visible.map((c) => (
                <button key={c.id} onClick={() => setViewing(c)} className="flex w-full items-center justify-between gap-3 p-3 text-left hover:bg-slate-50">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">Nº {c.number} · {c.description}</span>
                    <span className="block truncate text-xs text-slate-500">
                      {[clientName.get(c.client_id ?? ''), PROVIDERS[c.provider].short, fmtDate(c.created_at.slice(0, 10))].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-sm font-semibold">{brl(Number(c.amount))}</span>
                    <Badge tone={CHARGE_STATUS[c.status].tone}>{CHARGE_STATUS[c.status].label}</Badge>
                  </span>
                </button>
              ))}
            </Card>
          )}
        </>
      )}

      {creating && <ChargeModal description="" pickClient={clients} onClose={(c) => { setCreating(false); if (c) load() }} />}
      {viewing && <ChargeViewModal charge={viewing} clientPhone={clients.find((x) => x.id === viewing.client_id)?.phone} onClose={(c) => { setViewing(null); if (c) load() }} />}
    </>
  )
}
