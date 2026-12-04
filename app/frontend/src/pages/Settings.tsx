import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { TwoFactorCard } from '../components/TwoFactor'
import { useAuth } from '../auth/AuthProvider'
import { authError, PLAN_LABEL, STATUS_LABEL, fmtDate } from '../lib/format'
import { Alert, Badge, Button, Card, Field, Input, PageHeader, Select } from '../components/ui'
import { SEGMENT_LIST, segmentOf } from '../lib/segments'

export function Profile() {
  const { profile, session, refresh } = useAuth()
  const [form, setForm] = useState({ full_name: profile?.full_name ?? '', phone: profile?.phone ?? '' })
  const [pw, setPw] = useState({ next: '', confirm: '' })
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [pwMsg, setPwMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState('')

  useEffect(() => { setForm({ full_name: profile?.full_name ?? '', phone: profile?.phone ?? '' }) }, [profile])

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!session) return
    setBusy('profile')
    const { error } = await supabase.from('profiles').update({ full_name: form.full_name.trim() || null, phone: form.phone.trim() || null }).eq('id', session.user.id)
    setBusy('')
    if (error) return setMsg({ kind: 'error', text: 'Não foi possível salvar.' })
    await refresh()
    setMsg({ kind: 'success', text: 'Dados atualizados.' })
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault()
    if (pw.next.length < 8) return setPwMsg({ kind: 'error', text: 'Use pelo menos 8 caracteres.' })
    if (pw.next !== pw.confirm) return setPwMsg({ kind: 'error', text: 'As senhas não conferem.' })
    setBusy('pw')
    const { error } = await supabase.auth.updateUser({ password: pw.next })
    setBusy('')
    if (error) return setPwMsg({ kind: 'error', text: authError(error.message) })
    setPw({ next: '', confirm: '' })
    setPwMsg({ kind: 'success', text: 'Senha alterada.' })
  }

  return (
    <>
      <PageHeader title="Meu perfil" subtitle={profile?.email} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <form onSubmit={save} className="flex flex-col gap-4">
            <p className="font-medium">Seus dados</p>
            {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
            <Field label="Nome"><Input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} autoComplete="name" /></Field>
            <Field label="Telefone"><Input type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} autoComplete="tel" /></Field>
            <Button type="submit" loading={busy === 'profile'}>Salvar</Button>
          </form>
        </Card>
        <Card className="p-5">
          <form onSubmit={changePassword} className="flex flex-col gap-4">
            <p className="font-medium">Alterar senha</p>
            {pwMsg && <Alert kind={pwMsg.kind}>{pwMsg.text}</Alert>}
            <Field label="Nova senha"><Input type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
            <Field label="Confirmar nova senha"><Input type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></Field>
            <Button type="submit" variant="secondary" loading={busy === 'pw'}>Alterar senha</Button>
          </form>
        </Card>
        <TwoFactorCard />
      </div>
    </>
  )
}

interface TenantRow {
  id: string
  name: string
  document: string | null
  phone: string | null
  email: string | null
  address: string | null
  plan: keyof typeof PLAN_LABEL
  status: keyof typeof STATUS_LABEL
  trial_ends_at: string | null
  segment: string
  logo: string | null
}

