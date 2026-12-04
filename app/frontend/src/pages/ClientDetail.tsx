import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft, Building2, Car, ClipboardList, FileSignature, FileText, Globe, Mail, MapPin, MessageCircle, Pencil, Phone, QrCode, Repeat, Trash2, User, Wallet,
} from 'lucide-react'
import { PortalLinkModal } from '../components/PortalLink'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { useMembers } from '../lib/hooks'
import { QUOTE_STATUS, brl, fmtDate, whatsapp } from '../lib/format'
import { ClientAssets, ClientContracts, ClientEditor, ClientOrders, clientCode, type FullClient } from './Clients'
import { ContractEditor } from './Contracts'
import { OrderEditor } from './Orders'
import { ActionMenu, Alert, Badge, Card, Spinner } from '../components/ui'
import { ChargeModal, ChargesSection, useCanCharge } from '../components/Charges'
import { ClientPlanCard, SubscriptionModal } from './ServicePlans'

type Tab = 'resumo' | 'bens' | 'ordens' | 'contratos' | 'orcamentos' | 'financeiro'

export default function ClientDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { current, access, can, segment } = useAuth()
  const members = useMembers()
  const [client, setClient] = useState<FullClient | null | undefined>(undefined)
  const [tab, setTab] = useState<Tab>('resumo')
  const [stats, setStats] = useState({ open: 0, done: 0, contracts: 0, quotes: 0, billed: 0 })
  const [editing, setEditing] = useState(false)
  const [charging, setCharging] = useState(false)
  const [planOpen, setPlanOpen] = useState(false)
  const [portalOpen, setPortalOpen] = useState(false)
  const [planKey, setPlanKey] = useState(0)
  const [chargesKey, setChargesKey] = useState(0)
  const canCharge = useCanCharge(false)
  const [newOrder, setNewOrder] = useState(false)
  const [newContract, setNewContract] = useState(false)
  const [assetNew, setAssetNew] = useState(0)
  const [refresh, setRefresh] = useState(0)
  const [error, setError] = useState('')
  const canEdit = access('clients') === 'edit'

  const load = useCallback(async () => {
    if (!id) return
    const { data } = await supabase.from('clients').select('*').eq('id', id).maybeSingle()
    setClient((data as FullClient) ?? null)
    const [o, c, q, f] = await Promise.all([
      supabase.from('service_orders').select('status').eq('client_id', id),
      access('contracts') !== 'none' && access('contracts') !== 'locked' ? supabase.from('contracts').select('status').eq('client_id', id) : Promise.resolve({ data: [] }),
      access('quotes') !== 'none' && access('quotes') !== 'locked' ? supabase.from('quotes').select('status').eq('client_id', id) : Promise.resolve({ data: [] }),
      access('finance') === 'edit' || access('finance') === 'view' ? supabase.from('financial_entries').select('amount, paid_at, type').eq('client_id', id) : Promise.resolve({ data: [] }),
    ])
    const os = (o.data ?? []) as { status: string }[]
    setStats({
      open: os.filter((x) => ['open', 'scheduled', 'in_progress'].includes(x.status)).length,
      done: os.filter((x) => x.status === 'done').length,
      contracts: ((c.data ?? []) as { status: string }[]).filter((x) => x.status === 'active').length,
      quotes: ((q.data ?? []) as { status: string }[]).length,
      billed: ((f.data ?? []) as { amount: number; paid_at: string | null; type: string }[]).filter((x) => x.type === 'receivable' && x.paid_at).reduce((s, x) => s + Number(x.amount), 0),
    })
  }, [id, refresh])
  useEffect(() => { load() }, [load])

  // ações vindas do menu ⋯ da lista de clientes (?acao=…)
  const [params, setParams] = useSearchParams()
  useEffect(() => {
    const acao = params.get('acao')
    if (!acao || !client) return
    setParams({}, { replace: true })
    if (acao === 'editar') setEditing(true)
    else if (acao === 'os') setNewOrder(true)
    else if (acao === 'contrato') autoContract()
    else if (acao === 'cobrar') setCharging(true)
    else if (acao === 'bem') { setTab('bens'); setAssetNew((n) => n + 1) }
    else if (acao === 'financeiro') setTab('financeiro')
    else if (acao === 'plano') setPlanOpen(true)
  }, [params, client])

  function autoContract() {
    if (!client) return
    setNewContract(true)
  }

  async function remove() {
    if (!client || !confirm(`Excluir o cliente "${client.name}"? Esta ação não pode ser desfeita.`)) return
    const { error } = await supabase.from('clients').delete().eq('id', client.id)
    if (error) return setError('Não é possível excluir: o cliente tem orçamentos, contratos ou ordens de serviço vinculados.')
    navigate('/clientes/lista', { replace: true })
  }

  if (client === undefined) return <Spinner />
  if (client === null) return <Alert>Cliente não encontrado ou sem permissão de acesso.</Alert>

  const asset = segment.asset
  const ok = (m: Parameters<typeof access>[0]) => access(m) === 'view' || access(m) === 'edit'
  const tabs: { key: Tab; label: string; show: boolean }[] = [
    { key: 'resumo', label: 'Resumo', show: true },
    { key: 'bens', label: (segment.assets?.length ?? 0) > 1 ? 'Bens' : asset?.plural ?? '', show: !!asset },
    { key: 'ordens', label: segment.orderPlural, show: ok('orders') },
    { key: 'contratos', label: 'Contratos', show: ok('contracts') },
    { key: 'orcamentos', label: 'Orçamentos', show: ok('quotes') },
    { key: 'financeiro', label: 'Financeiro', show: ok('finance') },
  ]
  const fields: [string, string | null][] = client.person_type === 'pj'
    ? [['CNPJ', client.document], ['Nome fantasia', client.trade_name], ['Inscrição estadual', client.state_registration], ['Contato', client.contact_name]]
    : [['CPF', client.document], ['Nome social', client.social_name], ['RG', [client.rg, client.rg_issuer].filter(Boolean).join(' · ') || null], ['Nascimento', client.birth_date ? fmtDate(client.birth_date) : null],
       ['Estado civil', client.marital_status], ['Profissão', client.profession], ['Mãe', client.mother_name], ['Pai', client.father_name]]
  const contact: [string, string | null][] = [
    ['Telefone 1', client.phone], ['Telefone 2', client.phone2], ['Telefone 3', client.phone3], ['E-mail', client.email], ['E-mail secundário', client.email2],
    ['Grupo', client.client_group], ['Origem', client.origin], ['Motivo da contratação', client.hiring_reason],
  ]
  const fullAddress = [client.street && `${client.street}${client.street_number ? `, ${client.street_number}` : ''}`, client.complement, client.district, client.city && `${client.city}${client.state ? `/${client.state}` : ''}`, client.zip_code].filter(Boolean).join(' · ')

  return (
    <>
      <Link to="/clientes/lista" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft size={16} /> Clientes</Link>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}

      <Card className="mb-4 p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
              {client.person_type === 'pj' ? <Building2 size={24} /> : <User size={24} />}
            </span>
            <div className="min-w-0">
              <p className="font-mono text-xs text-slate-400">{clientCode(client.number)}</p>
              <h1 className="truncate text-xl font-semibold">{client.name}</h1>
              <div className="mt-1 flex flex-wrap gap-1">
                <Badge>{client.person_type === 'pj' ? 'Pessoa Jurídica' : 'Pessoa Física'}</Badge>
                {client.client_group && <Badge tone="blue">{client.client_group}</Badge>}
                <span className="text-xs text-slate-400">cliente desde {fmtDate(client.created_at)}</span>
              </div>
            </div>
          </div>
          <ActionMenu
            label="Ações do cliente"
            items={[
              { label: 'Editar cliente', icon: <Pencil size={16} />, onClick: () => setEditing(true), hidden: !canEdit },
              { label: `Abrir ${segment.orderLabel.toLowerCase()}`, icon: <ClipboardList size={16} />, onClick: () => setNewOrder(true), hidden: access('orders') !== 'edit' },
              { label: 'Novo orçamento', icon: <FileText size={16} />, onClick: () => navigate('/clientes/orcamentos?novo=1'), hidden: access('quotes') !== 'edit' },
              { label: 'Adicionar contrato (modelo)', icon: <FileSignature size={16} />, onClick: autoContract, hidden: access('contracts') !== 'edit' },
              { label: 'Editar contratos', icon: <FileSignature size={16} />, onClick: () => setTab('contratos'), hidden: access('contracts') !== 'edit' },
              { label: 'Plano do cliente (mensalidade)', icon: <Repeat size={16} />, onClick: () => setPlanOpen(true), hidden: access('contracts') !== 'edit' },
              { label: segment.id === 'internet' ? 'Editar instalação' : `Adicionar ${asset?.label.toLowerCase() ?? ''}`, icon: <Car size={16} />, onClick: () => { setTab('bens'); setAssetNew((n) => n + 1) }, hidden: !asset || !canEdit },
              { label: 'Portal do cliente (link)', icon: <Globe size={16} />, onClick: () => setPortalOpen(true) },
              { label: 'Cobrar cliente (Pix / link)', icon: <QrCode size={16} />, onClick: () => setCharging(true), hidden: !canCharge },
              { label: 'Excluir cliente', icon: <Trash2 size={16} />, onClick: remove, danger: true, hidden: !can('owner', 'admin') },
            ]}
          />
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {client.phone && <a href={`tel:${client.phone.replace(/\D/g, '')}`} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-sm hover:bg-slate-50"><Phone size={16} /> {client.phone}</a>}
          {client.phone && <a href={whatsapp(client.phone)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-sm text-emerald-700 hover:bg-emerald-50"><MessageCircle size={16} /> WhatsApp</a>}
          {client.email && <a href={`mailto:${client.email}`} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-sm hover:bg-slate-50"><Mail size={16} /> {client.email}</a>}
          {fullAddress && (
            <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddress)}`} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-sm hover:bg-slate-50">
              <MapPin size={16} className="shrink-0" /> <span className="truncate">{fullAddress}</span>
            </a>
          )}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            [`${segment.orderPlural} em aberto`, stats.open, ok('orders')],
            ['Concluídas', stats.done, ok('orders')],
            ['Contratos ativos', stats.contracts, ok('contracts')],
            ['Recebido', brl(stats.billed), ok('finance')],
          ].filter((x) => x[2]).map(([l, v]) => (
            <div key={String(l)} className="rounded-lg bg-slate-50 p-3">
              <p className="text-lg font-semibold">{v as string | number}</p>
              <p className="text-xs text-slate-500">{l as string}</p>
            </div>
          ))}
        </div>
      </Card>

      <div className="mb-3 flex gap-1 overflow-x-auto border-b border-slate-200">
        {tabs.filter((t) => t.show).map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)} className={`shrink-0 border-b-2 px-3 pb-2 text-sm font-medium ${tab === t.key ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500'}`}>{t.label}</button>
        ))}
      </div>

      <div key={`${tab}-${refresh}`}>
        {tab === 'resumo' && (
          <div className="grid gap-3 lg:grid-cols-2">
            <Card className="p-4"><p className="mb-3 font-medium">Dados cadastrais</p><Info rows={fields} /></Card>
            <Card className="p-4"><p className="mb-3 font-medium">Contato e relacionamento</p><Info rows={contact} /></Card>
            {ok('contracts') && <div className="lg:col-span-2"><ClientPlanCard clientId={client.id} clientName={client.name} canEdit={access('contracts') === 'edit'} refreshKey={planKey} /></div>}
            {client.notes && <Card className="p-4 lg:col-span-2"><p className="mb-1 font-medium">Observações</p><p className="whitespace-pre-line text-sm text-slate-600">{client.notes}</p></Card>}
          </div>
        )}
        {tab === 'bens' && asset && (segment.assets?.length ?? 0) > 1 && (
          <div className="flex flex-col gap-6">
            {segment.assets!.map((a, i) => <div key={a.kind}><p className="mb-2 font-medium">{a.plural}</p><ClientAssets client={client} def={a} onlyKind readOnly={!canEdit} autoNew={i === 0 && assetNew > 0} key={`${a.kind}-${assetNew}`} /></div>)}
          </div>
        )}
        {tab === 'bens' && asset && (segment.assets?.length ?? 0) <= 1 && <ClientAssets client={client} def={asset} readOnly={!canEdit} autoNew={assetNew > 0} key={assetNew} />}
        {tab === 'ordens' && <ClientOrders client={client} onChanged={load} />}
        {tab === 'contratos' && <ClientContracts client={client} />}
        {tab === 'orcamentos' && <ClientQuotes clientId={client.id} />}
        {tab === 'financeiro' && (
          <div className="flex flex-col gap-4">
            <ChargesSection key={chargesKey} clientId={client.id} description={`Serviços · ${client.name}`} clientPhone={client.phone} />
            <ClientFinance clientId={client.id} key={`f${chargesKey}`} />
          </div>
        )}
      </div>

      {portalOpen && (client as { portal_token?: string }).portal_token && <PortalLinkModal client={{ id: client.id, name: client.name, phone: client.phone, portal_token: (client as { portal_token?: string }).portal_token! }} company={current?.tenant.name ?? ''} canEdit={canEdit} onClose={() => setPortalOpen(false)} />}
      {planOpen && <SubscriptionModal clientId={client.id} clientName={client.name} sub={null} onClose={(c) => { setPlanOpen(false); if (c) { setTab('resumo'); setPlanKey((k) => k + 1) } }} />}
      {charging && (
        <ChargeModal description={`Serviços · ${client.name}`} clientId={client.id} clientPhone={client.phone}
          onClose={(c) => { setCharging(false); if (c) { setTab('financeiro'); setChargesKey((k) => k + 1) } }} />
      )}
      {editing && <ClientEditor client={client} readOnly={!canEdit} onClose={(c) => { setEditing(false); if (c) setRefresh((n) => n + 1) }} />}
      {newOrder && (
        <OrderEditor order={null} clients={[{ id: client.id, name: client.name, phone: client.phone }]} members={members} presetClientId={client.id}
          onClose={(c) => { setNewOrder(false); if (c) { setTab('ordens'); setRefresh((n) => n + 1) } }} />
      )}
      {newContract && (
        <ContractEditor contract={null} clients={[{ id: client.id, name: client.name }]} presetClientId={client.id} autoTemplate
          onClose={(c) => { setNewContract(false); if (c) { setTab('contratos'); setRefresh((n) => n + 1) } }} />
      )}
    </>
  )
}

