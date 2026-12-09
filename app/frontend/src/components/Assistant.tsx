import { useEffect, useRef, useState } from 'react'
import { Copy, Send, Sparkles, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { askAI, useAiEnabled } from '../lib/ai'
import { brl } from '../lib/format'

interface Msg { role: 'user' | 'ai'; text: string }
const SUGGESTIONS = [
  'Escreva uma mensagem de WhatsApp lembrando um cliente de uma cobrança vencida',
  'Como está minha empresa hoje?',
  'Como cadastro um modelo de contrato fixo?',
  'Como faço para meus técnicos registrarem chegada com GPS?',
]

/** Botão flutuante do assistente de IA, disponível em todas as telas. */
export function Assistant() {
  const { current, segment } = useAuth()
  const enabled = useAiEnabled()
  const [open, setOpen] = useState(false)
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth' }) }, [msgs, busy])

  async function context(): Promise<string> {
    if (!current) return ''
    const { data } = await supabase.rpc('operations_summary', { p_tenant: current.tenant.id })
    const s = (data ?? {}) as Record<string, number | null | boolean>
    const lines = [`Empresa: ${current.tenant.name} (ramo: ${segment.label}, plano ${current.tenant.plan})`]
    if (s.quotes_pending != null) lines.push(`Orçamentos aguardando aprovação: ${s.quotes_pending}`)
    if (s.orders_active != null) lines.push(`Serviços em andamento: ${s.orders_active}`)
    if (s.overdue_receivables != null) lines.push(`Cobranças vencidas: ${s.overdue_receivables}`)
    if (s.appointments_today != null) lines.push(`Compromissos hoje: ${s.appointments_today}`)
    if (s.revenue_month != null) lines.push(`Recebido no mês: ${brl(Number(s.revenue_month))}`)
    if (s.clients_total != null) lines.push(`Clientes: ${s.clients_total}`)
    return lines.join('\n')
  }

  async function ask(text: string) {
    const question = text.trim()
    if (!question || busy) return
    setMsgs((m) => [...m, { role: 'user', text: question }]); setQ(''); setBusy(true)
    try {
      const history = msgs.slice(-6).map((m) => `${m.role === 'user' ? 'Pessoa' : 'Assistente'}: ${m.text}`).join('\n')
      const answer = await askAI(history ? `${history}\nPessoa: ${question}` : question, await context())
      setMsgs((m) => [...m, { role: 'ai', text: answer }])
    } catch (e) {
      setMsgs((m) => [...m, { role: 'ai', text: (e as Error).message || 'O assistente não está disponível agora.' }])
    }
    setBusy(false)
  }

  if (!enabled) return null

  return (
    <>
      <button onClick={() => setOpen(true)} className="no-print fixed bottom-20 right-4 z-40 flex h-12 w-12 items-center justify-center rounded-full bg-brand-600 text-white shadow-lg hover:bg-brand-700 lg:bottom-6" aria-label="Assistente de IA" data-testid="ai-open">
        <Sparkles size={22} />
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-end bg-slate-900/20 sm:p-4" onClick={() => setOpen(false)}>
          <div role="dialog" aria-label="Assistente" className="flex h-[85vh] w-full flex-col rounded-t-2xl bg-white shadow-2xl sm:h-[600px] sm:max-w-md sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 p-4">
              <span className="flex items-center gap-2 font-semibold"><Sparkles size={18} className="text-brand-600" /> Assistente</span>
              <button onClick={() => setOpen(false)} aria-label="Fechar"><X size={20} /></button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              {msgs.length === 0 && (
                <div className="flex flex-col gap-2">
                  <p className="text-sm text-slate-500">Pergunte como usar o sistema, peça um resumo do dia ou um texto pronto para enviar a um cliente.</p>
                  {SUGGESTIONS.map((s) => <button key={s} onClick={() => ask(s)} className="rounded-lg border border-slate-200 p-2 text-left text-sm hover:bg-slate-50">{s}</button>)}
                </div>
              )}
              <div className="flex flex-col gap-3">
                {msgs.map((m, i) => (
                  <div key={i} className={m.role === 'user' ? 'ml-8 self-end rounded-2xl rounded-br-sm bg-brand-600 px-3 py-2 text-sm text-white' : 'mr-4 rounded-2xl rounded-bl-sm bg-slate-100 px-3 py-2 text-sm'}>
                    <div className="whitespace-pre-wrap" data-testid={m.role === 'ai' ? 'ai-answer' : undefined}>{m.text}</div>
                    {m.role === 'ai' && <button onClick={() => navigator.clipboard?.writeText(m.text).catch(() => undefined)} className="mt-1 flex items-center gap-1 text-xs text-slate-500"><Copy size={11} /> Copiar</button>}
                  </div>
                ))}
                {busy && <div className="mr-4 w-16 rounded-2xl bg-slate-100 px-3 py-2 text-sm text-slate-400">…</div>}
                <div ref={end} />
              </div>
            </div>
            <form className="flex gap-2 border-t border-slate-100 p-3" onSubmit={(e) => { e.preventDefault(); ask(q) }}>
              <input className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Escreva sua pergunta" value={q} onChange={(e) => setQ(e.target.value)} data-testid="ai-input" />
              <button className="rounded-lg bg-brand-600 px-3 text-white disabled:opacity-50" disabled={busy || !q.trim()} aria-label="Enviar"><Send size={16} /></button>
            </form>
          </div>
        </div>
      )}
    </>
  )
}
