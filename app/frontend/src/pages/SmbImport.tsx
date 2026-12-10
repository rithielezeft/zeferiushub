import { useMemo, useRef, useState } from 'react'
import { CheckCircle2, FileArchive, Undo2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { analyze, chunks, guessMapping } from '../lib/productImport'
import { billsOf, clientsOf, readSmb, salesOf, sessionsOf, suppliersOf, type SmbData } from '../lib/smbImport'
import { Alert, Button, Card, PageHeader } from '../components/ui'

type Part = 'suppliers' | 'clients' | 'products' | 'sessions' | 'sales' | 'bills'
const LABEL: Record<Part, string> = { suppliers: 'Fornecedores', clients: 'Clientes', products: 'Produtos', sessions: 'Caixas (aberturas e fechamentos)', sales: 'Vendas', bills: 'Contas a pagar e receber' }
const ORDER: Part[] = ['suppliers', 'clients', 'products', 'sessions', 'sales', 'bills']
type Res = { inserted: number; skipped: number; errors: number; messages: string[] }
const nf = (n: number) => n.toLocaleString('pt-BR')

/** Empresa → Trazer dados de outro sistema: a exportação (ZIP) inteira de uma vez. */
export default function SmbImport() {
  const { current } = useAuth()
  const input = useRef<HTMLInputElement>(null)
  const [data, setData] = useState<SmbData | null>(null)
  const [names, setNames] = useState('')
  const [on, setOn] = useState<Record<Part, boolean>>({ suppliers: true, clients: true, products: true, sessions: true, sales: true, bills: true })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [step, setStep] = useState('')
  const [result, setResult] = useState<Partial<Record<Part, Res>> | null>(null)
  const [batch, setBatch] = useState('')
  const [undone, setUndone] = useState<string | null>(null)

  const plan = useMemo(() => {
    if (!data) return null
    let products = null as null | ReturnType<typeof analyze>
    if (data.produtosRaw && data.produtosRaw.length > 1) {
      const [h, ...body] = data.produtosRaw
      products = analyze(h, body, guessMapping(h, body), true, 2, true, true)
    }
    const sales = salesOf(data), bills = billsOf(data, false)
    return { suppliers: suppliersOf(data), clients: clientsOf(data), products, sessions: sessionsOf(data), sales, bills }
  }, [data])

  const counts: Record<Part, number> = plan ? {
    suppliers: plan.suppliers.length, clients: plan.clients.length, products: plan.products ? plan.products.parents + plan.products.singles : 0,
    sessions: plan.sessions.length, sales: plan.sales.rows.length, bills: plan.bills.rows.length,
  } : { suppliers: 0, clients: 0, products: 0, sessions: 0, sales: 0, bills: 0 }

  async function pick(list: FileList | null) {
    if (!list?.length) return
    setError(''); setResult(null); setUndone(null)
    try {
      const d = await readSmb([...list])
      if (!Object.keys(d.files).length) throw new Error('Não encontramos os arquivos da exportação (produtos.csv, vendas.csv…). Envie o ZIP baixado na tela de exportação do sistema antigo.')
      setData(d); setNames([...list].map((f) => f.name).join(', '))
    } catch (e) { setError((e as Error).message) }
  }

  async function send(kind: Exclude<Part, 'products'>, rows: object[], b: string, label: string): Promise<Res> {
    const total: Res = { inserted: 0, skipped: 0, errors: 0, messages: [] }
    const size = kind === 'sales' ? 100 : 400
    for (let i = 0; i < rows.length; i += size) {
      setStep(`${label}: ${nf(Math.min(i + size, rows.length))} de ${nf(rows.length)}…`)
      const { data: d, error } = await supabase.rpc('import_smb', { p_tenant: current!.tenant.id, p_batch: b, p_kind: kind, p_rows: rows.slice(i, i + size) })
      if (error) throw new Error(`${label}: ${error.message}`)
      const r = d as Res
      total.inserted += r.inserted; total.skipped += r.skipped; total.errors += r.errors
      for (const m of r.messages ?? []) if (total.messages.length < 3) total.messages.push(m)
    }
    return total
  }

  async function run() {
    if (!current || !plan) return
    setBusy(true); setError('')
    const b = crypto.randomUUID(); setBatch(b)
    const res: Partial<Record<Part, Res>> = {}
    try {
      for (const part of ORDER) {
        if (!on[part] || !counts[part]) continue
        if (part === 'products' && plan.products) {
          const r: Res = { inserted: 0, skipped: 0, errors: 0, messages: [] }
          const parts = chunks(plan.products.rows)
          for (let k = 0; k < parts.length; k++) {
            setStep(`Produtos: parte ${k + 1} de ${parts.length}…`)
            const { data: d, error } = await supabase.rpc('import_products_v2', { p_tenant: current.tenant.id, p_rows: parts[k], p_update: true, p_gen_codes: false })
            if (error) throw new Error(`Produtos: ${error.message}`)
            const x = d as { inserted: number; updated: number; skipped: unknown[] }
            r.inserted += x.inserted + x.updated; r.skipped += x.skipped.length
          }
          res.products = r
        } else if (part === 'suppliers') res.suppliers = await send('suppliers', plan.suppliers, b, LABEL.suppliers)
        else if (part === 'clients') res.clients = await send('clients', plan.clients, b, LABEL.clients)
        else if (part === 'sessions') res.sessions = await send('sessions', plan.sessions, b, LABEL.sessions)
        else if (part === 'sales') res.sales = await send('sales', plan.sales.rows, b, LABEL.sales)
        else if (part === 'bills') res.bills = await send('bills', plan.bills.rows, b, LABEL.bills)
        setResult({ ...res })
      }
    } catch (e) { setError((e as Error).message) }
    setResult({ ...res }); setStep(''); setBusy(false)
  }

  async function undo() {
    if (!current || !batch) return
    setBusy(true)
    const { data: d, error } = await supabase.rpc('undo_smb_import', { p_tenant: current.tenant.id, p_batch: batch })
    setBusy(false)
    if (error) return setError(error.message)
    const r = d as Record<string, number>
    setUndone(`Desfeito: ${nf(r.sales)} venda(s), ${nf(r.sessions)} caixa(s), ${nf(r.finance)} lançamento(s), ${nf(r.clients)} cliente(s) e ${nf(r.suppliers)} fornecedor(es) apagados. Os produtos continuam cadastrados.`)
  }

  return (
    <>
      <PageHeader title="Trazer dados de outro sistema" subtitle="Envie a exportação do seu sistema anterior (o arquivo ZIP) e traga produtos, vendas, caixas, contas, clientes e fornecedores" />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {undone && <div className="mb-4"><Alert kind="info">{undone}</Alert></div>}

      {!plan ? (
        <Card className="p-5">
          <ol className="mb-4 grid gap-1.5 text-sm text-slate-600">
            <li>1. No seu sistema anterior, abra a <b>exportação de dados</b>, ligue todas as opções e baixe o arquivo.</li>
            <li>2. Envie aqui o arquivo ZIP baixado (ou os arquivos .csv de dentro dele, todos juntos).</li>
          </ol>
          <input ref={input} type="file" multiple accept=".zip,.csv,application/zip,text/csv" className="hidden" onChange={(e) => pick(e.target.files)} data-testid="smb-file" />
          <button type="button" onClick={() => input.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files) }}
            className="flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed border-slate-300 p-8 text-slate-500 hover:border-brand-400 hover:text-brand-600">
            <FileArchive size={32} /> <span className="text-sm font-medium">Escolher ou arrastar o ZIP da exportação</span>
          </button>
        </Card>
      ) : (
        <Card className="flex flex-col gap-4 p-5" data-testid="smb-plan">
          <p className="text-sm text-slate-600"><b className="text-slate-900">{names}</b>{data?.ignored.length ? <span className="text-slate-400"> · não usados: {data.ignored.join(', ')}</span> : null}</p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {ORDER.map((p) => {
              const r = result?.[p]
              return (
                <li key={p} className={`flex items-start gap-3 rounded-xl p-3 ring-1 ${counts[p] ? 'ring-slate-200' : 'opacity-60 ring-slate-100'}`} data-testid={`smb-part-${p}`}>
                  <input type="checkbox" checked={on[p] && counts[p] > 0} disabled={!counts[p] || busy || !!result} onChange={(e) => setOn({ ...on, [p]: e.target.checked })} className="mt-1 h-4 w-4" />
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="font-semibold">{LABEL[p]} <span className="font-normal text-slate-500">· {nf(counts[p])}</span></p>
                    <p className="text-xs text-slate-500">
                      {p === 'products' && plan.products && <>{nf(plan.products.parents)} com grade ({nf(plan.products.variants)} tamanhos/cores), {nf(plan.products.singles)} simples. {plan.products.keptShort ? `${nf(plan.products.keptShort)} códigos curtos das etiquetas (001, 076…) mantidos para bipar.` : ''} {plan.products.dupCodes ? `${nf(plan.products.dupCodes)} códigos repetidos ficaram guardados nas informações do produto.` : ''}</>}
                      {p === 'sales' && <>Com itens e formas de pagamento, ligadas ao caixa do dia. Não mexem no estoque.{plan.sales.quotes ? ` ${plan.sales.quotes} orçamento(s) ficam de fora.` : ''}</>}
                      {p === 'sessions' && <>Histórico de aberturas e fechamentos de caixa.</>}
                      {p === 'bills' && <>Uma por parcela, com vencimento e se já foi paga.{plan.bills.cancelled ? ` ${plan.bills.cancelled} cancelada(s) ficam de fora.` : ''}</>}
                      {p === 'clients' && !counts[p] && <>Não veio arquivo de clientes (clientes.csv).</>}
                      {p === 'suppliers' && <>Quem já existe aqui não é cadastrado de novo.</>}
                    </p>
                    {r && <p className="mt-1 text-xs font-medium text-emerald-700" data-testid={`smb-res-${p}`}><CheckCircle2 size={12} className="mr-1 inline" />{nf(r.inserted)} importado(s){r.skipped ? `, ${nf(r.skipped)} já existia(m)` : ''}{r.errors ? <span className="text-red-600">, {nf(r.errors)} com erro ({r.messages[0]})</span> : ''}</p>}
                  </div>
                </li>
              )
            })}
          </ul>
          {!result && <Alert kind="info">As vendas entram como histórico (relatórios, mais vendidos, financeiro). O estoque vem do arquivo de produtos, por isso as vendas não descontam de novo. Nenhuma mensagem é enviada aos clientes.</Alert>}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {step && <span className="mr-auto text-sm text-slate-500" data-testid="smb-step">{step}</span>}
            {!result && <Button variant="secondary" onClick={() => setData(null)} disabled={busy}>Outro arquivo</Button>}
            {!result && <Button onClick={run} loading={busy} data-testid="smb-run">Importar tudo</Button>}
            {result && !busy && !undone && <Button variant="secondary" onClick={undo} data-testid="smb-undo"><Undo2 size={16} /> Desfazer (menos produtos)</Button>}
            {result && !busy && <Button onClick={() => { setData(null); setResult(null) }}>Concluir</Button>}
          </div>
        </Card>
      )}
    </>
  )
}
