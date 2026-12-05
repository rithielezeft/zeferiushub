import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Download, Eye, Lock, LockOpen, Settings2, TrendingDown, TrendingUp, Wallet,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { brl, cap, fmtDateTime, num } from '../lib/format'
import { saveFile } from '../lib/download'
import { BILLS, CASH_DEFAULTS, useCashSettings, type CashSettings } from '../lib/cash'
import { AreaChart, DivergingColumns, HBars } from './Charts'
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, Select, Spinner } from './ui'

const METHOD_LABEL: Record<string, string> = { dinheiro: 'Dinheiro', pix: 'Pix', credito: 'Crédito', debito: 'Débito', fiado: 'A prazo', vale: 'Vale-compra', outro: 'Outro' }

interface Movement { kind: 'supply' | 'withdrawal'; amount: number; reason: string | null; created_at: string }
export interface CashRow {
  id: string; number: number; status: 'open' | 'closed'; operator: string; opened_by: string; closer: string | null
  opened_at: string; closed_at: string | null; opening_amount: number; expected_amount: number | null; counted_amount: number | null
  difference: number | null; sales_total: number; sales_count: number
  summary: { by_method?: Record<string, number>; change?: number; supplies?: number; withdrawals?: number; refunds_cash?: number; cancelled_count?: number } | null
  count_detail: Record<string, number> | null; notes: string | null
  review_status: 'pending' | 'ok' | null; reviewer: string | null; reviewed_at: string | null; review_note: string | null
  movements: Movement[]
}
interface Report {
  sessions: CashRow[]
  totals: { sessions: number; open: number; closed: number; sold: number; sales_count: number; shortage: number; shortage_count: number; overage: number; overage_count: number; exact_count: number; net: number; pending_review: number; withdrawals: number; supplies: number }
  by_day: { day: string; sold: number; shortage: number; overage: number; sessions: number }[]
  by_operator: { user_id: string; operator: string; sessions: number; sold: number; shortage: number; shortage_count: number; overage: number; net: number }[]
  by_method: Record<string, number>
  operators: { id: string; name: string }[]
}

const pad = (n: number) => String(n).padStart(2, '0')
const monthRange = (y: number, m: number) => [`${y}-${pad(m + 1)}-01`, `${y}-${pad(m + 1)}-${pad(new Date(y, m + 1, 0).getDate())}`]
const errMsg = (m: string) => m.replace(/^.*?ERROR:\s*/, '')

/** Texto da diferença: falta, sobra ou batendo. */
export function DiffBadge({ value, status }: { value: number | null; status?: string }) {
  if (status === 'open' || value == null) return <Badge tone="blue">Aberto</Badge>
  const v = Number(value)
  if (v === 0) return <Badge tone="green">Batendo</Badge>
  return v < 0 ? <Badge tone="red">Falta {brl(-v)}</Badge> : <Badge tone="amber">Sobra {brl(v)}</Badge>
}

