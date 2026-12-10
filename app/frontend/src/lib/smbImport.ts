// Exportação de outro sistema (ZIP com vários CSV separados por ";"): lê cada arquivo e monta o que vai para o Zeferius.
// Produtos vão pelo importador de produtos; o resto pela função import_smb (fornecedores, clientes, caixas, vendas, contas).
import JSZip from 'jszip'
import { parseCsv } from './sheet'

export type SmbFile = 'produtos' | 'fornecedores' | 'clientes' | 'caixas' | 'vendas' | 'item_venda' | 'pagamento_venda' | 'contas' | 'pagamento_conta' | 'forma_pagamento' | 'ordens_servico'
export type Obj = Record<string, string>
export interface SmbData { files: Partial<Record<SmbFile, Obj[]>>; produtosRaw?: string[][]; ignored: string[] }

/** nome do arquivo → qual parte é (aceita "produtos.csv", "Produtos (1).csv", "export/vendas.csv"…) */
function kindOf(name: string): SmbFile | null {
  const n = name.toLowerCase().split('/').pop()!.replace(/\.csv$/, '').replace(/\s*\(\d+\)$/, '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[\s-]+/g, '_')
  const map: Record<string, SmbFile> = {
    produtos: 'produtos', produto: 'produtos', fornecedores: 'fornecedores', fornecedor: 'fornecedores', clientes: 'clientes', cliente: 'clientes',
    caixas: 'caixas', caixa: 'caixas', vendas: 'vendas', venda: 'vendas', item_venda: 'item_venda', itens_venda: 'item_venda', pagamento_venda: 'pagamento_venda',
    contas: 'contas', conta: 'contas', pagamento_conta: 'pagamento_conta', pagamentos_conta: 'pagamento_conta', forma_pagamento: 'forma_pagamento',
    ordens_servico: 'ordens_servico', ordem_servico: 'ordens_servico', os: 'ordens_servico',
  }
  return map[n] ?? null
}

function decode(buf: Uint8Array) {
  const utf8 = new TextDecoder('utf-8').decode(buf)
  return utf8.includes('�') ? new TextDecoder('windows-1252').decode(buf) : utf8.replace(/^﻿/, '')
}
function toObjs(rows: string[][]): Obj[] {
  const [h, ...body] = rows
  if (!h) return []
  return body.filter((r) => r.some((x) => x.trim())).map((r) => Object.fromEntries(h.map((k, i) => [k.trim(), (r[i] ?? '').trim()])))
}

export async function readSmb(files: File[]): Promise<SmbData> {
  const out: SmbData = { files: {}, ignored: [] }
  const add = (name: string, text: string) => {
    const k = kindOf(name)
    if (!k) { out.ignored.push(name.split('/').pop()!); return }
    const rows = parseCsv(text, ';')
    if (k === 'produtos') out.produtosRaw = rows
    out.files[k] = toObjs(rows)
  }
  for (const f of files) {
    const buf = new Uint8Array(await f.arrayBuffer())
    if (f.name.toLowerCase().endsWith('.zip') || (buf[0] === 0x50 && buf[1] === 0x4b && !f.name.toLowerCase().endsWith('.xlsx'))) {
      const zip = await JSZip.loadAsync(buf)
      for (const e of Object.values(zip.files)) if (!e.dir && e.name.toLowerCase().endsWith('.csv')) add(e.name, decode(await e.async('uint8array')))
    } else if (f.name.toLowerCase().endsWith('.csv')) add(f.name, decode(buf))
    else out.ignored.push(f.name)
  }
  return out
}

const num = (v?: string) => { const n = Number((v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0 }
const yes = (v?: string) => v === '1' || v === 't' || v === 'true'
const isoDate = (v?: string) => { const m = (v ?? '').match(/^(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : (v ?? '').match(/^\d{4}-\d{2}-\d{2}/) ? v!.slice(0, 10) : '' }

export function methodOf(name: string): string {
  const n = name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  if (n.includes('dinheiro')) return 'dinheiro'
  if (n.includes('pix')) return 'pix'
  if (n.includes('debito')) return 'debito'
  if (n.includes('credito') || n.includes('cartao')) return 'credito'
  if (n.includes('vale')) return 'vale'
  if (n.includes('prazo') || n.includes('fiado') || n.includes('carne') || n.includes('crediario')) return 'fiado'
  return 'outro'
}

export function suppliersOf(d: SmbData) {
  return (d.files.fornecedores ?? []).filter((r) => (r.nome || r.razao_social) && r.ativo !== '-1').map((r) => ({
    old_id: r.id, name: r.nome || r.razao_social, document: r.cpf_cnpj, phone: r.celular || r.telefone, email: r.email, contact: r.contato,
    notes: [r.razao_social && r.razao_social !== r.nome ? `Razão social: ${r.razao_social}` : '', [r.endereco, r.numero, r.bairro, r.cidade, r.uf].filter(Boolean).join(', '), r.observacoes, r.dados_bancarios ? `Dados bancários: ${r.dados_bancarios}` : ''].filter(Boolean).join('\n'),
  }))
}

export function clientsOf(d: SmbData) {
  return (d.files.clientes ?? []).filter((r) => (r.nome || r.razao_social) && r.ativo !== '-1').map((r) => ({
    old_id: r.id, name: r.nome || r.razao_social, trade_name: r.razao_social && r.razao_social !== r.nome ? r.razao_social : '', document: r.cpf_cnpj || r.cpf || r.cnpj,
    phone: r.celular || r.telefone || r.whatsapp, phone2: r.celular && r.telefone ? r.telefone : '', email: r.email,
    zip: r.cep, street: r.endereco || r.logradouro, number: r.numero, district: r.bairro, city: r.cidade, state: r.uf, complement: r.complemento,
    notes: r.observacoes, birth: isoDate(r.data_nascimento || r.nascimento),
  }))
}

export function sessionsOf(d: SmbData) {
  return (d.files.caixas ?? []).filter((r) => r.data_abertura && r.ativo !== '-1').map((r) => ({
    old_id: r.id, opened_at: r.data_abertura, closed_at: r.data_fechamento, opening: num(r.valor_abertura), closing: r.valor_fechamento ? num(r.valor_fechamento) : null,
    notes: `Caixa do sistema anterior${r.usuarios_nome ? ` · ${r.usuarios_nome}` : ''}`,
  }))
}

/** vendas com itens e pagamentos (orçamentos, tipo 2, ficam de fora) */
export function salesOf(d: SmbData) {
  const items = new Map<string, Obj[]>(), pays = new Map<string, Obj[]>()
  for (const i of d.files.item_venda ?? []) items.set(i.vendas_id, [...(items.get(i.vendas_id) ?? []), i])
  for (const p of d.files.pagamento_venda ?? []) if (p.ativo !== '-1') pays.set(p.vendas_id, [...(pays.get(p.vendas_id) ?? []), p])
  const all = d.files.vendas ?? []
  const quotes = all.filter((v) => v.tipo === '2').length
  const rows = all.filter((v) => v.tipo !== '2').map((v) => ({
    old_id: v.id, code: v.codigo, created_at: v.datahora || v.data_prepedido, cancelled_at: v.data_cancelamento || (v.ativo === '-1' ? v.updated_at || v.datahora : ''),
    total: num(v.valor_total), discount: num(v.valor_descontos), session_old: v.caixas_id, client_old: v.clientes_id && v.clientes_id !== '0' ? v.clientes_id : '',
    items: (items.get(v.id) ?? []).map((i) => ({
      old_product: i.produtos_id, barcode: i.codigo_barras, name: i.produtos_nome || i.descricao || 'Item', qty: num(i.quantidade) || 1, price: num(i.valor_venda), cost: num(i.valor_compra),
      total: num(i.valor_pago) || num(i.valor_venda) * (num(i.quantidade) || 1), discount: num(i.valor_desconto), returned: yes(i.devolvido),
    })),
    payments: (pays.get(v.id) ?? []).map((p) => { const label = p.forma_pagamentos_nome || p.nome || 'Outro'; return { method: methodOf(label), label, amount: num(p.valor) } }),
  }))
  return { rows, quotes }
}

/** contas a pagar/receber: uma linha por parcela (pagamento_conta), com o que já foi pago */
export function billsOf(d: SmbData, skipSaleLinked: boolean) {
  const contas = new Map((d.files.contas ?? []).map((c) => [c.id, c]))
  const parcels = d.files.pagamento_conta ?? []
  const count = new Map<string, number>()
  for (const p of parcels) count.set(p.contas_id, (count.get(p.contas_id) ?? 0) + 1)
  const rows: { old_id: string; type: 'payable' | 'receivable'; description: string; amount: number; due: string; paid_at: string; category: string }[] = []
  let cancelled = 0, fromSales = 0
  const push = (c: Obj | undefined, p: Obj | null) => {
    if (c && (c.is_cancelada === '1' || c.ativo === '-1')) { cancelled++; return }
    if (c && skipSaleLinked && c.vendas_id && c.vendas_id !== '0' && (c.origem === '1' || /venda/i.test(c.nome))) { fromSales++; }
    const tipo = c?.tipo ?? p?.contas_tipo ?? '1'
    const who = c?.fornecedores_nome || c?.clientes_nome || p?.fornecedores_nome || p?.clientes_nome || ''
    const parc = p && (count.get(p.contas_id) ?? 1) > 1 ? ` · parcela ${p.parcela}/${count.get(p.contas_id)}` : ''
    rows.push({
      old_id: p ? `p${p.id}` : `c${c!.id}`,
      type: tipo === '2' ? 'receivable' : 'payable',
      description: `${c?.nome || p?.contas_nome || 'Conta'}${parc}${who && who !== 'Cliente final' ? ` · ${who}` : ''}`,
      amount: num(p ? p.valor_conta || p.valor_pago : c!.valor),
      due: p ? p.data_vencimento : (c!.data_conta || c!.data_cadastro),
      paid_at: p && p.data_pagamento ? p.data_pagamento : '',
      category: c?.tipo_despesa && c.tipo_despesa !== '1' ? `Contas (sistema anterior)` : 'Contas (sistema anterior)',
    })
  }
  if (parcels.length) for (const p of parcels) { if (p.ativo === '-1') continue; push(contas.get(p.contas_id), p) }
  else for (const c of contas.values()) push(c, null)
  return { rows, cancelled, fromSales }
}
