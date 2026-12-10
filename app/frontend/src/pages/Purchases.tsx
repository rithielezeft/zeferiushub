import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, PackageCheck, Plus, Sparkles, Trash2, Truck } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { brl, fmtDate, num } from '../lib/format'
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Spinner, Textarea } from '../components/ui'
import { productCode, useProducts, type Product } from './Stock'

interface Supplier { id: string; name: string; document: string | null; phone: string | null; email: string | null; contact_name: string | null; notes: string | null }
interface Item { product_id: string | null; description: string; qty: string; unit_cost: string }
interface PO { id: string; number: number; supplier_id: string | null; status: 'draft' | 'ordered' | 'received' | 'cancelled'; expected_date: string | null; total: number; notes: string | null; received_at: string | null; created_at: string; items?: { product_id: string | null; description: string; qty: number; unit_cost: number }[] }
const ST = { draft: { label: 'Rascunho', tone: 'slate' }, ordered: { label: 'Pedido feito', tone: 'blue' }, received: { label: 'Recebido', tone: 'green' }, cancelled: { label: 'Cancelado', tone: 'red' } } as const

export default function Purchases() {
  const { current, access } = useAuth()
  const canEdit = access('stock') === 'edit'
  const { list: products, reload: reloadProducts } = useProducts('all')
  const [tab, setTab] = useState<'orders' | 'suppliers'>('orders')
  const [pos, setPos] = useState<PO[] | null>(null)
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [editing, setEditing] = useState<PO | 'new' | null>(null)
  const [preset, setPreset] = useState<Item[] | null>(null)
  const [supEdit, setSupEdit] = useState<Supplier | 'new' | null>(null)
  const [receiving, setReceiving] = useState<PO | null>(null)

  const load = useCallback(async () => {
    if (!current) return
    const [a, b] = await Promise.all([
      supabase.from('purchase_orders').select('*, items:purchase_items(product_id, description, qty, unit_cost)').eq('tenant_id', current.tenant.id).order('created_at', { ascending: false }).limit(200),
      supabase.from('suppliers').select('*').eq('tenant_id', current.tenant.id).order('name'),
    ])
    setPos((a.data as PO[]) ?? []); setSuppliers((b.data as Supplier[]) ?? [])
  }, [current])
  useEffect(() => { load() }, [load])

  const supName = useMemo(() => new Map(suppliers.map((s) => [s.id, s.name])), [suppliers])
  const low = useMemo(() => (products ?? []).filter((p) => p.active && Number(p.min_stock) > 0 && Number(p.stock_qty) <= Number(p.min_stock)), [products])

  function suggest() {
    setPreset(low.map((p) => ({ product_id: p.id, description: p.name, qty: String(Math.max(1, Math.ceil(Number(p.min_stock) * 2 - Number(p.stock_qty)))), unit_cost: String(Number(p.cost) || '') })))
    setEditing('new')
  }

  return (
    <>
      <Link to="/estoque/produtos" className="mb-2 inline-flex items-center gap-1 text-sm text-slate-600"><ArrowLeft size={14} /> Estoque</Link>
      <PageHeader title="Compras e fornecedores" subtitle="Pedidos de compra que dão entrada no estoque e lançam a conta a pagar"
        action={canEdit && (tab === 'orders' ? <Button onClick={() => { setPreset(null); setEditing('new') }} data-testid="po-new"><Plus size={16} /> Novo pedido</Button> : <Button onClick={() => setSupEdit('new')}><Plus size={16} /> Novo fornecedor</Button>)} />
      <div className="mb-3 flex gap-2">
        <Button variant={tab === 'orders' ? 'primary' : 'secondary'} onClick={() => setTab('orders')}>Pedidos</Button>
        <Button variant={tab === 'suppliers' ? 'primary' : 'secondary'} onClick={() => setTab('suppliers')}>Fornecedores ({suppliers.length})</Button>
      </div>

      {tab === 'orders' && (
        <>
          {low.length > 0 && canEdit && (
            <Card className="p-4 mb-3 border-amber-200 bg-amber-50">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm"><b>{low.length} produto(s)</b> no estoque mínimo ou abaixo: {low.slice(0, 4).map((p) => p.name).join(', ')}{low.length > 4 ? '…' : ''}</span>
                <Button variant="secondary" onClick={suggest} data-testid="po-suggest"><Sparkles size={16} /> Montar pedido sugerido</Button>
              </div>
            </Card>
          )}
          {!pos ? <Spinner /> : pos.length === 0 ? <Empty title="Nenhum pedido de compra" text="Crie um pedido; ao receber a mercadoria, o estoque e o custo dos produtos são atualizados." /> : (
            <Card className="p-0">
              <ul className="divide-y divide-slate-100">
                {pos.map((p) => (
                  <li key={p.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center">
                    <button className="min-w-0 flex-1 text-left" onClick={() => p.status !== 'received' && p.status !== 'cancelled' && canEdit ? setEditing(p) : undefined}>
                      <span className="block font-medium">Compra nº {p.number} · {p.supplier_id ? supName.get(p.supplier_id) : 'Sem fornecedor'}</span>
                      <span className="block text-xs text-slate-500">{(p.items ?? []).length} item(ns) · {p.received_at ? `recebido em ${fmtDate(p.received_at)}` : p.expected_date ? `previsto para ${fmtDate(p.expected_date)}` : `criado em ${fmtDate(p.created_at)}`}</span>
                    </button>
                    <span className="font-semibold">{brl(Number(p.total))}</span>
                    <Badge tone={ST[p.status].tone}>{ST[p.status].label}</Badge>
                    {canEdit && (p.status === 'draft' || p.status === 'ordered') && <Button variant="secondary" onClick={() => setReceiving(p)} data-testid="po-receive"><PackageCheck size={16} /> Receber</Button>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}

      {tab === 'suppliers' && (suppliers.length === 0 ? <Empty title="Nenhum fornecedor" /> : (
        <Card className="p-0">
          <ul className="divide-y divide-slate-100">
            {suppliers.map((s) => (
              <li key={s.id}><button className="flex w-full items-center gap-3 p-4 text-left hover:bg-slate-50" onClick={() => canEdit && setSupEdit(s)}>
                <Truck size={18} className="text-slate-400" />
                <span className="min-w-0 flex-1"><span className="block font-medium">{s.name}</span><span className="block text-xs text-slate-500">{[s.contact_name, s.phone, s.email, s.document].filter(Boolean).join(' · ')}</span></span>
              </button></li>
            ))}
          </ul>
        </Card>
      ))}

      {editing && <POEditor po={editing === 'new' ? null : editing} preset={preset} products={products ?? []} suppliers={suppliers} onClose={(c) => { setEditing(null); setPreset(null); if (c) load() }} />}
      {supEdit && <SupplierModal sup={supEdit === 'new' ? null : supEdit} onClose={(c) => { setSupEdit(null); if (c) load() }} />}
      {receiving && <ReceiveModal po={receiving} onClose={(c) => { setReceiving(null); if (c) { load(); reloadProducts() } }} />}
    </>
  )
}

function POEditor({ po, preset, products, suppliers, onClose }: { po: PO | null; preset: Item[] | null; products: Product[]; suppliers: Supplier[]; onClose: (changed?: boolean) => void }) {
  const { current } = useAuth()
  const [f, setF] = useState({ supplier_id: po?.supplier_id ?? '', status: po?.status ?? 'ordered', expected_date: po?.expected_date ?? '', notes: po?.notes ?? '' })
  const [items, setItems] = useState<Item[]>(preset ?? (po?.items ?? []).map((i) => ({ product_id: i.product_id, description: i.description, qty: String(i.qty), unit_cost: String(i.unit_cost) })))
  const [pick, setPick] = useState('')
  const [err, setErr] = useState('')
  const total = items.reduce((s, i) => s + num(i.qty) * num(i.unit_cost), 0)

  function addProduct(id: string) {
    const p = products.find((x) => x.id === id)
    if (!p) return
    setItems((l) => [...l, { product_id: p.id, description: p.name, qty: '1', unit_cost: String(Number(p.cost) || '') }])
    setPick('')
  }
  async function save() {
    if (!current) return
    const { error } = await supabase.rpc('save_purchase', {
      p_tenant: current.tenant.id, p_po: { id: po?.id ?? null, supplier_id: f.supplier_id || null, status: f.status, expected_date: f.expected_date || null, notes: f.notes },
      p_items: items.map((i) => ({ product_id: i.product_id, description: i.description, qty: num(i.qty), unit_cost: num(i.unit_cost) })),
    })
    if (error) return setErr(error.message)
    onClose(true)
  }
  async function cancelPo() {
    if (!po || !confirm('Cancelar este pedido?')) return
    await supabase.from('purchase_orders').update({ status: 'cancelled' }).eq('id', po.id)
    onClose(true)
  }
  return (
    <Modal open title={po ? `Compra nº ${po.number}` : 'Novo pedido de compra'} onClose={() => onClose()}>
      <div className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Fornecedor"><Select value={f.supplier_id} onChange={(e) => setF({ ...f, supplier_id: e.target.value })}><option value="">—</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
          <Field label="Situação"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as PO['status'] })}><option value="draft">Rascunho</option><option value="ordered">Pedido feito</option></Select></Field>
          <Field label="Previsão de entrega"><Input type="date" value={f.expected_date} onChange={(e) => setF({ ...f, expected_date: e.target.value })} /></Field>
        </div>
        <Field label="Adicionar produto">
          <Select value={pick} onChange={(e) => addProduct(e.target.value)} data-testid="po-pick">
            <option value="">Escolha um produto…</option>
            {products.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name} ({p.barcode ?? productCode(p.number)}) · estoque {Number(p.stock_qty)}</option>)}
          </Select>
        </Field>
        {items.length > 0 && (
          <div className="flex flex-col gap-2">
            {items.map((i, idx) => (
              <div key={idx} className="grid grid-cols-[1fr_70px_90px_auto] items-center gap-2 text-sm">
                <span className="truncate">{i.description}</span>
                <Input inputMode="decimal" value={i.qty} onChange={(e) => setItems((l) => l.map((x, j) => (j === idx ? { ...x, qty: e.target.value } : x)))} aria-label="Quantidade" />
                <Input money inputMode="decimal" value={i.unit_cost} onChange={(e) => setItems((l) => l.map((x, j) => (j === idx ? { ...x, unit_cost: e.target.value } : x)))} aria-label="Custo unitário" placeholder="Custo" />
                <button className="text-slate-400 hover:text-red-600" onClick={() => setItems((l) => l.filter((_, j) => j !== idx))} aria-label="Remover"><Trash2 size={16} /></button>
              </div>
            ))}
            <div className="flex justify-end text-sm font-semibold">Total {brl(total)}</div>
          </div>
        )}
        <Field label="Observações"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        {err && <Alert>{err}</Alert>}
        <div className="flex justify-between gap-2">
          {po ? <Button variant="ghost" className="text-red-600" onClick={cancelPo}>Cancelar pedido</Button> : <span />}
          <Button disabled={!items.length} onClick={save} data-testid="po-save">Salvar pedido</Button>
        </div>
      </div>
    </Modal>
  )
}

function ReceiveModal({ po, onClose }: { po: PO; onClose: (changed?: boolean) => void }) {
  const [due, setDue] = useState(new Date().toISOString().slice(0, 10))
  const [paid, setPaid] = useState(false)
  const [err, setErr] = useState('')
  async function receive() {
    const { error } = await supabase.rpc('receive_purchase', { p_purchase: po.id, p_due: due || null, p_paid: paid })
    if (error) return setErr(error.message)
    onClose(true)
  }
  return (
    <Modal open title={`Receber compra nº ${po.number}`} onClose={() => onClose()}>
      <div className="flex flex-col gap-3 text-sm">
        <p>Ao confirmar: entram no estoque {(po.items ?? []).filter((i) => i.product_id).length} produto(s), o custo de cada um passa a ser o desta compra e uma conta a pagar de <b>{brl(Number(po.total))}</b> é lançada no financeiro.</p>
        <Field label="Vencimento da conta"><Input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
        <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={paid} onChange={(e) => setPaid(e.target.checked)} /> Já foi paga</label>
        {err && <Alert>{err}</Alert>}
        <Button onClick={receive} data-testid="po-confirm"><PackageCheck size={16} /> Confirmar recebimento</Button>
      </div>
    </Modal>
  )
}

function SupplierModal({ sup, onClose }: { sup: Supplier | null; onClose: (changed?: boolean) => void }) {
  const { current } = useAuth()
  const [f, setF] = useState({ name: sup?.name ?? '', document: sup?.document ?? '', phone: sup?.phone ?? '', email: sup?.email ?? '', contact_name: sup?.contact_name ?? '', notes: sup?.notes ?? '' })
  const [err, setErr] = useState('')
  async function save() {
    if (!current) return
    const values = { ...f, name: f.name.trim() }
    const { error } = sup ? await supabase.from('suppliers').update(values).eq('id', sup.id) : await supabase.from('suppliers').insert({ id: crypto.randomUUID(), tenant_id: current.tenant.id, ...values })
    if (error) return setErr(error.message)
    onClose(true)
  }
  async function remove() {
    if (!sup || !confirm(`Excluir ${sup.name}?`)) return
    await supabase.from('suppliers').delete().eq('id', sup.id)
    onClose(true)
  }
  return (
    <Modal open title={sup ? sup.name : 'Novo fornecedor'} onClose={() => onClose()}>
      <div className="flex flex-col gap-3">
        <Field label="Nome *"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="CNPJ/CPF"><Input value={f.document} onChange={(e) => setF({ ...f, document: e.target.value })} /></Field>
          <Field label="Contato"><Input value={f.contact_name} onChange={(e) => setF({ ...f, contact_name: e.target.value })} /></Field>
          <Field label="Telefone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label="E-mail"><Input value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        </div>
        <Field label="Observações"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        {err && <Alert>{err}</Alert>}
        <div className="flex justify-between">{sup ? <Button variant="ghost" className="text-red-600" onClick={remove}>Excluir</Button> : <span />}<Button disabled={!f.name.trim()} onClick={save}>Salvar</Button></div>
      </div>
    </Modal>
  )
}