/** Financeiro → Caixas: todos os caixas abertos e fechados, falta/sobra, gráficos e conferência. */
export function CashReport() {
  const { current, can } = useAuth()
  const admin = can('owner', 'admin')
  const [ym, setYm] = useState(() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() } })
  const [user, setUser] = useState('')
  const [filter, setFilter] = useState<'all' | 'short' | 'over' | 'pending' | 'open'>('all')
  const [data, setData] = useState<Report | null>(null)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState<CashRow | null>(null)
  const [settings, setSettings] = useState(false)
  const [from, to] = monthRange(ym.y, ym.m)

  const load = useCallback(async () => {
    if (!current) return
    setErr('')
    const { data, error } = await supabase.rpc('cash_report', { p_tenant: current.tenant.id, p_from: from, p_to: to, p_user: user || null })
    if (error) { setErr(errMsg(error.message)); setData(null); return }
    setData(data as Report)
  }, [current, from, to, user])
  useEffect(() => { setData(null); load() }, [load])

  const label = cap(new Date(ym.y, ym.m, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }))
  const shift = (n: number) => setYm(({ y, m }) => { const d = new Date(y, m + n, 1); return { y: d.getFullYear(), m: d.getMonth() } })

  const rows = useMemo(() => (data?.sessions ?? []).filter((s) => {
    if (filter === 'short') return Number(s.difference) < 0
    if (filter === 'over') return Number(s.difference) > 0
    if (filter === 'pending') return s.review_status === 'pending'
    if (filter === 'open') return s.status === 'open'
    return true
  }), [data, filter])

  async function exportCsv() {
    if (!data) return
    const head = ['Caixa', 'Operador', 'Abertura', 'Fechamento', 'Troco inicial', 'Vendas', 'Vendido', 'Sangrias', 'Suprimentos', 'Esperado', 'Contado', 'Diferença', 'Situação', 'Conferência', 'Observação']
    const n = (v: unknown) => (v == null ? '' : String(Number(v).toFixed(2)).replace('.', ','))
    const lines = data.sessions.map((s) => [
      s.number, s.operator, fmtDateTime(s.opened_at), s.closed_at ? fmtDateTime(s.closed_at) : '', n(s.opening_amount), s.sales_count, n(s.sales_total),
      n(s.movements.filter((m) => m.kind === 'withdrawal').reduce((a, m) => a + Number(m.amount), 0)),
      n(s.movements.filter((m) => m.kind === 'supply').reduce((a, m) => a + Number(m.amount), 0)),
      n(s.expected_amount), n(s.counted_amount), n(s.difference), s.status === 'open' ? 'Aberto' : 'Fechado',
      s.review_status === 'pending' ? 'Pendente' : s.review_status === 'ok' ? 'Conferido' : '', (s.notes ?? '').replace(/[\r\n;]+/g, ' '),
    ].join(';'))
    const csv = '﻿' + [head.join(';'), ...lines].join('\n')
    await saveFile(`caixas-${from.slice(0, 7)}.csv`, new Blob([csv], { type: 'text/csv;charset=utf-8' })).catch((e) => setErr((e as Error).message))
  }

  const t = data?.totals
  const methods = Object.entries(data?.by_method ?? {}).filter(([, v]) => Number(v) > 0).sort((a, b) => Number(b[1]) - Number(a[1]))
  const dates = (data?.by_day ?? []).map((d) => d.day)

  return (
    <div className="flex flex-col gap-4" data-testid="cash-report">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-1 items-center justify-between rounded-xl bg-white px-1 ring-1 ring-slate-200 sm:max-w-xs">
          <button onClick={() => shift(-1)} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Mês anterior"><ChevronLeft size={18} /></button>
          <p className="text-sm font-medium" data-testid="cash-month">{label}</p>
          <button onClick={() => shift(1)} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Próximo mês"><ChevronRight size={18} /></button>
        </div>
        <Select value={user} onChange={(e) => setUser(e.target.value)} aria-label="Operador" className="sm:w-56" data-testid="cash-operator">
          <option value="">Todos os operadores</option>
          {(data?.operators ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </Select>
        <div className="flex gap-2 sm:ml-auto">
          <Button variant="secondary" onClick={exportCsv} disabled={!data?.sessions.length}><Download size={16} /> Planilha</Button>
          {admin && <Button variant="secondary" onClick={() => setSettings(true)} data-testid="cash-settings-open"><Settings2 size={16} /> Configurações</Button>}
        </div>
      </div>
      {err && <Alert>{err}</Alert>}
      {!data && !err && <Spinner />}

      {data && t && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi icon={Wallet} tone="text-brand-600 bg-brand-50" label="Vendido nos caixas" value={brl(Number(t.sold))} sub={`${t.sales_count} ${Number(t.sales_count) === 1 ? "venda" : "vendas"} · ${t.sessions} ${Number(t.sessions) === 1 ? "caixa" : "caixas"}`} testid="kpi-sold" />
            <Kpi icon={TrendingDown} tone="text-red-600 bg-red-50" label="Falta de caixa" value={brl(Number(t.shortage))} sub={`${t.shortage_count} ${t.shortage_count === 1 ? 'caixa' : 'caixas'} com falta`} testid="kpi-shortage" />
            <Kpi icon={TrendingUp} tone="text-amber-600 bg-amber-50" label="Sobra de caixa" value={brl(Number(t.overage))} sub={`${t.overage_count} ${t.overage_count === 1 ? 'caixa' : 'caixas'} com sobra`} testid="kpi-overage" />
            <Kpi icon={Number(t.net) < 0 ? AlertTriangle : CheckCircle2} tone={Number(t.net) < 0 ? 'text-red-600 bg-red-50' : 'text-emerald-600 bg-emerald-50'} label="Resultado das diferenças"
              value={`${Number(t.net) > 0 ? '+' : ''}${brl(Number(t.net))}`} sub={`${t.exact_count} batendo certinho`} testid="kpi-net" />
          </div>

          {(Number(t.pending_review) > 0 || Number(t.open) > 0) && (
            <div className="flex flex-wrap gap-2">
              {Number(t.pending_review) > 0 && <button onClick={() => setFilter('pending')} className="inline-flex items-center gap-2 rounded-full bg-amber-50 px-3 py-1.5 text-sm text-amber-800 ring-1 ring-amber-200" data-testid="cash-pending-chip"><AlertTriangle size={14} /> {t.pending_review} {Number(t.pending_review) === 1 ? 'caixa precisa' : 'caixas precisam'} de conferência</button>}
              {Number(t.open) > 0 && <button onClick={() => setFilter('open')} className="inline-flex items-center gap-2 rounded-full bg-blue-50 px-3 py-1.5 text-sm text-blue-800 ring-1 ring-blue-200"><LockOpen size={14} /> {t.open} {Number(t.open) === 1 ? 'caixa aberto' : 'caixas abertos'}</button>}
            </div>
          )}

          <div className="grid gap-3 lg:grid-cols-2">
            <Card className="p-4">
              <p className="mb-1 font-medium">Falta e sobra por dia</p>
              <p className="mb-3 text-xs text-slate-500">Diferença entre o dinheiro contado e o esperado em cada fechamento.</p>
              <DivergingColumns dates={dates} down={data.by_day.map((d) => Number(d.shortage))} up={data.by_day.map((d) => Number(d.overage))} downLabel="Falta" upLabel="Sobra" fmt={brl} />
            </Card>
            <Card className="p-4">
              <p className="mb-1 font-medium">Vendido por dia</p>
              <p className="mb-3 text-xs text-slate-500">Soma das vendas dos caixas abertos em cada dia.</p>
              <AreaChart dates={dates} series={[{ label: 'Vendido', color: 'var(--viz-1)', values: data.by_day.map((d) => Number(d.sold)) }]} height={180} fmt={brl} />
            </Card>
            <Card className="p-4">
              <p className="mb-1 font-medium">Falta de caixa por operador</p>
              <p className="mb-3 text-xs text-slate-500">Quem mais teve falta no mês (sobras não descontam a falta).</p>
              {data.by_operator.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nenhum caixa no período.</p> : (
                <HBars color="var(--viz-8)" fmt={brl} items={data.by_operator.map((o) => ({ label: o.operator, value: Number(o.shortage), sub: `${o.sessions} caixas · ${o.shortage_count} com falta · vendeu ${brl(Number(o.sold))}` }))} />
              )}
            </Card>
            <Card className="p-4">
              <p className="mb-1 font-medium">Formas de pagamento</p>
              <p className="mb-3 text-xs text-slate-500">Sangrias {brl(Number(t.withdrawals))} · suprimentos {brl(Number(t.supplies))}</p>
              {methods.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nenhuma venda no período.</p> : (
                <HBars fmt={brl} items={methods.map(([k, v]) => ({ label: METHOD_LABEL[k] ?? k, value: Number(v) }))} />
              )}
            </Card>
          </div>

          <Card className="p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium">Caixas do mês</p>
              <div className="flex gap-1.5 overflow-x-auto">
                {([['all', 'Todos'], ['short', 'Com falta'], ['over', 'Com sobra'], ['pending', 'A conferir'], ['open', 'Abertos']] as const).map(([k, l]) => (
                  <button key={k} onClick={() => setFilter(k)} data-testid={`cash-filter-${k}`}
                    className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium ${filter === k ? 'bg-brand-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>{l}</button>
                ))}
              </div>
            </div>
            {rows.length === 0 ? <Empty title="Nenhum caixa aqui" text="Os caixas aparecem quando alguém abre a frente de caixa." /> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm" data-testid="cash-table">
                  <thead><tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                    <th className="py-2 pr-2 font-medium">Caixa</th><th className="py-2 pr-2 font-medium">Operador</th><th className="py-2 pr-2 font-medium">Período</th>
                    <th className="py-2 pr-2 text-right font-medium">Vendido</th><th className="py-2 pr-2 text-right font-medium">Esperado</th><th className="py-2 pr-2 text-right font-medium">Contado</th>
                    <th className="py-2 pr-2 font-medium">Diferença</th><th className="py-2 font-medium"></th>
                  </tr></thead>
                  <tbody>
                    {rows.map((s) => (
                      <tr key={s.id} className="cursor-pointer border-b border-slate-100 hover:bg-slate-50" onClick={() => setOpen(s)} data-testid="cash-row">
                        <td className="py-2.5 pr-2 font-medium">nº {s.number}</td>
                        <td className="py-2.5 pr-2">{s.operator}</td>
                        <td className="py-2.5 pr-2 text-xs text-slate-500">{fmtDateTime(s.opened_at)}<br />{s.closed_at ? `até ${fmtDateTime(s.closed_at)}` : 'em aberto'}</td>
                        <td className="py-2.5 pr-2 text-right">{brl(Number(s.sales_total))}</td>
                        <td className="py-2.5 pr-2 text-right">{s.expected_amount != null ? brl(Number(s.expected_amount)) : '—'}</td>
                        <td className="py-2.5 pr-2 text-right">{s.counted_amount != null ? brl(Number(s.counted_amount)) : '—'}</td>
                        <td className="py-2.5 pr-2"><DiffBadge value={s.difference} status={s.status} /></td>
                        <td className="py-2.5 text-right">{s.review_status === 'pending' ? <Badge tone="amber">A conferir</Badge> : s.review_status === 'ok' ? <Badge tone="green">Conferido</Badge> : <Eye size={16} className="ml-auto text-slate-300" />}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      {open && <CashSessionDetail row={open} admin={admin} onClose={(changed) => { setOpen(null); if (changed) load() }} />}
      {settings && <CashSettingsModal onClose={() => setSettings(false)} />}
    </div>
  )
}

function Kpi({ icon: Icon, tone, label, value, sub, testid }: { icon: typeof Wallet; tone: string; label: string; value: string; sub: string; testid: string }) {
  return (
    <Card className="p-4">
      <div className={`mb-2 inline-flex rounded-lg p-2 ${tone}`}><Icon size={18} /></div>
      <p className="text-lg font-semibold sm:text-xl" data-testid={testid}>{value}</p>
      <p className="text-xs font-medium text-slate-600">{label}</p>
      <p className="text-xs text-slate-400">{sub}</p>
    </Card>
  )
}

function CashSessionDetail({ row, admin, onClose }: { row: CashRow; admin: boolean; onClose: (changed?: boolean) => void }) {
  const [note, setNote] = useState('')
  const [counted, setCounted] = useState('')
  const [closeNote, setCloseNote] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const s = row.summary ?? {}
  const by = Object.entries(s.by_method ?? {}).filter(([, v]) => Number(v) > 0)

  async function review() {
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('review_cash_session', { p_session: row.id, p_note: note || null })
    setBusy(false)
    if (error) return setErr(errMsg(error.message))
    onClose(true)
  }
  async function forceClose() {
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('close_cash', { p_session: row.id, p_counted: num(counted), p_notes: closeNote || null, p_detail: null })
    setBusy(false)
    if (error) return setErr(errMsg(error.message))
    onClose(true)
  }

  const line = (l: string, v: string, cls = '') => <div className={`flex justify-between py-0.5 ${cls}`}><span>{l}</span><span>{v}</span></div>
  return (
    <Modal open title={`Caixa nº ${row.number} · ${row.operator}`} onClose={() => onClose()}>
      <div className="flex flex-col gap-3 text-sm" data-testid="cash-detail">
        <div className="flex flex-wrap items-center gap-2">
          <DiffBadge value={row.difference} status={row.status} />
          {row.review_status === 'pending' && <Badge tone="amber">A conferir</Badge>}
          {row.review_status === 'ok' && <Badge tone="green">Conferido{row.reviewer ? ` por ${row.reviewer}` : ''}</Badge>}
        </div>
        <p className="text-xs text-slate-500">Aberto {fmtDateTime(row.opened_at)}{row.closed_at ? ` · fechado ${fmtDateTime(row.closed_at)}${row.closer && row.closer !== row.operator ? ` por ${row.closer}` : ''}` : ' · ainda aberto'}</p>

        <div className="rounded-lg border border-slate-200 p-3">
          {line('Vendas', `${row.sales_count} · ${brl(Number(row.sales_total))}`, 'font-medium')}
          {by.map(([k, v]) => line(METHOD_LABEL[k] ?? k, brl(Number(v)), 'text-slate-600'))}
          {Number(s.cancelled_count ?? 0) > 0 && line('Vendas canceladas', String(s.cancelled_count), 'text-slate-500')}
          {row.status === 'closed' && (
            <div className="mt-2 border-t border-slate-100 pt-2 text-slate-600">
              {line('Troco inicial', brl(Number(row.opening_amount)))}
              {line('Troco dado', `- ${brl(Number(s.change ?? 0))}`)}
              {line('Suprimentos', `+ ${brl(Number(s.supplies ?? 0))}`)}
              {line('Sangrias', `- ${brl(Number(s.withdrawals ?? 0))}`)}
              {Number(s.refunds_cash ?? 0) > 0 && line('Devoluções em dinheiro', `- ${brl(Number(s.refunds_cash))}`)}
              {line('Esperado na gaveta', brl(Number(row.expected_amount)), 'mt-1 border-t border-slate-100 pt-1 font-semibold text-slate-800')}
              {line('Contado', brl(Number(row.counted_amount)), 'font-semibold text-slate-800')}
            </div>
          )}
        </div>

        {row.count_detail && Object.keys(row.count_detail).length > 0 && (
          <div>
            <p className="mb-1 font-medium">Contagem da gaveta</p>
            <div className="grid grid-cols-3 gap-1 text-xs sm:grid-cols-4">
              {BILLS.filter((b) => Number(row.count_detail?.[String(b)] ?? 0) > 0).map((b) => (
                <span key={b} className="rounded bg-slate-50 px-2 py-1">{Number(row.count_detail?.[String(b)])} × {brl(b)}</span>
              ))}
            </div>
          </div>
        )}

        {row.movements.length > 0 && (
          <div>
            <p className="mb-1 font-medium">Sangrias e suprimentos</p>
            <ul className="flex flex-col gap-1">
              {row.movements.map((m, i) => (
                <li key={i} className="flex justify-between gap-2 rounded bg-slate-50 px-2 py-1.5">
                  <span>{m.kind === 'withdrawal' ? 'Sangria' : 'Suprimento'}{m.reason ? ` · ${m.reason}` : ''}<span className="block text-xs text-slate-500">{fmtDateTime(m.created_at)}</span></span>
                  <span className={m.kind === 'withdrawal' ? 'text-red-600' : 'text-emerald-700'}>{m.kind === 'withdrawal' ? '−' : '+'} {brl(Number(m.amount))}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {row.notes && <div className="rounded-lg bg-amber-50 p-3 text-amber-900"><b>Motivo informado:</b> {row.notes}</div>}
        {row.review_note && <div className="rounded-lg bg-emerald-50 p-3 text-emerald-900"><b>Conferência:</b> {row.review_note}</div>}
        {err && <Alert>{err}</Alert>}

        {admin && row.review_status === 'pending' && (
          <div className="flex flex-col gap-2 rounded-lg border border-amber-200 p-3">
            <Field label="Observação da conferência (opcional)"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: falta descontada do operador, nota achada" data-testid="cash-review-note" /></Field>
            <Button onClick={review} loading={busy} data-testid="cash-review"><CheckCircle2 size={16} /> Marcar como conferido</Button>
          </div>
        )}
        {admin && row.status === 'open' && (
          <div className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3">
            <p className="flex items-center gap-1.5 font-medium"><Lock size={14} /> Fechar este caixa (esquecido aberto)</p>
            <Field label="Dinheiro contado na gaveta (R$)"><Input inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} data-testid="cash-force-counted" /></Field>
            <Field label="Observação"><Input value={closeNote} onChange={(e) => setCloseNote(e.target.value)} /></Field>
            <Button variant="secondary" onClick={forceClose} loading={busy} disabled={counted === ''} data-testid="cash-force-close">Fechar caixa</Button>
          </div>
        )}
      </div>
    </Modal>
  )
}

/** Configurações de fechamento de caixa (só dono/administrador). */
export function CashSettingsModal({ onClose }: { onClose: () => void }) {
  const { current, refresh } = useAuth()
  const saved = useCashSettings()
  const [f, setF] = useState<CashSettings>(saved)
  const [money, setMoney] = useState({ tolerance: String(saved.tolerance || ''), default_opening: String(saved.default_opening || ''), max_withdrawal: String(saved.max_withdrawal || '') })
  const [err, setErr] = useState('')
  const [ok, setOk] = useState(false)
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof CashSettings>(k: K, v: CashSettings[K]) => { setOk(false); setF((x) => ({ ...x, [k]: v })) }

  async function save() {
    if (!current) return
    setBusy(true); setErr('')
    const body = { ...f, tolerance: num(money.tolerance), default_opening: num(money.default_opening), max_withdrawal: num(money.max_withdrawal) }
    const { error } = await supabase.rpc('set_cash_settings', { p_tenant: current.tenant.id, p_settings: body })
    setBusy(false)
    if (error) return setErr(errMsg(error.message))
    await refresh()
    setOk(true)
  }

  const toggle = (k: keyof CashSettings, title: string, text: string) => (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 hover:bg-slate-50">
      <input type="checkbox" className="mt-0.5 h-4 w-4" checked={!!f[k]} onChange={(e) => set(k, e.target.checked as never)} data-testid={`cs-${k}`} />
      <span><span className="block text-sm font-medium">{title}</span><span className="block text-xs text-slate-500">{text}</span></span>
    </label>
  )
  const moneyField = (k: 'tolerance' | 'default_opening' | 'max_withdrawal', label: string, hint: string) => (
    <Field label={label}>
      <Input inputMode="decimal" placeholder="0,00" value={money[k]} onChange={(e) => { setOk(false); setMoney((m) => ({ ...m, [k]: e.target.value })) }} data-testid={`cs-${k}`} />
      <span className="mt-1 block text-xs text-slate-500">{hint}</span>
    </Field>
  )

  return (
    <Modal open wide title="Configurações de fechamento de caixa" onClose={onClose}>
      <div className="flex flex-col gap-4" data-testid="cash-settings">
        <div>
          <p className="mb-2 text-sm font-semibold">Fechamento</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {toggle('blind_close', 'Fechamento cego', 'O operador conta o dinheiro sem ver quanto deveria ter. Só o administrador vê o esperado antes.')}
            {toggle('count_bills', 'Contar por cédulas e moedas', 'No fechamento, o operador informa quantas notas e moedas de cada valor e o sistema soma.')}
            {toggle('require_note', 'Exigir motivo da diferença', 'Se a falta ou sobra passar da tolerância, só fecha escrevendo o motivo.')}
            {toggle('review_over', 'Conferência do administrador', 'Diferença acima da tolerância fica marcada "a conferir" até um administrador revisar.')}
            {toggle('post_difference', 'Lançar falta e sobra no financeiro', 'Falta vira saída "Quebra de caixa" e sobra vira entrada "Sobra de caixa", já pagas.')}
            {toggle('close_others', 'Colaborador fecha caixa de outro', 'Desligado: só quem abriu ou um administrador fecha o caixa.')}
          </div>
        </div>
        <div>
          <p className="mb-2 text-sm font-semibold">Valores</p>
          <div className="grid gap-3 sm:grid-cols-3">
            {moneyField('tolerance', 'Tolerância de diferença (R$)', 'Diferença até esse valor é aceita sem motivo nem conferência.')}
            {moneyField('default_opening', 'Troco inicial padrão (R$)', 'Já vem preenchido ao abrir o caixa.')}
            {moneyField('max_withdrawal', 'Sangria máxima sem administrador (R$)', 'Acima disso só o administrador retira. 0 = sem limite.')}
          </div>
        </div>
        {err && <Alert>{err}</Alert>}
        {ok && <Alert kind="success">Configurações salvas. Valem para os próximos fechamentos.</Alert>}
        <div className="flex flex-wrap gap-2">
          <Button onClick={save} loading={busy} data-testid="cs-save">Salvar configurações</Button>
          <Button variant="secondary" onClick={() => { setF(CASH_DEFAULTS); setMoney({ tolerance: '', default_opening: '', max_withdrawal: '' }) }}>Voltar ao padrão</Button>
        </div>
      </div>
    </Modal>
  )
}
