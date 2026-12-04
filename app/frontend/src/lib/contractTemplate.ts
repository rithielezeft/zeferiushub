// Modelos fixos de contrato: o texto é o mesmo, só mudam os dados de cada cliente.
// As variáveis {{cliente.nome}}, {{contrato.valor}}… são trocadas na hora de gerar o contrato.
// O texto padrão é um ponto de partida editável — não substitui revisão jurídica.

export interface TemplateCompany { name: string; document?: string | null; address?: string | null; phone?: string | null; email?: string | null }
export interface TemplateClient {
  name: string; number?: number | null; person_type?: 'pf' | 'pj' | null; document?: string | null; rg?: string | null
  trade_name?: string | null; phone?: string | null; email?: string | null; address?: string | null
  street?: string | null; street_number?: string | null; complement?: string | null; district?: string | null
  city?: string | null; state?: string | null; zip_code?: string | null
}
export interface TemplateContract { number?: number | null; title: string; value: number; cycleLabel: string; dueDay?: number | null; startDate: string; endDate?: string | null }

export const TEMPLATE_VARIABLES: { group: string; items: { key: string; label: string }[] }[] = [
  { group: 'Cliente', items: [
    { key: 'cliente.nome', label: 'Nome / razão social' }, { key: 'cliente.codigo', label: 'Código' },
    { key: 'cliente.documento', label: 'CPF ou CNPJ' }, { key: 'cliente.tipo_documento', label: '"CPF" ou "CNPJ"' },
    { key: 'cliente.rg', label: 'RG' }, { key: 'cliente.nome_fantasia', label: 'Nome fantasia' },
    { key: 'cliente.endereco', label: 'Endereço completo' }, { key: 'cliente.cidade', label: 'Cidade/UF' },
    { key: 'cliente.telefone', label: 'Telefone' }, { key: 'cliente.email', label: 'E-mail' },
  ] },
  { group: 'Contrato', items: [
    { key: 'contrato.numero', label: 'Número' }, { key: 'contrato.titulo', label: 'Título' },
    { key: 'contrato.valor', label: 'Valor (R$)' }, { key: 'contrato.cobranca', label: 'Cobrança (mensal…)' },
    { key: 'contrato.vencimento', label: 'Dia de vencimento' }, { key: 'contrato.inicio', label: 'Início' },
    { key: 'contrato.termino', label: 'Término' },
  ] },
  { group: 'Empresa', items: [
    { key: 'empresa.nome', label: 'Nome' }, { key: 'empresa.documento', label: 'CNPJ/CPF' },
    { key: 'empresa.endereco', label: 'Endereço' }, { key: 'empresa.telefone', label: 'Telefone' }, { key: 'empresa.email', label: 'E-mail' },
  ] },
  { group: 'Data', items: [{ key: 'data.hoje', label: 'Data de hoje' }, { key: 'data.hoje_extenso', label: 'Hoje por extenso' }] },
]

const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dmy = (d?: string | null) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '')

export function clientAddress(c: TemplateClient) {
  const street = [c.street, c.street_number].filter(Boolean).join(', ')
  const parts = [street + (c.complement ? ` - ${c.complement}` : ''), c.district, [c.city, c.state].filter(Boolean).join('/'), c.zip_code ? `CEP ${c.zip_code}` : '']
    .filter((x) => x && x.trim())
  return parts.length ? parts.join(' - ') : c.address ?? ''
}

