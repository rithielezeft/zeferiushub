import { useCallback, useEffect, useState } from 'react'
import { apiBaseForDocs } from '../lib/env'
import { Link } from 'react-router-dom'
import { Check, Copy, Globe, KeyRound, Link2, Plug2, RefreshCw, ShieldCheck, Trash2, Webhook, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { fmtDateTime } from '../lib/format'
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Spinner } from '../components/ui'

export const SCOPES: { key: string; label: string }[] = [
  { key: 'clients:read', label: 'Ler clientes' }, { key: 'clients:write', label: 'Criar e editar clientes' },
  { key: 'orders:read', label: 'Ler ordens de serviço' }, { key: 'orders:write', label: 'Criar OS e mudar status' },
  { key: 'products:read', label: 'Ler produtos e estoque' }, { key: 'products:write', label: 'Alterar preços e estoque' },
  { key: 'sales:read', label: 'Ler vendas' }, { key: 'finance:read', label: 'Ler financeiro' },
  { key: 'contracts:read', label: 'Ler contratos' }, { key: 'quotes:read', label: 'Ler orçamentos' },
]
const scopeLabel = (k: string) => SCOPES.find((s) => s.key === k)?.label ?? k
export const EVENTS: { key: string; label: string }[] = [
  { key: 'client.created', label: 'Cliente cadastrado' }, { key: 'client.updated', label: 'Cliente alterado' },
  { key: 'order.created', label: 'OS criada' }, { key: 'order.updated', label: 'OS alterada' }, { key: 'order.done', label: 'OS concluída' },
  { key: 'sale.created', label: 'Venda feita' }, { key: 'sale.cancelled', label: 'Venda cancelada' },
  { key: 'charge.paid', label: 'Cobrança paga' }, { key: 'product.updated', label: 'Produto alterado' }, { key: 'ticket.created', label: 'Chamado aberto' },
]

interface Settings { accept: boolean; connect_code: string | null; has_api: boolean; plan: string }
interface ApiKey { id: string; name: string; prefix: string; scopes: string[]; allowed_ips: string[]; source: string; expires_at: string | null; created_at: string; last_used_at: string | null; last_ip: string | null; revoked_at: string | null }
interface Conn { id: string; app_name: string; app_url: string | null; contact_email: string | null; scopes: string[]; status: string; claimed_at: string | null; decided_at: string | null; requested_ip: string | null; created_at: string }
interface Hook { id: string; url: string; events: string[]; enabled: boolean; failures: number; last_status: number | null; last_at: string | null }

const copy = (t: string) => navigator.clipboard?.writeText(t).catch(() => undefined)

