import { examplesOf } from '../lib/segments'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Download, Eye, FileSignature, FileText, Plus, Printer, RefreshCw, Search, Star, Trash2 } from 'lucide-react'
import { textPdf } from '../lib/pdf'
import { saveFile } from '../lib/download'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { useClientOptions } from '../lib/hooks'
import { BILLING_CYCLE, CONTRACT_STATUS, brl, fmtDate, localDate, num } from '../lib/format'
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Spinner, Textarea } from '../components/ui'
import { DEFAULT_TEMPLATE_BODY, TEMPLATE_VARIABLES, renderTemplate, templateContext, unknownVariables, type TemplateClient, type TemplateCompany } from '../lib/contractTemplate'

type Status = keyof typeof CONTRACT_STATUS
type Cycle = keyof typeof BILLING_CYCLE
export interface Contract {
  id: string
  tenant_id: string
  client_id: string
  number: number
  title: string
  terms: string | null
  value: number
  billing_cycle: Cycle
  due_day: number | null
  start_date: string
  end_date: string | null
  status: Status
  signed_at: string | null
  template_id?: string | null
  created_at: string
}

export interface ContractTemplate {
  id: string
  name: string
  title: string
  body: string
  value: number
  billing_cycle: Cycle
  due_day: number | null
  is_default: boolean
  active: boolean
}

const FILTERS: { key: 'all' | Status; label: string }[] = [
  { key: 'all', label: 'Todos' },
  { key: 'active', label: 'Ativos' },
  { key: 'draft', label: 'Rascunhos' },
  { key: 'suspended', label: 'Suspensos' },
  { key: 'ended', label: 'Encerrados' },
  { key: 'cancelled', label: 'Cancelados' },
]

