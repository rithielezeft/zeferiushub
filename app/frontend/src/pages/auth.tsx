import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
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

  return (
    <Shell title="Entrar" subtitle="Acesse a gestão do seu negócio">
      <form onSubmit={submit} className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <Field label="E-mail">
          <Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Senha">
          <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" loading={loading}>Entrar</Button>
        <Link to={`/esqueci-senha${email ? `?email=${encodeURIComponent(email)}` : ''}`} data-testid="forgot-link" className="text-center text-sm text-brand-600 hover:underline">Esqueci minha senha</Link>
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

const COOLDOWN = 60

/** Pede o link de redefinição por e-mail. */
export function ForgotPassword() {
  const [params] = useSearchParams()
  const [email, setEmail] = useState(params.get('email') || '')
  const [error, setError] = useState('')
  const [sentTo, setSentTo] = useState('')
  const [wait, setWait] = useState(0)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (wait <= 0) return
    const t = setTimeout(() => setWait((w) => w - 1), 1000)
    return () => clearTimeout(t)
  }, [wait])

  async function send(e?: FormEvent) {
    e?.preventDefault()
    setError('')
    const to = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return setError('Digite um e-mail válido.')
    setLoading(true)
    const { error } = await supabase.auth.resetPasswordForEmail(to, { redirectTo: `${window.location.origin}/definir-senha` })
    setLoading(false)
    if (error) {
      const m = error.message.match(/after (\d+) seconds?/i)
      if (m) setWait(Number(m[1]))
      return setError(authError(error.message))
    }
    setSentTo(to)
    setWait(COOLDOWN)
  }

  if (sentTo)
    return (
      <Shell title="Confira seu e-mail">
        <div className="flex flex-col gap-4" data-testid="forgot-sent">
          {error && <Alert>{error}</Alert>}
          <p className="text-sm text-slate-600">
            Se <b>{sentTo}</b> tiver conta, enviamos um link para criar uma nova senha. Ele vale por 1 hora e só pode ser usado uma vez.
          </p>
          <p className="text-xs text-slate-500">Não chegou? Olhe a caixa de spam ou promoções e confira se o e-mail está certo.</p>
          <Button variant="secondary" data-testid="forgot-resend" disabled={wait > 0} loading={loading} onClick={() => send()}>
            {wait > 0 ? `Reenviar em ${wait}s` : 'Reenviar link'}
          </Button>
          <button type="button" className="text-sm text-brand-600 hover:underline" onClick={() => { setSentTo(''); setError(''); setWait(0) }}>Usar outro e-mail</button>
        </div>
        <Link to="/login" className="mt-4 block text-center text-sm font-medium text-brand-600">Voltar para o login</Link>
      </Shell>
    )

  return (
    <Shell title="Esqueci minha senha" subtitle="Digite o e-mail da sua conta e enviaremos um link para criar uma nova senha">
      <form onSubmit={send} className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <Field label="E-mail">
          <Input type="email" autoComplete="email" autoFocus required data-testid="forgot-email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Button type="submit" data-testid="forgot-send" loading={loading} disabled={wait > 0}>
          {wait > 0 ? `Aguarde ${wait}s` : 'Enviar link'}
        </Button>
      </form>
      <Link to="/login" className="mt-5 block text-center text-sm font-medium text-brand-600">Voltar para o login</Link>
    </Shell>
  )
}

/** Usada por convites de equipe e por "esqueci minha senha". */
export function SetPassword() {
  const { session, loading: authLoading } = useAuth()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [linkError, setLinkError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)
  const navigate = useNavigate()

  useEffect(() => {
    const auth = supabase.auth as unknown as { getUrlError?: () => Promise<string | null> }
    auth.getUrlError?.().then((m) => setLinkError(m ? authError(m) : null))
  }, [])

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (password.length < 8) return setError('Use uma senha com pelo menos 8 caracteres.')
    if (password !== confirm) return setError('As duas senhas não são iguais.')
    setLoading(true)
    const { error } = await supabase.auth.updateUser({ password })
    setLoading(false)
    if (error) return setError(authError(error.message))
    setDone(true)
    setTimeout(() => navigate('/', { replace: true }), 1200)
  }

  if (!authLoading && !session)
    return (
      <Shell title="Link inválido">
        <div className="flex flex-col gap-3" data-testid="setpw-invalid">
          <p className="text-sm text-slate-600">{linkError || 'Este link expirou ou já foi usado.'} Peça um novo link para criar sua senha.</p>
          <Link to="/esqueci-senha" className="block rounded-lg bg-brand-600 px-4 py-2 text-center text-sm font-medium text-white hover:bg-brand-700">Pedir novo link</Link>
          <Link to="/login" className="block text-center text-sm font-medium text-brand-600">Ir para o login</Link>
        </div>
      </Shell>
    )

  if (done)
    return (
      <Shell title="Senha salva">
        <p className="text-sm text-slate-600" data-testid="setpw-done">Pronto! Sua nova senha já vale. Entrando…</p>
      </Shell>
    )

  return (
    <Shell title="Crie sua nova senha" subtitle={session?.user?.email ? `Conta ${session.user.email}` : undefined}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <Field label="Nova senha">
          <Input type={show ? 'text' : 'password'} autoComplete="new-password" required data-testid="setpw-pass" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label="Repita a nova senha">
          <Input type={show ? 'text' : 'password'} autoComplete="new-password" required data-testid="setpw-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Mostrar senha
        </label>
        <Button type="submit" data-testid="setpw-save" loading={loading}>Salvar e entrar</Button>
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