export function templateContext(company: TemplateCompany, client: TemplateClient | null, contract: TemplateContract): Record<string, string> {
  const now = new Date()
  const c = client ?? { name: '' }
  const digits = (c.document ?? '').replace(/\D/g, '')
  return {
    'cliente.nome': c.name,
    'cliente.codigo': c.number ? `#${String(c.number).padStart(6, '0')}` : '',
    'cliente.documento': c.document ?? '',
    'cliente.tipo_documento': digits.length === 14 || c.person_type === 'pj' ? 'CNPJ' : 'CPF',
    'cliente.rg': c.rg ?? '',
    'cliente.nome_fantasia': c.trade_name ?? '',
    'cliente.endereco': clientAddress(c),
    'cliente.cidade': [c.city, c.state].filter(Boolean).join('/'),
    'cliente.telefone': c.phone ?? '',
    'cliente.email': c.email ?? '',
    'contrato.numero': contract.number ? String(contract.number) : '(será gerado ao salvar)',
    'contrato.titulo': contract.title,
    'contrato.valor': brl(contract.value || 0),
    'contrato.cobranca': contract.cycleLabel.toLowerCase(),
    'contrato.vencimento': contract.dueDay ? String(contract.dueDay) : '',
    'contrato.inicio': dmy(contract.startDate),
    'contrato.termino': contract.endDate ? dmy(contract.endDate) : 'prazo indeterminado',
    'empresa.nome': company.name,
    'empresa.documento': company.document ?? '',
    'empresa.endereco': company.address ?? '',
    'empresa.telefone': company.phone ?? '',
    'empresa.email': company.email ?? '',
    'data.hoje': now.toLocaleDateString('pt-BR'),
    'data.hoje_extenso': now.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' }),
  }
}

/** Troca as variáveis pelo valor. Variável sem dado vira uma linha para preencher à mão. */
export function renderTemplate(body: string, ctx: Record<string, string>) {
  return body.replace(/\{\{\s*([a-z_]+\.[a-z_]+)\s*\}\}/g, (m, key: string) => (key in ctx ? ctx[key] || '________________' : m))
}

/** Variáveis usadas no texto que o sistema não conhece (erro de digitação). */
export function unknownVariables(body: string) {
  const known = new Set(TEMPLATE_VARIABLES.flatMap((g) => g.items.map((i) => i.key)))
  return [...new Set([...body.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)].map((m) => m[1]))].filter((k) => !known.has(k))
}

export const DEFAULT_TEMPLATE_BODY = `CONTRATO DE PRESTAÇÃO DE SERVIÇOS Nº {{contrato.numero}} — {{contrato.titulo}}

CONTRATADA: {{empresa.nome}}, inscrita no CNPJ/CPF sob o nº {{empresa.documento}}, com endereço em {{empresa.endereco}}, telefone {{empresa.telefone}}.

CONTRATANTE: {{cliente.nome}}, inscrito(a) no {{cliente.tipo_documento}} sob o nº {{cliente.documento}}, com endereço em {{cliente.endereco}}, telefone {{cliente.telefone}}, e-mail {{cliente.email}}.

As partes acima identificadas têm entre si justo e contratado o seguinte:

1. OBJETO
1.1. A CONTRATADA prestará à CONTRATANTE os serviços referentes a: {{contrato.titulo}}.
1.2. Serviços não descritos neste contrato serão orçados à parte e só executados após aprovação da CONTRATANTE.

2. VALOR E PAGAMENTO
2.1. Pelos serviços, a CONTRATANTE pagará {{contrato.valor}} (cobrança {{contrato.cobranca}}), com vencimento todo dia {{contrato.vencimento}}.
2.2. O atraso no pagamento poderá acarretar multa de 2% e juros de 1% ao mês sobre o valor devido, além da suspensão dos serviços após aviso prévio.

3. VIGÊNCIA
3.1. Este contrato entra em vigor em {{contrato.inicio}}, com término em {{contrato.termino}}.
3.2. Qualquer das partes poderá rescindi-lo mediante aviso prévio por escrito de 30 (trinta) dias.

4. OBRIGAÇÕES DA CONTRATADA
4.1. Executar os serviços com qualidade, segurança e dentro das normas técnicas aplicáveis.
4.2. Manter a CONTRATANTE informada sobre o andamento e eventuais imprevistos.

5. OBRIGAÇÕES DA CONTRATANTE
5.1. Garantir o acesso ao local e as condições necessárias para a execução dos serviços.
5.2. Efetuar os pagamentos nas datas acordadas.

6. DISPOSIÇÕES GERAIS
6.1. Os dados pessoais das partes serão tratados conforme a Lei nº 13.709/2018 (LGPD), apenas para a execução deste contrato.
6.2. Fica eleito o foro da comarca da CONTRATADA para dirimir quaisquer dúvidas oriundas deste contrato.

E, por estarem de acordo, as partes assinam o presente.

{{empresa.endereco}}, {{data.hoje_extenso}}.

_______________________________          _______________________________
{{empresa.nome}}                              {{cliente.nome}}
CONTRATADA                                       CONTRATANTE
`
