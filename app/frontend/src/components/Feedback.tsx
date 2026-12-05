import { useCallback, useEffect, useRef, useState } from 'react'
import { Bug, Lightbulb, MessageSquare, Send, Sparkles, Wrench } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { fmtDateTime, MODULE_LABEL } from '../lib/format'
import { Alert, Badge, Button, Modal, Select, Spinner, Textarea } from './ui'

export type FrStatus = 'new' | 'review' | 'planned' | 'doing' | 'done' | 'declined'
export type FrCategory = 'nova_funcao' | 'melhoria' | 'problema' | 'outro'
export interface FeatureRequest {
  id: string; number: number; tenant_id: string; user_id: string | null; title: string; description: string; category: FrCategory
  module: string | null; image: string | null; status: FrStatus; user_unread: boolean; admin_unread: boolean
  created_at: string; last_message_at: string
  // só na lista do administrador
  tenant?: string; plan?: string; segment?: string; author?: string; email?: string; messages?: number
}
interface Message { id: string; from_admin: boolean; author_id: string | null; body: string; created_at: string }

export const FR_STATUS: Record<FrStatus, { label: string; tone: 'slate' | 'blue' | 'amber' | 'green' | 'red'; hint: string }> = {
  new: { label: 'Recebida', tone: 'slate', hint: 'Chegou para a equipe' },
  review: { label: 'Em análise', tone: 'blue', hint: 'Estamos avaliando' },
  planned: { label: 'Planejada', tone: 'amber', hint: 'Vai entrar numa próxima versão' },
  doing: { label: 'Em desenvolvimento', tone: 'amber', hint: 'Já estamos fazendo' },
  done: { label: 'Concluída', tone: 'green', hint: 'Já está no sistema' },
  declined: { label: 'Não será feita agora', tone: 'red', hint: 'Veja a resposta da equipe' },
}
export const FR_CATEGORY: Record<FrCategory, { label: string; icon: typeof Lightbulb; desc: string }> = {
  nova_funcao: { label: 'Nova função', icon: Sparkles, desc: 'Algo que o sistema ainda não faz' },
  melhoria: { label: 'Melhoria', icon: Wrench, desc: 'Deixar algo que já existe mais fácil ou rápido' },
  problema: { label: 'Problema', icon: Bug, desc: 'Algo não funciona como deveria' },
  outro: { label: 'Outro', icon: Lightbulb, desc: 'Ideias, elogios ou dúvidas' },
}
export const moduleLabel = (m: string | null) => (m ? (MODULE_LABEL as Record<string, string>)[m] ?? m : null)

/** Contadores do menu: respostas não lidas (usuário) e pedidos novos (administrador da plataforma). */
export function useFeedbackCounts() {
  const { profile } = useAuth()
  const [counts, setCounts] = useState({ my_unread: 0, admin_unread: 0, admin_new: 0 })
  const load = useCallback(() => {
    if (!profile) return
    supabase.rpc('feature_request_counts').then(({ data }) => { if (data) setCounts(data as typeof counts) })
  }, [profile])
  useEffect(() => {
    load()
    const t = setInterval(load, 60_000)
    const onFocus = () => load()
    const onChange = () => load()
    window.addEventListener('focus', onFocus)
    window.addEventListener('feedback-changed', onChange)
    return () => { clearInterval(t); window.removeEventListener('focus', onFocus); window.removeEventListener('feedback-changed', onChange) }
  }, [load])
  return counts
}
export const feedbackChanged = () => window.dispatchEvent(new Event('feedback-changed'))

