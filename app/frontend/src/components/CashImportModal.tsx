import { useMemo, useRef, useState } from 'react'
import { CheckCircle2, FileSpreadsheet, Undo2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { readSpreadsheet, type Rows } from '../lib/sheet'
import { CASH_FIELDS, analyzeCash, findCashHeader, guessCashMapping, type CashField } from '../lib/cashImport'
import { Alert, Button, Modal, Select } from './ui'

const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dmy = (d: string | null) => (d ? d.split('-').reverse().join('/') : '—')
type Result = { inserted: number; skipped: number; errors: number; messages: string[]; batch: string }

/** Financeiro → Importar caixa: o arquivo de caixa de outro sistema vira lançamentos pagos (entradas e saídas). */
export function CashImportModal({ onClose }: { onClose: (changed?: boolean) => void }) {
  const { current } = useAuth()
  const fileRef = useRef<HTMLInputElement>(null)
  const [rows, setRows] = useState<Rows | null>(null)
  const [headerAt, setHeaderAt] = useState(0)
  const [fileName, setFileName] = useState('')
  const [map, setMap] = useState<Partial<Record<CashField, number>>>({})
  const [group, setGroup] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [undone, setUndone] = useState<number | null>(null)

  const header = rows?.[headerAt] ?? []
  const data = useMemo(() => rows?.slice(headerAt + 1) ?? [], [rows, headerAt])
  const a = useMemo(() => (rows ? analyzeCash(data, map, headerAt + 2, group) : null), [rows, data, map, headerAt, group])

  async function pick(file?: File | null) {
    if (!file) return
    setError(''); setResult(null)
    try {
      const r = await readSpreadsheet(file)
      if (r.length < 2) throw new Error('O arquivo precisa ter uma linha de títulos e pelo menos uma linha de movimento.')
      const h = findCashHeader(r)
      const m = guessCashMapping(r[h], r.slice(h + 1))
      setRows(r); setHeaderAt(h); setFileName(file.name); setMap(m)
      setGroup(r.length - h > 1500)
    } catch (e) { setError((e as Error).message || 'Não foi possível ler o arquivo.') }
  }

  async function run() {
    if (!current || !a) return
    if (map.date === undefined) return setError('Escolha qual coluna tem a data do movimento.')
    if (map.amount === undefined && map.in === undefined && map.out === undefined) return setError('Escolha a coluna do valor (ou as colunas de entrada e saída).')
    if (!a.rows.length) return setError('Nenhuma linha com data e valor para importar. Confira as colunas.')
    setBusy(true); setError('')
    const batch = crypto.randomUUID()
    const total: Result = { inserted: 0, skipped: 0, errors: 0, messages: [], batch }
    for (let i = 0; i < a.rows.length; i += 500) {
      setProgress(`Importando ${Math.min(i + 500, a.rows.length)} de ${a.rows.length}…`)
      const part = a.rows.slice(i, i + 500).map((r) => ({ date: r.date, description: r.description, amount: r.amount, type: r.type, category: r.category, key: r.key }))
      const { data: d, error } = await supabase.rpc('import_cash', { p_tenant: current.tenant.id, p_batch: batch, p_rows: part })
      if (error) { setBusy(false); setProgress(''); return setError(error.message) }
      const x = d as Omit<Result, 'batch'>
      total.inserted += x.inserted; total.skipped += x.skipped; total.errors += x.errors
      for (const m of x.messages ?? []) if (total.messages.length < 3) total.messages.push(m)
    }
    setBusy(false); setProgress(''); setResult(total)
  }

  async function undo() {
    if (!current || !result) return
    setBusy(true)
    const { data: n, error } = await supabase.rpc('undo_cash_import', { p_tenant: current.tenant.id, p_batch: result.batch })
    setBusy(false)
    if (error) return setError(error.message)
    setUndone(Number(n))
  }

  return (
    <Modal open wide title="Importar caixa de outro sistema" onClose={() => onClose(!!result && undone === null)}>
      <div className="flex flex-col gap-4" data-testid="cimport">
        {error && <Alert>{error}</Alert>}
        {result ? (
          <div className="flex flex-col gap-3" data-testid="cimport-result">
            {undone === null ? (
              <Alert kind="success"><span className="flex items-center gap-2"><CheckCircle2 size={16} /> {result.inserted} lançamento(s) importado(s){result.skipped ? `, ${result.skipped} já existia(m) e não foi(ram) repetido(s)` : ''}{result.errors ? `, ${result.errors} com erro` : ''}.</span></Alert>
            ) : <Alert kind="info">Importação desfeita: {undone} lançamento(s) apagado(s).</Alert>}
            {result.messages.length > 0 && <p className="text-xs text-red-700">{result.messages[0]}</p>}
            <p className="text-sm text-slate-600">Os movimentos entraram no financeiro como <b>pagos</b>, na data de cada um, com a categoria do arquivo (ou “Caixa (importado)”).</p>
            <div className="flex flex-wrap justify-end gap-2">
              {undone === null && result.inserted > 0 && <Button variant="secondary" onClick={undo} loading={busy} data-testid="cimport-undo"><Undo2 size={16} /> Desfazer esta importação</Button>}
              <Button onClick={() => onClose(undone === null)}>Concluir</Button>
            </div>
          </div>
        ) : !rows || !a ? (
          <>
            <p className="text-sm text-slate-600">Envie o arquivo de caixa exportado do seu sistema antigo (Excel .xlsx, CSV ou TXT). O sistema reconhece data, descrição, entradas, saídas e forma de pagamento, e lança tudo no financeiro.</p>
            <input ref={fileRef} type="file" accept=".xlsx,.csv,.txt,.tsv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,text/plain" className="hidden" onChange={(e) => pick(e.target.files?.[0])} data-testid="cimport-file" />
            <button type="button" onClick={() => fileRef.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files?.[0]) }}
              className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-slate-300 p-8 text-slate-500 hover:border-brand-400 hover:text-brand-600">
              <FileSpreadsheet size={32} /> <span className="text-sm font-medium">Escolher ou arrastar o arquivo do caixa</span>
            </button>
          </>
        ) : (
          <>
            <p className="text-sm text-slate-600"><b className="text-slate-900">{fileName}</b> · {data.length} linhas</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="cimport-summary">
              <div className="rounded-xl bg-emerald-50 p-3"><p className="text-xs text-emerald-800">Entradas</p><p className="font-semibold text-emerald-900">{brl(a.totalIn)}</p></div>
              <div className="rounded-xl bg-red-50 p-3"><p className="text-xs text-red-800">Saídas</p><p className="font-semibold text-red-900">{brl(a.totalOut)}</p></div>
              <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-600">Saldo</p><p className="font-semibold">{brl(a.totalIn - a.totalOut)}</p></div>
              <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-600">Período</p><p className="text-sm font-semibold">{dmy(a.from)} a {dmy(a.to)}</p></div>
            </div>
            <div className="rounded-xl ring-1 ring-slate-200">
              <p className="border-b border-slate-100 px-3 py-2 text-sm font-semibold">Colunas do arquivo</p>
              <div className="grid gap-2 p-3 sm:grid-cols-3">
                {CASH_FIELDS.map((f) => (
                  <label key={f.key} className="text-xs text-slate-600">{f.label}
                    <Select value={map[f.key] ?? -1} onChange={(e) => { const v = Number(e.target.value); setMap((m) => { const n = { ...m }; if (v < 0) delete n[f.key]; else n[f.key] = v; return n }) }} data-testid={`cmap-${f.key}`}>
                      <option value={-1}>— não usar —</option>
                      {header.map((h, i) => <option key={i} value={i}>{h || `Coluna ${i + 1}`}</option>)}
                    </Select>
                  </label>
                ))}
              </div>
              <p className="px-3 pb-3 text-xs text-slate-500">Use <b>Entrada</b> e <b>Saída</b> quando o arquivo tem uma coluna para cada; ou <b>Valor</b> com <b>Tipo</b> (E/S, C/D, entrada/saída, sangria…). Valor negativo conta como saída.</p>
            </div>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={group} onChange={(e) => setGroup(e.target.checked)} className="mt-0.5 h-4 w-4" data-testid="cimport-group" /> <span><b>Juntar por dia e forma de pagamento</b> (um lançamento de entradas e um de saídas por dia), bom para arquivos com venda por venda.</span></label>
            <div className="max-h-56 overflow-auto rounded-xl ring-1 ring-slate-200" data-testid="cimport-preview">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50 text-left text-slate-500"><tr><th className="px-2 py-1.5">Data</th><th className="px-2 py-1.5">Descrição</th><th className="px-2 py-1.5">Tipo</th><th className="px-2 py-1.5 text-right">Valor</th></tr></thead>
                <tbody>
                  {a.rows.slice(0, 30).map((r, i) => (
                    <tr key={i} className="border-t border-slate-100"><td className="px-2 py-1 whitespace-nowrap">{dmy(r.date)}</td><td className="px-2 py-1">{r.description}</td>
                      <td className={`px-2 py-1 font-medium ${r.type === 'payable' ? 'text-red-700' : 'text-emerald-700'}`}>{r.type === 'payable' ? 'Saída' : 'Entrada'}</td><td className="px-2 py-1 text-right whitespace-nowrap">{brl(r.amount)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-slate-500">{a.rows.length} lançamento(s) para importar{a.skipped.length ? ` · ${a.skipped.length} linha(s) ignorada(s) sem data ou valor (ex.: linha ${a.skipped[0].line}, ${a.skipped[0].reason})` : ''}. Importar o mesmo arquivo de novo não repete os lançamentos.</p>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {progress && <span className="mr-auto text-sm text-slate-500">{progress}</span>}
              <Button variant="secondary" onClick={() => { setRows(null); setMap({}) }} disabled={busy}>Outro arquivo</Button>
              <Button onClick={run} loading={busy} data-testid="cimport-run">Importar {a.rows.length} lançamento(s)</Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
