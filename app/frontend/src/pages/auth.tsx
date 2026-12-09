import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { BrandLogo, useBrand } from '../lib/brand'
import { supabase } from '../lib/supabase'
import { authError } from '../lib/format'
import { useAuth } from '../auth/AuthProvider'
import { Alert, Button, Field, Input } from '../components/ui'
import { SEGMENTS, SEGMENT_LIST, examplesOf, type SegmentId } from '../lib/segments'

function Shell({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  const brand = useBrand()
  return (
    <div className="flex min-h-full items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <BrandLogo size={88} className="shadow-lg" />
          <p className="text-sm font-semibold tracking-wide text-slate-500">{brand.name}</p>
          <h1 className="text-2xl font-semibold">{title}</h1>
          {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">{children}</div>
      </div>
    </div>
  )
}

export function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setLoading(true)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    setLoading(false)
    if (error) return setError(authError(error.message))
    navigate('/', { replace: true })
  }

  async function forgot() {
    setError('')
    if (!email) return setError('Digite seu e-mail acima para receber o link.')
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/definir-senha`,
    })
    if (error) return setError(authError(error.message))
    setInfo('Se o e-mail estiver cadastrado, você receberá um link para redefinir a senha.')
  }

  return (
    <Shell title="Entrar" subtitle="Acesse a gestão do seu negócio">
      <form onSubmit={submit} className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        {info && <Alert kind="success">{info}</Alert>}
        <Field label="E-mail">
          <Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Senha">
          <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" loading={loading}>Entrar</Button>
        <button type="button" onClick={forgot} className="text-sm text-brand-600 hover:underline">Esqueci minha senha</button>
      </form>
      <p className="mt-5 text-center text-sm text-slate-500">
        Ainda não tem conta? <Link to="/cadastro" className="font-medium text-brand-600 hover:underline">Criar conta grátis</Link>
      </p>
    </Shell>
  )
}

export function Signup() {
  const [form, setForm] = useState({ full_name: '', email: '', password: '' })
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (form.password.length < 8) return setError('Use uma senha com pelo menos 8 caracteres.')
    setLoading(true)
    const { data, error } = await supabase.auth.signUp({
      email: form.email,
      password: form.password,
      options: { data: { full_name: form.full_name }, emailRedirectTo: `${window.location.origin}/` },
    })
    setLoading(false)
    if (error) return setError(authError(error.message))
    if (data.session) navigate('/', { replace: true })
    else setDone(true) // confirmação de e-mail ativada no Supabase
  }

  if (done)
    return (
      <Shell title="Confirme seu e-mail">
        <p className="text-sm text-slate-600">
          Enviamos um link para <b>{form.email}</b>. Clique nele para ativar sua conta e depois faça login.
        </p>
        <Link to="/login" className="mt-4 block text-center text-sm font-medium text-brand-600">Ir para o login</Link>
      </Shell>
    )

  return (
    <Shell title="Criar conta" subtitle="15 dias grátis com o plano Profissional completo, sem cartão">
      <form onSubmit={submit} className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <Field label="Seu nome">
          <Input required autoComplete="name" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
        </Field>
        <Field label="E-mail">
          <Input type="email" required autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <Field label="Senha">
          <Input type="password" required autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        <Button type="submit" loading={loading}>Criar conta</Button>
      </form>
      <p className="mt-5 text-center text-sm text-slate-500">
        Já tem conta? <Link to="/login" className="font-medium text-brand-600 hover:underline">Entrar</Link>
      </p>
    </Shell>
  )
}

/** Usada por convites de equipe e por "esqueci minha senha". */
export function SetPassword() {
  const { session, loading: authLoading } = useAuth()
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (password.length < 8) return setError('Use uma senha com pelo menos 8 caracteres.')
    setLoading(true)
    const { error } = await supabase.auth.updateUser({ password })
    setLoading(false)
    if (error) return setError(authError(error.message))
    navigate('/', { replace: true })
  }

  if (!authLoading && !session)
    return (
      <Shell title="Link inválido">
        <p className="text-sm text-slate-600">Este link expirou ou já foi usado. Peça um novo convite ou use “Esqueci minha senha”.</p>
        <Link to="/login" className="mt-4 block text-center text-sm font-medium text-brand-600">Ir para o login</Link>
      </Shell>
    )

  return (
    <Shell title="Defina sua senha">
      <form onSubmit={submit} className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <Field label="Nova senha">
          <Input type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" loading={loading}>Salvar e entrar</Button>
      </form>
    </Shell>
  )
}

export function Onboarding() {
  const { refresh, selectTenant, signOut, profile } = useAuth()
  const [name, setName] = useState('')
  const [document, setDocument] = useState('')
  const [segment, setSegment] = useState<SegmentId | ''>('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (!segment) return setError('Escolha o ramo de atividade do seu negócio.')
    setLoading(true)
    const { data, error } = await supabase.rpc('create_tenant', { p_name: name, p_document: document || null, p_segment: segment })
    if (error) {
      setLoading(false)
      return setError('Não foi possível criar a empresa. Tente novamente.')
    }
    selectTenant(data as string)
    await refresh()
    setLoading(false)
  }

  return (
    <Shell title={`Olá${profile?.full_name ? `, ${profile.full_name.split(' ')[0]}` : ''}!`} subtitle="Vamos configurar seu negócio">
      <form onSubmit={submit} className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <Field label="Nome do negócio">
          <Input required placeholder={segment ? `Ex.: ${examplesOf(SEGMENTS[segment]).company}` : "Ex.: Elétrica Silva, Auto Center Silva"} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="CPF ou CNPJ (opcional)">
          <Input inputMode="numeric" value={document} onChange={(e) => setDocument(e.target.value)} />
        </Field>
        <div>
          <p className="mb-1 text-sm font-medium text-slate-700">Qual é o ramo do seu negócio? *</p>
          <p className="mb-2 text-xs text-slate-500">O sistema se adapta: por exemplo, oficinas cadastram veículos; refrigeração, os equipamentos do cliente.</p>
          <div className="grid max-h-72 gap-2 overflow-y-auto pr-1">
            {SEGMENT_LIST.map((sg) => (
              <button
                type="button"
                key={sg.id}
                onClick={() => setSegment(sg.id)}
                className={`rounded-lg border p-3 text-left transition ${segment === sg.id ? 'border-brand-500 bg-brand-50 ring-2 ring-brand-100' : 'border-slate-200 hover:border-slate-300'}`}
              >
                <span className="block text-sm font-medium">{sg.label}</span>
                <span className="block text-xs text-slate-500">{sg.description}</span>
              </button>
            ))}
          </div>
        </div>
        <Button type="submit" loading={loading}>Começar</Button>
        <p className="text-center text-xs text-slate-500">Foi convidado por uma empresa? Peça para o responsável enviar o convite para seu e-mail.</p>
        <button type="button" onClick={signOut} className="text-sm text-slate-500 hover:underline">Sair</button>
      </form>
    </Shell>
  )
}
