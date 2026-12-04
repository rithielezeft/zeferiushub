import { OrderView } from '../components/OrderView'
import { OrderActions } from '../components/OrderActions'
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Building2, Car, ClipboardList, ExternalLink, FileSignature, FileText, Pencil, Mail, MapPin, MessageCircle, Phone, Plus, QrCode, Repeat, Search, Trash2, Upload, UserPlus } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { useMembers } from '../lib/hooks'
import { CONTRACT_STATUS, ORDER_STATUS, brl, fmtDate, whatsapp } from '../lib/format'
import { UFS, lookupCep, maskCep, maskCnpj, maskCpf, maskPhone, validCnpj, validCpf } from '../lib/br'
import { ContractEditor, type Contract } from './Contracts'
import { OrderEditor, type Order } from './Orders'
import { ActionMenu, Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Spinner, Textarea } from '../components/ui'
import { useCanCharge } from '../components/Charges'
import { ImportModal } from '../components/ImportModal'
import DynamicFields, { FieldSummary } from '../components/DynamicFields'
import type { AssetDef } from '../lib/segments'

export interface FullClient {
  id: string
  tenant_id: string
  number: number
  person_type: 'pf' | 'pj'
  name: string
  document: string | null
  social_name: string | null
  trade_name: string | null
  state_registration: string | null
  contact_name: string | null
  rg: string | null
  rg_issuer: string | null
  birth_date: string | null
  phone: string | null
  phone2: string | null
  phone3: string | null
  email: string | null
  email2: string | null
  client_group: string | null
  origin: string | null
  hiring_reason: string | null
  father_name: string | null
  mother_name: string | null
  marital_status: string | null
  gender: string | null
  nationality: string | null
  profession: string | null
  zip_code: string | null
  street: string | null
  street_number: string | null
  complement: string | null
  district: string | null
  city: string | null
  state: string | null
  address_reference: string | null
  address: string | null
  notes: string | null
  created_at: string
}

type Form = Record<Exclude<keyof FullClient, 'id' | 'tenant_id' | 'created_at' | 'person_type' | 'number'>, string> & { person_type: 'pf' | 'pj' }

const FIELDS: (keyof Form)[] = [
  'name', 'document', 'social_name', 'trade_name', 'state_registration', 'contact_name', 'rg', 'rg_issuer', 'birth_date',
  'phone', 'phone2', 'phone3', 'email', 'email2', 'client_group', 'origin', 'hiring_reason', 'father_name', 'mother_name',
  'marital_status', 'gender', 'nationality', 'profession', 'zip_code', 'street', 'street_number', 'complement', 'district',
  'city', 'state', 'address_reference', 'address', 'notes',
]
const emptyForm = (): Form => ({ ...Object.fromEntries(FIELDS.map((f) => [f, ''])), person_type: 'pf', nationality: 'Brasileira' } as Form)
const toForm = (c: FullClient): Form => ({ ...Object.fromEntries(FIELDS.map((f) => [f, (c[f] as string | null) ?? ''])), person_type: c.person_type ?? 'pf' } as Form)

const GROUPS = ['Residencial', 'Comercial', 'Condomínio', 'Industrial', 'Órgão público']
const ORIGINS = ['Indicação', 'Google', 'Instagram', 'Facebook', 'WhatsApp', 'Site', 'Fachada / passou na frente', 'Cliente antigo', 'Outro']
const MARITAL = ['Solteiro(a)', 'Casado(a)', 'União estável', 'Divorciado(a)', 'Viúvo(a)']
const GENDERS = ['Feminino', 'Masculino', 'Outro', 'Prefiro não informar']

export const clientCode = (n: number | null | undefined) => (n ? `#${String(n).padStart(6, '0')}` : '')

