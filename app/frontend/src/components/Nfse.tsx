import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { FileCheck2, Receipt } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { api } from '../lib/api'
import { useAuth } from '../auth/AuthProvider'
import { fmtDateTime } from '../lib/format'
import { useNfseIntegration } from '../pages/Integrations'
import { Alert, Badge, Button } from './ui'

interface Invoice { id: string; status: 'processing' | 'issued' | 'error' | 'cancelled'; number: string | null; pdf_url: string | null; xml_url: string | null; environment: string; error: string | null; created_at: string }
const STATUS = { processing: ['Processando', 'amber'], issued: ['Autorizada', 'green'], error: ['Erro', 'red'], cancelled: ['Cancelada', 'slate'] } as const

/** NFS-e da OS (Notaas, com a conta da própria empresa). */
export default function NfseSection({ orderId, done }: { orderId: string; done: boolean }) {
  const { current, hasPaidPlan, access, can } = useAuth()
  const integ = useNfseIntegration()
  const [rows, setRows] = useState<Invoice[]>([])
  const [busy, setBusy] = useState<'' | 'test' | 'emit'>('')
  const [msg, setMsg] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null)

  const load = useCallback(async () => {
    const { data } = await supabase.from('invoices').select('id, status, number, pdf_url, xml_url, environment, error, created_at').eq('order_id', orderId).order('created_at', { ascending: false })
    setRows((data as Invoice[]) ?? [])
  }, [orderId])
  useEffect(() => { load() }, [load])

  if (!done || integ === undefined) return null
  const ready = !!integ?.has_key && integ.enabled && hasPaidPlan
  const issued = rows.some((r) => r.status === 'issued' || r.status === 'processing')

  async function run(dry: boolean) {
    if (!current) return
    setBusy(dry ? 'test' : 'emit')
    setMsg(null)
    try {
      const r = await api<{ message?: string }>(`/api/tenants/${current.tenant.id}/orders/${orderId}/nfse${dry ? '?dry_run=true' : ''}`, { method: 'POST' })
      setMsg({ kind: 'success', text: dry ? r.message ?? 'Dados validados.' : 'Nota enviada para emissão. Acompanhe o status abaixo.' })
      if (!dry) load()
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message })
      if (!dry) load()
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <p className="mb-2 flex items-center gap-2 text-sm font-medium"><Receipt size={16} className="text-emerald-700" /> Nota fiscal de serviço (NFS-e)</p>
      {!ready ? (
        <p className="text-sm text-slate-500">
          {!hasPaidPlan ? 'Disponível nos planos pagos. ' : ''}
          {can('owner', 'admin') ? <>Conecte sua conta Notaas em <Link to="/empresa/integracoes" className="text-brand-600 hover:underline">Empresa → Integrações</Link> para emitir.</> : 'Peça ao administrador para conectar a Notaas.'}
        </p>
      ) : (
        <>
          {msg && <div className="mb-2"><Alert kind={msg.kind}>{msg.text}</Alert></div>}
          {integ!.environment === 'sandbox' && <p className="mb-2 text-xs text-amber-700">Ambiente de homologação: as notas são de teste, sem valor fiscal.</p>}
          {access('orders') === 'edit' && (
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="secondary" loading={busy === 'test'} onClick={() => run(true)}>Testar dados</Button>
              <Button type="button" loading={busy === 'emit'} disabled={issued} onClick={() => run(false)}><FileCheck2 size={16} /> {issued ? 'Nota já emitida' : 'Emitir NFS-e'}</Button>
            </div>
          )}
        </>
      )}
      {rows.length > 0 && (
        <ul className="mt-3 flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-50 p-2 text-sm">
              <span>
                <Badge tone={STATUS[r.status][1]}>{STATUS[r.status][0]}</Badge>{' '}
                {r.number ? `Nº ${r.number}` : ''} <span className="text-xs text-slate-500">{fmtDateTime(r.created_at)}{r.environment === 'sandbox' ? ' · teste' : ''}</span>
                {r.error && <span className="block text-xs text-red-600">{r.error}</span>}
              </span>
              <span className="flex gap-3 text-xs">
                {r.pdf_url?.startsWith('https://') && <a href={r.pdf_url} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">PDF</a>}
                {r.xml_url?.startsWith('https://') && <a href={r.xml_url} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">XML</a>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
