import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, Info } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { brl, cap } from '../lib/format'
import { AreaChart, HBars, Legend } from './Charts'
import { Alert, Card, Spinner } from './ui'

interface Totals { gross: number; fees: number; net_revenue: number; cogs: number; order_costs: number; gross_profit: number; expenses: number; profit: number; margin: number | null; stock_purchases: number; sales_count: number }
interface Result {
  totals: Totals; previous: Totals
  by_method: { method: string; sales: number; gross: number; fee: number; net: number }[]
  by_machine: { machine: string; gross: number; fee: number; net: number; payments: number }[]
  income_by_category: { category: string; total: number; n: number }[]
  expenses_by_category: { category: string; total: number; n: number }[]
  by_day: { day: string; gross: number; fees: number; cogs: number; expenses: number }[]
  top_profit: { description: string; qty: number; revenue: number; cost: number; profit: number }[]
  no_cost_items: number
}
const METHOD: Record<string, string> = { dinheiro: 'Dinheiro', pix: 'Pix', credito: 'Crédito', debito: 'Débito', fiado: 'A prazo', vale: 'Vale-compra', outro: 'Outro' }
const pad = (n: number) => String(n).padStart(2, '0')
const range = (y: number, m: number) => [`${y}-${pad(m + 1)}-01`, `${y}-${pad(m + 1)}-${pad(new Date(y, m + 1, 0).getDate())}`]
const n = (v: unknown) => Number(v ?? 0)
const pl = (k: number, one: string, many: string) => `${k} ${Number(k) === 1 ? one : many}`