export default function Clients({ startNew = false }: { startNew?: boolean }) {
  const { current, access, can, segment } = useAuth()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [items, setItems] = useState<FullClient[] | null>(null)
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<FullClient | null | 'new'>(startNew || params.get('novo') === '1' ? 'new' : null)
  const [error, setError] = useState('')
  const canEdit = access('clients') === 'edit'
  const tenantId = current?.tenant.id

  const load = useCallback(async () => {
    if (!tenantId) return
    let query = supabase.from('clients').select('*').eq('tenant_id', tenantId).order('name').limit(300)
    const term = q.trim().replace(/[%,()*#]/g, ' ').trim()
    // até 6 dígitos (ou começando com #) = código do cliente
    if (/^\d{1,6}$/.test(term)) query = query.eq('number', Number(term))
    else if (term) query = query.or(`name.ilike.%${term}%,phone.ilike.%${term}%,email.ilike.%${term}%,document.ilike.%${term}%,trade_name.ilike.%${term}%,city.ilike.%${term}%`)
    const { data, error } = await query
    if (error) setError('Erro ao carregar clientes.')
    setItems((data as FullClient[]) ?? [])
  }, [tenantId, q])

  useEffect(() => {
    const t = setTimeout(load, 250)
    return () => clearTimeout(t)
  }, [load])

  function close(changed?: boolean) {
    setEditing(null)
    if (startNew) return navigate('/clientes/lista', { replace: true })
    if (params.get('novo')) setParams({}, { replace: true })
    if (changed) load()
  }
  const open = (c: FullClient) => navigate(`/clientes/c/${c.id}`)
  const canCharge = useCanCharge(false)
  const [importing, setImporting] = useState(false)

  async function removeClient(c: FullClient) {
    if (!confirm(`Excluir o cliente "${c.name}"? Esta ação não pode ser desfeita.`)) return
    const { error } = await supabase.from('clients').delete().eq('id', c.id)
    if (error) return setError('Não é possível excluir: o cliente tem orçamentos, contratos ou ordens de serviço vinculados.')
    load()
  }

  const menu = (c: FullClient) => (
    <ActionMenu
      label={`Ações de ${c.name}`}
      items={[
        { label: 'Abrir ficha do cliente', icon: <ExternalLink size={16} />, onClick: () => open(c) },
        { label: 'Editar cliente', icon: <Pencil size={16} />, onClick: () => setEditing(c), hidden: !canEdit },
        { label: `Abrir ${segment.orderLabel.toLowerCase()}`, icon: <ClipboardList size={16} />, onClick: () => navigate(`/clientes/c/${c.id}?acao=os`), hidden: access('orders') !== 'edit' },
        { label: 'Novo orçamento', icon: <FileText size={16} />, onClick: () => navigate(`/clientes/orcamentos?novo=1&cliente=${c.id}`), hidden: access('quotes') !== 'edit' },
        { label: 'Adicionar contrato (modelo)', icon: <FileSignature size={16} />, onClick: () => navigate(`/clientes/c/${c.id}?acao=contrato`), hidden: access('contracts') !== 'edit' },
        { label: segment.asset ? `Adicionar ${segment.asset.label.toLowerCase()}` : '', icon: <Car size={16} />, onClick: () => navigate(`/clientes/c/${c.id}?acao=bem`), hidden: !segment.asset || !canEdit },
        { label: 'Cobrar cliente (Pix / link)', icon: <QrCode size={16} />, onClick: () => navigate(`/clientes/c/${c.id}?acao=cobrar`), hidden: !canCharge },
        { label: 'Plano do cliente (mensalidade)', icon: <Repeat size={16} />, onClick: () => navigate(`/clientes/c/${c.id}?acao=plano`), hidden: access('contracts') !== 'edit' },
        { label: 'WhatsApp', icon: <MessageCircle size={16} />, onClick: () => window.open(whatsapp(c.phone), '_blank'), hidden: !c.phone },
        { label: 'Excluir cliente', icon: <Trash2 size={16} />, onClick: () => removeClient(c), danger: true, hidden: !can('owner', 'admin') },
      ]}
    />
  )

  const place = (c: FullClient) => [c.city, c.state].filter(Boolean).join('/')

  return (
    <>
      <PageHeader
        title="Clientes"
        subtitle={items ? `${items.length} cliente(s)` : undefined}
        action={canEdit && (
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <Button variant="secondary" onClick={() => setImporting(true)}><Upload size={18} /> Importar</Button>
            <Button onClick={() => setEditing('new')}><UserPlus size={18} /> Novo cliente</Button>
          </div>
        )}
      />
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}

      <div className="relative mb-4">
        <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <Input placeholder="Buscar por nome, código, CPF/CNPJ, telefone ou cidade" value={q} onChange={(e) => setQ(e.target.value)} className="pl-10" />
      </div>

      {items === null ? (
        <Spinner />
      ) : items.length === 0 ? (
        <Empty
          title={q ? 'Nenhum cliente encontrado' : 'Nenhum cliente ainda'}
          text={q ? 'Tente outro termo de busca.' : 'Cadastre seu primeiro cliente para criar orçamentos, contratos e ordens de serviço.'}
          action={!q && canEdit && <Button onClick={() => setEditing('new')}><Plus size={18} /> Cadastrar cliente</Button>}
        />
      ) : (
        <>
          <div className="flex flex-col gap-2 md:hidden">
            {items.map((c) => (
              <Card key={c.id} className="p-4">
                <div className="flex items-start gap-2">
                <button onClick={() => open(c)} className="min-w-0 flex-1 text-left">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-medium"><span className="mr-1 text-xs font-normal text-slate-400">{clientCode(c.number)}</span>{c.name}</p>
                    {c.client_group && <Badge>{c.client_group}</Badge>}
                  </div>
                  {c.trade_name && <p className="text-sm text-slate-500">{c.trade_name}</p>}
                  <p className="text-sm text-slate-500">{[c.phone, place(c)].filter(Boolean).join(' · ')}</p>
                </button>
                {menu(c)}
                </div>
                {(c.phone || c.email) && (
                  <div className="mt-3 flex gap-2">
                    {c.phone && <a href={`tel:${c.phone.replace(/\D/g, '')}`} className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 py-2 text-sm"><Phone size={16} /> Ligar</a>}
                    {c.phone && <a href={whatsapp(c.phone)} target="_blank" rel="noreferrer" className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 py-2 text-sm text-emerald-700"><MessageCircle size={16} /> WhatsApp</a>}
                    {c.email && <a href={`mailto:${c.email}`} className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 py-2 text-sm"><Mail size={16} /> E-mail</a>}
                  </div>
                )}
              </Card>
            ))}
          </div>

          <Card className="hidden overflow-hidden md:block">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Código</th>
                  <th className="px-4 py-3 font-medium">Nome</th>
                  <th className="px-4 py-3 font-medium">CPF/CNPJ</th>
                  <th className="px-4 py-3 font-medium">Telefone</th>
                  <th className="px-4 py-3 font-medium">Cidade</th>
                  <th className="px-4 py-3 font-medium">Grupo</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((c) => (
                  <tr key={c.id} onClick={() => open(c)} className="cursor-pointer hover:bg-slate-50">
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-slate-500">{clientCode(c.number)}</td>
                    <td className="px-4 py-3">
                      <span className="flex items-center gap-2 font-medium">{c.person_type === 'pj' && <Building2 size={14} className="text-slate-400" />}{c.name}</span>
                      {c.trade_name && <span className="text-xs text-slate-500">{c.trade_name}</span>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">{c.document}</td>
                    <td className="whitespace-nowrap px-4 py-3">{c.phone}</td>
                    <td className="px-4 py-3">{place(c)}</td>
                    <td className="px-4 py-3">{c.client_group && <Badge>{c.client_group}</Badge>}</td>
                    <td className="px-4 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        {c.phone && (
                          <a href={whatsapp(c.phone)} target="_blank" rel="noreferrer" className="inline-flex rounded-lg p-2 text-emerald-700 hover:bg-emerald-50" title="WhatsApp">
                            <MessageCircle size={18} />
                          </a>
                        )}
                        {menu(c)}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}

      {importing && <ImportModal kind="clients" onClose={(c) => { setImporting(false); if (c) load() }} />}
      {editing && <ClientEditor client={editing === 'new' ? null : editing} readOnly={!canEdit} onClose={close} onCreated={(c) => navigate(`/clientes/c/${c.id}`, { replace: true })} />}
    </>
  )
}

export type Tab = 'cadastro' | 'endereco' | 'bens' | 'contratos' | 'ordens'

export function ClientEditor({ client, readOnly, onClose, onCreated, initialTab = 'cadastro' }: {
  client: FullClient | null
  readOnly: boolean
  onClose: (changed?: boolean) => void
  onCreated?: (c: FullClient) => void
  initialTab?: Tab
}) {
  const { current, can, access, segment } = useAuth()
  const [saved, setSaved] = useState<FullClient | null>(client)
  const [form, setForm] = useState<Form>(client ? toForm(client) : emptyForm())
  const [tab, setTab] = useState<Tab>(initialTab)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [changed, setChanged] = useState(false)
  const [cepBusy, setCepBusy] = useState(false)
  const pj = form.person_type === 'pj'
  const set = (k: keyof Form, v: string) => setForm((f) => ({ ...f, [k]: v }))

  async function cep(v: string) {
    set('zip_code', maskCep(v))
    if (v.replace(/\D/g, '').length !== 8) return
    setCepBusy(true)
    const r = await lookupCep(v)
    setCepBusy(false)
    if (r) setForm((f) => ({ ...f, street: r.street || f.street, district: r.district || f.district, city: r.city || f.city, state: r.state || f.state }))
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!current || readOnly) return
    setError('')
    setNotice('')
    if (!form.name.trim()) { setTab('cadastro'); return setError(pj ? 'Informe a razão social.' : 'Informe o nome.') }
    if (!form.phone.trim()) { setTab('cadastro'); return setError('Informe o Telefone 1.') }
    if (form.document.trim() && !(pj ? validCnpj(form.document) : validCpf(form.document))) {
      setTab('cadastro')
      return setError(pj ? 'CNPJ inválido. Confira os números.' : 'CPF inválido. Confira os números.')
    }
    setBusy(true)
    const payload: Record<string, string | null> = { person_type: form.person_type }
    for (const f of FIELDS) payload[f] = form[f].trim() === '' ? null : form[f].trim()
    if (!pj) Object.assign(payload, { trade_name: null, state_registration: null, contact_name: null })
    else Object.assign(payload, { social_name: null, rg: null, rg_issuer: null, birth_date: null, father_name: null, mother_name: null, marital_status: null, gender: null, profession: null })
    payload.address = [payload.street, payload.street_number, payload.district, payload.city && payload.state ? `${payload.city}/${payload.state}` : payload.city].filter(Boolean).join(', ') || null
    const id = saved?.id ?? crypto.randomUUID()
    const res = saved
      ? await supabase.from('clients').update(payload).eq('id', id)
      : await supabase.from('clients').insert({ ...payload, id, tenant_id: current.tenant.id })
    if (res.error) { setBusy(false); return setError('Não foi possível salvar. Verifique os dados.') }
    setChanged(true)
    // recarrega para liberar as abas de contratos e OS
    const { data } = await supabase.from('clients').select('*').eq('id', id).maybeSingle()
    setBusy(false)
    const row = (data as FullClient | null) ?? null
    if (row) { setSaved(row); setForm(toForm(row)) }
    if (!saved && row && onCreated) return onCreated(row)
    setNotice(saved ? 'Cadastro atualizado.' : `Cliente cadastrado com o código ${clientCode(row?.number)}.`)
  }

  async function remove() {
    if (!saved || !confirm(`Excluir o cliente "${saved.name}"?`)) return
    const { error } = await supabase.from('clients').delete().eq('id', saved.id)
    if (error) return setError('Não é possível excluir: o cliente tem orçamentos, contratos ou serviços vinculados.')
    onClose(true)
  }

  const tabs: { key: Tab; label: string; disabled?: boolean; hidden?: boolean }[] = [
    { key: 'cadastro', label: '01 · Cadastro' },
    { key: 'endereco', label: '02 · Endereço' },
    ...(segment.asset ? [{ key: 'bens' as Tab, label: (segment.assets?.length ?? 0) > 1 ? 'Bens' : segment.asset.plural, disabled: !saved }] : []),
    { key: 'contratos', label: 'Contratos', disabled: !saved, hidden: access('contracts') === 'none' },
    { key: 'ordens', label: segment.orderPlural, disabled: !saved, hidden: access('orders') === 'none' },
  ].filter((t) => !('hidden' in t && t.hidden)).map((t, i) => ({ ...t, label: `${String(i + 1).padStart(2, '0')} · ${t.label}` }))

  return (
    <Modal open title={saved ? `${clientCode(saved.number)} · ${saved.name}` : 'Novo cliente'} onClose={() => onClose(changed)}>
      <div className="-mx-5 mb-4 flex gap-1 overflow-x-auto border-b border-slate-200 px-5">
        {tabs.filter((t) => !t.hidden).map((t) => (
          <button
            key={t.key}
            type="button"
            disabled={t.disabled}
            onClick={() => setTab(t.key)}
            title={t.disabled ? 'Salve o cadastro primeiro' : undefined}
            className={`shrink-0 border-b-2 px-2 pb-2 text-sm font-medium ${tab === t.key ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500'} disabled:opacity-40`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {(tab === 'cadastro' || tab === 'endereco') && (
        <form onSubmit={save} className="flex flex-col gap-4">
          {error && <Alert>{error}</Alert>}
          {notice && <Alert kind="success">{notice}</Alert>}
          <fieldset disabled={readOnly} className="flex flex-col gap-4">
            {tab === 'cadastro' ? (
              <>
                <div>
                  <p className="mb-1 text-xs text-slate-500">Tipo de cliente</p>
                  <div className="flex gap-5">
                    {(['pf', 'pj'] as const).map((t) => (
                      <label key={t} className="flex items-center gap-2 text-sm">
                        <input type="radio" name="ptype" checked={form.person_type === t} onChange={() => setForm({ ...form, person_type: t, document: '' })} className="h-4 w-4" />
                        {t === 'pf' ? 'Pessoa Física' : 'Pessoa Jurídica'}
                      </label>
                    ))}
                  </div>
                </div>

                <Grid>
                  <Field label={pj ? 'Razão social *' : 'Nome *'}><Input value={form.name} onChange={(e) => set('name', e.target.value)} autoFocus={!saved} /></Field>
                  <Field label={pj ? 'CNPJ' : 'CPF'}>
                    <Input inputMode="numeric" value={form.document} onChange={(e) => set('document', pj ? maskCnpj(e.target.value) : maskCpf(e.target.value))} placeholder={pj ? '00.000.000/0000-00' : '000.000.000-00'} />
                  </Field>
                  {pj ? (
                    <Field label="Nome fantasia"><Input value={form.trade_name} onChange={(e) => set('trade_name', e.target.value)} /></Field>
                  ) : (
                    <Field label="Nome social"><Input value={form.social_name} onChange={(e) => set('social_name', e.target.value)} /></Field>
                  )}
                </Grid>

                {pj ? (
                  <Grid>
                    <Field label="Inscrição estadual"><Input value={form.state_registration} onChange={(e) => set('state_registration', e.target.value)} /></Field>
                    <Field label="Responsável / contato"><Input value={form.contact_name} onChange={(e) => set('contact_name', e.target.value)} /></Field>
                  </Grid>
                ) : (
                  <Grid>
                    <Field label="RG"><Input value={form.rg} onChange={(e) => set('rg', e.target.value)} /></Field>
                    <Field label="RG emissor"><Input value={form.rg_issuer} onChange={(e) => set('rg_issuer', e.target.value)} placeholder="SSP/SP" /></Field>
                    <Field label="Nascimento"><Input type="date" value={form.birth_date} onChange={(e) => set('birth_date', e.target.value)} /></Field>
                  </Grid>
                )}

                <Grid>
                  <Field label="Telefone 1 *"><Input type="tel" inputMode="tel" value={form.phone} onChange={(e) => set('phone', maskPhone(e.target.value))} placeholder="(00) 00000-0000" /></Field>
                  <Field label="Telefone 2"><Input type="tel" inputMode="tel" value={form.phone2} onChange={(e) => set('phone2', maskPhone(e.target.value))} /></Field>
                  <Field label="Telefone 3"><Input type="tel" inputMode="tel" value={form.phone3} onChange={(e) => set('phone3', maskPhone(e.target.value))} /></Field>
                </Grid>
                <Grid cols={2}>
                  <Field label="E-mail principal"><Input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} /></Field>
                  <Field label="E-mail secundário"><Input type="email" value={form.email2} onChange={(e) => set('email2', e.target.value)} /></Field>
                </Grid>
                <Grid>
                  <Field label="Grupo do cliente"><Combo value={form.client_group} options={GROUPS} onChange={(v) => set('client_group', v)} /></Field>
                  <Field label="Origem do cliente"><Combo value={form.origin} options={ORIGINS} onChange={(v) => set('origin', v)} /></Field>
                  <Field label="Motivo da contratação"><Input value={form.hiring_reason} onChange={(e) => set('hiring_reason', e.target.value)} /></Field>
                </Grid>

                {!pj && (
                  <>
                    <Grid>
                      <Field label="Nome do pai"><Input value={form.father_name} onChange={(e) => set('father_name', e.target.value)} /></Field>
                      <Field label="Nome da mãe"><Input value={form.mother_name} onChange={(e) => set('mother_name', e.target.value)} /></Field>
                      <Field label="Estado civil"><Combo value={form.marital_status} options={MARITAL} onChange={(v) => set('marital_status', v)} /></Field>
                    </Grid>
                    <Grid>
                      <Field label="Gênero"><Combo value={form.gender} options={GENDERS} onChange={(v) => set('gender', v)} /></Field>
                      <Field label="Nacionalidade"><Input value={form.nationality} onChange={(e) => set('nationality', e.target.value)} /></Field>
                      <Field label="Profissão"><Input value={form.profession} onChange={(e) => set('profession', e.target.value)} /></Field>
                    </Grid>
                  </>
                )}
                <Field label="Observações"><Textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
              </>
            ) : (
              <>
                <Grid>
                  <Field label={cepBusy ? 'CEP (buscando…)' : 'CEP'}><Input inputMode="numeric" value={form.zip_code} onChange={(e) => cep(e.target.value)} placeholder="00000-000" /></Field>
                  <div className="sm:col-span-2"><Field label="Rua / avenida"><Input value={form.street} onChange={(e) => set('street', e.target.value)} /></Field></div>
                </Grid>
                <Grid>
                  <Field label="Número"><Input value={form.street_number} onChange={(e) => set('street_number', e.target.value)} /></Field>
                  <Field label="Complemento"><Input value={form.complement} onChange={(e) => set('complement', e.target.value)} placeholder="Apto, bloco, sala…" /></Field>
                  <Field label="Bairro"><Input value={form.district} onChange={(e) => set('district', e.target.value)} /></Field>
                </Grid>
                <Grid cols={2}>
                  <Field label="Cidade"><Input value={form.city} onChange={(e) => set('city', e.target.value)} /></Field>
                  <Field label="UF">
                    <Select value={form.state} onChange={(e) => set('state', e.target.value)}>
                      <option value="">—</option>
                      {UFS.map((u) => <option key={u} value={u}>{u}</option>)}
                    </Select>
                  </Field>
                </Grid>
                <Field label="Ponto de referência"><Input value={form.address_reference} onChange={(e) => set('address_reference', e.target.value)} /></Field>
                {form.street && form.city && (
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([form.street, form.street_number, form.district, form.city, form.state].filter(Boolean).join(', '))}`}
                    target="_blank" rel="noreferrer" className="flex items-center gap-1 text-sm text-brand-600 hover:underline"
                  >
                    <MapPin size={16} /> Ver no mapa
                  </a>
                )}
              </>
            )}
          </fieldset>
          {!readOnly && (
            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-between">
              {saved && can('owner', 'admin') ? <Button type="button" variant="ghost" onClick={remove} className="text-red-600"><Trash2 size={16} /> Excluir cliente</Button> : <span />}
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                {tab === 'cadastro' && <Button type="button" variant="secondary" onClick={() => setTab('endereco')}>Próximo: endereço</Button>}
                <Button type="submit" loading={busy}>{saved ? 'Salvar alterações' : 'Cadastrar cliente'}</Button>
              </div>
            </div>
          )}
        </form>
      )}

      {tab === 'bens' && saved && (segment.assets?.length ?? 0) > 1 && <div className="flex flex-col gap-6">{segment.assets!.map((a) => <div key={a.kind}><p className="mb-2 font-medium">{a.plural}</p><ClientAssets client={saved} def={a} onlyKind /></div>)}</div>}
      {tab === 'bens' && saved && (segment.assets?.length ?? 0) <= 1 && segment.asset && <ClientAssets client={saved} def={segment.asset} readOnly={readOnly} />}
      {tab === 'contratos' && saved && <ClientContracts client={saved} />}
      {tab === 'ordens' && saved && <ClientOrders client={saved} />}
    </Modal>
  )
}

interface Asset { id: string; client_id: string; kind: string; title: string; data: Record<string, string>; active: boolean }

export function ClientAssets({ client, def, readOnly, autoNew, onlyKind }: { client: FullClient; def: AssetDef; readOnly?: boolean; autoNew?: boolean; onlyKind?: boolean }) {
  const { current } = useAuth()
  const [rows, setRows] = useState<Asset[] | null>(null)
  const [editing, setEditing] = useState<Asset | null | 'new'>(null)
  const [data, setData] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    let q = supabase.from('client_assets').select('*').eq('client_id', client.id)
    if (onlyKind) q = q.eq('kind', def.kind)
    const { data } = await q.order('created_at')
    setRows((data as Asset[]) ?? [])
  }, [client.id, onlyKind, def.kind])
  useEffect(() => { load() }, [load])
  useEffect(() => { if (autoNew && !readOnly) open('new') }, [autoNew])

  function open(a: Asset | 'new') {
    setEditing(a)
    setData(a === 'new' ? {} : { ...a.data })
    setError('')
  }

  async function save() {
    if (!current || !editing) return
    const missing = def.fields.find((f) => f.required && !(data[f.key] ?? '').trim())
    if (missing) return setError(`Preencha: ${missing.label}.`)
    const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => (v ?? '').toString().trim() !== ''))
    const title = def.title(clean) || def.label
    setBusy(true)
    const res = editing === 'new'
      ? await supabase.from('client_assets').insert({ tenant_id: current.tenant.id, client_id: client.id, kind: def.kind, title, data: clean })
      : await supabase.from('client_assets').update({ title, data: clean }).eq('id', editing.id)
    setBusy(false)
    if (res.error) return setError('Não foi possível salvar.')
    setEditing(null)
    load()
  }

  async function remove() {
    if (!editing || editing === 'new' || !confirm(`Excluir ${def.label.toLowerCase()} "${editing.title}"?`)) return
    await supabase.from('client_assets').delete().eq('id', editing.id)
    setEditing(null)
    load()
  }

  return (
    <div className="flex flex-col gap-2">
      {!readOnly && <Button variant="secondary" onClick={() => open('new')}><Plus size={16} /> Adicionar {def.label.toLowerCase()}</Button>}
      {!rows ? <Spinner /> : rows.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nenhum(a) {def.label.toLowerCase()} cadastrado(a).</p> : rows.map((a) => (
        <button key={a.id} onClick={() => open(a)} className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3 text-left hover:border-brand-500">
          <span className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-medium">{def.kind === 'vehicle' && <Car size={16} className="text-slate-400" />}{a.title}</span>
            <Pencil size={14} className="shrink-0 text-slate-400" />
          </span>
          <FieldSummary fields={def.fields.filter((f) => f.type === 'textarea' || !['plate', 'name', 'plan', 'type', 'device'].includes(f.key))} value={a.data} />
        </button>
      ))}
      {editing && (
        <Modal open title={editing === 'new' ? `Novo(a) ${def.label.toLowerCase()}` : editing.title} onClose={() => setEditing(null)}>
          <div className="flex flex-col gap-4">
            {error && <Alert>{error}</Alert>}
            <DynamicFields fields={def.fields} value={data} onChange={setData} disabled={readOnly} />
            {!readOnly && (
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                {editing !== 'new' ? <Button variant="ghost" onClick={remove} className="text-red-600"><Trash2 size={16} /> Excluir</Button> : <span />}
                <Button onClick={save} loading={busy}>Salvar</Button>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}

export function ClientContracts({ client }: { client: FullClient }) {
  const { access } = useAuth()
  const [rows, setRows] = useState<Contract[] | null>(null)
  const [editing, setEditing] = useState<Contract | null | 'new'>(null)
  const a = access('contracts')
  const load = useCallback(async () => {
    const { data } = await supabase.from('contracts').select('*').eq('client_id', client.id).order('number', { ascending: false })
    setRows((data as Contract[]) ?? [])
  }, [client.id])
  useEffect(() => { load() }, [load])

  if (a === 'locked') return <p className="py-6 text-center text-sm text-slate-500">Contratos não estão disponíveis no seu plano.</p>
  return (
    <div className="flex flex-col gap-2">
      {a === 'edit' && <Button variant="secondary" onClick={() => setEditing('new')}><FileSignature size={16} /> Novo contrato para este cliente</Button>}
      {!rows ? <Spinner /> : rows.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nenhum contrato.</p> : rows.map((c) => (
        <button key={c.id} onClick={() => setEditing(c)} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-3 text-left hover:border-brand-500">
          <span className="min-w-0">
            <span className="block text-xs text-slate-400">Nº {c.number} · desde {fmtDate(c.start_date)}</span>
            <span className="block truncate text-sm font-medium">{c.title}</span>
          </span>
          <span className="flex shrink-0 flex-col items-end gap-1">
            <span className="text-sm font-semibold">{brl(Number(c.value))}</span>
            <Badge tone={CONTRACT_STATUS[c.status].tone}>{CONTRACT_STATUS[c.status].label}</Badge>
          </span>
        </button>
      ))}
      {editing && (
        <ContractEditor
          contract={editing === 'new' ? null : editing}
          clients={[{ id: client.id, name: client.name }]}
          presetClientId={client.id}
          readOnly={a !== 'edit'}
          onClose={(changed) => { setEditing(null); if (changed) load() }}
        />
      )}
    </div>
  )
}

export function ClientOrders({ client, onChanged }: { client: FullClient; onChanged?: () => void }) {
  const { access } = useAuth()
  const members = useMembers()
  const [rows, setRows] = useState<Order[] | null>(null)
  const [editing, setEditing] = useState<Order | null | 'new'>(null)
  const [viewing, setViewing] = useState<string | null>(null)
  const [backTo, setBackTo] = useState<string | null>(null)
  const a = access('orders')
  const load = useCallback(async () => {
    const { data } = await supabase.from('service_orders').select('*').eq('client_id', client.id).order('number', { ascending: false })
    setRows((data as Order[]) ?? [])
  }, [client.id])
  useEffect(() => { load() }, [load])
  const changed = () => { load(); onChanged?.() }

  return (
    <div className="flex flex-col gap-2">
      {a === 'edit' && <Button variant="secondary" onClick={() => setEditing('new')}><ClipboardList size={16} /> Abrir OS para este cliente</Button>}
      {!rows ? <Spinner /> : rows.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nenhuma ordem de serviço.</p> : rows.map((o) => (
        <div key={o.id} className="flex items-center gap-2 rounded-lg border border-slate-200 p-2 pl-3 hover:border-brand-500">
          <button onClick={() => setViewing(o.id)} data-testid="client-order" className="flex min-w-0 flex-1 items-center justify-between gap-3 py-1 text-left">
            <span className="min-w-0">
              <span className="block text-xs text-slate-400">OS nº {o.number} · {fmtDate(o.created_at)}{o.protocol ? ` · protocolo ${o.protocol}` : ''}</span>
              <span className="block truncate text-sm font-medium">{o.title}</span>
            </span>
            <Badge tone={ORDER_STATUS[o.status].tone}>{ORDER_STATUS[o.status].label}</Badge>
          </button>
          <OrderActions order={o} clientName={client.name} clientPhone={client.phone} onView={() => setViewing(o.id)} onEdit={() => setEditing(o)} onChanged={changed} />
        </div>
      ))}
      {viewing && !editing && (
        <OrderView orderId={viewing} onClose={(c) => { setViewing(null); if (c) changed() }} onEdit={(o) => { setBackTo(o.id); setViewing(null); setEditing(o) }} />
      )}
      {editing && (
        <OrderEditor
          order={editing === 'new' ? null : editing}
          clients={[{ id: client.id, name: client.name, phone: client.phone }]}
          members={members}
          presetClientId={client.id}
          onClose={(ch) => { setEditing(null); if (ch) changed(); if (backTo) { setViewing(backTo); setBackTo(null) } }}
        />
      )}
    </div>
  )
}

function Grid({ children, cols = 3 }: { children: ReactNode; cols?: 2 | 3 }) {
  return <div className={`grid gap-4 ${cols === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>{children}</div>
}

/** Lista com opções prontas, mas aceita texto livre. */
function Combo({ value, options, onChange }: { value: string; options: string[]; onChange: (v: string) => void }) {
  const known = !value || options.includes(value)
  const [other, setOther] = useState(!known)
  if (other) return <Input value={value} onChange={(e) => onChange(e.target.value)} onBlur={() => { if (!value) setOther(false) }} autoFocus />
  return (
    <Select value={value} onChange={(e) => (e.target.value === '__outro' ? (onChange(''), setOther(true)) : onChange(e.target.value))}>
      <option value="">Selecione…</option>
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
      <option value="__outro">Outro…</option>
    </Select>
  )
}
