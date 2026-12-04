import { useEffect, useState } from 'react'
import { Mail, MessageCircle, Phone } from 'lucide-react'
import { supabase } from '../lib/supabase'

export interface Support { whatsapp?: string | null; email?: string | null; phone?: string | null; message?: string | null; brand?: string | null }

export function useSupport() {
  const [s, setS] = useState<Support | null>(null)
  useEffect(() => { supabase.rpc('get_support_contact').then(({ data }) => setS((data as Support) ?? {})) }, [])
  return s
}

/** Como falar com a plataforma (aparece para empresas suspensas ou bloqueadas). */
export function SupportContactCard({ reason, company }: { reason?: string; company?: string }) {
  const s = useSupport()
  if (!s) return null
  const wa = (s.whatsapp ?? '').replace(/\D/g, '')
  const text = `Olá! Sou da empresa ${company ?? ''} e preciso de ajuda com o acesso${reason ? ` (${reason})` : ''}.`
  const has = !!(wa || s.email || s.phone)
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 text-left" data-testid="support-card">
      <p className="text-sm font-semibold">Fale com {s.brand || 'a plataforma'}</p>
      {s.message && <p className="mt-1 whitespace-pre-line text-sm text-slate-600">{s.message}</p>}
      {has ? (
        <div className="mt-3 flex flex-col gap-2">
          {wa && (
            <a href={`https://wa.me/${wa.length <= 11 ? `55${wa}` : wa}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white hover:bg-emerald-700" data-testid="support-wa">
              <MessageCircle size={16} /> Chamar no WhatsApp
            </a>
          )}
          {s.email && (
            <a href={`mailto:${s.email}?subject=${encodeURIComponent(`Acesso ${company ?? ''}`)}&body=${encodeURIComponent(text)}`}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50">
              <Mail size={16} /> {s.email}
            </a>
          )}
          {s.phone && (
            <a href={`tel:${s.phone.replace(/[^\d+]/g, '')}`} className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50">
              <Phone size={16} /> {s.phone}
            </a>
          )}
        </div>
      ) : <p className="mt-1 text-sm text-slate-500">Entre em contato com o suporte da plataforma.</p>}
    </div>
  )
}