export default function ApiAccess() {
  const { current } = useAuth()
  const [s, setS] = useState<Settings | null>(null)
  const [keys, setKeys] = useState<ApiKey[]>([])
  const [conns, setConns] = useState<Conn[]>([])
  const [hooks, setHooks] = useState<Hook[]>([])
  const [msg, setMsg] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null)
  const [modal, setModal] = useState<'key' | 'hook' | null>(null)
  const [secret, setSecret] = useState<{ title: string; value: string; hint: string } | null>(null)
  const [decide, setDecide] = useState<Conn | null>(null)

  const load = useCallback(async () => {
    if (!current) return
    const t = current.tenant.id
    const [a, b, c, d] = await Promise.all([
      supabase.rpc('get_api_settings', { p_tenant: t }),
      supabase.from('api_keys').select('id, name, prefix, scopes, allowed_ips, source, expires_at, created_at, last_used_at, last_ip, revoked_at').eq('tenant_id', t).order('created_at', { ascending: false }),
      supabase.from('api_connections').select('id, app_name, app_url, contact_email, scopes, status, claimed_at, decided_at, requested_ip, created_at').eq('tenant_id', t).order('created_at', { ascending: false }).limit(50),
      supabase.from('webhook_endpoints').select('id, url, events, enabled, failures, last_status, last_at').eq('tenant_id', t).order('created_at'),
    ])
    setS((a.data as Settings) ?? null)
    setKeys((b.data as ApiKey[]) ?? []); setConns((c.data as Conn[]) ?? []); setHooks((d.data as Hook[]) ?? [])
  }, [current])
  useEffect(() => { load() }, [load])

  async function toggleAccept(accept: boolean, regenerate = false) {
    if (!current) return
    const { error } = await supabase.rpc('set_api_connections', { p_tenant: current.tenant.id, p_accept: accept, p_regenerate: regenerate })
    if (error) return setMsg({ kind: 'error', text: error.message })
    load()
  }
  async function revokeKey(k: ApiKey) {
    if (!confirm(`Revogar a chave "${k.name}"? Quem usa essa chave perde o acesso na hora.`)) return
    const { error } = await supabase.rpc('revoke_api_key', { p_key: k.id })
    if (error) return setMsg({ kind: 'error', text: error.message })
    load()
  }
  async function revokeConn(c: Conn) {
    if (!confirm(`Desconectar "${c.app_name}"? A aplicação perde o acesso na hora.`)) return
    await supabase.rpc('revoke_api_connection', { p_id: c.id })
    load()
  }
  async function toggleHook(h: Hook) {
    if (!current) return
    await supabase.rpc('save_webhook', { p_tenant: current.tenant.id, p_id: h.id, p_url: h.url, p_events: h.events, p_enabled: !h.enabled })
    load()
  }
  async function deleteHook(h: Hook) {
    if (!confirm('Apagar este webhook?')) return
    await supabase.rpc('delete_webhook', { p_id: h.id })
    load()
  }

  if (!s) return <Spinner />
  const apiBase = apiBaseForDocs()
  const pending = conns.filter((c) => c.status === 'pending')

  return (
    <>
      <PageHeader title="API e conexões" subtitle="Ligue o sistema a outros sistemas: ERP, e-commerce, BI, contabilidade" />
      {!s.has_api && (
        <Card className="p-4 mb-4 border-brand-200 bg-brand-50/50">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 text-brand-600" />
              <div><p className="font-semibold">Disponível no plano Empresarial</p><p className="text-sm text-slate-600">Crie chaves de API para seus próprios sistemas, aceite conexões de outras aplicações e receba eventos por webhook.</p></div>
            </div>
            <Link to="/empresa/planos"><Button>Ver planos</Button></Link>
          </div>
        </Card>
      )}
      {msg && <div className="mb-4"><Alert kind={msg.kind}>{msg.text}</Alert></div>}

      {pending.length > 0 && (
        <Card className="p-4 mb-4 border-amber-200 bg-amber-50" data-testid="api-pending">
          <p className="mb-2 font-semibold">Pedidos de conexão aguardando você</p>
          <ul className="flex flex-col gap-2">
            {pending.map((c) => (
              <li key={c.id} className="flex flex-col gap-2 rounded-lg bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm"><b>{c.app_name}</b>{c.app_url ? ` · ${c.app_url}` : ''}<span className="block text-xs text-slate-500">Pede: {c.scopes.map(scopeLabel).join(', ')} · {fmtDateTime(c.created_at)}</span></span>
                <Button onClick={() => setDecide(c)}>Analisar</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <div className="mb-3 flex items-center gap-2"><Plug2 size={18} className="text-brand-600" /><p className="font-semibold">Aceitar conexões de outras aplicações</p></div>
          <p className="mb-3 text-sm text-slate-500">Quando ligado, outro sistema pode pedir acesso aos seus dados usando o código abaixo. Nada é liberado sem a sua aprovação, e você escolhe o que a aplicação pode ver.</p>
          <label className="mb-3 flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5" checked={s.accept} disabled={!s.has_api} onChange={(e) => toggleAccept(e.target.checked)} data-testid="api-accept" />
            Aceitar pedidos de conexão
          </label>
          {s.accept && s.connect_code && (
            <div className="rounded-lg border border-slate-200 p-3">
              <div className="text-xs text-slate-500">Código de conexão (passe para quem vai integrar)</div>
              <div className="mt-1 flex items-center gap-2">
                <code className="text-xl font-bold tracking-wider" data-testid="api-code">{s.connect_code}</code>
                <button onClick={() => copy(s.connect_code ?? '')} aria-label="Copiar código"><Copy size={16} /></button>
                <button onClick={() => toggleAccept(true, true)} className="ml-auto flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700"><RefreshCw size={12} /> Gerar outro</button>
              </div>
            </div>
          )}
          <details className="mt-3 text-xs text-slate-600">
            <summary className="cursor-pointer text-brand-600">Como a outra aplicação se conecta</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-4">
              <li><code>POST {apiBase}/v1/connect/requests</code> com <code>{'{connect_code, app_name, app_url, scopes:[...]}'}</code></li>
              <li>Guarda o <code>request_id</code> e o <code>poll_secret</code> da resposta.</li>
              <li>Consulta <code>GET /v1/connect/requests/{'{request_id}'}</code> com o header <code>X-Poll-Secret</code>. Depois da sua aprovação, a chave vem em <code>api_key</code>, uma única vez.</li>
            </ol>
          </details>
        </Card>

        <Card className="p-5">
          <div className="mb-3 flex items-center gap-2"><Globe size={18} className="text-brand-600" /><p className="font-semibold">Como usar a API</p></div>
          <p className="text-sm text-slate-500">Envie a chave no header de cada requisição:</p>
          <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">{`curl ${apiBase}/v1/clients \\\n  -H "Authorization: Bearer zh_sua_chave"`}</pre>
          <p className="mt-2 text-xs text-slate-500">Rotas: /v1/me, /v1/clients, /v1/orders, /v1/products, /v1/sales, /v1/finance, /v1/contracts, /v1/quotes. Paginação com <code>limit</code> (até 200) e <code>offset</code>; filtro <code>since</code> (data ISO) para sincronizar só o que mudou. Documentação interativa em <code>{apiBase}/docs</code>.</p>
        </Card>
      </div>

      <Card className="mt-4 p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2"><KeyRound size={18} className="text-brand-600" /><p className="font-semibold">Chaves de API</p></div>
          <Button onClick={() => setModal('key')} disabled={!s.has_api} data-testid="api-new-key">Nova chave</Button>
        </div>
        {keys.length === 0 ? <Empty title="Nenhuma chave" text="Crie uma chave para o seu sistema ler ou gravar dados aqui." /> : (
          <ul className="divide-y divide-slate-100">
            {keys.map((k) => (
              <li key={k.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                <span className="min-w-0 text-sm">
                  <span className="font-medium">{k.name}</span> <code className="text-xs text-slate-500">{k.prefix}…</code>
                  {k.source === 'connection' && <Badge tone="blue">Conexão</Badge>}
                  <span className="block text-xs text-slate-500">{k.scopes.map(scopeLabel).join(', ')}</span>
                  <span className="block text-xs text-slate-400">
                    Criada {fmtDateTime(k.created_at)}{k.last_used_at ? ` · usada ${fmtDateTime(k.last_used_at)}${k.last_ip ? ` (${k.last_ip})` : ''}` : ' · nunca usada'}
                    {k.expires_at ? ` · vence ${fmtDateTime(k.expires_at)}` : ''}{k.allowed_ips.length ? ` · IPs: ${k.allowed_ips.join(', ')}` : ''}
                  </span>
                </span>
                {k.revoked_at ? <Badge tone="red">Revogada</Badge> : <Button variant="ghost" className="text-red-600" onClick={() => revokeKey(k)}>Revogar</Button>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="mt-4 p-5">
        <div className="mb-3 flex items-center gap-2"><Link2 size={18} className="text-brand-600" /><p className="font-semibold">Aplicações conectadas</p></div>
        {conns.filter((c) => c.status !== 'pending').length === 0 ? <p className="text-sm text-slate-500">Nenhuma aplicação conectada ainda.</p> : (
          <ul className="divide-y divide-slate-100">
            {conns.filter((c) => c.status !== 'pending').map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2 py-3 text-sm">
                <span><b>{c.app_name}</b><span className="block text-xs text-slate-500">{c.scopes.map(scopeLabel).join(', ')} · {c.decided_at ? fmtDateTime(c.decided_at) : fmtDateTime(c.created_at)}{c.status === 'approved' && !c.claimed_at ? ' · aguardando a aplicação buscar a chave' : ''}</span></span>
                <span className="flex items-center gap-2">
                  <Badge tone={c.status === 'approved' ? 'green' : c.status === 'denied' ? 'red' : 'slate'}>{{ approved: 'Ativa', denied: 'Recusada', revoked: 'Desconectada', expired: 'Expirada' }[c.status] ?? c.status}</Badge>
                  {c.status === 'approved' && <Button variant="ghost" className="text-red-600" onClick={() => revokeConn(c)}>Desconectar</Button>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="mt-4 p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2"><Webhook size={18} className="text-brand-600" /><p className="font-semibold">Webhooks (avisos automáticos)</p></div>
          <Button variant="secondary" onClick={() => setModal('hook')} disabled={!s.has_api}>Novo webhook</Button>
        </div>
        <p className="mb-3 text-xs text-slate-500">Enviamos um POST com JSON para a sua URL quando algo acontece. Cada envio tem os headers <code>X-Zeferius-Timestamp</code> e <code>X-Zeferius-Signature</code> = <code>sha256=HMAC(segredo, timestamp + "." + corpo)</code>. Falhas são reenviadas em 1 min, 5 min, 30 min, 2 h e 12 h.</p>
        {hooks.length === 0 ? <p className="text-sm text-slate-500">Nenhum webhook.</p> : (
          <ul className="divide-y divide-slate-100">
            {hooks.map((h) => (
              <li key={h.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                <span className="min-w-0 text-sm"><span className="break-all font-medium">{h.url}</span>
                  <span className="block text-xs text-slate-500">{h.events.map((e) => EVENTS.find((x) => x.key === e)?.label ?? e).join(', ')}</span>
                  {h.last_at && <span className="block text-xs text-slate-400">Último envio {fmtDateTime(h.last_at)} · resposta {h.last_status ?? 'sem resposta'}{h.failures ? ` · ${h.failures} falha(s) seguidas` : ''}</span>}
                </span>
                <span className="flex items-center gap-1">
                  <Button variant="ghost" onClick={() => toggleHook(h)}>{h.enabled ? 'Pausar' : 'Ativar'}</Button>
                  <button className="rounded-md p-2 text-slate-400 hover:text-red-600" onClick={() => deleteHook(h)} aria-label="Apagar"><Trash2 size={16} /></button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {modal === 'key' && <NewKeyModal onClose={() => setModal(null)} onCreated={(k) => { setModal(null); setSecret({ title: 'Chave criada', value: k, hint: 'Copie agora: por segurança, esta chave não aparece de novo. Se perder, revogue e crie outra.' }); load() }} />}
      {modal === 'hook' && <NewHookModal onClose={() => setModal(null)} onCreated={(sec) => { setModal(null); setSecret({ title: 'Webhook criado', value: sec, hint: 'Este é o segredo para conferir a assinatura dos envios. Ele não aparece de novo.' }); load() }} />}
      {decide && <DecideModal conn={decide} onClose={(changed) => { setDecide(null); if (changed) load() }} />}
      {secret && (
        <Modal open title={secret.title} onClose={() => setSecret(null)}>
          <Alert kind="info">{secret.hint}</Alert>
          <div className="mt-3 flex items-center gap-2 rounded-lg bg-slate-900 p-3"><code className="flex-1 break-all text-xs text-emerald-300" data-testid="api-secret">{secret.value}</code><button className="text-white" onClick={() => copy(secret.value)} aria-label="Copiar"><Copy size={16} /></button></div>
          <Button className="mt-4 w-full" onClick={() => setSecret(null)}>Já copiei</Button>
        </Modal>
      )}
    </>
  )
}

function ScopePicker({ value, onChange, allowed }: { value: string[]; onChange: (v: string[]) => void; allowed?: string[] }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {SCOPES.filter((s) => !allowed || allowed.includes(s.key)).map((s) => (
        <label key={s.key} className="flex items-center gap-2 rounded-lg border border-slate-200 p-2 text-sm">
          <input type="checkbox" className="h-4 w-4" checked={value.includes(s.key)} onChange={(e) => onChange(e.target.checked ? [...value, s.key] : value.filter((x) => x !== s.key))} />
          {s.label}
        </label>
      ))}
    </div>
  )
}

function NewKeyModal({ onClose, onCreated }: { onClose: () => void; onCreated: (key: string) => void }) {
  const { current } = useAuth()
  const [name, setName] = useState('')
  const [scopes, setScopes] = useState<string[]>(['clients:read'])
  const [ips, setIps] = useState('')
  const [days, setDays] = useState('')
  const [err, setErr] = useState('')
  async function create() {
    if (!current) return
    const { data, error } = await supabase.rpc('create_api_key', {
      p_tenant: current.tenant.id, p_name: name, p_scopes: scopes,
      p_allowed_ips: ips.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean), p_expires_days: days ? Number(days) : null,
    })
    if (error) return setErr(error.message)
    onCreated((data as { key: string }).key)
  }
  return (
    <Modal open title="Nova chave de API" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <Field label="Nome (para você saber onde usa)"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Loja virtual, ERP, Planilha do contador" data-testid="api-key-name" /></Field>
        <div><p className="mb-2 text-sm font-medium">O que esta chave pode fazer</p><ScopePicker value={scopes} onChange={setScopes} /></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="IPs permitidos (opcional)"><Input value={ips} onChange={(e) => setIps(e.target.value)} placeholder="Em branco = qualquer IP" /></Field>
          <Field label="Vence em (dias, opcional)"><Input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))} placeholder="Em branco = não vence" /></Field>
        </div>
        {err && <Alert>{err}</Alert>}
        <Button disabled={!name.trim() || !scopes.length} onClick={create} data-testid="api-key-create">Criar chave</Button>
      </div>
    </Modal>
  )
}

function NewHookModal({ onClose, onCreated }: { onClose: () => void; onCreated: (secret: string) => void }) {
  const { current } = useAuth()
  const [url, setUrl] = useState('https://')
  const [events, setEvents] = useState<string[]>(['order.done', 'sale.created'])
  const [err, setErr] = useState('')
  async function create() {
    if (!current) return
    const { data, error } = await supabase.rpc('save_webhook', { p_tenant: current.tenant.id, p_id: null, p_url: url.trim(), p_events: events, p_enabled: true })
    if (error) return setErr(error.message)
    onCreated((data as { secret: string }).secret)
  }
  return (
    <Modal open title="Novo webhook" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <Field label="URL que vai receber (https)"><Input value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
        <div className="grid gap-2 sm:grid-cols-2">
          {EVENTS.map((e) => (
            <label key={e.key} className="flex items-center gap-2 rounded-lg border border-slate-200 p-2 text-sm">
              <input type="checkbox" className="h-4 w-4" checked={events.includes(e.key)} onChange={(ev) => setEvents(ev.target.checked ? [...events, e.key] : events.filter((x) => x !== e.key))} />
              {e.label}
            </label>
          ))}
        </div>
        {err && <Alert>{err}</Alert>}
        <Button disabled={!url.startsWith('https://') || !events.length} onClick={create}>Criar webhook</Button>
      </div>
    </Modal>
  )
}

function DecideModal({ conn, onClose }: { conn: Conn; onClose: (changed?: boolean) => void }) {
  const [scopes, setScopes] = useState<string[]>(conn.scopes)
  const [err, setErr] = useState('')
  async function decide(approve: boolean) {
    const { error } = await supabase.rpc('decide_api_connection', { p_id: conn.id, p_approve: approve, p_scopes: approve ? scopes : null })
    if (error) return setErr(error.message)
    onClose(true)
  }
  return (
    <Modal open title={`Conectar "${conn.app_name}"?`} onClose={() => onClose()}>
      <div className="flex flex-col gap-3 text-sm">
        <div className="rounded-lg bg-slate-50 p-3">
          {conn.app_url && <div>Site: <a href={conn.app_url} target="_blank" rel="noreferrer" className="text-brand-600">{conn.app_url}</a></div>}
          {conn.contact_email && <div>Contato: {conn.contact_email}</div>}
          <div className="text-xs text-slate-500">Pedido em {fmtDateTime(conn.created_at)}{conn.requested_ip ? ` · IP ${conn.requested_ip}` : ''}</div>
        </div>
        <Alert kind="info">Só aprove se você reconhece esta aplicação. Você pode tirar permissões, mas não adicionar além do que ela pediu.</Alert>
        <ScopePicker value={scopes} onChange={setScopes} allowed={conn.scopes} />
        {err && <Alert>{err}</Alert>}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={() => decide(false)}><X size={16} /> Recusar</Button>
          <Button onClick={() => decide(true)} disabled={!scopes.length} data-testid="api-approve"><Check size={16} /> Aprovar</Button>
        </div>
      </div>
    </Modal>
  )
}
