import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Download, Package, Receipt, ShoppingBag, TrendingUp, Undo2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { brl, localDate } from '../lib/format'
import { saveFile } from '../lib/download'
import { AreaChart, HBars } from '../components/Charts'
import { Alert, Card, Field, Input, PageHeader, Select, Spinner } from '../components/ui'

interface SalesReportData {
  totals: { count: number; gross: number; discount: number; net: number; avg_ticket: number; items: number; returned_value: number; cost: number; cancelled_count: number; cancelled_value: number }
  by_day: { day: string; count: number; total: number }[]
  by_hour: { hour: number; count: number; total: number }[]
  by_weekday: { dow: number; count: number; total: number }[]
  top_products: { key: string; description: string; qty: number; total: number; profit: number }[]
  by_category: { category: string; qty: number; total: number }[]
  by_brand?: { brand: string; qty: number; total: number }[]
  by_seller: { seller: string; count: number; total: number; avg_ticket: number }[]
  by_method: Record<string, number>
}
const METHOD_LABEL: Record<string, string> = { dinheiro: 'Dinheiro', pix: 'Pix', credito: 'Crédito', debito: 'Débito', fiado: 'A prazo', vale: 'Vale-compra', outro: 'Outro' }
const DOW = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']
type Preset = 'today' | '7d' | 'month' | 'prev' | 'custom'

function rangeOf(p: Preset, custom: { from: string; to: string }): [string, string] {
  const d = new Date(), iso = (x: Date) => x.toLocaleDateString('sv-SE')
  if (p === 'today') return [localDate(), localDate()]
  if (p === '7d') { const a = new Date(d); a.setDate(a.getDate() - 6); return [iso(a), iso(d)] }
  if (p === 'month') return [iso(new Date(d.getFullYear(), d.getMonth(), 1)), iso(new Date(d.getFullYear(), d.getMonth() + 1, 0))]
  if (p === 'prev') return [iso(new Date(d.getFullYear(), d.getMonth() - 1, 1)), iso(new Date(d.getFullYear(), d.getMonth(), 0))]
  return [custom.from, custom.to]
}

