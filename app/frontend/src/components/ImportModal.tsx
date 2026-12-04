import { useMemo, useRef, useState } from 'react'
import { CheckCircle2, Download, FileSpreadsheet, Upload } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { normalizeNumber, readSpreadsheet, toCsv, type Rows } from '../lib/sheet'
import { Alert, Button, Modal, Select } from './ui'
import { saveFile } from '../lib/download'

type Kind = 'clients' | 'products'
interface Col { key: string; label: string; aliases: string[]; numeric?: boolean; required?: boolean }

const COLUMNS: Record<Kind, Col[]> = {
  clients: [
    { key: 'name', label: 'Nome / razão social', aliases: ['nome', 'cliente', 'razao social', 'razão social', 'nome completo', 'name'], required: true },
    { key: 'document', label: 'CPF / CNPJ', aliases: ['cpf', 'cnpj', 'cpf/cnpj', 'documento', 'cpf_cnpj', 'doc'] },
    { key: 'phone', label: 'Telefone / WhatsApp', aliases: ['telefone', 'celular', 'whatsapp', 'fone', 'tel', 'phone'] },
    { key: 'email', label: 'E-mail', aliases: ['email', 'e-mail', 'mail'] },
    { key: 'zip_code', label: 'CEP', aliases: ['cep'] },
    { key: 'street', label: 'Endereço (rua)', aliases: ['endereco', 'endereço', 'rua', 'logradouro'] },
    { key: 'street_number', label: 'Número', aliases: ['numero', 'número', 'nº', 'n'] },
    { key: 'district', label: 'Bairro', aliases: ['bairro'] },
    { key: 'city', label: 'Cidade', aliases: ['cidade', 'municipio', 'município'] },
    { key: 'state', label: 'UF', aliases: ['uf', 'estado'] },
    { key: 'client_group', label: 'Grupo', aliases: ['grupo', 'categoria', 'tipo'] },
    { key: 'notes', label: 'Observações', aliases: ['observacoes', 'observações', 'obs', 'notas'] },
  ],
  products: [
    { key: 'name', label: 'Nome do produto', aliases: ['nome', 'produto', 'descricao', 'descrição', 'item', 'name'], required: true },
    { key: 'barcode', label: 'Código de barras (EAN)', aliases: ['codigo de barras', 'código de barras', 'ean', 'gtin', 'barcode', 'cod barras'] },
    { key: 'sku', label: 'SKU / referência', aliases: ['sku', 'referencia', 'referência', 'ref', 'codigo', 'código', 'cod'] },
    { key: 'category', label: 'Categoria', aliases: ['categoria', 'grupo', 'departamento', 'secao', 'seção'] },
    { key: 'brand', label: 'Marca', aliases: ['marca', 'fabricante'] },
    { key: 'unit', label: 'Unidade', aliases: ['unidade', 'un', 'und', 'medida'] },
    { key: 'cost', label: 'Custo', aliases: ['custo', 'preco de custo', 'preço de custo', 'valor de custo'], numeric: true },
    { key: 'price', label: 'Preço de venda', aliases: ['preco', 'preço', 'preco de venda', 'preço de venda', 'valor', 'venda'], numeric: true },
    { key: 'stock_qty', label: 'Quantidade em estoque', aliases: ['estoque', 'quantidade', 'qtd', 'qtde', 'saldo'], numeric: true },
    { key: 'min_stock', label: 'Estoque mínimo', aliases: ['estoque minimo', 'estoque mínimo', 'minimo', 'mínimo'], numeric: true },
  ],
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9/ ]/g, ' ').replace(/\s+/g, ' ').trim()

