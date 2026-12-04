import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { CheckCircle2, Printer, XCircle } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { QUOTE_STATUS, brl, fmtDate } from '../lib/format'
import { Alert, Badge, Button, Spinner, Textarea } from '../components/ui'

interface PublicQuoteData {
  quote: {
    number: number; title: string; status: keyof typeof QUOTE_STATUS; total: number; discount: number
    valid_until: string | null; notes: string | null; created_at: string; approved_at: string | null; rejected_at: string | null
  }
  company: { name: string; phone: string | null; email: string | null; document: string | null; address: string | null; logo?: string | null }
  client: { name: string }
  items: { description: string; quantity: number; unit_price: number }[]
}

/** Página que o cliente abre pelo link — sem login. */
export default function PublicQuote() {
  const { token } = useParams()
  const [data, setData] = useState<PublicQuoteData | null | undefined>(undefined)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<'' | 'yes' | 'no'>('')
  const [error, setError] = useState('')
  const [askReject, setAskReject] = useState(false)

  async function load() {
    const { data, error } = await supabase.rpc('get_public_quote', { p_token: token })
    setData(error ? null : (data as PublicQuoteData | null))
  }
  useEffect(() => { load() }, [token])

  async function respond(approve: boolean) {
    setBusy(approve ? 'yes' : 'no')
    setError('')
    const { error } = await supabase.rpc('respond_public_quote', { p_token: token, p_approve: approve, p_note: note || null })
    setBusy('')
    if (error) return setError('Não foi possível registrar sua resposta. Este orçamento pode ter vencido ou já ter sido respondido.')
    await load()
  }

  if (data === undefined) return <Spinner />
  if (!data)
    return (
      <div className="mx-auto max-w-md p-8 text-center">
        <p className="text-lg font-semibold">Orçamento não encontrado</p>
        <p className="mt-1 text-sm text-slate-500">O link pode estar incorreto ou o orçamento foi removido. Fale com quem enviou.</p>
      </div>
    )

  const { quote, company, client, items } = data
  const st = QUOTE_STATUS[quote.status]
  const subtotal = items.reduce((s, i) => s + Number(i.quantity) * Number(i.unit_price), 0)

  return (
    <div className="min-h-full bg-slate-100 px-3 py-6 print:bg-white print:p-0 sm:px-6">
      <div className="mx-auto max-w-2xl rounded-2xl bg-white p-5 shadow-sm print:shadow-none sm:p-8">
        <header className="flex flex-col gap-3 border-b border-slate-200 pb-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            {company.logo?.startsWith('data:image/') && <img src={company.logo} alt="" className="h-14 w-14 rounded object-contain" />}
            <div>
            <p className="text-xl font-semibold">{company.name}</p>
            <div className="mt-1 text-sm text-slate-500">
              {company.document && <p>CPF/CNPJ {company.document}</p>}
              {company.phone && <p>{company.phone}</p>}
              {company.email && <p>{company.email}</p>}
              {company.address && <p>{company.address}</p>}
            </div>
            </div>
          </div>
          <div className="sm:text-right">
            <p className="text-sm text-slate-500">Orçamento nº {quote.number}</p>
            <p className="text-sm text-slate-500">Emitido em {fmtDate(quote.created_at)}</p>
            {quote.valid_until && <p className="text-sm text-slate-500">Válido até {fmtDate(quote.valid_until)}</p>}
            <div className="mt-2"><Badge tone={st.tone}>{st.label}</Badge></div>
          </div>
        </header>

        <section className="py-5">
          <p className="text-sm text-slate-500">Para</p>
          <p className="font-medium">{client.name}</p>
          <h1 className="mt-4 text-lg font-semibold">{quote.title}</h1>
        </section>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 text-left text-slate-500">
              <tr>
                <th className="py-2 pr-2 font-medium">Descrição</th>
                <th className="px-2 py-2 text-right font-medium">Qtd.</th>
                <th className="px-2 py-2 text-right font-medium">Unitário</th>
                <th className="py-2 pl-2 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((i, n) => (
                <tr key={n}>
                  <td className="py-2 pr-2">{i.description}</td>
                  <td className="whitespace-nowrap px-2 py-2 text-right">{Number(i.quantity).toLocaleString('pt-BR')}</td>
                  <td className="whitespace-nowrap px-2 py-2 text-right">{brl(Number(i.unit_price))}</td>
                  <td className="whitespace-nowrap py-2 pl-2 text-right">{brl(Number(i.quantity) * Number(i.unit_price))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-4 ml-auto w-full max-w-xs text-sm">
          {Number(quote.discount) > 0 && (
            <>
              <div className="flex justify-between text-slate-500"><span>Subtotal</span><span>{brl(subtotal)}</span></div>
              <div className="flex justify-between text-slate-500"><span>Desconto</span><span>− {brl(Number(quote.discount))}</span></div>
            </>
          )}
          <div className="mt-1 flex justify-between border-t border-slate-200 pt-2 text-lg font-semibold"><span>Total</span><span>{brl(Number(quote.total))}</span></div>
        </div>

        {quote.notes && (
          <section className="mt-6 rounded-lg bg-slate-50 p-4 text-sm">
            <p className="mb-1 font-medium">Observações</p>
            <p className="whitespace-pre-line text-slate-600">{quote.notes}</p>
          </section>
        )}

        <section className="mt-6 print:hidden">
          {error && <div className="mb-3"><Alert>{error}</Alert></div>}
          {quote.status === 'sent' && (
            <div className="flex flex-col gap-3">
              <Textarea placeholder="Comentário (opcional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
              {askReject ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  <Button variant="secondary" onClick={() => setAskReject(false)}>Voltar</Button>
                  <Button variant="danger" loading={busy === 'no'} onClick={() => respond(false)}>Confirmar recusa</Button>
                </div>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  <Button loading={busy === 'yes'} onClick={() => respond(true)} className="bg-emerald-600 hover:bg-emerald-700">
                    <CheckCircle2 size={18} /> Aprovar orçamento
                  </Button>
                  <Button variant="secondary" onClick={() => setAskReject(true)}><XCircle size={18} /> Recusar</Button>
                </div>
              )}
            </div>
          )}
          {quote.status === 'approved' && <Alert kind="success">Orçamento aprovado em {fmtDate(quote.approved_at)}. {company.name} vai entrar em contato para combinar a execução.</Alert>}
          {quote.status === 'rejected' && <Alert kind="info">Orçamento recusado em {fmtDate(quote.rejected_at)}. Obrigado pela resposta.</Alert>}
          {quote.status === 'expired' && <Alert kind="info">Este orçamento venceu em {fmtDate(quote.valid_until)}. Peça uma nova versão para {company.name}.</Alert>}
          <button onClick={() => { try { window.print() } catch { /* bloqueado em alguns visualizadores */ } }} className="mt-4 flex w-full items-center justify-center gap-2 text-sm text-slate-500 hover:underline">
            <Printer size={16} /> Imprimir ou salvar em PDF
          </button>
        </section>
      </div>
      <p className="mt-4 text-center text-xs text-slate-400 print:hidden">Enviado por {company.name}</p>
    </div>
  )
}
