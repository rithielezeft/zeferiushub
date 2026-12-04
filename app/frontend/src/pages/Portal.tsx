import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useParams } from 'react-router-dom'
import { ClipboardList, FileSignature, FileText, LifeBuoy, Mail, Phone, Wallet } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { brl, fmtDate, fmtDateTime, BILLING_CYCLE } from '../lib/format'
import { Alert, Badge, Button, Card, Field, Input, Spinner, Textarea } from '../components/ui'
import { BrandLogo } from '../lib/brand'

interface PortalData {
  company: { name: string; phone: string | null; email: string | null; logo: string | null; segment: string }
  client: { name: string; code: string }
  orders: { number: number; title: string; status: string; scheduled_at: string | null; finished_at: string | null; total: number; created_at: string }[]
  quotes: { number: number; title: string; status: string; total: number; token: string }[]
  contracts: { number: number; title: string; status: string; value: number; billing_cycle: keyof typeof BILLING_CYCLE; start_date: string | null; end_date: string | null; terms: string | null; signed_at: string | null }[]
  charges: { number: number; description: string; amount: number; status: string; token: string; due_date: string | null; paid_at: string | null }[]
  tickets: { number: number; subject: string; status: string; created_at: string }[]
}

const OS: Record<string, { label: string; tone: 'slate' | 'blue' | 'amber' | 'green' | 'red' }> = {
  open: { label: 'Aberta', tone: 'slate' }, scheduled: { label: 'Agendada', tone: 'blue' }, in_progress: { label: 'Em andamento', tone: 'amber' },
  done: { label: 'Concluída', tone: 'green' }, cancelled: { label: 'Cancelada', tone: 'red' },
}
const Q: Record<string, string> = { sent: 'Aguardando sua resposta', approved: 'Aprovado', rejected: 'Recusado', expired: 'Vencido' }
const TK: Record<string, { label: string; tone: 'slate' | 'amber' | 'green' }> = { open: { label: 'Aberto', tone: 'slate' }, in_progress: { label: 'Em atendimento', tone: 'amber' }, closed: { label: 'Resolvido', tone: 'green' } }
type Tab = 'orders' | 'charges' | 'quotes' | 'contracts' | 'tickets'

