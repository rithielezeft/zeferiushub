// Exportação dos dados da empresa: backup completo (zip com um CSV por tabela) e planilha para o contador.
import JSZip from 'jszip'
import { supabase } from './supabase'
import { parseCsv, toCsv } from './sheet'

/** Tabelas da empresa e colunas exportadas (nada de tokens, segredos ou fotos/assinaturas em base64). */
const TABLES: { table: string; file: string; cols: string }[] = [
  { table: 'clients', file: 'clientes', cols: 'id,number,name,person_type,document,email,phone,phone2,zip_code,street,street_number,complement,district,city,state,client_group,origin,notes,created_at' },
  { table: 'client_assets', file: 'bens_dos_clientes', cols: '*' },
  { table: 'service_orders', file: 'ordens_de_servico', cols: 'id,number,client_id,title,description,status,order_type,service_type,assigned_to,scheduled_at,finished_at,amount,costs,closing_notes,checkin_at,checkout_at,created_at' },
  { table: 'quotes', file: 'orcamentos', cols: 'id,number,client_id,title,status,total,discount,valid_until,notes,approved_at,created_at' },
  { table: 'quote_items', file: 'orcamentos_itens', cols: '*' },
  { table: 'contracts', file: 'contratos', cols: 'id,number,client_id,title,status,value,billing_cycle,due_day,start_date,end_date,signed_at,terms,created_at' },
  { table: 'financial_entries', file: 'financeiro', cols: 'id,type,description,category,amount,due_date,paid_at,client_id,order_id,sale_id,purchase_id,created_at' },
  { table: 'payment_charges', file: 'cobrancas', cols: 'id,number,client_id,order_id,provider,method,amount,description,status,due_date,paid_at,paid_amount,created_at' },
  { table: 'products', file: 'produtos', cols: 'id,number,name,sku,barcode,category,brand,unit,cost,price,stock_qty,min_stock,active,attributes,description,created_at' },
  { table: 'stock_movements', file: 'estoque_movimentos', cols: 'id,product_id,kind,qty,unit_cost,balance,reason,order_id,sale_id,created_at' },
  { table: 'sales', file: 'vendas', cols: 'id,number,client_id,seller_id,subtotal,discount,total,payments,change_amount,status,cancel_reason,created_at' },
  { table: 'sale_items', file: 'vendas_itens', cols: 'id,sale_id,product_id,description,qty,unit_price,unit_cost,discount,total,returned_qty' },
  { table: 'suppliers', file: 'fornecedores', cols: '*' },
  { table: 'purchase_orders', file: 'compras', cols: '*' },
  { table: 'purchase_items', file: 'compras_itens', cols: '*' },
  { table: 'service_plans', file: 'planos_para_clientes', cols: '*' },
  { table: 'client_subscriptions', file: 'assinaturas_dos_clientes', cols: '*' },
  { table: 'appointments', file: 'agenda', cols: '*' },
  { table: 'tickets', file: 'chamados', cols: '*' },
]

const cell = (v: unknown) => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))

async function fetchAll(table: string, cols: string, tenant: string): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = []
  for (let from = 0; from < 200_000; from += 1000) {
    const { data, error } = await supabase.from(table).select(cols).eq('tenant_id', tenant).range(from, from + 999)
    if (error) throw new Error(`${table}: ${error.message}`)
    const rows = (data ?? []) as unknown as Record<string, unknown>[]
    out.push(...rows)
    if (rows.length < 1000) break
  }
  return out
}

function rowsToCsv(rows: Record<string, unknown>[], cols?: string[]) {
  const head = cols ?? [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => k !== 'tenant_id')
  return '﻿' + toCsv([head, ...rows.map((r) => head.map((k) => cell(r[k])))])
}

/** Zip com um CSV por tabela. Tabelas que a pessoa não pode ver ficam vazias (o banco aplica as permissões). */
export async function exportAllData(tenant: string, companyName: string, onProgress?: (msg: string) => void): Promise<Blob> {
  const zip = new JSZip()
  const summary: string[] = []
  for (const t of TABLES) {
    onProgress?.(`Exportando ${t.file.replace(/_/g, ' ')}…`)
    try {
      const rows = await fetchAll(t.table, t.cols, tenant)
      zip.file(`${t.file}.csv`, rowsToCsv(rows, t.cols === '*' ? undefined : t.cols.split(',')))
      summary.push(`${t.file}.csv: ${rows.length} linha(s)`)
    } catch (e) {
      summary.push(`${t.file}.csv: não exportado (${(e as Error).message})`)
    }
  }
  zip.file('LEIA-ME.txt', [
    `Backup de dados — ${companyName}`, `Gerado em ${new Date().toLocaleString('pt-BR')}`, '',
    'Arquivos CSV separados por ponto e vírgula, em UTF-8. Abrem no Excel, Google Planilhas e LibreOffice.',
    'Campos com listas (itens, pagamentos, custos) estão em formato JSON.', '', ...summary,
  ].join('\r\n'))
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' })
}