export default function Contracts() {
  const { current, access, perm } = useAuth()
  const [params, setParams] = useSearchParams()
  const tab = params.get('aba') === 'modelos' ? 'modelos' : 'contratos'
  const { clients } = useClientOptions()
  const clientName = useMemo(() => new Map(clients.map((c) => [c.id, c.name])), [clients])
  const [items, setItems] = useState<Contract[] | null>(null)
  const [filter, setFilter] = useState<'all' | Status>('all')
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Contract | null | 'new'>(params.get('novo') ? 'new' : null)
  const canEdit = access('contracts') === 'edit'
  const tenantId = current?.tenant.id

  const load = useCallback(async () => {
    if (!tenantId) return
    const { data } = await supabase.from('contracts').select('*').eq('tenant_id', tenantId).order('number', { ascending: false }).limit(300)
    setItems((data as Contract[]) ?? [])
  }, [tenantId])
  useEffect(() => { load() }, [load])

  const visible = (items ?? []).filter((c) => {
    if (filter !== 'all' && c.status !== filter) return false
    const t = q.trim().toLowerCase()
    return !t || c.title.toLowerCase().includes(t) || (clientName.get(c.client_id) ?? '').toLowerCase().includes(t) || String(c.number) === t
  })
  const mrr = (items ?? []).filter((c) => c.status === 'active').reduce((s, c) => {
    const v = Number(c.value)
    return s + (c.billing_cycle === 'monthly' ? v : c.billing_cycle === 'quarterly' ? v / 3 : c.billing_cycle === 'yearly' ? v / 12 : 0)
  }, 0)

  return (
    <>
      <PageHeader
        title="Contratos"
        subtitle={items ? `${items.filter((c) => c.status === 'active').length} ativo(s) · ${brl(mrr)} por mês em contratos recorrentes` : undefined}
        action={canEdit && tab === 'contratos' && <Button onClick={() => setEditing('new')} className="w-full sm:w-auto"><Plus size={18} /> Novo contrato</Button>}
      />
      <div className="mb-4 flex gap-1 border-b border-slate-200">
        {[['contratos', 'Contratos'], ['modelos', 'Modelos de contrato']].map(([k, l]) => (
          <button key={k} onClick={() => setParams(k === 'modelos' ? { aba: 'modelos' } : {}, { replace: true })} className={`border-b-2 px-3 pb-2 text-sm font-medium ${tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500'}`}>{l}</button>
        ))}
      </div>
      {tab === 'modelos' ? <Templates canEdit={perm('contract_templates') === 'edit'} /> : <>
      <div className="mb-3 flex gap-2 overflow-x-auto pb-1">
        {FILTERS.map((f) => (
          <button key={f.key} onClick={() => setFilter(f.key)} className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium ${filter === f.key ? 'bg-brand-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>{f.label}</button>
        ))}
      </div>
      <div className="relative mb-4">
        <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <Input placeholder="Buscar por título, cliente ou número" value={q} onChange={(e) => setQ(e.target.value)} className="pl-10" />
      </div>

      {!items ? (
        <Spinner />
      ) : visible.length === 0 ? (
        <Empty
          title={items.length ? 'Nenhum contrato neste filtro' : 'Nenhum contrato ainda'}
          text={items.length ? undefined : 'Registre os contratos de manutenção, mensalidades e serviços recorrentes dos seus clientes.'}
          action={!items.length && canEdit && <Button onClick={() => setEditing('new')}><Plus size={18} /> Criar contrato</Button>}
        />
      ) : (
        <div className="grid gap-2">
          {visible.map((c) => (
            <Card key={c.id} className="p-4 transition hover:border-brand-500">
              <button onClick={() => setEditing(c)} className="flex w-full flex-col gap-1 text-left sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-xs text-slate-400">Contrato nº {c.number} · desde {fmtDate(c.start_date)}{c.end_date ? ` até ${fmtDate(c.end_date)}` : ''}</p>
                  <p className="truncate font-medium">{c.title}</p>
                  <p className="truncate text-sm text-slate-500">{clientName.get(c.client_id) ?? '—'}</p>
                </div>
                <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-end">
                  <span className="font-semibold">{brl(Number(c.value))} <span className="text-xs font-normal text-slate-500">{BILLING_CYCLE[c.billing_cycle].toLowerCase()}</span></span>
                  <Badge tone={CONTRACT_STATUS[c.status].tone}>{CONTRACT_STATUS[c.status].label}</Badge>
                </div>
              </button>
            </Card>
          ))}
        </div>
      )}

      </>}
      {editing && (
        <ContractEditor
          contract={editing === 'new' ? null : editing}
          clients={clients}
          readOnly={!canEdit}
          onClose={(changed) => { setEditing(null); if (params.get('novo')) setParams({}, { replace: true }); if (changed) load() }}
        />
      )}
    </>
  )
}

// ------------------------------------------------------------------ dados para os modelos
function useCompanyForTemplates() {
  const { current } = useAuth()
  const [company, setCompany] = useState<(TemplateCompany & { logo?: string | null }) | null>(null)
  useEffect(() => {
    if (!current) return
    supabase.from('tenants').select('name, document, address, phone, email, logo').eq('id', current.tenant.id).maybeSingle()
      .then(({ data }) => setCompany((data as TemplateCompany) ?? { name: current.tenant.name }))
  }, [current])
  return company
}

export function useContractTemplates(activeOnly = true) {
  const { current } = useAuth()
  const [list, setList] = useState<ContractTemplate[] | null>(null)
  const reload = useCallback(async () => {
    if (!current) return
    let q = supabase.from('contract_templates').select('id, name, title, body, value, billing_cycle, due_day, is_default, active').eq('tenant_id', current.tenant.id).order('name')
    if (activeOnly) q = q.eq('active', true)
    const { data } = await q
    setList((data as ContractTemplate[]) ?? [])
  }, [current, activeOnly])
  useEffect(() => { reload() }, [reload])
  return { list, reload }
}

// ------------------------------------------------------------------ editor de contrato
export function ContractEditor({
  contract, clients, presetClientId, autoTemplate, readOnly, onClose,
}: {
  contract: Contract | null
  clients: { id: string; name: string }[]
  presetClientId?: string
  /** Abre já com o modelo padrão (ou o texto padrão do sistema) preenchido com o cliente. */
  autoTemplate?: boolean
  readOnly?: boolean
  onClose: (changed?: boolean) => void
}) {
  const { current, can, segment } = useAuth()
  const company = useCompanyForTemplates()
  const { list: templates } = useContractTemplates()
  const [form, setForm] = useState({
    client_id: contract?.client_id ?? presetClientId ?? '',
    title: contract?.title ?? '',
    value: contract ? String(contract.value) : '',
    billing_cycle: (contract?.billing_cycle ?? 'monthly') as Cycle,
    due_day: contract?.due_day ? String(contract.due_day) : '10',
    start_date: contract?.start_date ?? localDate(),
    end_date: contract?.end_date ?? '',
    status: (contract?.status ?? 'draft') as Status,
    terms: contract?.terms ?? '',
    signed: !!contract?.signed_at,
  })
  // '' = sem modelo; 'system' = texto padrão do sistema; senão id do modelo da empresa
  const [templateId, setTemplateId] = useState<string>(contract?.template_id ?? '')
  const [touched, setTouched] = useState(!!contract) // texto editado à mão: não regerar sozinho
  const [client, setClient] = useState<TemplateClient | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [printing, setPrinting] = useState(false)
  const autoDone = useRef(false)

  useEffect(() => {
    if (!form.client_id) return setClient(null)
    supabase.from('clients').select('*').eq('id', form.client_id).maybeSingle().then(({ data }) => setClient((data as TemplateClient) ?? null))
  }, [form.client_id])

  const body = templateId === 'system' ? DEFAULT_TEMPLATE_BODY : templates?.find((t) => t.id === templateId)?.body ?? ''
  const render = () => company ? renderTemplate(body, templateContext(company, client, {
    number: contract?.number, title: form.title, value: num(form.value), cycleLabel: BILLING_CYCLE[form.billing_cycle],
    dueDay: form.billing_cycle === 'one_time' ? null : Number(form.due_day) || null, startDate: form.start_date, endDate: form.end_date || null,
  })) : ''

  function pickTemplate(id: string) {
    setTemplateId(id)
    setTouched(false)
    const t = templates?.find((x) => x.id === id)
    if (t) setForm((f) => ({ ...f, title: t.title, value: String(t.value || ''), billing_cycle: t.billing_cycle, due_day: t.due_day ? String(t.due_day) : f.due_day }))
    if (id === '') setForm((f) => ({ ...f, terms: '' }))
  }

  // contrato automático: modelo padrão da empresa, ou o texto padrão do sistema
  useEffect(() => {
    if (!autoTemplate || contract || autoDone.current || templates === null) return
    autoDone.current = true
    const def = templates.find((t) => t.is_default) ?? templates[0]
    if (def) pickTemplate(def.id)
    else { setTemplateId('system'); setForm((f) => ({ ...f, title: f.title || 'Prestação de serviços' })) }
  }, [templates, autoTemplate])

  // enquanto o texto não for editado à mão, ele acompanha o cliente e os valores
  useEffect(() => {
    if (!templateId || touched || !company) return
    setForm((f) => ({ ...f, terms: render() }))
  }, [templateId, touched, company, client, form.title, form.value, form.billing_cycle, form.due_day, form.start_date, form.end_date, templates])

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!current || readOnly) return
    if (!form.client_id) return setError('Escolha o cliente.')
    if (!form.title.trim()) return setError('Informe o título do contrato.')
    if (form.end_date && form.end_date < form.start_date) return setError('O término precisa ser depois do início.')
    const dueDay = form.billing_cycle === 'one_time' ? null : Math.min(31, Math.max(1, Math.round(num(form.due_day)) || 10))
    setBusy(true)
    const p = {
      client_id: form.client_id,
      title: form.title.trim(),
      value: num(form.value),
      billing_cycle: form.billing_cycle,
      due_day: dueDay,
      start_date: form.start_date,
      end_date: form.end_date || null,
      status: form.status,
      terms: form.terms.trim() || null,
      template_id: templateId && templateId !== 'system' ? templateId : null,
      signed_at: form.signed ? contract?.signed_at ?? new Date().toISOString() : null,
    }
    const { error } = contract
      ? await supabase.from('contracts').update(p).eq('id', contract.id)
      : await supabase.from('contracts').insert({ ...p, tenant_id: current.tenant.id })
    setBusy(false)
    if (error) return setError('Não foi possível salvar o contrato.')
    onClose(true)
  }

  async function remove() {
    if (!contract || !confirm(`Excluir o contrato nº ${contract.number}?`)) return
    const { error } = await supabase.from('contracts').delete().eq('id', contract.id)
    if (error) return setError('Não foi possível excluir.')
    onClose(true)
  }

  const canRegenerate = !!templateId && touched && !readOnly && !form.signed

  return (
    <Modal open title={contract ? `Contrato nº ${contract.number}` : 'Novo contrato'} onClose={() => onClose()}>
      <form onSubmit={save} className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <fieldset disabled={readOnly} className="flex flex-col gap-4">
          <Field label="Cliente *">
            <Select value={form.client_id} onChange={(e) => setForm({ ...form, client_id: e.target.value })}>
              <option value="">Selecione…</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="Modelo de contrato">
            <Select value={templateId} onChange={(e) => pickTemplate(e.target.value)} disabled={form.signed}>
              <option value="">Sem modelo (escrever à mão)</option>
              {(templates ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}{t.is_default ? ' (padrão)' : ''}</option>)}
              <option value="system">Texto padrão do sistema</option>
            </Select>
          </Field>
          <Field label="Título *"><Input placeholder={`Ex.: ${examplesOf(segment).contract}`} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Valor (R$)"><Input money type="number" inputMode="decimal" min="0" step="0.01" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></Field>
            <Field label="Cobrança">
              <Select value={form.billing_cycle} onChange={(e) => setForm({ ...form, billing_cycle: e.target.value as Cycle })}>
                {(Object.keys(BILLING_CYCLE) as Cycle[]).map((k) => <option key={k} value={k}>{BILLING_CYCLE[k]}</option>)}
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Início"><Input type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} /></Field>
            <Field label="Término"><Input type="date" value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} /></Field>
            <Field label="Dia venc.">
              <Input type="number" min="1" max="31" value={form.due_day} onChange={(e) => setForm({ ...form, due_day: e.target.value })} disabled={form.billing_cycle === 'one_time'} />
            </Field>
          </div>
          <Field label="Situação">
            <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as Status })}>
              {(Object.keys(CONTRACT_STATUS) as Status[]).map((k) => <option key={k} value={k}>{CONTRACT_STATUS[k].label}</option>)}
            </Select>
          </Field>
          <Field label="Texto do contrato">
            <Textarea rows={8} placeholder="Escopo do serviço, visitas incluídas, reajuste, multa por cancelamento…" value={form.terms}
              onChange={(e) => { setTouched(true); setForm({ ...form, terms: e.target.value }) }} />
          </Field>
          {templateId && !touched && <p className="-mt-2 text-xs text-slate-500">Texto gerado pelo modelo com os dados do cliente. Ele se atualiza se você mudar cliente, valor ou datas; editar o texto à mão desliga a atualização.</p>}
          {canRegenerate && (
            <button type="button" onClick={() => { setTouched(false) }} className="-mt-2 inline-flex items-center gap-1 self-start text-xs font-medium text-brand-600 hover:underline">
              <RefreshCw size={12} /> Gerar o texto de novo pelo modelo (descarta edições)
            </button>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.signed} onChange={(e) => setForm({ ...form, signed: e.target.checked })} className="h-5 w-5" />
            <FileSignature size={16} className="text-slate-500" /> Contrato assinado pelo cliente
            {contract?.signed_at && <span className="text-xs text-slate-500">em {fmtDate(contract.signed_at)}</span>}
          </label>
        </fieldset>
        {form.terms.trim() && (
          <Button type="button" variant="secondary" onClick={() => setPrinting(true)}><Printer size={16} /> Ver / imprimir contrato</Button>
        )}
        {!readOnly && (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            {contract && can('owner', 'admin') ? <Button type="button" variant="ghost" onClick={remove} className="text-red-600"><Trash2 size={16} /> Excluir</Button> : <span />}
            <Button type="submit" loading={busy}>Salvar contrato</Button>
          </div>
        )}
      </form>
      {printing && <ContractPrint text={form.terms} logo={company?.logo} title={contract ? `Contrato ${contract.number} - ${form.title}` : form.title || 'Contrato'} onClose={() => setPrinting(false)} />}
    </Modal>
  )
}