/** Reduz a imagem para no máx. 256 px e devolve data URL (fica pequena para guardar no banco). */
async function shrinkImage(file: File): Promise<string> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url })
    const scale = Math.min(1, 256 / Math.max(img.width, img.height))
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(img.width * scale))
    c.height = Math.max(1, Math.round(img.height * scale))
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
    const webp = c.toDataURL('image/webp', 0.9)
    return webp.startsWith('data:image/webp') ? webp : c.toDataURL('image/png')
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function Company() {
  const { current, refresh, perm } = useAuth()
  const ro = perm('company') !== 'edit'
  const [t, setT] = useState<TenantRow | null>(null)
  const [form, setForm] = useState({ name: '', document: '', phone: '', email: '', address: '', segment: 'geral' })
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!current) return
    supabase.from('tenants').select('*').eq('id', current.tenant.id).maybeSingle().then(({ data }) => {
      const row = data as TenantRow | null
      setT(row)
      if (row) setForm({ name: row.name, document: row.document ?? '', phone: row.phone ?? '', email: row.email ?? '', address: row.address ?? '', segment: row.segment ?? 'geral' })
    })
  }, [current])

  async function setLogo(file: File | null) {
    if (!t) return
    setMsg(null)
    let logo: string | null = null
    if (file) {
      if (!file.type.startsWith('image/')) return setMsg({ kind: 'error', text: 'Escolha uma imagem (PNG, JPG ou WEBP).' })
      if (file.size > 8 * 1024 * 1024) return setMsg({ kind: 'error', text: 'Imagem muito grande (máx. 8 MB).' })
      logo = await shrinkImage(file)
    }
    const { error } = await supabase.from('tenants').update({ logo }).eq('id', t.id)
    if (error) return setMsg({ kind: 'error', text: 'Não foi possível salvar a logo.' })
    setT({ ...t, logo })
    await refresh()
    setMsg({ kind: 'success', text: logo ? 'Logo atualizada. Ela aparece no menu, nos orçamentos e nos recibos.' : 'Logo removida.' })
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!t) return
    if (form.name.trim().length < 2) return setMsg({ kind: 'error', text: 'Informe o nome do negócio.' })
    setBusy(true)
    const { error } = await supabase.from('tenants').update({
      name: form.name.trim(), document: form.document.trim() || null, phone: form.phone.trim() || null,
      email: form.email.trim() || null, address: form.address.trim() || null, segment: form.segment,
    }).eq('id', t.id)
    setBusy(false)
    if (error) return setMsg({ kind: 'error', text: 'Não foi possível salvar.' })
    await refresh()
    setMsg({ kind: 'success', text: 'Dados da empresa atualizados. Eles aparecem nos orçamentos enviados aos clientes.' })
  }

  return (
    <>
      <PageHeader title="Dados da empresa" subtitle="Aparecem no cabeçalho dos orçamentos, recibos e notas" />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <form onSubmit={save} className="flex flex-col gap-4">
            {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
            {ro && <Alert kind="info">Você pode ver os dados da empresa, mas não alterar.</Alert>}
            <fieldset disabled={ro} className="flex flex-col gap-4">
            <Field label="Nome do negócio *"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="CPF / CNPJ"><Input inputMode="numeric" value={form.document} onChange={(e) => setForm({ ...form, document: e.target.value })} /></Field>
              <Field label="Telefone / WhatsApp"><Input type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
            </div>
            <Field label="E-mail"><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
            <Field label="Endereço"><Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
            <Field label="Ramo de atividade">
              <Select value={form.segment} onChange={(e) => setForm({ ...form, segment: e.target.value })}>
                {SEGMENT_LIST.map((sg) => <option key={sg.id} value={sg.id}>{sg.label}</option>)}
              </Select>
            </Field>
            <p className="-mt-2 text-xs text-slate-500">{segmentOf(form.segment).description}. Trocar o ramo muda os campos exibidos; os dados já cadastrados são mantidos.</p>
            </fieldset>
            {!ro && <Button type="submit" loading={busy} disabled={!t}>Salvar</Button>}
          </form>
        </Card>
        {t && (
          <div className="flex flex-col gap-4">
          <Card className="p-5">
            <p className="mb-3 font-medium">Logo da empresa <span className="text-xs font-normal text-slate-400">(opcional)</span></p>
            <div className="flex items-center gap-4">
              <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-dashed border-slate-300 bg-slate-50">
                {t.logo ? <img src={t.logo} alt="Logo" className="h-full w-full object-contain" /> : <span className="text-xs text-slate-400">Sem logo</span>}
              </div>
              {!ro && <div className="flex flex-col gap-2">
                <label className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-lg border border-slate-300 px-4 text-sm font-medium hover:bg-slate-50">
                  {t.logo ? 'Trocar imagem' : 'Enviar imagem'}
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => setLogo(e.target.files?.[0] ?? null)} />
                </label>
                {t.logo && <button type="button" onClick={() => setLogo(null)} className="text-sm text-red-600 hover:underline">Remover</button>}
              </div>}
            </div>
            <p className="mt-2 text-xs text-slate-500">Aparece no menu, nos orçamentos enviados e nos recibos.</p>
          </Card>
          <Card className="h-fit p-5">
            <p className="mb-3 font-medium">Assinatura</p>
            <div className="flex items-center justify-between text-sm"><span className="text-slate-500">Plano</span><span className="font-medium">{PLAN_LABEL[t.plan]}</span></div>
            <div className="mt-2 flex items-center justify-between text-sm"><span className="text-slate-500">Situação</span><Badge tone={t.status === 'active' ? 'green' : t.status === 'trial' ? 'amber' : 'red'}>{STATUS_LABEL[t.status]}</Badge></div>
            {t.status === 'trial' && t.trial_ends_at && <p className="mt-3 text-xs text-slate-500">Período de teste até {fmtDate(t.trial_ends_at)}.</p>}
          </Card>
          </div>
        )}
      </div>
    </>
  )
}
