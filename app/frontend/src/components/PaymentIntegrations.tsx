import { useEffect, useState, type ReactNode } from 'react'
import { apiBaseForDocs } from '../lib/env'
import { CheckCircle2, ChevronDown, Copy, CreditCard, ExternalLink, KeyRound, Landmark, QrCode, Wallet } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { qrDataUrl } from '../lib/qr'
import type { Integration } from '../pages/Integrations'
import { Alert, Badge, Button, Field, Input, Select, Card } from './ui'

type P = 'pix' | 'mercadopago' | 'infinitepay' | 'asaas'
type Msg = { kind: 'success' | 'error' | 'info'; text: string } | null

const apiBase = apiBaseForDocs

const META: Record<P, { title: string; desc: string; icon: ReactNode; color: string; site: string }> = {
  pix: { title: 'Pix na sua chave (qualquer banco)', desc: 'QR Code e copia e cola com a sua chave Pix. Sem taxa do sistema; você confirma o recebimento.', icon: <QrCode size={22} />, color: 'bg-teal-50 text-teal-700', site: '' },
  mercadopago: { title: 'Mercado Pago', desc: 'Pix e link de pagamento (cartão, boleto). Baixa automática.', icon: <Wallet size={22} />, color: 'bg-sky-50 text-sky-700', site: 'https://www.mercadopago.com.br/developers/panel/app' },
  infinitepay: { title: 'InfinitePay', desc: 'Link de checkout com Pix e cartão em até 12x. Baixa automática.', icon: <CreditCard size={22} />, color: 'bg-lime-50 text-lime-700', site: 'https://www.infinitepay.io/checkout' },
  asaas: { title: 'Asaas', desc: 'Pix, boleto e fatura (cliente escolhe Pix, boleto ou cartão). Baixa automática.', icon: <Landmark size={22} />, color: 'bg-indigo-50 text-indigo-700', site: 'https://www.asaas.com' },
}

export function PaymentIntegrations() {
  return (
    <>
      <p className="mb-3 text-sm text-slate-500">Cobre o cliente na hora de fechar a OS ou em qualquer lançamento. O dinheiro cai direto na conta da sua empresa, nunca passa pelo sistema.</p>
      <div className="flex flex-col gap-3">
        {(['pix', 'mercadopago', 'infinitepay', 'asaas'] as P[]).map((p) => <ProviderCard key={p} provider={p} />)}
      </div>
    </>
  )
}