/** Relatório de vendas do caixa: o que mais vende, quem vende, em que horário e o ticket médio. */
export default function SalesReport({ embedded = false }: { embedded?: boolean } = {}) {
  const { current } = useAuth()
  const [preset, setPreset] = useState<Preset>('month')
  const [custom, setCustom] = useState(() => ({ from: localDate().slice(0, 8) + '01', to: localDate() }))
  const [data, setData] = useState<SalesReportData | null>(null)
  const [err, setErr] = useState('')
  const [from, to] = rangeOf(preset, custom)

  const load = useCallback(async () => {
    if (!current || !from || !to) return
    setErr(''); setData(null)
    const { data, error } = await supabase.rpc('sales_report', { p_tenant: current.tenant.id, p_from: from, p_to: to })
    if (error) return setErr(error.message.replace(/^.*?ERROR:\s*/, ''))
    setData(data as SalesReportData)
  }, [current, from, to])
  useEffect(() => { load() }, [load])

  async function exportCsv() {
    if (!data) return
    const n = (v: number) => Number(v).toFixed(2).replace('.', ',')
    const lines = ['Produto;Quantidade;Vendido;Lucro bruto', ...data.top_products.map((p) => `${p.description.replace(/;/g, ',')};${Number(p.qty)};${n(p.total)};${n(p.profit)}`)]
    await saveFile(`vendas-${from}-a-${to}.csv`, new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' })).catch((e) => setErr((e as Error).message))
  }

  const t = data?.totals
  const profit = t ? Number(t.net) - Number(t.returned_value) - Number(t.cost) : 0
  const margin = t && Number(t.net) > 0 ? Math.round((profit / Number(t.net)) * 100) : 0
  const peak = data?.by_hour.reduce<{ hour: number; count: number } | null>((m, h) => (!m || Number(h.count) > m.count ? { hour: h.hour, count: Number(h.count) } : m), null)

  return (
    <>
      {!embedded && <PageHeader title="Relatório de vendas" subtitle="O que mais vende, quem vende e em que horário"
        action={<Link to="/vendas/caixa" className="inline-flex items-center gap-1.5 text-sm text-brand-600 hover:underline"><ArrowLeft size={16} /> Frente de caixa</Link>} />}
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <Field label="Período">
          <Select value={preset} onChange={(e) => setPreset(e.target.value as Preset)} data-testid="sr-preset">
            <option value="today">Hoje</option><option value="7d">Últimos 7 dias</option><option value="month">Este mês</option><option value="prev">Mês passado</option><option value="custom">Escolher datas</option>
          </Select>
        </Field>
        {preset === 'custom' && (
          <>
            <Field label="De"><Input type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} /></Field>
            <Field label="Até"><Input type="date" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} /></Field>
          </>
        )}
        <button onClick={exportCsv} disabled={!data?.top_products.length} className="ml-auto inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium hover:bg-slate-50 disabled:opacity-50"><Download size={16} /> Planilha de produtos</button>
      </div>
      {err && <Alert>{err}</Alert>}
      {!data && !err && <Spinner />}
      {data && t && (
        <div className="flex flex-col gap-4" data-testid="sales-report">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile icon={Receipt} tone="text-brand-600 bg-brand-50" label="Vendido (líquido)" value={brl(Number(t.net))} sub={`${t.count} ${Number(t.count) === 1 ? 'venda' : 'vendas'} · desconto ${brl(Number(t.discount))}`} testid="sr-net" />
            <Tile icon={ShoppingBag} tone="text-violet-600 bg-violet-50" label="Ticket médio" value={brl(Number(t.avg_ticket))} sub={`${Number(t.items).toLocaleString('pt-BR')} peças vendidas`} testid="sr-ticket" />
            <Tile icon={TrendingUp} tone="text-emerald-600 bg-emerald-50" label="Lucro bruto" value={brl(profit)} sub={`margem de ${margin}% (preço − custo)`} testid="sr-profit" />
            <Tile icon={Undo2} tone="text-red-600 bg-red-50" label="Devoluções e cancelamentos" value={brl(Number(t.returned_value) + Number(t.cancelled_value))} sub={`${t.cancelled_count} ${Number(t.cancelled_count) === 1 ? 'venda cancelada' : 'vendas canceladas'}`} testid="sr-returns" />
          </div>

          <Card className="p-4">
            <p className="mb-3 font-medium">Vendido por dia</p>
            <AreaChart dates={data.by_day.map((d) => d.day)} series={[{ label: 'Vendido', color: 'var(--viz-1)', values: data.by_day.map((d) => Number(d.total)) }]} height={200} fmt={brl} />
          </Card>

          <div className="grid gap-3 lg:grid-cols-2">
            <Card className="p-4">
              <p className="mb-1 font-medium">Produtos mais vendidos</p>
              <p className="mb-3 text-xs text-slate-500">Já descontadas as devoluções.</p>
              {data.top_products.length === 0 ? <Empty /> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm" data-testid="sr-products">
                    <thead><tr className="border-b border-slate-200 text-left text-xs text-slate-500"><th className="py-1.5 font-medium">Produto</th><th className="py-1.5 text-right font-medium">Qtd.</th><th className="py-1.5 text-right font-medium">Vendido</th><th className="py-1.5 text-right font-medium">Lucro</th></tr></thead>
                    <tbody>
                      {data.top_products.map((p, i) => (
                        <tr key={p.key} className="border-b border-slate-100">
                          <td className="py-2 pr-2"><span className="mr-1.5 text-xs text-slate-400">{i + 1}.</span>{p.description}</td>
                          <td className="py-2 text-right">{Number(p.qty).toLocaleString('pt-BR')}</td>
                          <td className="py-2 text-right font-medium">{brl(Number(p.total))}</td>
                          <td className={`py-2 text-right ${Number(p.profit) < 0 ? 'text-red-600' : 'text-slate-600'}`}>{brl(Number(p.profit))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
            <Card className="p-4">
              <p className="mb-3 font-medium">Vendas por vendedor</p>
              {data.by_seller.length === 0 ? <Empty /> : (
                <HBars fmt={brl} items={data.by_seller.map((s) => ({ label: s.seller, value: Number(s.total), sub: `${s.count} vendas · ticket ${brl(Number(s.avg_ticket))}` }))} />
              )}
              <p className="mb-3 mt-5 font-medium">Por categoria</p>
              {data.by_category.length === 0 ? <Empty /> : <HBars fmt={brl} color="var(--viz-7)" items={data.by_category.map((c) => ({ label: c.category, value: Number(c.total), sub: `${Number(c.qty).toLocaleString('pt-BR')} peças` }))} />}
              {(data.by_brand ?? []).some((b) => b.brand !== 'Sem marca') && <>
                <p className="mb-3 mt-5 font-medium">Por marca</p>
                <div data-testid="sr-brands"><HBars fmt={brl} color="var(--viz-5)" items={(data.by_brand ?? []).map((b) => ({ label: b.brand, value: Number(b.total), sub: `${Number(b.qty).toLocaleString('pt-BR')} peças` }))} /></div>
              </>}
            </Card>
            <Card className="p-4">
              <p className="mb-1 font-medium">Horários de movimento</p>
              <p className="mb-3 text-xs text-slate-500">{peak ? `Pico às ${String(peak.hour).padStart(2, '0')}h.` : 'Sem vendas no período.'} Bom para montar a escala da equipe.</p>
              {data.by_hour.length === 0 ? <Empty /> : <HBars fmt={(v) => `${v} ${v === 1 ? 'venda' : 'vendas'}`} color="var(--viz-3)" items={data.by_hour.map((h) => ({ label: `${String(h.hour).padStart(2, '0')}h`, value: Number(h.count), sub: brl(Number(h.total)) }))} />}
            </Card>
            <Card className="p-4">
              <p className="mb-3 font-medium">Dias da semana</p>
              {data.by_weekday.length === 0 ? <Empty /> : <HBars fmt={brl} color="var(--viz-4)" items={data.by_weekday.map((w) => ({ label: DOW[w.dow], value: Number(w.total), sub: `${w.count} vendas` }))} />}
              <p className="mb-3 mt-5 font-medium">Formas de pagamento</p>
              {Object.keys(data.by_method).length === 0 ? <Empty /> : <HBars fmt={brl} items={Object.entries(data.by_method).sort((a, b) => Number(b[1]) - Number(a[1])).map(([k, v]) => ({ label: METHOD_LABEL[k] ?? k, value: Number(v) }))} />}
            </Card>
          </div>
        </div>
      )}
    </>
  )
}

const Empty = () => <p className="flex items-center justify-center gap-2 py-6 text-sm text-slate-500"><Package size={16} /> Nenhuma venda no período.</p>

function Tile({ icon: Icon, tone, label, value, sub, testid }: { icon: typeof Receipt; tone: string; label: string; value: string; sub: string; testid: string }) {
  return (
    <Card className="p-4">
      <div className={`mb-2 inline-flex rounded-lg p-2 ${tone}`}><Icon size={18} /></div>
      <p className="text-lg font-semibold sm:text-xl" data-testid={testid}>{value}</p>
      <p className="text-xs font-medium text-slate-600">{label}</p>
      <p className="text-xs text-slate-400">{sub}</p>
    </Card>
  )
}
