import { useState } from 'react'
import { Eye, EyeOff, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { useOrderTypes, type OrderTypeRow } from '../lib/hooks'
import { Alert, Button, Card, Input, PageHeader } from '../components/ui'
import { PALETTE } from './Team'

export default function OrderTypes() {
  const { current, segment } = useAuth()
  const types = useOrderTypes()
  const [error, setError] = useState('')

  async function add(kind: 'attendance' | 'service', name: string) {
    if (!current || !name.trim()) return
    setError('')
    const sameKind = types.rows.filter((r) => r.kind === kind)
    const { error } = await supabase.from('order_types').insert({
      tenant_id: current.tenant.id, kind, name: name.trim(), color: PALETTE[sameKind.length % PALETTE.length], position: sameKind.length,
    })
    if (error) return setError(error.message.includes('duplicate') || error.message.includes('unique') ? 'Já existe um tipo com esse nome.' : 'Não foi possível salvar.')
    types.reload()
  }
  async function toggle(r: OrderTypeRow) {
    await supabase.from('order_types').update({ active: !r.active }).eq('id', r.id)
    types.reload()
  }
  async function remove(r: OrderTypeRow) {
    if (!confirm(`Excluir "${r.name}"? As ordens que já usam esse tipo continuam com o nome gravado.`)) return
    await supabase.from('order_types').delete().eq('id', r.id)
    types.reload()
  }
  async function importDefaults() {
    if (!current) return
    const existing = new Set(types.rows.filter((r) => r.kind === 'attendance').map((r) => r.name))
    const rows = segment.orderTypes.filter((n) => !existing.has(n)).map((name, i) => ({
      tenant_id: current.tenant.id, kind: 'attendance', name, color: PALETTE[i % PALETTE.length], position: i,
    }))
    if (rows.length) await supabase.from('order_types').insert(rows)
    types.reload()
  }

  return (
    <>
      <PageHeader title="Tipos de atendimento e serviço" subtitle="Usados nas ordens de serviço, na agenda e no dashboard" />
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!types.custom && types.loaded && (
        <div className="mb-4">
          <Alert kind="info">
            Você está usando os tipos padrão do ramo <b>{segment.label}</b>: {segment.orderTypes.join(', ')}.{' '}
            <button onClick={importDefaults} className="font-medium underline">Copiar para editar</button> ou crie os seus abaixo.
          </Alert>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <TypeList title="Tipos de atendimento" hint="Ex.: Instalação, Suporte, Mudança de endereço" rows={types.rows.filter((r) => r.kind === 'attendance')} onAdd={(n) => add('attendance', n)} onToggle={toggle} onRemove={remove} />
        <TypeList title="Tipos de serviço (opcional)" hint="Ex.: Fibra, Rádio, Residencial, Empresarial" rows={types.rows.filter((r) => r.kind === 'service')} onAdd={(n) => add('service', n)} onToggle={toggle} onRemove={remove} />
      </div>
    </>
  )
}

function TypeList({ title, hint, rows, onAdd, onToggle, onRemove }: {
  title: string; hint: string; rows: OrderTypeRow[]; onAdd: (name: string) => void; onToggle: (r: OrderTypeRow) => void; onRemove: (r: OrderTypeRow) => void
}) {
  const [name, setName] = useState('')
  return (
    <Card className="p-4">
      <p className="mb-3 font-medium">{title}</p>
      <form onSubmit={(e) => { e.preventDefault(); onAdd(name); setName('') }} className="mb-3 flex gap-2">
        <Input placeholder={hint} value={name} onChange={(e) => setName(e.target.value)} aria-label={`Novo: ${title}`} />
        <Button type="submit" className="shrink-0 px-3" aria-label="Adicionar"><Plus size={18} /></Button>
      </form>
      {rows.length === 0 ? <p className="py-4 text-center text-sm text-slate-400">Nenhum cadastrado.</p> : (
        <ul className="divide-y divide-slate-100">
          {rows.map((r) => (
            <li key={r.id} className={`flex items-center gap-3 py-2 ${r.active ? '' : 'opacity-50'}`}>
              <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: r.color }} />
              <span className="flex-1 text-sm">{r.name}</span>
              <button onClick={() => onToggle(r)} className="rounded p-1.5 text-slate-400 hover:bg-slate-100" title={r.active ? 'Desativar' : 'Ativar'} aria-label={r.active ? 'Desativar' : 'Ativar'}>{r.active ? <Eye size={16} /> : <EyeOff size={16} />}</button>
              <button onClick={() => onRemove(r)} className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Excluir"><Trash2 size={16} /></button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