export function ImportModal({ kind, onClose }: { kind: Kind; onClose: (changed?: boolean) => void }) {
  const { current } = useAuth()
  const cols = COLUMNS[kind]
  const fileRef = useRef<HTMLInputElement>(null)
  const [rows, setRows] = useState<Rows | null>(null)
  const [fileName, setFileName] = useState('')
  const [map, setMap] = useState<Record<string, number>>({})
  const [update, setUpdate] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ inserted: number; updated: number; skipped: { row: number; reason: string }[] } | null>(null)
  const header = rows?.[0] ?? []
  const data = rows?.slice(1) ?? []

  async function pick(file?: File | null) {
    if (!file) return
    setError('')
    setResult(null)
    try {
      const r = await readSpreadsheet(file)
      if (r.length < 2) throw new Error('A planilha precisa ter uma linha de títulos e pelo menos uma linha de dados.')
      setRows(r)
      setFileName(file.name)
      // liga colunas pelo título
      const guess: Record<string, number> = {}
      const used = new Set<number>()
      for (const c of cols) {
        const idx = r[0].findIndex((h, i) => !used.has(i) && (c.aliases.includes(norm(h)) || norm(h) === norm(c.label)))
        if (idx >= 0) { guess[c.key] = idx; used.add(idx) }
      }
      setMap(guess)
    } catch (e) {
      setError((e as Error).message || 'Não foi possível ler a planilha.')
    }
  }

  const mapped = useMemo(() => data.map((r) => {
    const o: Record<string, string> = {}
    for (const c of cols) {
      const i = map[c.key]
      if (i === undefined || i < 0) continue
      const v = (r[i] ?? '').trim()
      o[c.key] = c.numeric ? normalizeNumber(v) : v
    }
    return o
  }), [data, map])

  async function run() {
    if (!current) return
    if (map.name === undefined && !(kind === 'products' && (map.barcode !== undefined || map.sku !== undefined))) return setError('Escolha qual coluna tem o nome.')
    setBusy(true)
    setError('')
    const total = { inserted: 0, updated: 0, skipped: [] as { row: number; reason: string }[] }
    for (let i = 0; i < mapped.length; i += 500) {
      const chunk = mapped.slice(i, i + 500)
      const { data, error } = kind === 'clients'
        ? await supabase.rpc('import_clients', { p_tenant: current.tenant.id, p_rows: chunk })
        : await supabase.rpc('import_products', { p_tenant: current.tenant.id, p_rows: chunk, p_update: update })
      if (error) { setBusy(false); return setError(error.message) }
      const r = data as typeof total
      total.inserted += r.inserted
      total.updated += r.updated
      total.skipped.push(...r.skipped.map((s) => ({ row: s.row + i + 1, reason: s.reason })))
    }
    setBusy(false)
    setResult(total)
  }

  function template() {
    const csv = toCsv([cols.map((c) => c.label), kind === 'clients'
      ? ['Maria da Silva', '529.982.247-25', '(11) 98888-7777', 'maria@exemplo.com', '01001-000', 'Rua das Flores', '100', 'Centro', 'São Paulo', 'SP', 'Varejo', '']
      : ['Camiseta básica M preta', '7891234567895', 'CAM-M-PT', 'Camisetas', 'Minha marca', 'un', '20,00', '59,90', '10', '3']])
    saveFile(kind === 'clients' ? 'modelo-clientes.csv' : 'modelo-produtos.csv', new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })).catch((e) => setError((e as Error).message))
  }

  return (
    <Modal open title={kind === 'clients' ? 'Importar clientes' : 'Importar produtos'} onClose={() => onClose(!!result)}>
      <div className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        {result ? (
          <div className="flex flex-col gap-3" data-testid="import-result">
            <Alert kind="success">
              <span className="flex items-center gap-2"><CheckCircle2 size={16} /> {result.inserted} cadastrado(s){kind === 'products' ? `, ${result.updated} atualizado(s)` : ''}{result.skipped.length ? `, ${result.skipped.length} ignorado(s)` : ''}.</span>
            </Alert>
            {result.skipped.length > 0 && (
              <div className="max-h-48 overflow-y-auto rounded-lg bg-slate-50 p-3 text-xs">
                {result.skipped.slice(0, 200).map((s) => <p key={s.row}>Linha {s.row + 1}: {s.reason}</p>)}
              </div>
            )}
            <Button onClick={() => onClose(true)}>Concluir</Button>
          </div>
        ) : !rows ? (
          <>
            <p className="text-sm text-slate-600">Envie a planilha que você já usa: Excel (.xlsx) ou CSV. A primeira linha deve ter os títulos das colunas; você escolhe qual coluna é cada campo.</p>
            <input ref={fileRef} type="file" accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
            <button type="button" onClick={() => fileRef.current?.click()} className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-slate-300 p-8 text-slate-500 hover:border-brand-400 hover:text-brand-600">
              <FileSpreadsheet size={32} /> <span className="text-sm font-medium">Escolher planilha (.xlsx ou .csv)</span>
            </button>
            <button type="button" onClick={template} className="inline-flex items-center gap-1 self-start text-sm text-brand-600 hover:underline"><Download size={14} /> Baixar planilha modelo</button>
          </>
        ) : (
          <>
            <p className="text-sm text-slate-600"><b>{fileName}</b>: {data.length} linha(s). Confira qual coluna é cada campo:</p>
            <div className="grid gap-2 sm:grid-cols-2" data-testid="import-mapping">
              {cols.map((c) => (
                <label key={c.key} className="flex flex-col gap-1 text-xs font-medium text-slate-600">
                  {c.label}{c.required ? ' *' : ''}
                  <Select value={map[c.key] ?? -1} onChange={(e) => setMap({ ...map, [c.key]: Number(e.target.value) })} aria-label={c.label}>
                    <option value={-1}>— não importar —</option>
                    {header.map((h, i) => <option key={i} value={i}>{h || `Coluna ${i + 1}`}</option>)}
                  </Select>
                </label>
              ))}
            </div>
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-left text-slate-500"><tr>{cols.filter((c) => (map[c.key] ?? -1) >= 0).map((c) => <th key={c.key} className="whitespace-nowrap px-2 py-1.5">{c.label}</th>)}</tr></thead>
                <tbody>{mapped.slice(0, 5).map((r, i) => <tr key={i} className="border-t border-slate-100">{cols.filter((c) => (map[c.key] ?? -1) >= 0).map((c) => <td key={c.key} className="whitespace-nowrap px-2 py-1.5">{r[c.key]}</td>)}</tr>)}</tbody>
              </table>
            </div>
            {kind === 'products' && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={update} onChange={(e) => setUpdate(e.target.checked)} className="mt-0.5 h-5 w-5" />
                <span>Atualizar produtos que já existem (mesmo código de barras ou SKU): preço, custo e saldo da planilha.</span>
              </label>
            )}
            {kind === 'clients' && <p className="text-xs text-slate-500">Clientes com CPF/CNPJ já cadastrado são ignorados para não duplicar.</p>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
              <Button variant="ghost" onClick={() => { setRows(null); setMap({}) }}>Outra planilha</Button>
              <Button onClick={run} loading={busy}><Upload size={16} /> Importar {data.length} linha(s)</Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
