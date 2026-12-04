import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  Ban, Calendar, CheckCircle2, ClipboardList, Copy, FileText, Hash, MapPin, MessageCircle, Pencil, Printer, QrCode, Receipt, RotateCcw, Send, StickyNote, Trash2, User, Users, Wallet,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { useMembers, useTeams } from '../lib/hooks'
import { ORDER_STATUS, brl, fmtDateTime, num, whatsapp } from '../lib/format'
import NfseSection from './Nfse'
import { ChargeModal, ChargesSection, useCanCharge } from './Charges'
import { CloseOrderModal, ReceiptEditModal, ReceiptModal, orderTotals } from './OrderClose'
import { Avatar } from './UserBits'
import { ActionMenu, Alert, Badge, Button, Modal, Spinner } from './ui'
import type { Order } from '../pages/Orders'

type Full = Order & {
  protocol: string; receipt_issued_at: string | null; receipt_payer: string | null; receipt_method: string | null; receipt_notes: string | null; receipt_sent_at: string | null
  checkin_at?: string | null; checkout_at?: string | null; checklist?: { label: string; done: boolean }[] | null
}
interface Note { id: string; author_id: string | null; body: string; created_at: string }
interface Client { id: string; name: string; phone: string | null; address: string | null }

/**
 * Visualização da OS (só leitura). Concluída: mostra o que foi executado.
 * Ações no menu ⋯: editar, fechar, recibo (gerar/ver/editar/enviar), pagamento, nota fiscal, reabrir, cancelar, excluir.
 */