function ContractPrint({ text, logo, title, onClose }: { text: string; logo?: string | null; title: string; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  async function pdf() {
    setBusy(true)
    setErr('')
    try { await saveFile(`${title.replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 80) || 'Contrato'}.pdf`, await textPdf(title, text, logo)) }
    catch (e) { setErr((e as Error).message) }
    finally { setBusy(false) }
  }
  return (
    <Modal open title="Contrato" onClose={onClose}>
      <div className="print-area rounded-lg border border-slate-200 p-5">
        {logo?.startsWith('data:image/') && <img src={logo} alt="" className="mb-4 h-14 object-contain" />}
        <pre className="whitespace-pre-wrap font-serif text-[13px] leading-relaxed text-slate-800">{text}</pre>
      </div>
      {err && <div className="mt-3"><Alert kind="error">{err}</Alert></div>}
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button type="button" onClick={pdf} loading={busy}><Download size={16} /> Baixar PDF</Button>
        <Button type="button" variant="secondary" onClick={() => { try { window.print() } catch { setErr('Impressão bloqueada aqui: baixe o PDF.') } }}><Printer size={16} /> Imprimir</Button>
      </div>
    </Modal>
  )
}

// ------------------------------------------------------------------ modelos
const SAMPLE_CLIENT: TemplateClient = {
  name: 'Maria da Silva', number: 123, person_type: 'pf', document: '123.456.789-09', phone: '(11) 98888-7777', email: 'maria@exemplo.com',
  street: 'Rua das Flores', street_number: '100', district: 'Centro', city: 'São Paulo', state: 'SP', zip_code: '01001-000',
}

function Templates({ canEdit }: { canEdit: boolean }) {
  const { list, reload } = useContractTemplates(false)
  const [editing, setEditing] = useState<ContractTemplate | 'new' | null>(null)
  if (!list) return <Spinner />
  return (
    <>
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-slate-500">Um modelo por tipo de contrato. O texto fica fixo; ao criar o contrato, só os dados do cliente, valores e datas mudam.</p>
        {canEdit && <Button onClick={() => setEditing('new')} className="shrink-0"><Plus size={16} /> Novo modelo</Button>}
      </div>
      {list.length === 0 ? (
        <Empty title="Nenhum modelo ainda" text="Crie modelos como Manutenção mensal, Instalação ou Plano de internet. Enquanto não houver modelo, o sistema usa o texto padrão." />
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {list.map((t) => (
            <Card key={t.id} className="p-0">
              <button onClick={() => setEditing(t)} className="flex w-full items-start gap-3 p-4 text-left">
                <span className="rounded-lg bg-brand-50 p-2 text-brand-600"><FileText size={18} /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 font-medium">{t.name}{t.is_default && <Badge tone="blue">Padrão</Badge>}{!t.active && <Badge>Inativo</Badge>}</span>
                  <span className="block truncate text-sm text-slate-500">{t.title} · {brl(Number(t.value))} {BILLING_CYCLE[t.billing_cycle].toLowerCase()}</span>
                </span>
              </button>
            </Card>
          ))}
        </div>
      )}
      {editing && <TemplateEditor template={editing === 'new' ? null : editing} readOnly={!canEdit} onClose={(c) => { setEditing(null); if (c) reload() }} />}
    </>
  )
}

function TemplateEditor({ template, readOnly, onClose }: { template: ContractTemplate | null; readOnly: boolean; onClose: (changed?: boolean) => void }) {
  const { current } = useAuth()
  const company = useCompanyForTemplates()
  const [f, setF] = useState({
    name: template?.name ?? '', title: template?.title ?? '', value: template ? String(template.value) : '',
    billing_cycle: (template?.billing_cycle ?? 'monthly') as Cycle, due_day: template?.due_day ? String(template.due_day) : '10',
    is_default: template?.is_default ?? false, active: template?.active ?? true, body: template?.body ?? DEFAULT_TEMPLATE_BODY,
  })
  const [preview, setPreview] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const unknown = unknownVariables(f.body)

  function insert(key: string) {
    const el = area.current
    const tag = `{{${key}}}`
    if (!el) return setF({ ...f, body: f.body + tag })
    const [a, b] = [el.selectionStart, el.selectionEnd]
    const body = f.body.slice(0, a) + tag + f.body.slice(b)
    setF({ ...f, body })
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + tag.length, a + tag.length) })
  }

  async function save() {
    if (!current) return
    if (!f.name.trim()) return setError('Dê um nome ao modelo (o tipo de contrato).')
    if (!f.title.trim()) return setError('Informe o título que os contratos terão.')
    if (!f.body.trim()) return setError('Escreva o texto do contrato.')
    setBusy(true)
    setError('')
    if (f.is_default) {
      await supabase.from('contract_templates').update({ is_default: false }).eq('tenant_id', current.tenant.id).eq('is_default', true)
    }
    const p = {
      name: f.name.trim(), title: f.title.trim(), value: num(f.value), billing_cycle: f.billing_cycle,
      due_day: f.billing_cycle === 'one_time' ? null : Math.min(31, Math.max(1, Math.round(num(f.due_day)) || 10)),
      is_default: f.is_default, active: f.active, body: f.body, updated_at: new Date().toISOString(),
    }
    const { error } = template
      ? await supabase.from('contract_templates').update(p).eq('id', template.id)
      : await supabase.from('contract_templates').insert({ ...p, tenant_id: current.tenant.id })
    setBusy(false)
    if (error) return setError(error.message.includes('duplicate') || error.message.includes('unique') ? 'Já existe um modelo com esse nome.' : 'Não foi possível salvar o modelo.')
    onClose(true)
  }

  async function remove() {
    if (!template || !confirm(`Excluir o modelo "${template.name}"? Os contratos já criados continuam com o texto que tinham.`)) return
    await supabase.from('contract_templates').delete().eq('id', template.id)
    onClose(true)
  }

  const sample = company ? renderTemplate(f.body, templateContext(company, SAMPLE_CLIENT, {
    number: 1, title: f.title || 'Título do contrato', value: num(f.value), cycleLabel: BILLING_CYCLE[f.billing_cycle],
    dueDay: Number(f.due_day) || null, startDate: localDate(),
  })) : ''

  return (
    <Modal open title={template ? `Modelo: ${template.name}` : 'Novo modelo de contrato'} onClose={() => onClose()}>
      <div className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <fieldset disabled={readOnly} className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Tipo de contrato (nome do modelo) *"><Input placeholder="Ex.: Manutenção mensal" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="Título dos contratos *"><Input placeholder="Ex.: Manutenção preventiva" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Valor padrão (R$)"><Input type="number" min="0" step="0.01" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></Field>
            <Field label="Cobrança">
              <Select value={f.billing_cycle} onChange={(e) => setF({ ...f, billing_cycle: e.target.value as Cycle })}>
                {(Object.keys(BILLING_CYCLE) as Cycle[]).map((k) => <option key={k} value={k}>{BILLING_CYCLE[k]}</option>)}
              </Select>
            </Field>
            <Field label="Dia venc."><Input type="number" min="1" max="31" value={f.due_day} onChange={(e) => setF({ ...f, due_day: e.target.value })} disabled={f.billing_cycle === 'one_time'} /></Field>
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.is_default} onChange={(e) => setF({ ...f, is_default: e.target.checked })} className="h-5 w-5" /><Star size={14} className="text-amber-500" /> Modelo padrão (contrato automático)</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} className="h-5 w-5" /> Ativo</label>
          </div>
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-slate-700">Texto fixo do contrato</p>
            <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs">
              <button type="button" onClick={() => setPreview(false)} className={`rounded-md px-2 py-1 font-medium ${!preview ? 'bg-white shadow-sm' : 'text-slate-500'}`}>Editar</button>
              <button type="button" onClick={() => setPreview(true)} className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium ${preview ? 'bg-white shadow-sm' : 'text-slate-500'}`}><Eye size={12} /> Prévia</button>
            </div>
          </div>
          {preview ? (
            <pre className="max-h-[50vh] overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-4 font-serif text-[13px] leading-relaxed" data-testid="template-preview">{sample}</pre>
          ) : (
            <>
              {!readOnly && (
                <div className="flex flex-col gap-2 rounded-lg bg-slate-50 p-3">
                  <p className="text-xs text-slate-500">Clique para inserir no ponto do cursor. Ao gerar o contrato, cada variável vira o dado do cliente.</p>
                  {TEMPLATE_VARIABLES.map((g) => (
                    <div key={g.group} className="flex flex-wrap items-center gap-1">
                      <span className="w-16 text-xs font-medium text-slate-500">{g.group}</span>
                      {g.items.map((v) => (
                        <button key={v.key} type="button" onClick={() => insert(v.key)} title={`{{${v.key}}}`} className="rounded-full bg-white px-2 py-0.5 text-xs text-brand-700 ring-1 ring-slate-200 hover:bg-brand-50">{v.label}</button>
                      ))}
                    </div>
                  ))}
                </div>
              )}
              <Textarea ref={area} rows={14} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} className="font-mono text-xs" />
            </>
          )}
          {unknown.length > 0 && <Alert kind="info">Variáveis não reconhecidas: {unknown.map((u) => `{{${u}}}`).join(', ')}. Confira a escrita.</Alert>}
          <p className="text-xs text-slate-500">O texto padrão é um ponto de partida: revise com um advogado antes de usar com clientes.</p>
        </fieldset>
        {!readOnly && (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            {template ? <Button type="button" variant="ghost" onClick={remove} className="text-red-600"><Trash2 size={16} /> Excluir</Button> : <span />}
            <Button onClick={save} loading={busy}>Salvar modelo</Button>
          </div>
        )}
      </div>
    </Modal>
  )
}