function ProviderCard({ provider }: { provider: P }) {
  const { current } = useAuth()
  const meta = META[provider]
  const [integ, setInteg] = useState<Integration | null | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const [msg, setMsg] = useState<Msg>(null)
  const [busy, setBusy] = useState(false)
  const [f, setF] = useState({
    api_key: '', environment: 'producao', enabled: true, webhook_secret: '',
    pix_key_type: 'cnpj', pix_key: '', merchant_name: '', merchant_city: '', instructions: '', handle: '',
  })

  async function load() {
    if (!current) return
    const { data } = await supabase.rpc('get_integration', { p_tenant: current.tenant.id, p_provider: provider })
    const i = (data as Integration | null) ?? null
    setInteg(i)
    const st = (i?.settings ?? {}) as Record<string, string>
    setF((x) => ({
      ...x, api_key: '', environment: i?.environment ?? (provider === 'asaas' ? 'sandbox' : 'producao'), enabled: i ? i.enabled : true,
      webhook_secret: provider === 'mercadopago' ? (i?.webhook_secret ?? '') : '',
      pix_key_type: st.pix_key_type ?? 'cnpj', pix_key: st.pix_key ?? '', merchant_name: st.merchant_name ?? current.tenant.name,
      merchant_city: st.merchant_city ?? '', instructions: st.instructions ?? '', handle: st.handle ?? '',
    }))
  }
  useEffect(() => { load() }, [current])

  const connected = provider === 'pix' || provider === 'infinitepay' ? !!integ : !!integ?.has_key

  async function save() {
    if (!current) return
    setBusy(true)
    setMsg(null)
    const settings: Record<string, unknown> =
      provider === 'pix' ? { pix_key_type: f.pix_key_type, pix_key: f.pix_key, merchant_name: f.merchant_name, merchant_city: f.merchant_city, instructions: f.instructions }
      : provider === 'infinitepay' ? { handle: f.handle }
      : provider === 'mercadopago' ? { webhook_secret: f.webhook_secret.trim() || undefined }
      : {}
    const { error } = await supabase.rpc('save_integration', {
      p_tenant: current.tenant.id, p_provider: provider, p_api_key: f.api_key.trim() || null,
      p_environment: provider === 'asaas' ? f.environment : 'producao', p_enabled: f.enabled, p_settings: settings,
    })
    setBusy(false)
    if (error) return setMsg({ kind: 'error', text: error.message || 'Não foi possível salvar.' })
    setMsg({ kind: 'success', text: provider === 'pix' ? 'Pix configurado. Confira o QR de teste abaixo.' : 'Conectado. As chaves ficam guardadas com segurança e não podem ser lidas de volta.' })
    load()
  }

  async function disconnect() {
    if (!current || !confirm(`Desconectar ${meta.title}? As credenciais serão apagadas.`)) return
    await supabase.rpc('remove_integration', { p_tenant: current.tenant.id, p_provider: provider })
    setMsg(null)
    load()
  }

  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); setMsg({ kind: 'success', text: 'Copiado.' }) } catch { setMsg({ kind: 'info', text: 'Selecione e copie manualmente.' }) }
  }

  const tid = current?.tenant.id ?? ''
  const hook = (path: string) => `${apiBase()}/api/webhooks/${path}`
  const st = (integ?.settings ?? {}) as Record<string, string>

  return (
    <Card className="p-4" data-testid={`integ-${provider}`}>
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-start justify-between gap-3 text-left" aria-expanded={open}>
        <span className="flex items-start gap-3">
          <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${meta.color}`}>{meta.icon}</span>
          <span>
            <span className="block font-semibold">{meta.title}</span>
            <span className="block text-sm text-slate-500">{meta.desc}</span>
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {integ === undefined ? null : connected ? <Badge tone={integ!.enabled ? 'green' : 'slate'}>{integ!.enabled ? 'Conectado' : 'Desativado'}</Badge> : <Badge>Não conectado</Badge>}
          <ChevronDown size={18} className={`text-slate-400 transition ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>

      {open && (
        <div className="mt-4 flex flex-col gap-4 border-t border-slate-100 pt-4">
          {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

          {provider === 'pix' && (
            <>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Tipo de chave">
                  <Select value={f.pix_key_type} onChange={(e) => setF({ ...f, pix_key_type: e.target.value })}>
                    <option value="cnpj">CNPJ</option><option value="cpf">CPF</option><option value="email">E-mail</option>
                    <option value="phone">Celular</option><option value="random">Chave aleatória</option>
                  </Select>
                </Field>
                <div className="sm:col-span-2"><Field label="Chave Pix *"><Input value={f.pix_key} onChange={(e) => setF({ ...f, pix_key: e.target.value })} placeholder="A chave cadastrada no seu banco" /></Field></div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Nome do recebedor (até 25 letras)"><Input maxLength={25} value={f.merchant_name} onChange={(e) => setF({ ...f, merchant_name: e.target.value })} /></Field>
                <Field label="Cidade (até 15 letras)"><Input maxLength={15} value={f.merchant_city} onChange={(e) => setF({ ...f, merchant_city: e.target.value })} /></Field>
              </div>
              <Field label="Instrução para o cliente (opcional)"><Input maxLength={300} value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} placeholder="Ex.: envie o comprovante pelo WhatsApp" /></Field>
              {integ && st.pix_key && <PixTest pixKey={st.pix_key} name={st.merchant_name} />}
              <p className="text-xs text-slate-500">O QR Code leva o valor e a identificação da cobrança. O banco do cliente mostra o nome cadastrado na sua chave. Como o Pix é direto, a confirmação é manual: confira no app do banco e marque como pago.</p>
            </>
          )}

          {provider === 'mercadopago' && (
            <>
              <Steps items={[
                <>No <a href={meta.site} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">painel de desenvolvedores <ExternalLink size={11} className="inline" /></a>, crie uma aplicação e copie o <b>Access Token</b> (use o de teste, TEST-…, para experimentar).</>,
                <>Cole abaixo e salve. As confirmações chegam sozinhas: cada cobrança já informa o endereço de aviso.</>,
                <>Opcional e recomendado: em <b>Webhooks</b> do painel, cadastre a URL abaixo (evento Pagamentos) e cole aqui a <b>assinatura secreta</b>, para validarmos cada aviso.</>,
              ]} />
              <KeyField has={!!integ?.has_key} hint={integ?.key_hint} value={f.api_key} onChange={(v) => setF({ ...f, api_key: v })} label="Access Token" placeholder="APP_USR-…" />
              <Field label="Assinatura secreta do webhook (opcional)"><Input type="password" autoComplete="off" value={f.webhook_secret} onChange={(e) => setF({ ...f, webhook_secret: e.target.value })} /></Field>
              <CopyLine label="URL de notificação" value={hook(`mercadopago/${tid}`)} onCopy={copy} />
            </>
          )}

          {provider === 'infinitepay' && (
            <>
              <Steps items={[
                <>Tenha sua conta InfinitePay e ative o <a href={meta.site} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">Checkout <ExternalLink size={11} className="inline" /></a> no app.</>,
                <>Informe sua <b>InfiniteTag</b> (o nome de usuário do app, sem o $). Não precisa de chave secreta.</>,
                <>Cada cobrança gera um link de checkout com Pix e cartão; a confirmação é conferida direto na InfinitePay.</>,
              ]} />
              <Field label="InfiniteTag *"><Input value={f.handle} onChange={(e) => setF({ ...f, handle: e.target.value })} placeholder="minha_empresa" /></Field>
            </>
          )}

          {provider === 'asaas' && (
            <>
              <Steps items={[
                <>Na sua conta <a href={meta.site} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">Asaas <ExternalLink size={11} className="inline" /></a>, vá em Integrações e gere a <b>chave de API</b> (a do sandbox serve para testar).</>,
                <>Cole abaixo, escolha o ambiente e salve.</>,
                <>Em Integrações → Webhooks do Asaas, crie um webhook com a URL e o token de autenticação abaixo, marcando os eventos de cobrança.</>,
              ]} />
              <KeyField has={!!integ?.has_key} hint={integ?.key_hint} value={f.api_key} onChange={(v) => setF({ ...f, api_key: v })} label="Chave de API" placeholder="$aact_…" />
              <Field label="Ambiente">
                <Select value={f.environment} onChange={(e) => setF({ ...f, environment: e.target.value })}>
                  <option value="sandbox">Sandbox (teste)</option><option value="producao">Produção</option>
                </Select>
              </Field>
              {integ?.has_key && (
                <>
                  <CopyLine label="URL do webhook" value={hook(`asaas/${tid}`)} onCopy={copy} />
                  {integ.webhook_secret && <CopyLine label="Token de autenticação" value={integ.webhook_secret} onCopy={copy} secret />}
                </>
              )}
              <p className="text-xs text-slate-500">O Asaas exige CPF ou CNPJ no cadastro do cliente para gerar a cobrança.</p>
            </>
          )}

          {provider !== 'pix' && <p className="text-xs text-slate-500">As taxas são as do seu contrato com {meta.title}. Funciona com o sistema publicado no seu servidor (backend online).</p>}

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} className="h-5 w-5" />
            Ativo
          </label>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            {connected ? <Button variant="ghost" onClick={disconnect} className="text-red-600">Desconectar</Button> : <span />}
            <Button onClick={save} loading={busy}><CheckCircle2 size={16} /> Salvar</Button>
          </div>
        </div>
      )}
    </Card>
  )
}