function Info({ rows }: { rows: [string, string | null][] }) {
  const filled = rows.filter(([, v]) => v)
  if (!filled.length) return <p className="text-sm text-slate-400">Nada preenchido.</p>
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
      {filled.map(([k, v]) => (
        <div key={k} className="min-w-0"><dt className="text-xs text-slate-400">{k}</dt><dd className="truncate">{v}</dd></div>
      ))}
    </dl>
  )
}

function ClientQuotes({ clientId }: { clientId: string }) {
  const [rows, setRows] = useState<{ id: string; number: number; title: string; total: number; status: keyof typeof QUOTE_STATUS; created_at: string }[] | null>(null)
  useEffect(() => {
    supabase.from('quotes').select('id, number, title, total, status, created_at').eq('client_id', clientId).order('number', { ascending: false })
      .then(({ data }) => setRows((data as never[]) ?? []))
  }, [clientId])
  if (!rows) return <Spinner />
  if (!rows.length) return <p className="py-6 text-center text-sm text-slate-500">Nenhum orçamento.</p>
  return (
    <div className="flex flex-col gap-2">
      {rows.map((q) => (
        <Link key={q.id} to="/clientes/orcamentos" className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3 hover:border-brand-500">
          <span className="min-w-0"><span className="block text-xs text-slate-400">Nº {q.number} · {fmtDate(q.created_at)}</span><span className="block truncate text-sm font-medium">{q.title}</span></span>
          <span className="flex shrink-0 flex-col items-end gap-1"><span className="text-sm font-semibold">{brl(Number(q.total))}</span><Badge tone={QUOTE_STATUS[q.status].tone}>{QUOTE_STATUS[q.status].label}</Badge></span>
        </Link>
      ))}
    </div>
  )
}

