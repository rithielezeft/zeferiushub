import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { CheckCircle2, Copy, ExternalLink } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { brl, fmtDate } from '../lib/format'
import { qrDataUrl } from '../lib/qr'
import { Alert, Badge, Button, Spinner } from '../components/ui'
import { BrandLogo, useBrand } from '../lib/brand'

const BrandName = () => <>{useBrand().name}</>

interface PublicChargeData {
  number: number; amount: number; description: string; status: 'pending' | 'paid' | 'cancelled' | 'expired'
  method: string; provider: string; due_date: string | null; paid_at: string | null
  pix_code: string | null; pix_qr_base64: string | null; payment_url: string | null; instructions: string | null
  company: { name: string; document: string | null; phone: string | null; logo: string | null }
  client_name: string | null
}

/** Página de pagamento que o cliente abre pelo link (sem login). */
export default function PublicCharge() {
  const { token } = useParams()
  const [data, setData] = useState<PublicChargeData | null | undefined>(undefined)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    supabase.rpc('get_public_charge', { p_token: token }).then(({ data, error }) => setData(error ? null : (data as PublicChargeData | null)))
  }, [token])

  if (data === undefined) return <Spinner />
  if (!data)
    return (
      <div className="mx-auto max-w-md p-8 text-center">
        <p className="text-lg font-semibold">Cobrança não encontrada</p>
        <p className="mt-1 text-sm text-slate-500">O link pode estar incorreto. Fale com quem enviou.</p>
      </div>
    )

  const qr = data.pix_qr_base64 ? `data:image/png;base64,${data.pix_qr_base64}` : data.pix_code ? qrDataUrl(data.pix_code) : null
  async function copy() {
    try { await navigator.clipboard.writeText(data!.pix_code!); setCopied(true) } catch { setCopied(false) }
  }

  return (
    <div className="min-h-full bg-slate-100 px-3 py-6 sm:px-6">
      <div className="mx-auto max-w-md rounded-2xl bg-white p-5 shadow-sm sm:p-7">
        <header className="flex items-center gap-3 border-b border-slate-200 pb-4">
          {data.company.logo?.startsWith('data:image/') && <img src={data.company.logo} alt="" className="h-12 w-12 rounded object-contain" />}
          <div className="min-w-0">
            <p className="truncate font-semibold">{data.company.name}</p>
            {data.company.document && <p className="text-xs text-slate-500">{data.company.document}</p>}
          </div>
        </header>

        <div className="py-5 text-center">
          {data.client_name && <p className="text-sm text-slate-500">Olá, {data.client_name.split(' ')[0]}</p>}
          <p className="mt-1 text-3xl font-bold">{brl(Number(data.amount))}</p>
          <p className="mt-1 text-sm text-slate-600">{data.description}</p>
          <p className="mt-1 text-xs text-slate-400">Cobrança nº {data.number}{data.due_date ? ` · vence em ${fmtDate(data.due_date)}` : ''}</p>
        </div>

        {data.status === 'paid' && (
          <div className="flex flex-col items-center gap-2 rounded-xl bg-emerald-50 p-5 text-center text-emerald-800">
            <CheckCircle2 size={36} />
            <p className="font-semibold">Pagamento confirmado</p>
            {data.paid_at && <p className="text-sm">em {fmtDate(data.paid_at.slice(0, 10))}. Obrigado!</p>}
          </div>
        )}
        {(data.status === 'cancelled' || data.status === 'expired') && (
          <Alert kind="info">Esta cobrança foi {data.status === 'cancelled' ? 'cancelada' : 'encerrada'}. Fale com {data.company.name} para receber uma nova.</Alert>
        )}

        {data.status === 'pending' && (
          <div className="flex flex-col items-center gap-3">
            {qr && (
              <>
                <Badge tone="blue">Pague com Pix</Badge>
                <img src={qr} alt="QR Code Pix" className="h-56 w-56" />
                <p className="text-center text-xs text-slate-500">Abra o app do seu banco, escolha Pix → ler QR Code, ou use o copia e cola.</p>
                {data.pix_code && (
                  <>
                    <p className="w-full break-all rounded-lg bg-slate-50 p-2 font-mono text-[11px] text-slate-600">{data.pix_code}</p>
                    <Button type="button" onClick={copy} className="w-full"><Copy size={16} /> {copied ? 'Código copiado!' : 'Copiar código Pix'}</Button>
                  </>
                )}
              </>
            )}
            {data.payment_url && (
              <a href={data.payment_url} target="_blank" rel="noreferrer" className={`flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg text-sm font-semibold ${qr ? 'border border-slate-200 text-brand-700' : 'bg-brand-600 text-white'}`}>
                <ExternalLink size={16} /> {qr ? 'Outras formas de pagamento' : 'Pagar agora'}
              </a>
            )}
            {data.instructions && <p className="text-center text-sm text-slate-600">{data.instructions}</p>}
          </div>
        )}
        <p className="mt-6 text-center text-[11px] text-slate-400">O pagamento vai direto para {data.company.name}.</p>
        <p className="mt-3 flex items-center justify-center gap-1.5 text-[11px] text-slate-400"><BrandLogo size={16} /> <BrandName /></p>
      </div>
    </div>
  )
}
