import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Printer, RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { Alert, Button, Modal } from './ui'
const qtyFmt = (n: number) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 })

type Row = { id: string; name: string; barcode: string | null; attributes: Record<string, unknown> | null; stock_qty: number; active: boolean }
type Group = { code: string; items: (Row & { holds: boolean })[] }

const keyOf = (c: string) => (/^\d{1,7}$/.test(c) ? c.replace(/^0+/, '') || '0' : c)

/** Códigos repetidos (o mesmo código em mais de um produto, ou o código do sistema antigo que já é de outro produto). */
export function dupGroups(rows: Row[]): Group[] {
  const by = new Map<string, Group['items']>()
  for (const r of rows) {
    if (!r.active) continue
    const file = typeof r.attributes?.['Código no arquivo'] === 'string' ? String(r.attributes['Código no arquivo']).trim() : ''
    const code = r.barcode?.trim() || file
    if (!code) continue
    const k = keyOf(code)
    by.set(k, [...(by.get(k) ?? []), { ...r, holds: !!r.barcode }])
  }
  return [...by.entries()]
    .filter(([, items]) => items.length > 1 && items.some((i) => i.holds))
    .map(([, items]) => ({ code: (items.find((i) => i.holds)?.barcode ?? items[0].barcode) as string, items: items.sort((a, b) => Number(b.holds) - Number(a.holds) || a.name.localeCompare(b.name)) }))
    .sort((a, b) => a.code.localeCompare(b.code, 'pt-BR', { numeric: true }))
}

/** Aviso urgente de códigos repetidos + tela para arrumar (gera código novo para o produto escolhido). */
export function DupCodesAlert({ onFixed, refresh }: { onFixed?: () => void; refresh?: string }) {
  const { current, access } = useAuth()
  const canEdit = access('stock') === 'edit'
  const [rows, setRows] = useState<Row[] | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [fixed, setFixed] = useState<{ name: string; code: string }[]>([])
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    if (!current) return
    const { data } = await supabase.from('products').select('id,name,barcode,attributes,stock_qty,active').eq('tenant_id', current.tenant.id).limit(10000)
    setRows((data as Row[]) ?? [])
  }, [current])
  useEffect(() => { void load() }, [load, refresh])

  const groups = useMemo(() => dupGroups(rows ?? []), [rows])
  if (!groups.length && !fixed.length) return null
  const nProducts = groups.reduce((t, g) => t + g.items.length, 0)

  async function fix(r: Row) {
    if (!current) return
    setBusy(r.id); setError('')
    const { data, error: e } = await supabase.rpc('fix_dup_code', { p_tenant: current.tenant.id, p_id: r.id })
    setBusy(null)
    if (e) return setError(e.message)
    setFixed((f) => [...f, { name: r.name, code: String(data) }])
    await load(); onFixed?.()
  }

  return (
    <>
      {groups.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl bg-red-50 px-4 py-3 text-red-900 ring-2 ring-red-300" role="alert" data-testid="dup-alert">
          <AlertTriangle className="shrink-0 text-red-600" size={22} />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-bold">Urgente: {groups.length} código{groups.length > 1 ? 's' : ''} repetido{groups.length > 1 ? 's' : ''} em {nProducts} produtos</p>
            <p>O mesmo código está em produtos diferentes: no caixa, o leitor não sabe qual vender. Dê um código novo para um deles e troque a etiqueta.</p>
          </div>
          <Button type="button" onClick={() => setOpen(true)} className="!bg-red-600 hover:!bg-red-700" data-testid="dup-open">Ver e arrumar</Button>
        </div>
      )}
      {!groups.length && fixed.length > 0 && (
        <div className="mb-4"><Alert kind="success">Nenhum código repetido. {fixed.length} produto(s) ganharam código novo: <Link to="/estoque/etiquetas" className="font-semibold underline">imprima as etiquetas novas</Link> (estão em "Sem etiqueta").</Alert></div>
      )}
      <Modal open={open} title={`Códigos repetidos (${groups.length})`} onClose={() => setOpen(false)} wide>
        <div className="flex flex-col gap-3" data-testid="dup-modal">
          <p className="text-sm text-slate-600">Cada código abaixo está em mais de um produto. Escolha o produto que vai <b>trocar de código</b> e toque em <b>Código novo</b>: ele ganha um código que não se repete e entra na lista "Sem etiqueta" para imprimir.</p>
          {error && <Alert>{error}</Alert>}
          {fixed.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-900 ring-1 ring-emerald-200">
              <span className="flex-1"><b>{fixed.length}</b> produto(s) com código novo. Troque as etiquetas deles.</span>
              <Link to="/estoque/etiquetas" className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white"><Printer size={14} /> Imprimir etiquetas</Link>
            </div>
          )}
          <div className="max-h-[60vh] divide-y divide-slate-200 overflow-y-auto rounded-xl ring-1 ring-slate-200">
            {groups.map((g) => (
              <div key={g.code} className="p-3" data-testid="dup-group">
                <p className="mb-1.5 text-sm font-semibold text-red-700">Código <span className="font-mono">{g.code}</span> em {g.items.length} produtos</p>
                <ul className="flex flex-col gap-1.5">
                  {g.items.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="min-w-0 flex-1 truncate">{r.name}</span>
                      <span className="text-xs text-slate-500">estoque {qtyFmt(Number(r.stock_qty))}</span>
                      {!r.holds && <span className="rounded bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-800">sem código</span>}
                      {canEdit && (
                        <Button type="button" variant="secondary" onClick={() => fix(r)} loading={busy === r.id} disabled={!!busy} data-testid="dup-fix">
                          <RefreshCw size={14} /> Código novo
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {!groups.length && <p className="p-4 text-center text-sm text-emerald-700">Pronto, nenhum código repetido.</p>}
          </div>
        </div>
      </Modal>
    </>
  )
}
