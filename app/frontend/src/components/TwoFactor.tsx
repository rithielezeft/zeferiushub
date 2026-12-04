import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { appName } from '../lib/env'
import { ShieldCheck } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { Alert, Button, Card, Field, Input } from './ui'
import { BrandLogo } from '../lib/brand'

// Verificação em duas etapas (TOTP) do Supabase Auth.
type Factor = { id: string; friendly_name?: string; factor_type: string; status: string }
type Mfa = {
  listFactors: () => Promise<{ data: { totp: Factor[] } | null; error: { message: string } | null }>
  enroll: (p: { factorType: 'totp'; friendlyName?: string }) => Promise<{ data: { id: string; totp: { qr_code: string; secret: string } } | null; error: { message: string } | null }>
  challengeAndVerify: (p: { factorId: string; code: string }) => Promise<{ error: { message: string } | null }>
  unenroll: (p: { factorId: string }) => Promise<{ error: { message: string } | null }>
  getAuthenticatorAssuranceLevel: () => Promise<{ data: { currentLevel: string | null; nextLevel: string | null } | null }>
}
const mfa = (): Mfa | null => ((supabase.auth as unknown as { mfa?: Mfa }).mfa ?? null)

/** Cartão no "Meu perfil" para ativar ou desativar. */
export function TwoFactorCard() {
  const [factors, setFactors] = useState<Factor[] | null>(null)
  const [enrolling, setEnrolling] = useState<{ id: string; qr: string; secret: string } | null>(null)
  const [code, setCode] = useState('')
  const [msg, setMsg] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null)
  const m = mfa()

  const load = useCallback(async () => {
    if (!m) return
    const { data } = await m.listFactors()
    setFactors((data?.totp ?? []).filter((f) => f.status === 'verified'))
  }, [m])
  useEffect(() => { load() }, [load])

  async function start() {
    if (!m) return
    setMsg(null)
    // remove tentativas antigas que não foram confirmadas
    const { data: all } = await m.listFactors()
    for (const f of (all?.totp ?? []).filter((f) => f.status !== 'verified')) await m.unenroll({ factorId: f.id })
    const { data, error } = await m.enroll({ factorType: 'totp', friendlyName: `${appName()} ${new Date().toLocaleDateString('pt-BR')}` })
    if (error || !data) return setMsg({ kind: 'error', text: error?.message ?? 'Não foi possível iniciar.' })
    setEnrolling({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret })
  }
  async function confirm(e: FormEvent) {
    e.preventDefault()
    if (!m || !enrolling) return
    const { error } = await m.challengeAndVerify({ factorId: enrolling.id, code: code.trim() })
    if (error) return setMsg({ kind: 'error', text: 'Código inválido. Confira o horário do celular e tente o código atual.' })
    setEnrolling(null); setCode('')
    setMsg({ kind: 'success', text: 'Verificação em duas etapas ativada. No próximo login vamos pedir o código do aplicativo.' })
    load()
  }
  async function disable(f: Factor) {
    if (!m || !window.confirm('Desativar a verificação em duas etapas?')) return
    const { error } = await m.unenroll({ factorId: f.id })
    if (error) return setMsg({ kind: 'error', text: 'Para desativar, saia e entre de novo usando o código, depois tente outra vez.' })
    load()
  }

  return (
    <Card className="p-5">
      <p className="mb-1 flex items-center gap-2 font-medium"><ShieldCheck size={18} className="text-brand-600" /> Verificação em duas etapas</p>
      <p className="mb-3 text-sm text-slate-500">Além da senha, o login pede um código de 6 dígitos do aplicativo autenticador (Google Authenticator, Microsoft Authenticator, Authy).</p>
      {msg && <div className="mb-3"><Alert kind={msg.kind}>{msg.text}</Alert></div>}
      {!m ? <Alert kind="info">Disponível no app publicado.</Alert> : factors === null ? null : factors.length > 0 ? (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-emerald-50 p-3 text-sm">
          <span className="text-emerald-800">Ativada</span>
          <Button variant="ghost" className="text-red-600" onClick={() => disable(factors[0])}>Desativar</Button>
        </div>
      ) : enrolling ? (
        <form onSubmit={confirm} className="flex flex-col gap-3">
          <p className="text-sm">1. Abra o aplicativo autenticador e leia o QR code:</p>
          <img src={enrolling.qr} alt="QR code para o aplicativo autenticador" className="mx-auto h-44 w-44 rounded-lg border border-slate-200 bg-white p-2" />
          <p className="break-all text-center text-xs text-slate-500">Ou digite a chave: <code>{enrolling.secret}</code></p>
          <Field label="2. Digite o código de 6 dígitos que apareceu"><Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></Field>
          <Button type="submit" disabled={code.length !== 6}>Ativar</Button>
        </form>
      ) : <Button variant="secondary" onClick={start}>Ativar verificação em duas etapas</Button>}
    </Card>
  )
}

/** Depois da senha: se a conta tem 2 etapas, pede o código antes de liberar o sistema. */
export function useNeedsMfa(sessionId: string | undefined) {
  const [need, setNeed] = useState(false)
  const check = useCallback(async () => {
    const m = mfa()
    if (!m || !sessionId) return setNeed(false)
    const { data } = await m.getAuthenticatorAssuranceLevel()
    setNeed(data?.nextLevel === 'aal2' && data?.currentLevel !== 'aal2')
  }, [sessionId])
  useEffect(() => { check() }, [check])
  return { need, recheck: check }
}

export function MfaChallenge({ onDone, onSignOut }: { onDone: () => void; onSignOut: () => void }) {
  const [code, setCode] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    const m = mfa()
    if (!m) return
    setBusy(true); setErr('')
    const { data } = await m.listFactors()
    const f = (data?.totp ?? []).find((x) => x.status === 'verified')
    if (!f) { setBusy(false); return onDone() }
    const { error } = await m.challengeAndVerify({ factorId: f.id, code: code.trim() })
    setBusy(false)
    if (error) return setErr('Código inválido. Use o código atual do aplicativo.')
    onDone()
  }
  return (
    <div className="flex min-h-full items-center justify-center p-4">
      <Card className="w-full max-w-sm p-6">
        <div className="mb-4 flex justify-center"><BrandLogo size={48} /></div>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <p className="text-center font-semibold">Verificação em duas etapas</p>
          <p className="text-center text-sm text-slate-500">Digite o código de 6 dígitos do seu aplicativo autenticador.</p>
          {err && <Alert>{err}</Alert>}
          <Input autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="text-center text-2xl tracking-[0.4em]" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} aria-label="Código" />
          <Button type="submit" loading={busy} disabled={code.length !== 6}>Entrar</Button>
          <button type="button" onClick={onSignOut} className="text-sm text-slate-500">Sair</button>
        </form>
      </Card>
    </div>
  )
}