/** Portal do cliente: link exclusivo de cada cliente, sem senha. */
export default function Portal() {
  const { token } = useParams()
  const [d, setD] = useState<PortalData | null | undefined>(undefined)
  const [tab, setTab] = useState<Tab>('orders')
  const [t, setT] = useState({ subject: '', description: '' })
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data } = await supabase.rpc('get_client_portal', { p_token: token })
    setD((data as PortalData | null) ?? null)
  }, [token])
  useEffect(() => { load() }, [load])

  async function openTicket() {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('portal_open_ticket', { p_token: token, p_subject: t.subject, p_description: t.description })
    setBusy(false)
    if (error) return setMsg({ kind: 'error', text: error.message })
    setMsg({ kind: 'success', text: `Chamado nº ${(data as { number: number }).number} aberto. A empresa vai entrar em contato.` })
    setT({ subject: '', description: '' })
    load()
  }

  if (d === undefined) return <Spinner />
  if (!d) return <div className="mx-auto max-w-md p-6"><Alert>Link inválido ou desativado. Peça um novo link para a empresa.</Alert></div>

  const pending = d.charges.filter((c) => c.status === 'pending')
  const tabs: { key: Tab; label: string; icon: typeof Wallet; n: number }[] = [
    { key: 'orders', label: 'Serviços', icon: ClipboardList, n: d.orders.length },
    { key: 'charges', label: 'Pagamentos', icon: Wallet, n: pending.length },
    { key: 'quotes', label: 'Orçamentos', icon: FileText, n: d.quotes.filter((q) => q.status === 'sent').length },
    { key: 'contracts', label: 'Contratos', icon: FileSignature, n: d.contracts.length },
    { key: 'tickets', label: 'Chamados', icon: LifeBuoy, n: d.tickets.filter((k) => k.status !== 'closed').length },
  ]

  return (
    <div className="min-h-full bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center gap-3 p-4">
          {d.company.logo ? <img src={d.company.logo} alt="" className="h-12 w-12 rounded-lg object-contain" /> : <BrandLogo size={44} />}
          <div className="min-w-0 flex-1">
            <div className="truncate text-lg font-semibold">{d.company.name}</div>
            <div className="flex flex-wrap gap-x-3 text-xs text-slate-500">
              {d.company.phone && <a href={`tel:${d.company.phone.replace(/\D/g, '')}`} className="flex items-center gap-1"><Phone size={12} /> {d.company.phone}</a>}
              {d.company.email && <a href={`mailto:${d.company.email}`} className="flex items-center gap-1"><Mail size={12} /> {d.company.email}</a>}
            </div>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-3xl p-4">
        <h1 className="mb-1 text-xl font-semibold" data-testid="portal-client">Olá, {d.client.name.split(' ')[0]}</h1>
        <p className="mb-4 text-sm text-slate-500">Cliente {d.client.code} · acompanhe seus serviços, pagamentos e contratos.</p>
        {pending.length > 0 && <div className="mb-4"><Alert kind="info">Você tem {pending.length} pagamento(s) em aberto, total {brl(pending.reduce((s, c) => s + Number(c.amount), 0))}.</Alert></div>}

        <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
          {tabs.map((x) => (
            <button key={x.key} onClick={() => setTab(x.key)} className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-2 text-sm ${tab === x.key ? 'bg-brand-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>
              <x.icon size={15} /> {x.label}{x.n > 0 && <span className={`rounded-full px-1.5 text-xs ${tab === x.key ? 'bg-white/25' : 'bg-slate-100'}`}>{x.n}</span>}
            </button>
          ))}
        </div>

        {tab === 'orders' && <List empty="Nenhum serviço ainda." items={d.orders.map((o) => (
          <Card className="p-4" key={o.number}><div className="flex items-start justify-between gap-2"><div><div className="font-medium">{o.title}</div><div className="text-xs text-slate-500">OS nº {o.number} · {o.finished_at ? `concluída em ${fmtDate(o.finished_at)}` : o.scheduled_at ? `agendada para ${fmtDateTime(o.scheduled_at)}` : `aberta em ${fmtDate(o.created_at)}`}</div></div>
            <div className="text-right"><Badge tone={OS[o.status]?.tone ?? 'slate'}>{OS[o.status]?.label ?? o.status}</Badge>{Number(o.total) > 0 && <div className="mt-1 text-sm font-semibold">{brl(Number(o.total))}</div>}</div></div></Card>
        ))} />}

        {tab === 'charges' && <List empty="Nenhum pagamento." items={d.charges.map((c) => (
          <Card className="p-4" key={c.number}><div className="flex items-center justify-between gap-2"><div><div className="font-medium">{c.description}</div><div className="text-xs text-slate-500">{c.paid_at ? `Pago em ${fmtDate(c.paid_at)}` : c.due_date ? `Vence em ${fmtDate(c.due_date)}` : 'Em aberto'}</div></div>
            <div className="text-right"><div className="font-semibold">{brl(Number(c.amount))}</div>{c.status === 'pending' ? <a href={`/pagar/${c.token}`}><Button className="mt-1 min-h-0 py-1.5">Pagar</Button></a> : <Badge tone="green">Pago</Badge>}</div></div></Card>
        ))} />}

        {tab === 'quotes' && <List empty="Nenhum orçamento." items={d.quotes.map((q) => (
          <Card className="p-4" key={q.number}><div className="flex items-center justify-between gap-2"><div><div className="font-medium">{q.title}</div><div className="text-xs text-slate-500">Orçamento nº {q.number} · {Q[q.status] ?? q.status}</div></div>
            <div className="text-right"><div className="font-semibold">{brl(Number(q.total))}</div><a href={`/orcamento/${q.token}`} className="text-sm text-brand-600">Ver</a></div></div></Card>
        ))} />}

        {tab === 'contracts' && <List empty="Nenhum contrato." items={d.contracts.map((k) => (
          <Card className="p-4" key={k.number}><details><summary className="flex cursor-pointer items-center justify-between gap-2"><span><span className="font-medium">{k.title}</span><span className="block text-xs text-slate-500">Contrato nº {k.number} · {BILLING_CYCLE[k.billing_cycle] ?? ''} {Number(k.value) > 0 ? brl(Number(k.value)) : ''}{k.end_date ? ` · até ${fmtDate(k.end_date)}` : ''}</span></span><Badge tone={k.status === 'active' ? 'green' : 'slate'}>{k.status === 'active' ? 'Ativo' : k.status}</Badge></summary>
            {k.terms && <div className="mt-3 max-h-80 overflow-y-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs text-slate-700">{k.terms}</div>}</details></Card>
        ))} />}

        {tab === 'tickets' && (
          <div className="flex flex-col gap-3">
            <Card className="p-4">
              <p className="mb-2 font-medium">Abrir um chamado</p>
              {msg && <div className="mb-2"><Alert kind={msg.kind}>{msg.text}</Alert></div>}
              <div className="flex flex-col gap-2">
                <Field label="Assunto"><Input value={t.subject} onChange={(e) => setT({ ...t, subject: e.target.value })} maxLength={140} data-testid="portal-subject" /></Field>
                <Field label="Descreva o que aconteceu"><Textarea rows={3} value={t.description} onChange={(e) => setT({ ...t, description: e.target.value })} maxLength={3000} /></Field>
                <Button onClick={openTicket} disabled={busy || t.subject.trim().length < 3} data-testid="portal-send">Enviar chamado</Button>
              </div>
            </Card>
            <List empty="" items={d.tickets.map((k) => (
              <Card className="p-4" key={k.number}><div className="flex items-center justify-between gap-2"><div><div className="font-medium">{k.subject}</div><div className="text-xs text-slate-500">Chamado nº {k.number} · {fmtDateTime(k.created_at)}</div></div><Badge tone={TK[k.status]?.tone ?? 'slate'}>{TK[k.status]?.label ?? k.status}</Badge></div></Card>
            ))} />
          </div>
        )}
        <p className="mt-8 text-center text-xs text-slate-400">Este link é só seu. Não compartilhe.</p>
      </main>
    </div>
  )
}

function List({ items, empty }: { items: ReactNode[]; empty: string }) {
  if (!items.length) return empty ? <p className="py-8 text-center text-sm text-slate-500">{empty}</p> : null
  return <div className="flex flex-col gap-2">{items}</div>
}