/** Financeiro → Resultado: quanto entrou, quanto foi de taxa e de custo, e o lucro real do mês. */
export function FinanceResult() {
  const { current } = useAuth()
  const [ym, setYm] = useState(() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() } })
  const [view, setView] = useState<'bruto' | 'liquido'>('liquido')
  const [data, setData] = useState<Result | null>(null)
  const [err, setErr] = useState('')
  const [from, to] = range(ym.y, ym.m)

  const load = useCallback(async () => {
    if (!current) return
    setData(null); setErr('')
    const { data, error } = await supabase.rpc('finance_result', { p_tenant: current.tenant.id, p_from: from, p_to: to })
    if (error) return setErr(error.message.replace(/^.*?ERROR:\s*/, ''))
    setData(data as Result)
  }, [current, from, to])
  useEffect(() => { load() }, [load])

  const shift = (k: number) => setYm(({ y, m }) => { const d = new Date(y, m + k, 1); return { y: d.getFullYear(), m: d.getMonth() } })
  const label = cap(new Date(ym.y, ym.m, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }))
  const t = data?.totals, prev = data?.previous
  const delta = t && prev && n(prev.profit) !== 0 ? Math.round(((n(t.profit) - n(prev.profit)) / Math.abs(n(prev.profit))) * 100) : null

  // linhas do demonstrativo, na ordem em que o dinheiro "sai" da receita
  const rows = t ? [
    { k: 'gross', label: 'Receita bruta (tudo que entrou)', v: n(t.gross), kind: 'base' as const, hint: 'Vendas do caixa, OS e outras entradas recebidas no mês' },
    { k: 'fees', label: 'Taxas das maquininhas', v: -n(t.fees), kind: 'minus' as const, hint: 'Calculadas em cada venda no cartão/Pix da maquininha' },
    { k: 'net', label: 'Receita líquida', v: n(t.net_revenue), kind: 'sub' as const },
    { k: 'cogs', label: 'Custo das mercadorias vendidas', v: -n(t.cogs), kind: 'minus' as const, hint: 'Custo de cada produto vendido (baixa do custo na venda)' },
    { k: 'oc', label: 'Custos das OS (materiais e terceiros)', v: -n(t.order_costs), kind: 'minus' as const },
    { k: 'gp', label: 'Lucro bruto', v: n(t.gross_profit), kind: 'sub' as const },
    { k: 'exp', label: 'Despesas pagas', v: -n(t.expenses), kind: 'minus' as const, hint: 'Contas pagas no mês (sem compras de estoque, que viram custo ao vender)' },
    { k: 'profit', label: 'Lucro real', v: n(t.profit), kind: 'total' as const },
  ] : []
  const scale = t ? Math.max(1, n(t.gross)) : 1
  const methodTotal = (data?.by_method ?? []).reduce((s, x) => ({ gross: s.gross + n(x.gross), fee: s.fee + n(x.fee), net: s.net + n(x.net) }), { gross: 0, fee: 0, net: 0 })

  return (
    <div className="flex flex-col gap-4" data-testid="finance-result">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-1 items-center justify-between rounded-xl bg-white px-1 ring-1 ring-slate-200 sm:max-w-xs">
          <button onClick={() => shift(-1)} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Mês anterior"><ChevronLeft size={18} /></button>
          <p className="text-sm font-medium">{label}</p>
          <button onClick={() => shift(1)} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Próximo mês"><ChevronRight size={18} /></button>
        </div>
        <div className="inline-flex rounded-xl bg-slate-200/70 p-1 sm:ml-auto" role="tablist" aria-label="Mostrar valores">
          {([['bruto', 'Valor total (bruto)'], ['liquido', 'Já sem as taxas (líquido)']] as const).map(([k, l]) => (
            <button key={k} onClick={() => setView(k)} data-testid={`fr-view-${k}`} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${view === k ? 'bg-white shadow-sm' : 'text-slate-600'}`}>{l}</button>
          ))}
        </div>
      </div>
      {err && <Alert>{err}</Alert>}
      {!data && !err && <Spinner />}

      {data && t && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label={view === 'bruto' ? 'Recebido (bruto)' : 'Recebido (líquido)'} value={brl(view === 'bruto' ? n(t.gross) : n(t.net_revenue))} sub={view === 'bruto' ? `taxas de ${brl(n(t.fees))} ainda não descontadas` : `bruto ${brl(n(t.gross))} − taxas ${brl(n(t.fees))}`} testid="fr-received" />
            <Kpi label="Taxas das maquininhas" value={brl(n(t.fees))} sub={n(t.gross) > 0 ? `${((n(t.fees) / n(t.gross)) * 100).toFixed(1).replace('.', ',')}% do que entrou` : '—'} tone="text-red-700" testid="fr-fees" />
            <Kpi label="Custo das mercadorias" value={brl(n(t.cogs) + n(t.order_costs))} sub={`${pl(t.sales_count, 'venda', 'vendas')} no caixa${n(t.order_costs) > 0 ? ` · OS ${brl(n(t.order_costs))}` : ''}`} tone="text-amber-700" testid="fr-cogs" />
            <Card className={`p-4 ${n(t.profit) < 0 ? 'ring-1 ring-red-200' : 'ring-1 ring-emerald-200'}`}>
              <p className="text-xs font-medium text-slate-600">Lucro real</p>
              <p className={`text-xl font-bold ${n(t.profit) < 0 ? 'text-red-700' : 'text-emerald-700'}`} data-testid="fr-profit">{brl(n(t.profit))}</p>
              <p className="flex items-center gap-1 text-xs text-slate-500">
                {t.margin != null && <span>margem {String(t.margin).replace('.', ',')}%</span>}
                {delta != null && <span className={`inline-flex items-center ${delta >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>· {delta >= 0 ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}{Math.abs(delta)}% vs mês anterior</span>}
              </p>
            </Card>
          </div>

          {data.no_cost_items > 0 && (
            <Alert kind="info"><span className="flex items-start gap-2"><AlertTriangle size={16} className="mt-0.5 shrink-0" /> {data.no_cost_items} {data.no_cost_items === 1 ? 'produto vendido está' : 'produtos vendidos estão'} sem preço de custo no estoque. Sem o custo, o lucro aparece maior do que é: cadastre o custo em Estoque.</span></Alert>
          )}

          <div className="grid gap-3 lg:grid-cols-[1.1fr_1fr]">
            <Card className="p-4">
              <p className="mb-3 font-medium">Do faturamento ao lucro</p>
              <ul className="flex flex-col gap-1.5" data-testid="fr-dre">
                {rows.map((r) => (
                  <li key={r.k} className={`rounded-lg px-2.5 py-2 ${r.kind === 'total' ? (r.v < 0 ? 'bg-red-50' : 'bg-emerald-50') : r.kind === 'sub' ? 'bg-slate-50' : ''}`}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className={`text-sm ${r.kind === 'minus' ? 'pl-3 text-slate-600' : 'font-semibold'}`}>{r.kind === 'minus' ? '− ' : r.kind === 'sub' || r.kind === 'total' ? '= ' : ''}{r.label}</span>
                      <span className={`whitespace-nowrap text-sm ${r.kind === 'minus' ? 'text-red-700' : r.kind === 'total' ? (r.v < 0 ? 'text-base font-bold text-red-700' : 'text-base font-bold text-emerald-700') : 'font-semibold'}`}>{r.kind === 'minus' ? brl(Math.abs(r.v)) : brl(r.v)}</span>
                    </div>
                    {r.kind !== 'total' && <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${r.kind === 'minus' ? 'bg-red-400' : 'bg-slate-500'}`} style={{ width: `${Math.min(100, (Math.abs(r.v) / scale) * 100)}%` }} /></div>}
                    {r.hint && <p className="mt-0.5 text-[11px] text-slate-400">{r.hint}</p>}
                  </li>
                ))}
              </ul>
              {n(t.stock_purchases) > 0 && <p className="mt-3 flex items-start gap-1.5 text-xs text-slate-500"><Info size={13} className="mt-0.5 shrink-0" /> Compras de mercadoria pagas no mês: {brl(n(t.stock_purchases))}. Elas não entram como despesa: o custo de cada peça entra quando ela é vendida.</p>}
            </Card>

            <Card className="p-4">
              <p className="mb-1 font-medium">Recebimentos por forma de pagamento</p>
              <p className="mb-3 text-xs text-slate-500">Vendas do caixa no mês. {view === 'liquido' ? 'Valores já sem a taxa da maquininha.' : 'Valor cobrado do cliente, antes da taxa.'}</p>
              {data.by_method.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nenhuma venda no caixa neste mês.</p> : (
                <table className="w-full text-sm" data-testid="fr-methods">
                  <thead><tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                    <th className="py-1.5 font-medium">Forma</th>
                    <th className={`py-1.5 text-right font-medium ${view === 'bruto' ? 'text-slate-800' : ''}`}>Bruto</th>
                    <th className="py-1.5 text-right font-medium">Taxa</th>
                    <th className={`py-1.5 text-right font-medium ${view === 'liquido' ? 'text-slate-800' : ''}`}>Líquido</th>
                  </tr></thead>
                  <tbody>
                    {data.by_method.map((m) => (
                      <tr key={m.method} className="border-b border-slate-100">
                        <td className="py-2">{METHOD[m.method] ?? m.method}<span className="block text-[11px] text-slate-400">{pl(m.sales, 'venda', 'vendas')}</span></td>
                        <td className={`py-2 text-right ${view === 'bruto' ? 'font-semibold' : 'text-slate-500'}`}>{brl(n(m.gross))}</td>
                        <td className="py-2 text-right text-red-700">{n(m.fee) > 0 ? `− ${brl(n(m.fee))}` : '—'}</td>
                        <td className={`py-2 text-right ${view === 'liquido' ? 'font-semibold' : 'text-slate-500'}`}>{brl(n(m.net))}</td>
                      </tr>
                    ))}
                    <tr className="font-semibold"><td className="py-2">Total</td><td className="py-2 text-right">{brl(methodTotal.gross)}</td><td className="py-2 text-right text-red-700">{methodTotal.fee > 0 ? `− ${brl(methodTotal.fee)}` : '—'}</td><td className="py-2 text-right">{brl(methodTotal.net)}</td></tr>
                  </tbody>
                </table>
              )}
              {data.by_machine.length > 0 && (
                <>
                  <p className="mb-2 mt-4 text-sm font-medium">Por maquininha</p>
                  <ul className="flex flex-col gap-1.5 text-sm" data-testid="fr-machines">
                    {data.by_machine.map((m) => (
                      <li key={m.machine} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5">
                        <span>{m.machine}<span className="block text-[11px] text-slate-400">{pl(m.payments, 'pagamento', 'pagamentos')} · taxa {brl(n(m.fee))}</span></span>
                        <span className="text-right font-semibold">{brl(view === 'bruto' ? n(m.gross) : n(m.net))}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Card>
          </div>

          <Card className="p-4">
            <p className="mb-1 font-medium">Dia a dia</p>
            <p className="mb-2 text-xs text-slate-500">O que entrou e o que sobrou depois de taxas, custo das mercadorias e despesas.</p>
            <div className="mb-2"><Legend items={[{ label: view === 'bruto' ? 'Recebido (bruto)' : 'Recebido (líquido)', color: 'var(--viz-1)' }, { label: 'Lucro do dia', color: 'var(--viz-3)' }]} /></div>
            <AreaChart dates={data.by_day.map((d) => d.day)} height={220} fmt={brl}
              series={[
                { label: view === 'bruto' ? 'Recebido (bruto)' : 'Recebido (líquido)', color: 'var(--viz-1)', values: data.by_day.map((d) => n(d.gross) - (view === 'liquido' ? n(d.fees) : 0)) },
                { label: 'Lucro do dia', color: 'var(--viz-3)', values: data.by_day.map((d) => n(d.gross) - n(d.fees) - n(d.cogs) - n(d.expenses)) },
              ]} />
          </Card>

          <div className="grid gap-3 lg:grid-cols-3">
            <Card className="p-4">
              <p className="mb-3 font-medium">De onde veio o dinheiro</p>
              {data.income_by_category.length === 0 ? <p className="py-4 text-center text-sm text-slate-500">Nada recebido.</p> : <HBars fmt={brl} items={data.income_by_category.map((c) => ({ label: c.category, value: n(c.total), sub: pl(c.n, 'lançamento', 'lançamentos') }))} />}
            </Card>
            <Card className="p-4">
              <p className="mb-3 font-medium">Para onde foi (despesas)</p>
              {data.expenses_by_category.length === 0 ? <p className="py-4 text-center text-sm text-slate-500">Nenhuma despesa paga.</p> : <HBars fmt={brl} color="var(--viz-8)" items={data.expenses_by_category.map((c) => ({ label: c.category, value: n(c.total), sub: pl(c.n, 'lançamento', 'lançamentos') }))} />}
            </Card>
            <Card className="p-4">
              <p className="mb-3 font-medium">Produtos que mais deram lucro</p>
              {data.top_profit.length === 0 ? <p className="py-4 text-center text-sm text-slate-500">Nenhuma venda.</p> : (
                <ul className="flex flex-col gap-1.5 text-sm" data-testid="fr-top-profit">
                  {data.top_profit.map((p) => (
                    <li key={p.description} className="flex justify-between gap-2">
                      <span className="min-w-0 truncate">{p.description}<span className="block text-[11px] text-slate-400">{n(p.qty).toLocaleString('pt-BR')} un. · vendeu {brl(n(p.revenue))} · custo {brl(n(p.cost))}</span></span>
                      <span className={`whitespace-nowrap font-semibold ${n(p.profit) < 0 ? 'text-red-700' : 'text-emerald-700'}`}>{brl(n(p.profit))}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
          <p className="text-xs text-slate-400">Entradas e despesas contam na data em que foram pagas. Custo das mercadorias e taxas contam na data da venda.</p>
        </>
      )}
    </div>
  )
}

function Kpi({ label, value, sub, tone = '', testid }: { label: string; value: string; sub: string; tone?: string; testid: string }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium text-slate-600">{label}</p>
      <p className={`text-xl font-bold ${tone}`} data-testid={testid}>{value}</p>
      <p className="text-xs text-slate-500">{sub}</p>
    </Card>
  )
}
