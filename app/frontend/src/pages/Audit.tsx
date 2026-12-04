import { useCallback, useEffect, useMemo, useState } from 'react'
import { History } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { fmtDateTime } from '../lib/format'
import { usePeople } from '../lib/hooks'
import { Badge, Button, Card, Empty, PageHeader, Select, Spinner } from '../components/ui'

interface Row { id: number; table_name: string; row_id: string | null; action: 'insert' | 'update' | 'delete'; user_id: string | null; changed: string[]; summary: string | null; created_at: string }

const TABLE: Record<string, string> = {
  clients: 'Cliente', service_orders: 'Ordem de serviço', financial_entries: 'Financeiro', products: 'Produto', contracts: 'Contrato',
  quotes: 'Orçamento', sales: 'Venda', purchase_orders: 'Compra', memberships: 'Equipe', tenant_integrations: 'Integração',
  payment_charges: 'Cobrança', client_subscriptions: 'Plano de cliente', api_keys: 'Chave de API', api_connections: 'Conexão externa', webhook_endpoints: 'Webhook',
}
const ACTION = { insert: { label: 'Criou', tone: 'green' }, update: { label: 'Alterou', tone: 'blue' }, delete: { label: 'Excluiu', tone: 'red' } } as const
const FIELD: Record<string, string> = {
  status: 'situação', amount: 'valor', price: 'preço', cost: 'custo', name: 'nome', title: 'título', paid_at: 'pagamento', due_date: 'vencimento',
  assigned_to: 'responsável', scheduled_at: 'agendamento', costs: 'custos', role: 'papel', permissions: 'permissões', api_key: 'chave', settings: 'configurações',
  enabled: 'ativo', phone: 'telefone', email: 'e-mail', document: 'documento', description: 'descrição', total: 'total', revoked_at: 'revogação',
}

export default function Audit() {
  const { current } = useAuth()
  const { people } = usePeople()
  const who = useMemo(() => new Map(people.map((p) => [p.id, p.name])), [people])
  const [rows, setRows] = useState<Row[] | null>(null)
  const [table, setTable] = useState('')
  const [user, setUser] = useState('')
  const [limit, setLimit] = useState(100)

  const load = useCallback(async () => {
    if (!current) return
    let q = supabase.from('audit_log').select('*').eq('tenant_id', current.tenant.id).order('created_at', { ascending: false }).limit(limit)
    if (table) q = q.eq('table_name', table)
    if (user) q = q.eq('user_id', user)
    const { data } = await q
    setRows((data as Row[]) ?? [])
  }, [current, table, user, limit])
  useEffect(() => { load() }, [load])

  return (
    <>
      <PageHeader title="Auditoria" subtitle="Quem criou, alterou ou excluiu cada registro" />
      <div className="mb-3 grid gap-2 sm:grid-cols-2">
        <Select value={table} onChange={(e) => setTable(e.target.value)} aria-label="Tipo"><option value="">Tudo</option>{Object.entries(TABLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Select value={user} onChange={(e) => setUser(e.target.value)} aria-label="Pessoa"><option value="">Todas as pessoas</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
      </div>
      {!rows ? <Spinner /> : rows.length === 0 ? <Empty title="Nada registrado ainda" text="As alterações a partir de agora aparecem aqui." /> : (
        <Card className="p-0">
          <ul className="divide-y divide-slate-100">
            {rows.map((r) => (
              <li key={r.id} className="flex items-start gap-3 p-3 text-sm" data-testid="audit-row">
                <History size={16} className="mt-0.5 shrink-0 text-slate-400" />
                <div className="min-w-0 flex-1">
                  <div><b>{r.user_id ? who.get(r.user_id) ?? 'Pessoa removida' : 'Sistema / automação'}</b> <Badge tone={ACTION[r.action].tone}>{ACTION[r.action].label}</Badge> {TABLE[r.table_name] ?? r.table_name}{r.summary ? `: ${r.summary}` : ''}</div>
                  {r.action === 'update' && r.changed.length > 0 && <div className="text-xs text-slate-500">Campos: {r.changed.map((c) => FIELD[c] ?? c.replace(/_/g, ' ')).join(', ')}</div>}
                </div>
                <span className="shrink-0 text-xs text-slate-400">{fmtDateTime(r.created_at)}</span>
              </li>
            ))}
          </ul>
          {rows.length >= limit && <div className="p-3 text-center"><Button variant="secondary" onClick={() => setLimit((l) => l + 200)}>Carregar mais</Button></div>}
        </Card>
      )}
    </>
  )
}