export function OrderView({ orderId, onClose, onEdit }: { orderId: string; onClose: (changed?: boolean) => void; onEdit: (o: Order) => void }) {
  const { access, can, segment, session, profile } = useAuth()
  const members = useMembers()
  const { teams } = useTeams()
  const [o, setO] = useState<Full | null>(null)
  const [client, setClient] = useState<Client | null>(null)
  const [asset, setAsset] = useState<string | null>(null)
  const [people, setPeople] = useState<Map<string, { name: string; avatar: string | null }>>(new Map())
  const [notes, setNotes] = useState<Note[]>([])
  const [text, setText] = useState('')
  const [changed, setChanged] = useState(false)
  const [modal, setModal] = useState<'' | 'close' | 'receipt' | 'receipt-edit' | 'charge'>('')
  const [msg, setMsg] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [fin, setFin] = useState<{ amount: number; paid_at: string | null } | null>(null)
  const nfseRef = useRef<HTMLDivElement>(null)
  const canEdit = access('orders') === 'edit'
  const isAdmin = can('owner', 'admin')
  const canCharge = useCanCharge(true)

  const load = useCallback(async () => {
    const { data } = await supabase.from('service_orders').select('*').eq('id', orderId).maybeSingle()
    const ord = data as Full | null
    setO(ord)
    if (!ord) return
    const [c, n] = await Promise.all([
      supabase.from('clients').select('id, name, phone, address').eq('id', ord.client_id).maybeSingle(),
      supabase.from('order_notes').select('id, author_id, body, created_at').eq('order_id', ord.id).order('created_at'),
    ])
    setClient(c.data as Client | null)
    supabase.from('financial_entries').select('amount, paid_at').eq('order_id', ord.id).eq('type', 'receivable').order('created_at').limit(1)
      .then(({ data: f }) => setFin(((f ?? []) as { amount: number; paid_at: string | null }[])[0] ?? null))
    const ns = (n.data as Note[]) ?? []
    setNotes(ns)
    if (ord.asset_id) supabase.from('client_assets').select('title').eq('id', ord.asset_id).maybeSingle().then(({ data: a }) => setAsset((a as { title: string } | null)?.title ?? null))
    const ids = [...new Set([...ns.map((x) => x.author_id), ord.assigned_to].filter(Boolean))] as string[]
    if (ids.length) {
      const { data: ps } = await supabase.from('profiles').select('id, email, full_name, avatar_url').in('id', ids)
      setPeople(new Map(((ps ?? []) as { id: string; email: string; full_name: string | null; avatar_url: string | null }[]).map((p) => [p.id, { name: p.full_name || p.email.split('@')[0], avatar: p.avatar_url }])))
    }
  }, [orderId])
  useEffect(() => { load() }, [load])

  const refresh = useCallback(() => { setChanged(true); load() }, [load])

  async function addNote(e: FormEvent) {
    e.preventDefault()
    if (!o || !text.trim()) return
    const { error } = await supabase.from('order_notes').insert({ tenant_id: o.tenant_id, order_id: o.id, body: text.trim(), author_id: session?.user.id })
    if (error) return setMsg({ kind: 'error', text: 'Não foi possível salvar a mensagem.' })
    setText('')
    if (session && profile) setPeople((m) => new Map(m).set(session.user.id, { name: profile.full_name || profile.email.split('@')[0], avatar: profile.avatar_url ?? null }))
    load()
  }
  async function removeNote(id: string) {
    await supabase.from('order_notes').delete().eq('id', id)
    load()
  }
  async function setStatus(status: Order['status']) {
    if (!o) return
    if (status === 'cancelled' && !confirm(`Cancelar a OS nº ${o.number}?`)) return
    await supabase.from('service_orders').update({ status, ...(status !== 'done' ? { finished_at: null } : {}) }).eq('id', o.id)
    refresh()
  }
  async function remove() {
    if (!o || !confirm(`Excluir a OS nº ${o.number}? Esta ação não pode ser desfeita.`)) return
    const { error } = await supabase.from('service_orders').delete().eq('id', o.id)
    if (error) return setMsg({ kind: 'error', text: 'Não foi possível excluir.' })
    onClose(true)
  }
  function goNfse() {
    if (o?.status !== 'done') return setMsg({ kind: 'info', text: 'A nota fiscal é emitida depois que a OS é fechada.' })
    nfseRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  if (!o) {
    return <Modal open wide title="Ordem de serviço" onClose={() => onClose(changed)}><Spinner /></Modal>
  }

  const done = o.status === 'done'
  const cancelled = o.status === 'cancelled'
  const t = orderTotals(o)
  const assignee = o.assigned_to ? people.get(o.assigned_to) ?? { name: members.find((m) => m.id === o.assigned_to)?.name ?? '—', avatar: null } : null
  const team = teams.find((x) => x.id === o.team_id)
  const issued = !!o.receipt_issued_at
  const charged = (o.costs ?? []).filter((l) => num(l.price) > 0)
  const customs = segment.orderFields.filter((f) => (o.custom ?? {})[f.key])

  const menu = (
    <ActionMenu
      label={`Ações da OS ${o.number}`}
      items={[
        { label: 'Editar', icon: <Pencil size={16} />, onClick: () => onEdit(o), hidden: !canEdit },
        { label: 'Fechar e informar custos', icon: <CheckCircle2 size={16} />, onClick: () => setModal('close'), hidden: !canEdit || done || cancelled },
        { label: 'Editar fechamento', icon: <ClipboardList size={16} />, onClick: () => setModal('close'), hidden: !canEdit || !done },
        { label: issued ? 'Ver recibo' : 'Gerar recibo', icon: <Printer size={16} />, onClick: () => setModal('receipt'), hidden: !done },
        { label: 'Editar recibo', icon: <Receipt size={16} />, onClick: () => setModal('receipt-edit'), hidden: !done || !canEdit },
        { label: 'Enviar recibo por WhatsApp', icon: <MessageCircle size={16} />, onClick: () => setModal('receipt'), hidden: !done },
        { label: 'Gerar pagamento (Pix / link)', icon: <QrCode size={16} />, onClick: () => setModal('charge'), hidden: !canCharge || cancelled },
        { label: 'Gerar nota fiscal', icon: <FileText size={16} />, onClick: goNfse, hidden: cancelled },
        { label: 'Reabrir', icon: <RotateCcw size={16} />, onClick: () => setStatus('in_progress'), hidden: !isAdmin || !done },
        { label: 'Cancelar', icon: <Ban size={16} />, onClick: () => setStatus('cancelled'), hidden: !canEdit || done || cancelled },
        { label: 'Excluir', icon: <Trash2 size={16} />, onClick: remove, danger: true, hidden: !isAdmin },
      ]}
    />
  )

  return (
    <Modal open wide title={`${segment.orderLabel} nº ${o.number}`} onClose={() => onClose(changed)} headerAction={menu}>
      <div className="flex flex-col gap-5" data-testid="order-view">
        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

        {/* cabeçalho */}
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={ORDER_STATUS[o.status].tone}>{ORDER_STATUS[o.status].label}</Badge>
          <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(o.protocol); setCopied(true) } catch { /* sem área de transferência */ } }}
            className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-xs text-slate-600 hover:bg-slate-200" title="Copiar protocolo" data-testid="order-protocol">
            <Hash size={12} /> {o.protocol} <Copy size={11} className="opacity-60" />{copied && <span className="font-sans">copiado</span>}
          </button>
          <span className="text-xs text-slate-400">aberta em {fmtDateTime(o.created_at)}</span>
          {fin && (fin.paid_at
            ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700" data-testid="order-paid"><Wallet size={12} /> Pago {brl(Number(fin.amount))}{o.receipt_method ? ` · ${o.receipt_method}` : ''}</span>
            : <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700"><Wallet size={12} /> A receber {brl(Number(fin.amount))}</span>)}
          {issued && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700"><Receipt size={12} /> Recibo gerado{o.receipt_sent_at ? ' e enviado' : ''}</span>}
        </div>

        <div>
          <p className="text-lg font-semibold">{o.title}</p>
          {(o.order_type || o.service_type) && <p className="text-sm text-slate-500">{[o.order_type, o.service_type].filter(Boolean).join(' · ')}</p>}
        </div>

        {/* cliente + detalhes */}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-200 p-3">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">Cliente</p>
            {client ? (
              <>
                <Link to={`/clientes/c/${client.id}`} onClick={() => onClose(changed)} className="block font-medium text-brand-600 hover:underline">{client.name}</Link>
                {client.address && <p className="mt-0.5 flex items-start gap-1 text-xs text-slate-500"><MapPin size={12} className="mt-0.5 shrink-0" /> {client.address}</p>}
                {client.phone && (
                  <a href={whatsapp(client.phone)} target="_blank" rel="noreferrer" className="mt-1 flex w-fit items-center gap-1 text-xs font-medium text-emerald-700 hover:underline"><MessageCircle size={12} /> {client.phone}</a>
                )}
              </>
            ) : <p className="text-sm text-slate-400">—</p>}
            {asset && <p className="mt-2 text-xs"><span className="text-slate-500">{segment.asset?.label ?? 'Item'}:</span> <b>{asset}</b></p>}
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 rounded-xl border border-slate-200 p-3 text-sm">
            <dt className="flex items-center gap-1 text-slate-500"><Calendar size={13} /> Data</dt><dd className="text-right">{o.scheduled_at ? fmtDateTime(o.scheduled_at) : '—'}</dd>
            <dt className="flex items-center gap-1 text-slate-500"><User size={13} /> Responsável</dt>
            <dd className="flex items-center justify-end gap-1.5">{assignee ? <><Avatar src={assignee.avatar} name={assignee.name} size={18} /> {assignee.name}</> : '—'}</dd>
            <dt className="flex items-center gap-1 text-slate-500"><Users size={13} /> Equipe</dt><dd className="text-right">{team?.name ?? '—'}</dd>
            <dt className="flex items-center gap-1 text-slate-500"><Wallet size={13} /> Valor</dt><dd className="text-right font-semibold">{done ? brl(t.total) : o.amount != null ? brl(Number(o.amount)) : '—'}</dd>
          </dl>
        </div>

        {o.description && <Section title="Descrição"><p className="whitespace-pre-line text-sm text-slate-700">{o.description}</p></Section>}
        {customs.length > 0 && (
          <Section title={`Dados de ${segment.label.split(' /')[0].toLowerCase()}`}>
            <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
              {customs.map((f) => <div key={f.key} className="flex justify-between gap-2"><dt className="text-slate-500">{f.label}</dt><dd className="text-right font-medium">{String((o.custom ?? {})[f.key])}</dd></div>)}
            </dl>
          </Section>
        )}
        {o.materials && <Section title="Materiais"><p className="whitespace-pre-line text-sm text-slate-700">{o.materials}</p></Section>}

        {/* execução (concluída) */}
        {done ? (
          <Section title="O que foi executado" tone="green">
            <div className="flex flex-col gap-3 text-sm">
              <p className="text-xs text-emerald-700">Concluída em {fmtDateTime(o.finished_at)}{o.checkin_at ? ` · chegada ${fmtDateTime(o.checkin_at)}` : ''}{o.checkout_at ? ` · saída ${fmtDateTime(o.checkout_at)}` : ''}</p>
              {o.closing_notes && <p className="whitespace-pre-line text-slate-700">{o.closing_notes}</p>}
              {(t.service > 0 || charged.length > 0) && (
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Item</th><th className="py-1 text-right">Qtd.</th><th className="py-1 text-right">Valor</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {t.service > 0 && <tr><td className="py-1.5">Serviço — {o.title}</td><td className="py-1.5 text-right">1</td><td className="py-1.5 text-right">{brl(t.service)}</td></tr>}
                    {charged.map((l, i) => <tr key={i}><td className="py-1.5">{l.description}</td><td className="py-1.5 text-right">{num(l.qty).toLocaleString('pt-BR')}</td><td className="py-1.5 text-right">{brl(num(l.qty) * num(l.price))}</td></tr>)}
                  </tbody>
                  <tfoot><tr className="border-t border-slate-200 font-semibold"><td className="pt-2" colSpan={2}>Total</td><td className="pt-2 text-right">{brl(t.total)}</td></tr></tfoot>
                </table>
              )}
              {isAdmin && <p className="text-xs text-slate-500">Custos {brl(t.cost)} · margem {brl(t.margin)}</p>}
              {(o.checklist ?? []).length > 0 && (
                <ul className="grid gap-1 text-xs sm:grid-cols-2">{(o.checklist ?? []).map((c, i) => <li key={i} className={c.done ? 'text-emerald-700' : 'text-slate-400 line-through'}>{c.done ? '✓' : '○'} {c.label}</li>)}</ul>
              )}
              {o.signature?.startsWith('data:image/') && (
                <div>
                  <img src={o.signature} alt="Assinatura do cliente" className="sig-img h-20 rounded border border-slate-200 bg-white object-contain" />
                  <p className="mt-1 text-xs text-slate-500">{o.signed_by} · {fmtDateTime(o.signed_at)}</p>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="secondary" onClick={() => setModal('receipt')} data-testid="view-receipt"><Printer size={16} /> {issued ? 'Ver recibo' : 'Gerar recibo'}</Button>
                <Button type="button" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => setModal('receipt')}><MessageCircle size={16} /> Enviar no WhatsApp</Button>
              </div>
            </div>
          </Section>
        ) : !cancelled && canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => setModal('close')} className="bg-emerald-600 hover:bg-emerald-700"><CheckCircle2 size={16} /> Fechar e informar custos</Button>
            <Button type="button" variant="secondary" onClick={() => onEdit(o)}><Pencil size={16} /> Editar</Button>
          </div>
        )}

        {!cancelled && !fin?.paid_at && (
          <ChargesSection orderId={o.id} amount={t.total || undefined} description={`OS nº ${o.number} · ${o.title}`} clientPhone={client?.phone} title="Pagamento do cliente" />
        )}
        <div ref={nfseRef}><NfseSection orderId={o.id} done={done} /></div>

        {/* mensagens internas */}
        <Section title="Mensagens internas" icon={<StickyNote size={13} />}>
          <p className="mb-2 text-xs text-slate-500">Só a equipe vê. Use para combinar detalhes deste atendimento.</p>
          <ul className="flex flex-col gap-2" data-testid="order-notes">
            {notes.length === 0 && <li className="text-sm text-slate-400">Nenhuma mensagem ainda.</li>}
            {notes.map((n) => {
              const p = n.author_id ? people.get(n.author_id) : undefined
              const mine = n.author_id === session?.user.id
              return (
                <li key={n.id} className="group flex gap-2">
                  <Avatar src={p?.avatar} name={p?.name ?? '?'} size={28} />
                  <div className="min-w-0 flex-1 rounded-xl rounded-tl-sm border border-amber-200 bg-amber-50 px-3 py-2">
                    <p className="flex items-center justify-between gap-2 text-xs"><b className="text-amber-800">{p?.name ?? 'Equipe'}</b><span className="text-amber-700/70">{fmtDateTime(n.created_at)}</span></p>
                    <p className="whitespace-pre-wrap break-words text-sm text-slate-800">{n.body}</p>
                  </div>
                  {(mine || isAdmin) && <button type="button" onClick={() => removeNote(n.id)} className="invisible self-center rounded p-1 text-slate-400 hover:text-red-600 group-hover:visible" aria-label="Apagar mensagem"><Trash2 size={14} /></button>}
                </li>
              )
            })}
          </ul>
          <form onSubmit={addNote} className="mt-3 flex items-end gap-2">
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={1} placeholder="Escreva uma mensagem para a equipe…" maxLength={2000}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); addNote(e as unknown as FormEvent) } }}
              className="min-h-[44px] flex-1 resize-y rounded-lg border border-slate-300 px-3 py-2.5 text-sm" data-testid="order-note-input" />
            <Button type="submit" disabled={!text.trim()} data-testid="order-note-send"><Send size={16} /></Button>
          </form>
        </Section>
      </div>

      {modal === 'close' && <CloseOrderModal order={o} clientName={client?.name} onClose={(c) => { setModal(''); if (c) refresh() }} />}
      {modal === 'receipt' && <ReceiptModal order={o} onClose={() => setModal('')} onChanged={refresh} />}
      {modal === 'receipt-edit' && <ReceiptEditModal order={o} clientName={client?.name} onClose={(c) => { setModal(''); if (c) refresh() }} />}
      {modal === 'charge' && (
        <ChargeModal amount={t.total || undefined} description={`OS nº ${o.number} · ${o.title}`} orderId={o.id} clientId={o.client_id} clientPhone={client?.phone}
          onClose={() => { setModal(''); refresh() }} />
      )}
    </Modal>
  )
}

function Section({ title, children, tone, icon }: { title: string; children: React.ReactNode; tone?: 'green'; icon?: React.ReactNode }) {
  return (
    <section className={`rounded-xl border p-3 ${tone === 'green' ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200'}`}>
      <p className={`mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide ${tone === 'green' ? 'text-emerald-700' : 'text-slate-400'}`}>{icon}{title}</p>
      {children}
    </section>
  )
}

