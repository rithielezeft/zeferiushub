export const brl = (v: number) =>
  v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

export const ROLE_LABEL = { owner: 'Dono', admin: 'Administrador', member: 'Colaborador' } as const

export const PLAN_LABEL = {
  gratis: 'Grátis',
  inicial: 'Inicial',
  profissional: 'Profissional',
  negocios: 'Negócios',
  empresarial: 'Empresarial',
} as const

export const STATUS_LABEL = {
  trial: 'Teste',
  active: 'Ativa',
  suspended: 'Suspensa',
  cancelled: 'Cancelada',
} as const

export const QUOTE_STATUS = {
  draft: { label: 'Rascunho', tone: 'slate' },
  sent: { label: 'Aguardando cliente', tone: 'blue' },
  approved: { label: 'Aprovado', tone: 'green' },
  rejected: { label: 'Recusado', tone: 'red' },
  expired: { label: 'Vencido', tone: 'amber' },
} as const

export const ORDER_STATUS = {
  open: { label: 'Aberta', tone: 'slate' },
  scheduled: { label: 'Agendada', tone: 'blue' },
  in_progress: { label: 'Em andamento', tone: 'amber' },
  done: { label: 'Concluída', tone: 'green' },
  cancelled: { label: 'Cancelada', tone: 'red' },
} as const

/** Data local (YYYY-MM-DD), sem converter para UTC. */
export function localDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** Valor para <input type="datetime-local"> a partir de ISO. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${localDate(d)}T${p(d.getHours())}:${p(d.getMinutes())}`
}

export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null)

/** "2026-12-03" → "03/12/2026" (sem fuso). */
export const fmtDate = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '')

export const fmtDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

export const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

/** Número digitado em português: "1.234,56", "1234.56", "12,5", "1.500" (milhar) e "R$ 10". */
export const num = (v: unknown) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0
  let s = String(v ?? '').trim().replace(/R\$|\s/g, '')
  const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.')
  if (lc >= 0 && ld >= 0) s = lc > ld ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  else if (lc >= 0) s = s.replace(',', '.')
  else if (ld >= 0 && (s.split('.').length > 2 || /^-?[1-9]\d{0,2}\.\d{3}$/.test(s))) s = s.replace(/\./g, '')
  const n = parseFloat(s)
  return Number.isFinite(n) ? n : 0
}

/** Link do WhatsApp para um telefone brasileiro (ou só texto, se não houver telefone). */
export function whatsapp(phone: string | null | undefined, text?: string) {
  const d = (phone ?? '').replace(/\D/g, '')
  const to = d ? (d.length <= 11 ? `55${d}` : d) : ''
  const q = text ? `?text=${encodeURIComponent(text)}` : ''
  return `https://wa.me/${to}${q}`
}

export const MODULE_LABEL = {
  clients: 'Clientes',
  quotes: 'Orçamentos',
  orders: 'Ordens de serviço',
  contracts: 'Contratos',
  agenda: 'Agenda',
  finance: 'Financeiro',
  stock: 'Estoque',
  sales: 'Frente de caixa',
  chat: 'Atendimento',
} as const

/** Itens e configurações liberáveis por permissão (pessoa ou setor). */
export const ITEM_PERMS = [
  { key: 'kpis', label: 'Valores da Central', hint: 'Recebido no mês, aprovados no mês e total de clientes', levels: ['none', 'view'] },
  { key: 'reports', label: 'Relatórios', hint: 'Faturamento, serviços e clientes', levels: ['none', 'view'] },
  { key: 'goals', label: 'Metas e comissões', hint: 'Ver: só as próprias metas e comissão · Editar: gerencia metas e comissões de todos', levels: ['none', 'view', 'edit'] },
] as const
export const SETTING_PERMS = [
  { key: 'company', label: 'Dados da empresa', hint: 'Nome, CNPJ, contato, logo e ramo', levels: ['none', 'view', 'edit'] },
  { key: 'order_types', label: 'Tipos de atendimento', hint: 'Tipos de atendimento e de serviço', levels: ['none', 'edit'] },
  { key: 'contract_templates', label: 'Modelos de contrato', hint: 'Criar e editar os modelos fixos', levels: ['none', 'edit'] },
] as const

export const CONTRACT_STATUS = {
  draft: { label: 'Rascunho', tone: 'slate' },
  active: { label: 'Ativo', tone: 'green' },
  suspended: { label: 'Suspenso', tone: 'amber' },
  ended: { label: 'Encerrado', tone: 'slate' },
  cancelled: { label: 'Cancelado', tone: 'red' },
} as const

export const BILLING_CYCLE = { one_time: 'Pagamento único', monthly: 'Mensal', quarterly: 'Trimestral', yearly: 'Anual' } as const

/** Dias inteiros (arredondando para cima) até uma data. */
export const daysUntil = (iso: string | null | undefined) =>
  iso ? Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000)) : 0

/** Primeira letra maiúscula (sem capitalizar "de"). */
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Converte mensagens comuns do Supabase Auth para português. */
export function authError(message: string): string {
  const m = message.toLowerCase()
  if (m.includes('invalid login')) return 'E-mail ou senha incorretos.'
  if (m.includes('email not confirmed')) return 'Confirme seu e-mail antes de entrar.'
  if (m.includes('already registered')) return 'Este e-mail já está cadastrado.'
  if (m.includes('password should be')) return 'A senha precisa ter pelo menos 6 caracteres.'
  if (m.includes('rate limit') || m.includes('over_email_send_rate')) return 'Limite de e-mails atingido. Aguarde alguns minutos e tente de novo.'
  const wait = m.match(/after (\d+) seconds?/)
  if (wait) return `Por segurança, aguarde ${wait[1]} segundos para pedir outro link.`
  if (m.includes('not authorized') || m.includes('error sending') || m.includes('smtp')) return 'Não conseguimos enviar o e-mail agora. Avise o suporte da plataforma.'
  if (m.includes('same_password') || m.includes('different from the old')) return 'A nova senha precisa ser diferente da anterior.'
  if (m.includes('weak') || m.includes('at least')) return 'Senha fraca. Use pelo menos 8 caracteres, misturando letras e números.'
  if (m.includes('expired') || m.includes('invalid') && m.includes('link') || m.includes('otp')) return 'Este link expirou ou já foi usado. Peça um novo.'
  if (m.includes('sessão expirada') || m.includes('auth session missing')) return 'O link expirou. Peça um novo em “Esqueci minha senha”.'
  if (m.includes('sem conexão') || m.includes('failed to fetch')) return 'Sem conexão com a internet. Tente de novo.'
  return message
}
