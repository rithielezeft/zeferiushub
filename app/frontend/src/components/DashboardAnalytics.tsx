import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Activity, Boxes, Crown, Flame, Lock, MessagesSquare, PieChart, Sparkles, TrendingDown, TrendingUp, Trophy, UserPlus, Users, Wrench } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { brl } from '../lib/format'
import { Avatar } from './UserBits'
import { AreaChart, Columns, Donut, Funnel, HBars, Heatmap, Legend, Ring, Sparkline, StackBar, VIZ } from './Charts'
import { Card, Spinner } from './ui'

interface Day { d: string; received: number | null; expenses: number | null; sales: number | null; orders_done: number; orders_new: number; clients_new: number }
export interface Analytics {
  money: boolean
  days: Day[]
  heat: { w: number; h: number; n: number }[]
  orders_status: Record<string, number>
  funnel: { quotes: number; approved: number; orders: number; done: number; paid: number }
  month: { this: number; last: number; last_same_day: number; expenses: number } | null
  aging: { future: number; d30: number; d60: number; d60p: number } | null
  top_clients: { name: string; total: number }[] | null
  payments: Record<string, number> | null
  stock: { products: number; low: number; out: number; value: number | null }
  chat: { open: number; today: number }
  team: { name: string; avatar: string | null; done: number }[]
}

const PAY_LABEL: Record<string, string> = { dinheiro: 'Dinheiro', pix: 'Pix', credito: 'Crédito', debito: 'Débito', fiado: 'A prazo', outro: 'Outro' }
const STATUS: { key: string; label: string; color: string }[] = [
  { key: 'open', label: 'Abertas', color: VIZ[0] },
  { key: 'scheduled', label: 'Agendadas', color: VIZ[6] },
  { key: 'in_progress', label: 'Em andamento', color: VIZ[3] },
  { key: 'done', label: 'Concluídas', color: VIZ[2] },
  { key: 'cancelled', label: 'Canceladas', color: VIZ[7] },
]
const sum = (a: (number | null)[]) => a.reduce<number>((s, v) => s + Number(v ?? 0), 0)

function Panel({ title, icon: Icon, action, children, className = '', testid }: { title: string; icon: typeof Activity; action?: ReactNode; children: ReactNode; className?: string; testid?: string }) {
  return (
    <Card className={`flex flex-col gap-4 p-4 sm:p-5 ${className}`} data-testid={testid}>
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold text-slate-700"><Icon size={16} className="text-slate-400" /> {title}</p>
        {action}
      </div>
      {children}
    </Card>
  )
}

/** Cobre um gráfico de valores quando o "olho" está fechado ou a pessoa não tem permissão. */
function Veil({ locked, onShow }: { locked: boolean; onShow?: () => void }) {
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-white/40 backdrop-blur-[1px]">
      {locked ? (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs text-slate-500 shadow ring-1 ring-slate-200"><Lock size={12} /> Valores visíveis só para quem tem permissão</span>
      ) : (
        <button onClick={onShow} className="rounded-full bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow ring-1 ring-slate-200 hover:bg-slate-50">Mostrar valores</button>
      )}
    </div>
  )
}

