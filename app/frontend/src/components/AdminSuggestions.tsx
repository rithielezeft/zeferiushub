import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronRight, Search } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { fmtDateTime } from '../lib/format'
import { FR_CATEGORY, FR_STATUS, FeedbackThread, moduleLabel, type FeatureRequest, type FrStatus } from './Feedback'
import { Alert, Badge, Card, Empty, Spinner } from './ui'

/** Plano Empresarial tem prioridade nos pedidos de sugestão */
const isPriority = (r: FeatureRequest) => r.plan === 'empresarial'

/** Admin da plataforma → Sugestões: pedidos de todas as empresas para ler, responder e mudar a situação. */
export function AdminSuggestions() {
  const [list, setList] = useState<FeatureRequest[] | null>(null)
  const [err, setErr] = useState('')
  const [status, setStatus] = useState<FrStatus | 'all' | 'unread' | 'open' | 'priority'>('open')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<FeatureRequest | null>(null)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('admin_feature_requests')
    if (error) return setErr(error.message)
    setList((data as FeatureRequest[]) ?? [])
  }, [])
  useEffect(() => { load() }, [load])

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: 0, unread: 0, open: 0, priority: 0 }
    for (const r of list ?? []) {
      c.all++; c[r.status] = (c[r.status] ?? 0) + 1
      if (r.admin_unread) c.unread++
      if (!['done', 'declined'].includes(r.status)) c.open++
      if (isPriority(r) && !['done', 'declined'].includes(r.status)) c.priority++
    }
    return c
  }, [list])

  const t = q.trim().toLowerCase()
  const shown = (list ?? []).filter((r) => {
    if (status === 'unread' && !r.admin_unread) return false
    if ((status === 'open' || status === 'priority') && ['done', 'declined'].includes(r.status)) return false
    if (status === 'priority' && !isPriority(r)) return false
    if (!['all', 'unread', 'open', 'priority'].includes(status) && r.status !== status) return false
    return !t || [r.title, r.description, r.tenant, r.author, r.email, String(r.number)].some((x) => x?.toLowerCase().includes(t))
  }).sort((a, b) => Number(isPriority(b)) - Number(isPriority(a))) // Empresarial primeiro (prioridade)

  const chips: [typeof status, string][] = [['open', 'Em aberto'], ['priority', 'Prioridade (Empresarial)'], ['unread', 'Sem resposta'], ...(Object.entries(FR_STATUS) as [FrStatus, { label: string }][]).map(([k, v]) => [k, v.label] as [FrStatus, string]), ['all', 'Todas']]

  return (
    <div className="flex flex-col gap-3" data-testid="admin-suggestions">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-3"><p className="text-xs text-slate-500">Sem resposta</p><p className="text-2xl font-semibold text-brand-700" data-testid="adm-fr-unread">{counts.unread}</p></Card>
        <Card className="p-3"><p className="text-xs text-slate-500">Recebidas (novas)</p><p className="text-2xl font-semibold">{counts.new ?? 0}</p></Card>
        <Card className="p-3"><p className="text-xs text-slate-500">Planejadas / fazendo</p><p className="text-2xl font-semibold">{(counts.planned ?? 0) + (counts.doing ?? 0)}</p></Card>
        <Card className="p-3"><p className="text-xs text-slate-500">Concluídas</p><p className="text-2xl font-semibold text-emerald-700">{counts.done ?? 0}</p></Card>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {chips.map(([k, l]) => (
            <button key={k} onClick={() => setStatus(k)} data-testid={`adm-fr-chip-${k}`}
              className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium ${status === k ? 'bg-brand-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>
              {l}{counts[k] ? ` (${counts[k]})` : ''}
            </button>
          ))}
        </div>
        <label className="flex min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3">
          <Search size={16} className="text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por empresa, pessoa ou texto" className="min-h-[40px] flex-1 bg-transparent text-sm outline-none" style={{ background: 'transparent' }} />
        </label>
      </div>
      {err && <Alert>{err}</Alert>}
      {!list ? <Spinner /> : shown.length === 0 ? <Card className="p-4"><Empty title="Nenhuma sugestão aqui" text="Quando alguém mandar uma sugestão, ela aparece nesta lista." /></Card> : (
        <ul className="flex flex-col gap-2" data-testid="adm-fr-list">
          {shown.map((r) => {
            const Cat = FR_CATEGORY[r.category]
            return (
              <li key={r.id}>
                <button onClick={() => setOpen(r)} data-testid="adm-fr-item"
                  className={`flex w-full items-center gap-3 rounded-xl border bg-white p-3 text-left hover:border-brand-500 ${r.admin_unread ? 'border-brand-300 ring-1 ring-brand-200' : 'border-slate-200'}`}>
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600"><Cat.icon size={17} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2"><span className="truncate font-medium">{r.title}</span>{isPriority(r) && <span className="shrink-0 rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white" data-testid="adm-fr-priority">Prioridade</span>}{r.admin_unread && <span className="shrink-0 rounded-full bg-brand-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">Sem resposta</span>}</span>
                    <span className="block truncate text-xs text-slate-500">nº {r.number} · {r.tenant} · {r.author}{moduleLabel(r.module) ? ` · ${moduleLabel(r.module)}` : ''} · {fmtDateTime(r.last_message_at)}{r.messages ? ` · ${r.messages} msg` : ''}</span>
                  </span>
                  <Badge tone={FR_STATUS[r.status].tone}>{FR_STATUS[r.status].label}</Badge>
                  <ChevronRight size={16} className="shrink-0 text-slate-300" />
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {open && <FeedbackThread request={open} adminView onClose={() => { setOpen(null); load() }} />}
    </div>
  )
}