/** Lançamentos do período no formato que o contador costuma pedir. */
export async function accountantCsv(tenant: string, from: string, to: string): Promise<{ csv: string; count: number }> {
  const { data, error } = await supabase.from('financial_entries')
    .select('type, description, category, amount, due_date, paid_at, client:clients(name, document)')
    .eq('tenant_id', tenant).gte('due_date', from).lte('due_date', to).order('due_date').limit(20000)
  if (error) throw new Error(error.message)
  const rows = (data ?? []) as unknown as { type: string; description: string; category: string | null; amount: number; due_date: string; paid_at: string | null; client: { name: string; document: string | null } | null }[]
  const br = (n: number) => Number(n).toFixed(2).replace('.', ',')
  const d = (s: string | null) => (s ? s.slice(0, 10).split('-').reverse().join('/') : '')
  const body = rows.map((r) => [
    d(r.due_date), r.type === 'receivable' ? 'Receita' : 'Despesa', r.description, r.category ?? '', br(r.type === 'receivable' ? r.amount : -r.amount),
    r.paid_at ? 'Pago' : 'Em aberto', d(r.paid_at), r.client?.name ?? '', r.client?.document ?? '',
  ])
  const total = rows.reduce((s, r) => s + (r.type === 'receivable' ? 1 : -1) * Number(r.amount), 0)
  const csv = '﻿' + toCsv([['Data', 'Tipo', 'Descrição', 'Categoria', 'Valor', 'Situação', 'Pago em', 'Cliente/Fornecedor', 'CPF/CNPJ'], ...body, [], ['', '', 'Resultado do período', '', br(total)]])
  return { csv, count: rows.length }
}

// ---------------------------------------------------------------- restaurar
/** Ordem de restauração: primeiro o que os outros registros apontam (clientes, produtos…), depois o resto. */
const RESTORE_ORDER = ['clients', 'client_assets', 'suppliers', 'products', 'service_plans', 'contracts', 'client_subscriptions',
  'service_orders', 'quotes', 'quote_items', 'appointments', 'tickets', 'purchase_orders', 'purchase_items', 'sales', 'sale_items',
  'payment_charges', 'financial_entries', 'stock_movements']

export interface BackupPart { table: string; file: string; label: string; rows: Record<string, unknown>[] }
export interface BackupFile { company: string | null; createdAt: string | null; parts: BackupPart[] }

const value = (v: string): unknown => {
  if ((v.startsWith('{') && v.endsWith('}')) || (v.startsWith('[') && v.endsWith(']'))) { try { return JSON.parse(v) } catch { return v } }
  return v
}

/** Lê o .zip gerado em "Backup completo". Campos vazios ficam de fora (o banco usa o padrão). */
export async function readBackup(file: File): Promise<BackupFile> {
  let zip: JSZip
  try { zip = await JSZip.loadAsync(await file.arrayBuffer()) } catch { throw new Error('Este arquivo não é um .zip válido.') }
  const parts: BackupPart[] = []
  for (const table of RESTORE_ORDER) {
    const t = TABLES.find((x) => x.table === table)
    if (!t) continue
    const entry = zip.file(`${t.file}.csv`)
    if (!entry) continue
    const rows = parseCsv((await entry.async('string')).replace(/^\uFEFF/, ''), ';')
    if (rows.length < 2) { parts.push({ table, file: t.file, label: t.file.replace(/_/g, ' '), rows: [] }); continue }
    const [head, ...body] = rows
    const objs = body.map((r) => {
      const o: Record<string, unknown> = {}
      head.forEach((k, i) => { const v = r[i] ?? ''; if (k && k !== 'tenant_id' && v !== '') o[k] = value(v) })
      return o
    }).filter((o) => typeof o.id === 'string' && o.id)
    parts.push({ table, file: t.file, label: t.file.replace(/_/g, ' '), rows: objs })
  }
  if (!parts.length) throw new Error('Não encontramos dados de backup neste arquivo. Use o .zip gerado em “Backup completo”.')
  const readme = await zip.file('LEIA-ME.txt')?.async('string')
  return {
    company: readme?.match(/Backup de dados — (.+)/)?.[1]?.trim() ?? null,
    createdAt: readme?.match(/Gerado em (.+)/)?.[1]?.trim() ?? null,
    parts,
  }
}

export interface RestoreResult { inserted: number; skipped: number; errors: number; messages: string[] }

/** Envia o backup em blocos. Só cria o que não existe: nada é apagado ou sobrescrito. */
export async function restoreBackup(tenant: string, backup: BackupFile, onProgress?: (msg: string, done: number, total: number) => void) {
  const total = backup.parts.reduce((n, p) => n + p.rows.length, 0)
  const byPart: Record<string, RestoreResult> = {}
  let done = 0
  for (const part of backup.parts) {
    const res: RestoreResult = { inserted: 0, skipped: 0, errors: 0, messages: [] }
    for (let i = 0; i < part.rows.length; i += 200) {
      onProgress?.(`Restaurando ${part.label}…`, done, total)
      const chunk = part.rows.slice(i, i + 200)
      const { data, error } = await supabase.rpc('restore_backup', { p_tenant: tenant, p_table: part.table, p_rows: chunk })
      if (error) throw new Error(`${part.label}: ${error.message}`)
      const r = data as RestoreResult
      res.inserted += r.inserted; res.skipped += r.skipped; res.errors += r.errors
      for (const m of r.messages ?? []) if (res.messages.length < 3 && !res.messages.includes(m)) res.messages.push(m)
      done += chunk.length
    }
    byPart[part.table] = res
  }
  onProgress?.('Concluído', total, total)
  return byPart
}