function ClientFinance({ clientId }: { clientId: string }) {
  const [rows, setRows] = useState<{ id: string; description: string; amount: number; due_date: string; paid_at: string | null; type: string }[] | null>(null)
  useEffect(() => {
    supabase.from('financial_entries').select('id, description, amount, due_date, paid_at, type').eq('client_id', clientId).order('due_date', { ascending: false })
      .then(({ data }) => setRows((data as never[]) ?? []))
  }, [clientId])
  if (!rows) return <Spinner />
  if (!rows.length) return <p className="py-6 text-center text-sm text-slate-500">Nenhum lançamento para este cliente.</p>
  const today = new Date().toISOString().slice(0, 10)
  return (
    <Card className="divide-y divide-slate-100">
      {rows.map((r) => (
        <div key={r.id} className="flex items-center justify-between gap-3 p-3">
          <span className="min-w-0"><span className="block truncate text-sm font-medium">{r.description}</span><span className="text-xs text-slate-500">Vence {fmtDate(r.due_date)}</span></span>
          <span className="flex shrink-0 flex-col items-end gap-1">
            <span className="text-sm font-semibold"><Wallet size={12} className="mr-1 inline text-slate-400" />{brl(Number(r.amount))}</span>
            {r.paid_at ? <Badge tone="green">Pago</Badge> : r.due_date < today ? <Badge tone="red">Vencido</Badge> : <Badge>Em aberto</Badge>}
          </span>
        </div>
      ))}
    </Card>
  )
}