/** Conversa de uma sugestão: detalhes, mensagens e resposta. O administrador da plataforma também muda a situação. */
export function FeedbackThread({ request, adminView = false, authorName, onClose }: { request: FeatureRequest; adminView?: boolean; authorName?: string; onClose: (changed?: boolean) => void }) {
  const [msgs, setMsgs] = useState<Message[] | null>(null)
  const [body, setBody] = useState('')
  const [status, setStatus] = useState<FrStatus>(request.status)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [changed, setChanged] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)
  const Cat = FR_CATEGORY[request.category]

  const load = useCallback(async () => {
    const { data } = await supabase.from('feature_request_messages').select('id, from_admin, author_id, body, created_at').eq('request_id', request.id).order('created_at')
    setMsgs((data as Message[]) ?? [])
  }, [request.id])
  useEffect(() => {
    load()
    supabase.rpc('read_feature_request', { p_request: request.id }).then(() => feedbackChanged())
  }, [load, request.id])
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [msgs])

  async function send() {
    setErr(''); setBusy(true)
    const statusChanged = adminView && status !== request.status
    const { error } = statusChanged
      ? await supabase.rpc('admin_set_feature_request', { p_request: request.id, p_status: status, p_reply: body.trim() || null })
      : await supabase.rpc('reply_feature_request', { p_request: request.id, p_body: body })
    setBusy(false)
    if (error) return setErr(error.message.replace(/^.*?ERROR:\s*/, ''))
    if (statusChanged) request.status = status
    setBody(''); setChanged(true); feedbackChanged(); load()
  }

  return (
    <Modal open wide title={`Sugestão nº ${request.number}`} onClose={() => onClose(changed)}>
      <div className="flex flex-col gap-4" data-testid="fr-thread">
        <div>
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <Badge tone={FR_STATUS[request.status].tone}>{FR_STATUS[request.status].label}</Badge>
            <span className="inline-flex items-center gap-1 text-xs text-slate-500"><Cat.icon size={13} /> {Cat.label}</span>
            {moduleLabel(request.module) && <span className="text-xs text-slate-500">· {moduleLabel(request.module)}</span>}
          </div>
          <h3 className="text-lg font-semibold">{request.title}</h3>
          <p className="text-xs text-slate-500">
            {adminView ? <><b>{request.author}</b>{request.email ? ` (${request.email})` : ''} · {request.tenant} · plano {request.plan} · </> : authorName ? <>{authorName} · </> : null}
            {fmtDateTime(request.created_at)}
          </p>
          <p className="mt-3 whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-sm">{request.description}</p>
          {request.image && <a href={request.image} target="_blank" rel="noreferrer"><img src={request.image} alt="Imagem enviada com a sugestão" className="mt-2 max-h-64 rounded-lg border border-slate-200" /></a>}
        </div>

        <div>
          <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><MessageSquare size={15} /> Conversa</p>
          {!msgs ? <Spinner /> : msgs.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-200 p-3 text-center text-sm text-slate-500">{adminView ? 'Ainda sem resposta. Escreva abaixo para responder a pessoa.' : 'A equipe ainda não respondeu. Você será avisado aqui quando responder.'}</p>
          ) : (
            <ul className="flex max-h-[40vh] flex-col gap-2 overflow-y-auto pr-1" data-testid="fr-messages">
              {msgs.map((m) => (
                <li key={m.id} className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${m.from_admin ? 'self-start rounded-tl-sm bg-brand-50 text-slate-800' : 'self-end rounded-tr-sm bg-slate-100'}`}>
                  <p className="mb-0.5 text-[11px] font-semibold text-slate-500">{m.from_admin ? 'Equipe Zeferius' : adminView ? (request.author ?? 'Cliente') : 'Você'}</p>
                  <p className="whitespace-pre-wrap">{m.body}</p>
                  <p className="mt-1 text-right text-[10px] text-slate-400">{fmtDateTime(m.created_at)}</p>
                </li>
              ))}
              <div ref={endRef} />
            </ul>
          )}
        </div>

        {err && <Alert>{err}</Alert>}
        <div className="flex flex-col gap-2 rounded-xl border border-slate-200 p-3">
          {adminView && (
            <label className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">Situação</span>
              <Select value={status} onChange={(e) => setStatus(e.target.value as FrStatus)} className="sm:w-60" data-testid="fr-status">
                {Object.entries(FR_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </Select>
              <span className="text-xs text-slate-500">{FR_STATUS[status].hint}</span>
            </label>
          )}
          <Textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder={adminView ? 'Resposta para o cliente' : 'Quer explicar mais alguma coisa?'} data-testid="fr-reply" />
          <Button onClick={send} loading={busy} disabled={!body.trim() && !(adminView && status !== request.status)} className="self-end" data-testid="fr-send">
            <Send size={16} /> {adminView && status !== request.status ? (body.trim() ? 'Salvar situação e responder' : 'Salvar situação') : 'Enviar'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