function Steps({ items }: { items: ReactNode[] }) {
  return (
    <ol className="grid gap-2 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
      {items.map((it, i) => <li key={i}><b>{i + 1}.</b> {it}</li>)}
    </ol>
  )
}

function KeyField({ has, hint, value, onChange, label, placeholder }: { has: boolean; hint?: string | null; value: string; onChange: (v: string) => void; label: string; placeholder: string }) {
  return (
    <Field label={has ? `${label} (atual: ${hint}) — deixe em branco para manter` : `${label} *`}>
      <div className="relative">
        <KeyRound size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <Input type="password" autoComplete="off" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} className="pl-9" />
      </div>
    </Field>
  )
}

function CopyLine({ label, value, onCopy, secret }: { label: string; value: string; onCopy: (v: string) => void; secret?: boolean }) {
  const [show, setShow] = useState(!secret)
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-slate-500">{label}</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg bg-slate-50 px-3 py-2 text-xs">{show ? value : '•'.repeat(24)}</code>
        {secret && <Button type="button" variant="ghost" onClick={() => setShow(!show)} className="px-2 text-xs">{show ? 'Ocultar' : 'Mostrar'}</Button>}
        <Button type="button" variant="secondary" onClick={() => onCopy(value)} className="px-3" aria-label={`Copiar ${label}`}><Copy size={14} /></Button>
      </div>
    </div>
  )
}

/** QR de R$ 0,01 para a empresa testar a chave no próprio app do banco. */
function PixTest({ pixKey, name }: { pixKey: string; name: string }) {
  const [code, setCode] = useState<string | null>(null)
  const { current } = useAuth()
  useEffect(() => {
    if (!current) return
    supabase.rpc('pix_test_code', { p_tenant: current.tenant.id }).then(({ data }) => setCode((data as string) ?? null))
  }, [current, pixKey, name])
  if (!code) return null
  return (
    <div className="flex items-center gap-4 rounded-lg border border-dashed border-slate-300 p-3">
      <img src={qrDataUrl(code)} alt="QR de teste" className="h-24 w-24" />
      <p className="text-xs text-slate-600">QR de teste de <b>R$ 0,01</b> para <b>{name}</b> ({pixKey}). Leia no app do seu banco e confira se o recebedor está certo; não precisa pagar.</p>
    </div>
  )
}