export function DashboardAnalytics({ tenantId, show, onShow, can }: { tenantId: string; show: boolean; onShow: () => void; can: (m: 'finance' | 'orders' | 'stock' | 'sales' | 'chat' | 'quotes' | 'clients') => boolean }) {
  const [days, setDays] = useState(30)
  const [a, setA] = useState<Analytics | null>(null)
  const [err, setErr] = useState(false)

  useEffect(() => {
    setErr(false)
    supabase.rpc('dashboard_analytics', { p_tenant: tenantId, p_days: days }).then(({ data, error }) => {
      if (error) { console.warn('dashboard_analytics', error.message); setErr(true); return }
      setA(data as Analytics)
    })
  }, [tenantId, days])

  if (err) return null
  if (!a) return <Card className="p-6"><Spinner /></Card>

  const dates = a.days.map((d) => d.d)
  const money = a.money
  const masked = !money || !show
  const received = a.days.map((d) => Number(d.received ?? 0) + Number(d.sales ?? 0))
  const expenses = a.days.map((d) => Number(d.expenses ?? 0))
  const inTotal = sum(received), outTotal = sum(expenses)
  const m = a.month
  const delta = m && m.last_same_day > 0 ? ((m.this - m.last_same_day) / m.last_same_day) * 100 : null
  const pays = Object.entries(a.payments ?? {}).filter(([, v]) => Number(v) > 0).sort((x, y) => Number(y[1]) - Number(x[1]))
  const statusItems = STATUS.map((s) => ({ ...s, value: Number(a.orders_status[s.key] ?? 0) }))
  const ordersTotal = statusItems.reduce((s, i) => s + i.value, 0)
  const funnel = [
    { label: 'Orçamentos', value: a.funnel.quotes },
    { label: 'Aprovados', value: a.funnel.approved },
    { label: 'Ordens', value: a.funnel.orders },
    { label: 'Concluídas', value: a.funnel.done },
    { label: 'Recebidas', value: a.funnel.paid },
  ]
  const aging = a.aging
  const heatTotal = a.heat.reduce((s, c) => s + Number(c.n), 0)
  const peak = a.heat.reduce<{ w: number; h: number; n: number } | null>((best, c) => (!best || c.n > best.n ? c : best), null)
  const DOWL = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']
  const podium = a.team.slice(0, 3)
  const val = (v: number) => (masked ? '••••' : brl(v))

  const tiles = [
    { show: can('orders'), label: 'Ordens novas', value: sum(a.days.map((d) => d.orders_new)), icon: Wrench, spark: a.days.map((d) => d.orders_new), color: VIZ[0] },
    { show: can('orders'), label: 'Ordens concluídas', value: sum(a.days.map((d) => d.orders_done)), icon: Sparkles, spark: a.days.map((d) => d.orders_done), color: VIZ[2] },
    { show: can('clients'), label: 'Clientes novos', value: sum(a.days.map((d) => d.clients_new)), icon: UserPlus, spark: a.days.map((d) => d.clients_new), color: VIZ[6] },
    { show: can('chat'), label: 'Atendimentos abertos', value: a.chat.open, icon: MessagesSquare, sub: `${a.chat.today} hoje`, color: VIZ[5] },
  ].filter((t) => t.show)

  return (
    <div className="flex flex-col gap-4" data-testid="analytics">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold text-slate-600"><Activity size={16} /> Painel de desempenho</p>
        <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs" role="radiogroup" aria-label="Período">
          {[7, 30, 90].map((d) => (
            <button key={d} role="radio" aria-checked={days === d} onClick={() => setDays(d)} data-testid={`period-${d}`}
              className={`rounded-md px-3 py-1.5 font-medium ${days === d ? 'bg-slate-900 text-white' : 'text-slate-500 hover:text-slate-800'}`}>{d} dias</button>
          ))}
        </div>
      </div>

      {/* números com minigráfico */}
      {tiles.length > 0 && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {tiles.map((t) => (
            <Card key={t.label} className="relative overflow-hidden p-4">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs text-slate-500">{t.label}</p>
                  <p className="mt-1 text-2xl font-bold tabular-nums">{t.value}</p>
                  {t.sub && <p className="text-xs text-slate-400">{t.sub}</p>}
                </div>
                <span className="rounded-lg p-2" style={{ background: `color-mix(in oklab, ${t.color} 14%, transparent)`, color: t.color }}><t.icon size={18} /></span>
              </div>
              {t.spark && <div className="mt-2"><Sparkline values={t.spark} color={t.color} /></div>}
            </Card>
          ))}
        </div>
      )}

      {/* entradas x saídas + mês */}
      {can('finance') && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Panel title="Entradas e saídas" icon={TrendingUp} className="lg:col-span-2" testid="chart-cashflow"
            action={<Legend items={[{ label: 'Entradas', color: VIZ[0], value: masked ? undefined : ` ${brl(inTotal)}` }, { label: 'Saídas', color: VIZ[1], value: masked ? undefined : ` ${brl(outTotal)}` }]} />}>
            <div className="relative">
              <AreaChart dates={dates} masked={masked} fmt={brl} series={[{ label: 'Entradas', color: VIZ[0], values: received }, { label: 'Saídas', color: VIZ[1], values: expenses }]} />
              {masked && <Veil locked={!money} onShow={onShow} />}
            </div>
          </Panel>
          <Panel title="Este mês" icon={Flame} testid="chart-month">
            <div className="relative flex flex-1 flex-col items-center justify-center gap-3">
              <Ring value={m?.this ?? 0} max={Math.max(m?.last ?? 0, m?.this ?? 0, 1)} size={150} color={delta != null && delta < 0 ? VIZ[1] : VIZ[2]}>
                <span className="text-[11px] text-slate-500">recebido</span>
                <span className="text-lg font-bold tabular-nums">{val(m?.this ?? 0)}</span>
                {delta != null && !masked && (
                  <span className={`mt-0.5 inline-flex items-center gap-0.5 rounded-full px-1.5 text-[11px] font-semibold ${delta >= 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
                    {delta >= 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}{delta >= 0 ? '+' : ''}{delta.toFixed(0)}%
                  </span>
                )}
              </Ring>
              <dl className="grid w-full grid-cols-2 gap-2 text-center text-xs">
                <div className="rounded-lg bg-slate-50 p-2"><dt className="text-slate-500">Mês passado (até hoje)</dt><dd className="font-semibold">{val(m?.last_same_day ?? 0)}</dd></div>
                <div className="rounded-lg bg-slate-50 p-2"><dt className="text-slate-500">Mês passado inteiro</dt><dd className="font-semibold">{val(m?.last ?? 0)}</dd></div>
                <div className="col-span-2 rounded-lg bg-slate-50 p-2"><dt className="text-slate-500">Saídas pagas no mês</dt><dd className="font-semibold">{val(m?.expenses ?? 0)}</dd></div>
              </dl>
              {masked && <Veil locked={!money} onShow={onShow} />}
            </div>
          </Panel>
        </div>
      )}

      {/* calor + funil */}
      <div className={`grid gap-4 ${can('orders') || can('quotes') ? 'lg:grid-cols-5' : ''}`}>
        <Panel title="Quando sua empresa mais se movimenta" icon={Flame} className={can('orders') || can('quotes') ? 'lg:col-span-3' : ''} testid="chart-heat"
          action={peak && peak.n > 0 ? <span className="text-xs text-slate-500">pico: {DOWL[peak.w]} às {peak.h}h</span> : undefined}>
          {heatTotal === 0 ? <p className="py-8 text-center text-sm text-slate-500">Ainda sem movimento nos últimos 90 dias.</p> : <Heatmap cells={a.heat} />}
          <p className="text-[11px] text-slate-400">{can('orders') ? 'Ordens criadas, vendas e mensagens recebidas' : 'Vendas e mensagens recebidas'} nos últimos 90 dias.</p>
        </Panel>
        {(can('orders') || can('quotes')) && (
          <Panel title={can('orders') ? 'Funil do orçamento ao recebimento' : 'Orçamentos aprovados'} icon={PieChart} className="lg:col-span-2" testid="chart-funnel">
            {funnel.every((f) => f.value === 0) ? <p className="py-8 text-center text-sm text-slate-500">Sem orçamentos{can('orders') ? ' ou ordens' : ''} no período.</p> : <Funnel stages={can('orders') ? funnel : funnel.slice(0, 2)} />}
          </Panel>
        )}
      </div>

      {/* ordens, formas de pagamento, a receber */}
      <div className="grid gap-4 lg:grid-cols-3">
        {can('orders') && (
          <Panel title="Ordens de serviço no período" icon={Wrench} testid="chart-orders">
            {ordersTotal === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nenhuma ordem no período.</p> : (
              <>
                <p className="text-3xl font-bold tabular-nums">{ordersTotal}</p>
                <StackBar items={statusItems} />
                <Columns dates={dates} values={a.days.map((d) => d.orders_done)} unit="concluídas" color={VIZ[2]} height={90} />
              </>
            )}
          </Panel>
        )}
        {can('sales') && (
          <Panel title="Formas de pagamento (caixa)" icon={PieChart} testid="chart-payments">
            {pays.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">{money ? 'Nenhuma venda no período.' : 'Valores visíveis só para quem tem permissão.'}</p> : (
              <div className="relative">
                <Donut masked={masked} fmt={brl} size={170} center={{ label: 'Total', value: brl(pays.reduce((s, [, v]) => s + Number(v), 0)) }}
                  items={pays.map(([k, v], i) => ({ label: PAY_LABEL[k] ?? k, value: Number(v), color: VIZ[i % VIZ.length] }))} />
                {masked && <Veil locked={!money} onShow={onShow} />}
              </div>
            )}
          </Panel>
        )}
        {can('finance') && (
          <Panel title="A receber por atraso" icon={TrendingDown} testid="chart-aging">
            <div className="relative">
              <HBars masked={masked} fmt={brl} items={[
                { label: 'A vencer', value: Number(aging?.future ?? 0), color: VIZ[0] },
                { label: 'Até 30 dias de atraso', value: Number(aging?.d30 ?? 0), color: VIZ[3] },
                { label: '31 a 60 dias', value: Number(aging?.d60 ?? 0), color: VIZ[1] },
                { label: 'Mais de 60 dias', value: Number(aging?.d60p ?? 0), color: VIZ[7] },
              ]} />
              {masked && <Veil locked={!money} onShow={onShow} />}
            </div>
            <Link to="/financeiro" className="text-xs font-medium text-brand-600 hover:underline">Abrir financeiro</Link>
          </Panel>
        )}
      </div>

      {/* clientes que mais pagaram + equipe + estoque */}
      <div className="grid gap-4 lg:grid-cols-3">
        {can('finance') && (
          <Panel title="Clientes que mais pagaram" icon={Crown} testid="chart-top">
            {!a.top_clients || a.top_clients.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">{money ? 'Sem recebimentos no período.' : 'Valores visíveis só para quem tem permissão.'}</p> : (
              <div className="relative">
                <HBars masked={masked} fmt={brl} items={a.top_clients.map((c) => ({ label: c.name, value: Number(c.total) }))} />
                {masked && <Veil locked={!money} onShow={onShow} />}
              </div>
            )}
          </Panel>
        )}
        {can('orders') && (
          <Panel title="Destaques da equipe" icon={Trophy} testid="chart-team">
            {podium.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nenhuma ordem concluída com responsável no período.</p> : (
              <>
                <div className="flex items-end justify-center gap-3 pt-2">
                  {[podium[1], podium[0], podium[2]].map((p, i) => p && (
                    <div key={p.name} className="flex w-24 flex-col items-center gap-1.5">
                      <div className="relative">
                        <Avatar src={p.avatar} name={p.name} size={i === 1 ? 60 : 46} ring />
                        {i === 1 && <Crown size={18} className="absolute -top-4 left-1/2 -translate-x-1/2 text-amber-500" />}
                      </div>
                      <span className="max-w-full truncate text-xs font-medium">{p.name.split(' ')[0]}</span>
                      <div className="viz-rise flex w-full items-start justify-center rounded-t-lg pt-1 text-sm font-bold text-white"
                        style={{ height: i === 1 ? 70 : i === 0 ? 50 : 36, background: i === 1 ? VIZ[0] : i === 0 ? VIZ[6] : VIZ[2] }}>{p.done}</div>
                    </div>
                  ))}
                </div>
                {a.team.length > 3 && (
                  <ul className="flex flex-col gap-1 border-t border-slate-100 pt-2 text-xs">
                    {a.team.slice(3, 8).map((p, i) => (
                      <li key={p.name} className="flex items-center gap-2"><span className="w-4 text-slate-400">{i + 4}º</span><Avatar src={p.avatar} name={p.name} size={20} /><span className="flex-1 truncate">{p.name}</span><b>{p.done}</b></li>
                    ))}
                  </ul>
                )}
                <p className="text-[11px] text-slate-400">Ordens concluídas por responsável.</p>
              </>
            )}
          </Panel>
        )}
        {can('stock') && (
          <Panel title="Estoque" icon={Boxes} testid="chart-stock">
            <div className="flex items-center gap-4">
              <Ring value={Math.max(0, a.stock.products - a.stock.low - a.stock.out)} max={Math.max(1, a.stock.products)} size={104} color={VIZ[2]}>
                <span className="text-xl font-bold">{a.stock.products}</span>
                <span className="text-[10px] text-slate-500">produtos</span>
              </Ring>
              <ul className="flex flex-1 flex-col gap-2 text-sm">
                <li className="flex justify-between"><span className="text-slate-500">Abaixo do mínimo</span><b className={a.stock.low ? 'text-amber-700' : ''}>{a.stock.low}</b></li>
                <li className="flex justify-between"><span className="text-slate-500">Zerados</span><b className={a.stock.out ? 'text-red-700' : ''}>{a.stock.out}</b></li>
                <li className="flex justify-between"><span className="text-slate-500">Valor (custo)</span><b>{a.stock.value == null ? '••••' : val(Number(a.stock.value))}</b></li>
              </ul>
            </div>
            <Link to="/estoque/produtos" className="text-xs font-medium text-brand-600 hover:underline">Ver estoque</Link>
          </Panel>
        )}
        {!can('stock') && can('chat') && (
          <Panel title="Atendimento" icon={Users}>
            <p className="text-3xl font-bold">{a.chat.open}</p>
            <p className="text-sm text-slate-500">conversas abertas · {a.chat.today} começaram hoje</p>
            <Link to="/atendimento" className="text-xs font-medium text-brand-600 hover:underline">Abrir atendimento</Link>
          </Panel>
        )}
      </div>
    </div>
  )
}
