import { useState } from 'react'
import { publicBase } from '../lib/env'
import { Copy, ExternalLink, MessageCircle, RefreshCw } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { whatsapp } from '../lib/format'
import { Alert, Button, Modal } from './ui'

export const portalUrl = (token: string) =>
  `${publicBase()}/portal/${token}`

/** Link exclusivo do cliente para acompanhar serviços, pagar e abrir chamados. */
export function PortalLinkModal({ client, company, canEdit, onClose }: {
  client: { id: string; name: string; phone?: string | null; portal_token: string }
  company: string; canEdit: boolean; onClose: () => void
}) {
  const [token, setToken] = useState(client.portal_token)
  const [msg, setMsg] = useState('')
  const url = portalUrl(token)
  async function regenerate() {
    if (!confirm('Gerar um novo link? O link antigo para de funcionar na hora.')) return
    const { data, error } = await supabase.rpc('regenerate_portal_token', { p_client: client.id })
    if (error) return setMsg(error.message)
    setToken(data as string); setMsg('Novo link gerado. O anterior não funciona mais.')
  }
  const text = `Olá ${client.name.split(' ')[0]}! Este é o seu acesso à ${company}: acompanhe seus serviços, pagamentos e contratos, e abra chamados quando precisar.\n${url}`
  return (
    <Modal open title="Portal do cliente" onClose={onClose}>
      <p className="mb-3 text-sm text-slate-600">O cliente acompanha as ordens de serviço, paga cobranças em aberto, vê orçamentos e contratos e abre chamados, sem precisar de senha.</p>
      <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
        <code className="flex-1 break-all text-xs" data-testid="portal-url">{url}</code>
        <button onClick={() => { navigator.clipboard?.writeText(url).catch(() => undefined); setMsg('Link copiado.') }} aria-label="Copiar link"><Copy size={16} /></button>
      </div>
      {msg && <div className="mt-2"><Alert kind="info">{msg}</Alert></div>}
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <a href={whatsapp(client.phone, text)} target="_blank" rel="noreferrer"><Button className="w-full"><MessageCircle size={16} /> Enviar por WhatsApp</Button></a>
        <a href={url} target="_blank" rel="noreferrer"><Button variant="secondary" className="w-full"><ExternalLink size={16} /> Abrir portal</Button></a>
      </div>
      {canEdit && <button onClick={regenerate} className="mt-3 flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700"><RefreshCw size={12} /> Gerar novo link (desativa o atual)</button>}
    </Modal>
  )
}
