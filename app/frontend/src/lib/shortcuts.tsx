import type { ReactNode } from 'react'
import { ArrowDownCircle, ArrowUpCircle, Calendar, ClipboardList, FileText, MessagesSquare, Package, ShoppingCart, UserPlus } from 'lucide-react'
import type { Level, Module } from './supabase'

export interface QuickAction {
  id: string
  key?: string // tecla de atalho (F2…F10)
  label: string
  desc: string
  to: string
  icon: typeof ClipboardList
  /** cor do cartão: [fundo suave, cor principal] */
  tone: [string, string]
  module: Module
  needEdit?: boolean
}

/** Atalhos da Central e das teclas F (F5 fica livre para recarregar a página). */
export function quickActions(retail: boolean, orderLabel: string): QuickAction[] {
  const list: QuickAction[] = [
    { id: 'os', key: 'F2', label: `Nova ${orderLabel}`, desc: 'Abrir atendimento para um cliente', to: '/clientes/ordens?novo=1', icon: ClipboardList, tone: ['#e0edff', '#257de0'], module: 'orders', needEdit: true },
    { id: 'client', key: 'F3', label: 'Novo cliente', desc: 'Cadastrar cliente com todos os dados', to: '/clientes/novo', icon: UserPlus, tone: ['#e6f7f1', '#00a383'], module: 'clients', needEdit: true },
    { id: 'pdv', key: 'F4', label: 'Frente de caixa', desc: 'Vender no balcão e abrir o caixa', to: '/vendas/caixa', icon: ShoppingCart, tone: ['#fff1e6', '#e76624'], module: 'sales' },
    { id: 'quote', key: 'F6', label: 'Novo orçamento', desc: 'Montar e enviar para aprovação', to: '/clientes/orcamentos?novo=1', icon: FileText, tone: ['#f1ecff', '#6a4ce2'], module: 'quotes', needEdit: true },
    { id: 'receive', key: 'F7', label: 'Contas a receber', desc: 'Ver e lançar o que vai entrar', to: '/financeiro/contas?tipo=receber', icon: ArrowDownCircle, tone: ['#e7f6e9', '#0a8a1f'], module: 'finance' },
    { id: 'pay', key: 'F8', label: 'Contas a pagar', desc: 'Ver e lançar despesas', to: '/financeiro/contas?tipo=pagar', icon: ArrowUpCircle, tone: ['#fdeaea', '#d93636'], module: 'finance' },
    { id: 'agenda', key: 'F9', label: 'Agenda', desc: 'Compromissos e visitas da equipe', to: '/agenda', icon: Calendar, tone: ['#fff6db', '#c48800'], module: 'agenda' },
    { id: 'stock', key: 'F10', label: 'Estoque', desc: 'Produtos, entradas e saídas', to: '/estoque/produtos', icon: Package, tone: ['#fde9f2', '#d43f7f'], module: 'stock' },
    { id: 'chat', label: 'Atendimento', desc: 'Conversas do WhatsApp da empresa', to: '/atendimento', icon: MessagesSquare, tone: ['#e3f6ef', '#00875f'], module: 'chat' },
  ]
  if (retail) {
    const order = ['pdv', 'stock', 'client', 'receive', 'pay', 'os', 'quote', 'agenda', 'chat']
    return order.map((id) => list.find((a) => a.id === id)!).filter(Boolean)
  }
  return list
}

export const allowed = (a: QuickAction, access: (m: Module) => Level | 'locked') => {
  const l = access(a.module)
  return l !== 'none' && l !== 'locked' && (!a.needEdit || l === 'edit')
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-500">{children}</kbd>
}
