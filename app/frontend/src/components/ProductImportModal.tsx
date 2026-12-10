import { useMemo, useRef, useState } from 'react'
import { CheckCircle2, ChevronDown, ChevronRight, FileSpreadsheet, Layers, Sparkles, Upload, Wand2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { readSpreadsheet, type Rows } from '../lib/sheet'
import { FIELDS, analyze, chunks, findHeader, guessMapping, type FieldKey } from '../lib/productImport'
import { Alert, Button, Modal, Select } from './ui'

type Result = { inserted: number; updated: number; skipped: { row: number; reason: string }[]; notes: { row: number; reason: string }[] }
const brl = (v?: string) => (v ? Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '—')

/** Importar produtos de qualquer planilha: reconhece as colunas, a grade (pai + variações) e guarda o resto. */
export function ProductImportModal({ onClose }: { onClose: (changed?: boolean) => void }) {
  const { current } = useAuth()
  const fileRef = useRef<HTMLInputElement>(null)
  const [rows, setRows] = useState<Rows | null>(null)
  const [headerAt, setHeaderAt] = useState(0)
  const [fileName, setFileName] = useState('')
  const [map, setMap] = useState<Partial<Record<FieldKey, number>>>({})
  const [auto, setAuto] = useState<Set<FieldKey>>(new Set())
  const [update, setUpdate] = useState(true)
  const [keepExtras, setKeepExtras] = useState(true)
  const [genCodes, setGenCodes] = useState(true)
  const [keepShort, setKeepShort] = useState(true)
  const [showMap, setShowMap] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const header = rows?.[headerAt] ?? []
  const data = useMemo(() => rows?.slice(headerAt + 1) ?? [], [rows, headerAt])
  const a = useMemo(() => (rows ? analyze(header, data, map, keepExtras, headerAt + 2, keepShort) : null), [rows, header, data, map, keepExtras, headerAt, keepShort])

  async function pick(file?: File | null) {
    if (!file) return
    setError(''); setResult(null)
    try {
      const r = await readSpreadsheet(file)
      if (r.length < 2) throw new Error('A planilha precisa ter uma linha de títulos e pelo menos uma linha de dados.')
      const h = findHeader(r)
      const m = guessMapping(r[h], r.slice(h + 1))
      setRows(r); setHeaderAt(h); setFileName(file.name); setMap(m); setAuto(new Set(Object.keys(m) as FieldKey[]))
      // códigos curtos com zero na frente (001, 002) costumam ser a posição na grade, não a etiqueta: começa desmarcado
      const col = m.barcode ?? m.sku
      const shorts = col === undefined ? [] : r.slice(h + 1).map((x) => (x[col] ?? '').trim()).filter((v) => /^\d{1,7}$/.test(v) && v.length < 6)
      setKeepShort(!(shorts.length && shorts.filter((v) => v.startsWith('0')).length / shorts.length > 0.5))
      if (m.name === undefined) setShowMap(true)
    } catch (e) { setError((e as Error).message || 'Não foi possível ler a planilha.') }
  }

  async function run() {
    if (!current || !a) return
    if (map.name === undefined && map.barcode === undefined && map.sku === undefined) { setShowMap(true); return setError('Escolha qual coluna tem o nome do produto.') }
    setBusy(true); setError('')
    const total: Result = { inserted: 0, updated: 0, skipped: [], notes: [] }
    const parts = chunks(a.rows)
    for (let k = 0; k < parts.length; k++) {
      setProgress(parts.length > 1 ? `Enviando parte ${k + 1} de ${parts.length}…` : 'Enviando…')
      const { data: d, error } = await supabase.rpc('import_products_v2', { p_tenant: current.tenant.id, p_rows: parts[k], p_update: update, p_gen_codes: genCodes })
      if (error) { setBusy(false); setProgress(''); return setError(error.message.replace(/^.*?ERROR:\s*/, '')) }
      const r = d as Result
      total.inserted += r.inserted; total.updated += r.updated; total.skipped.push(...r.skipped); total.notes.push(...(r.notes ?? []))
    }
    setBusy(false); setProgress(''); setResult(total)
  }

  const mappedFields = FIELDS.filter((f) => (map[f.key] ?? -1) >= 0)
  return (
    <Modal open title="Importar produtos" onClose={() => onClose(!!result)} wide>
      <div className="flex flex-col gap-4" data-testid="pimport">
        {error && <Alert>{error}</Alert>}
        {result ? (
          <div className="flex flex-col gap-3" data-testid="import-result">
            <Alert kind="success"><span className="flex items-center gap-2"><CheckCircle2 size={16} /> {result.inserted} cadastrado(s), {result.updated} atualizado(s){result.skipped.length ? `, ${result.skipped.length} não importado(s)` : ''}.</span></Alert>
            {result.notes.length > 0 && <div className="max-h-40 overflow-y-auto rounded-lg bg-amber-50 p-3 text-xs text-amber-900" data-testid="import-notes"><p className="mb-1 font-semibold">Avisos ({result.notes.length})</p>{result.notes.slice(0, 200).map((s, i) => <p key={i}>Linha {s.row}: {s.reason}</p>)}</div>}
            {result.skipped.length > 0 && <div className="max-h-40 overflow-y-auto rounded-lg bg-red-50 p-3 text-xs text-red-800" data-testid="import-skipped"><p className="mb-1 font-semibold">Não importados</p>{result.skipped.slice(0, 200).map((s, i) => <p key={i}>Linha {s.row}: {s.reason}</p>)}</div>}
            <Button onClick={() => onClose(true)}>Concluir</Button>
          </div>
        ) : !rows || !a ? (
          <>
            <p className="text-sm text-slate-600">Envie a planilha de qualquer sistema (Excel .xlsx, CSV ou TXT). O Zeferius reconhece as colunas sozinho, monta as grades de tamanhos e cores e guarda as informações extras.</p>
            <input ref={fileRef} type="file" accept=".xlsx,.csv,.txt,.tsv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,text/plain" className="hidden" onChange={(e) => pick(e.target.files?.[0])} data-testid="pimport-file" />
            <button type="button" onClick={() => fileRef.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files?.[0]) }}
              className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-slate-300 p-8 text-slate-500 hover:border-brand-400 hover:text-brand-600">
              <FileSpreadsheet size={32} /> <span className="text-sm font-medium">Escolher ou arrastar a planilha</span>
            </button>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600"><b className="text-slate-900">{fileName}</b> · {data.length} linhas
              <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2 py-0.5 text-xs font-semibold text-violet-700"><Sparkles size={12} /> {mappedFields.length} colunas reconhecidas</span></div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="pimport-summary">
              <Stat label="Produtos" value={a.parents + a.singles} />
              <Stat label="Com grade" value={a.parents} sub={`${a.variants} variações`} />
              <Stat label="Produtos simples" value={a.singles} />
              <Stat label="Sem código de barras" value={a.noCode} sub={genCodes ? 'vão ganhar um código' : undefined} />
            </div>
            {(a.keptShort > 0 || a.shortCodes > 0) && (
              <label className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-950 ring-1 ring-amber-200" data-testid="pimport-short">
                <input type="checkbox" checked={keepShort} onChange={(e) => setKeepShort(e.target.checked)} className="mt-0.5 h-4 w-4" data-testid="pimport-keep-short" />
                <span><b>Usar os códigos curtos para bipar</b> ({keepShort ? a.keptShort : a.shortCodes} produto(s) com códigos como 1, 2, 100). Marque se esses números já estão nas etiquetas dos produtos: o leitor vai reconhecer. Os próximos produtos que você cadastrar seguem a opção de código escolhida no estoque.</span>
              </label>
            )}
            {(a.continued > 0 || a.dupCodes > 0 || (a.shortCodes > 0 && !keepShort) || a.synthetic > 0) && (
              <ul className="flex flex-col gap-1 rounded-xl bg-sky-50 p-3 text-xs text-sky-900 ring-1 ring-sky-200" data-testid="pimport-fixes">
                {a.continued > 0 && <li>• {a.continued} tamanho(s) sem produto pai logo depois de uma grade: entram nessa grade.</li>}
                {a.synthetic > 0 && <li>• {a.synthetic} produto(s) pai criado(s) a partir do nome da grade.</li>}
                {a.shortCodes > 0 && !keepShort && <li>• {a.shortCodes} código(s) curto(s) (ex.: 001) não são código de barras: ficam guardados como "Código no arquivo".</li>}
                {a.dupCodes > 0 && <li>• {a.dupCodes} código(s) repetido(s) no arquivo: o código fica com um produto só; os outros entram sem código e aparecem no aviso <b>Códigos repetidos</b> para você arrumar.</li>}
              </ul>
            )}

            <div className="rounded-xl ring-1 ring-slate-200">
              <button type="button" onClick={() => setShowMap((v) => !v)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-semibold" data-testid="pimport-map-toggle">
                {showMap ? <ChevronDown size={16} className="shrink-0" /> : <ChevronRight size={16} className="shrink-0" />} <span className="shrink-0 whitespace-nowrap">Colunas da planilha</span>
                <span className="ml-auto truncate text-xs font-normal text-slate-500">{mappedFields.map((f) => f.label).join(' · ')}</span>
              </button>
              {showMap && (
                <div className="grid gap-2 border-t border-slate-100 p-3 sm:grid-cols-3" data-testid="import-mapping">
                  {FIELDS.map((f) => (
                    <label key={f.key} className="flex flex-col gap-1 text-xs font-medium text-slate-600">
                      <span className="flex items-center gap-1">{f.label}{f.key === 'name' ? ' *' : ''}{auto.has(f.key) && map[f.key] !== undefined && <Sparkles size={11} className="text-violet-500" aria-label="reconhecida" />}</span>
                      <Select value={map[f.key] ?? -1} onChange={(e) => { const v = Number(e.target.value); setMap((m) => { const n = { ...m }; if (v < 0) delete n[f.key]; else n[f.key] = v; return n }); setAuto((s) => { const n = new Set(s); n.delete(f.key); return n }) }} aria-label={f.label} data-testid={`map-${f.key}`}>
                        <option value={-1}>— não importar —</option>
                        {header.map((h, i) => <option key={i} value={i}>{h || `Coluna ${i + 1}`}</option>)}
                      </Select>
                    </label>
                  ))}
                  <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 sm:col-span-3">Linha de títulos
                    <Select value={headerAt} onChange={(e) => { const h = Number(e.target.value); setHeaderAt(h); const m = guessMapping(rows[h], rows.slice(h + 1)); setMap(m); setAuto(new Set(Object.keys(m) as FieldKey[])) }}>
                      {rows.slice(0, 10).map((r, i) => <option key={i} value={i}>Linha {i + 1}: {r.slice(0, 6).join(' | ').slice(0, 90)}</option>)}
                    </Select>
                  </label>
                </div>
              )}
            </div>

            <div>
              <p className="mb-1.5 text-sm font-semibold">Como vai ficar</p>
              <div className="max-h-72 overflow-y-auto rounded-xl ring-1 ring-slate-200" data-testid="pimport-preview">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50 text-left text-slate-500"><tr><th className="px-2 py-1.5">Produto</th><th className="px-2 py-1.5">Código</th><th className="px-2 py-1.5 text-right">Custo</th><th className="px-2 py-1.5 text-right">Preço</th><th className="px-2 py-1.5 text-right">Estoque</th></tr></thead>
                  <tbody>
                    {a.rows.filter((o) => !o.parent_ref).slice(0, 40).map((o) => {
                      const g = o.is_parent ? a.groups.find((x) => x.parent === o) : null
                      return [
                        <tr key={o.ref} className="border-t border-slate-100 bg-white">
                          <td className="px-2 py-1.5 font-medium">{g && <Layers size={12} className="mr-1 inline text-violet-600" />}{o.name || '—'}{g && <span className="ml-1 text-slate-500">({g.kids.length} variações)</span>}</td>
                          <td className="px-2 py-1.5 font-mono text-slate-500">{o.barcode ?? o.sku ?? ''}</td>
                          <td className="px-2 py-1.5 text-right">{brl(o.cost)}</td><td className="px-2 py-1.5 text-right">{brl(o.price)}</td>
                          <td className="px-2 py-1.5 text-right">{g ? g.kids.reduce((t, k) => t + Number(k.stock_qty || 0), 0).toLocaleString('pt-BR') : Number(o.stock_qty || 0).toLocaleString('pt-BR')}</td>
                        </tr>,
                        ...(g ? g.kids.slice(0, 6).map((k) => (
                          <tr key={k.ref} className="bg-slate-50/60 text-slate-600">
                            <td className="py-1 pl-7 pr-2">↳ {k.variant_label}{k.variant_size ? ` ${k.variant_size}` : ''}</td>
                            <td className="px-2 py-1 font-mono">{k.barcode ?? k.sku ?? ''}</td>
                            <td className="px-2 py-1 text-right">{brl(k.cost)}</td><td className="px-2 py-1 text-right">{brl(k.price)}</td>
                            <td className="px-2 py-1 text-right">{Number(k.stock_qty || 0).toLocaleString('pt-BR')}</td>
                          </tr>
                        )) : []),
                        ...(g && g.kids.length > 6 ? [<tr key={`${o.ref}m`} className="bg-slate-50/60 text-slate-400"><td colSpan={5} className="py-1 pl-7">+{g.kids.length - 6} variações</td></tr>] : []),
                      ]
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex flex-col gap-2 text-sm">
              <label className="flex items-start gap-2"><input type="checkbox" checked={update} onChange={(e) => setUpdate(e.target.checked)} className="mt-0.5 h-4 w-4" /> <span>Atualizar os produtos que já existem (mesmo código, SKU ou nome da grade): preço, custo, estoque e dados da planilha.</span></label>
              <label className="flex items-start gap-2"><input type="checkbox" checked={genCodes} onChange={(e) => setGenCodes(e.target.checked)} className="mt-0.5 h-4 w-4" data-testid="pimport-gen" /> <span><Wand2 size={13} className="mr-1 inline text-emerald-600" />Gerar código de barras para os produtos novos sem código (para etiqueta e leitor).</span></label>
              {a.extraCols.length > 0 && <label className="flex items-start gap-2"><input type="checkbox" checked={keepExtras} onChange={(e) => setKeepExtras(e.target.checked)} className="mt-0.5 h-4 w-4" /> <span>Guardar também as outras colunas no produto: <span className="text-slate-500">{a.extraCols.join(', ')}</span></span></label>}
            </div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
              <Button variant="ghost" onClick={() => { setRows(null); setMap({}) }}>Outra planilha</Button>
              <div className="flex items-center gap-3">{progress && <span className="text-xs text-slate-500">{progress}</span>}
                <Button onClick={run} loading={busy} data-testid="pimport-run"><Upload size={16} /> Importar {a.parents + a.singles} produto(s){a.variants ? ` e ${a.variants} variações` : ''}</Button></div>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}

function Stat({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return <div className="rounded-xl bg-slate-50 p-2.5 ring-1 ring-slate-200"><p className="text-[11px] text-slate-500">{label}</p><p className="text-lg font-bold">{value.toLocaleString('pt-BR')}</p>{sub && <p className="text-[10px] text-slate-500">{sub}</p>}</div>
}
