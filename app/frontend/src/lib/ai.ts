// Assistente de IA. Dentro da visualização do Claude usa o recurso "sample" do visualizador;
// no app publicado chama o backend (/api/ai), que usa a chave da Anthropic guardada no servidor.
import { api } from './api'
import { appName } from './env'

type Sample = (input: string, opts?: { modelTier?: 'quick' | 'default'; cache?: boolean }) => Promise<{ text: string }>
type ClaudeHost = { use: (name: string) => Promise<unknown> }

export const aiSystem = () => `Você é o assistente do ${appName()}, um sistema de gestão para empresas de serviços e lojas no Brasil.
Responda em português do Brasil, de forma curta, prática e gentil. Use listas curtas quando ajudar.
O sistema tem: Central (resumo do dia), Clientes (cadastro, ordens de serviço, orçamentos, chamados, relatórios),
Agenda, Minha agenda (app do técnico com chegada por GPS, checklist e fotos), Estoque (produtos, leitor de código de barras, compras e fornecedores),
Frente de caixa (vendas no balcão, sangria, fechamento), Financeiro (contas a pagar e receber), Empresa (dados, contratos com modelos,
planos para clientes, recebimentos por Pix/Mercado Pago/InfinitePay/Asaas, integrações com WhatsApp e nota fiscal, API e conexões,
equipe com permissões por setor, metas e comissões, auditoria, ajuda).
Quando pedirem um texto (mensagem para cliente, cobrança, proposta), escreva o texto pronto para copiar.
Nunca invente números da empresa: use só os dados que vierem no contexto. Se não souber, diga onde no sistema a pessoa encontra.`

export async function askAI(question: string, context?: string): Promise<string> {
  const prompt = `${aiSystem()}\n\n${context ? `Contexto da empresa (dados reais):\n${context}\n\n` : ''}Pergunta: ${question}`
  const host = (window as unknown as { claude?: ClaudeHost }).claude
  if (host?.use) {
    const sample = (await host.use('sample').catch(() => null)) as Sample | null
    if (sample) {
      const r = await sample(prompt, { modelTier: 'quick', cache: false })
      return r.text
    }
  }
  const r = await api<{ text: string }>('/api/ai', { method: 'POST', body: JSON.stringify({ question, context: context ?? '' }) })
  return r.text
}
