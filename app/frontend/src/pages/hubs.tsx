import { Link } from 'react-router-dom'
import {
  BarChart3, Building2, Code2, History, LifeBuoy, MapPinned, Plug, Target, ClipboardList, FileSignature, FileText, ListChecks, Lock, PieChart, Sparkles, UserCog, UserPlus, Users, Wallet, Repeat,
} from 'lucide-react'
import { useAuth, type Access } from '../auth/AuthProvider'
import { PLAN_LABEL } from '../lib/format'
import { PageHeader } from '../components/ui'

export interface Tile {
  to: string
  label: string
  desc: string
  icon: typeof Users
  access?: Access | 'ok'
}

/** Página de atalhos de um módulo (como no HubSoft), com os itens que a pessoa pode usar. */
export function ModuleHub({ title, subtitle, tiles }: { title: string; subtitle?: string; tiles: Tile[] }) {
  const visible = tiles.filter((t) => t.access !== 'none')
  return (
    <>
      <PageHeader title={title} subtitle={subtitle} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {visible.map((t) => {
          const locked = t.access === 'locked'
          return (
            <Link
              key={t.to}
              to={t.to}
              className="group relative flex min-h-36 flex-col items-center justify-center gap-3 rounded-xl bg-brand-600 p-4 text-center text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-brand-700"
            >
              {locked && <Lock size={14} className="absolute right-3 top-3 text-white/80" aria-label="Requer plano" />}
              <t.icon size={36} className="opacity-90" />
              <span className="text-sm font-semibold">{t.label}</span>
              <span className="hidden text-xs text-white/75 sm:block">{t.desc}</span>
            </Link>
          )
        })}
      </div>
    </>
  )
}

export function ClientsHub() {
  const { access, segment, perm } = useAuth()
  const c = access('clients')
  return (
    <ModuleHub
      title="Clientes"
      subtitle="Cadastro, atendimento e acompanhamento dos seus clientes"
      tiles={[
        { to: '/clientes/lista', label: 'Lista de clientes', desc: 'Buscar por nome, código, CPF/CNPJ ou telefone', icon: Users, access: c },
        { to: '/clientes/novo', label: 'Cadastrar cliente', desc: 'Novo cliente com todos os dados', icon: UserPlus, access: c === 'edit' ? 'edit' : c === 'locked' ? 'locked' : 'none' },
        { to: '/clientes/ordens', label: segment.orderPlural, desc: 'Abrir, acompanhar e fechar com custos', icon: ClipboardList, access: access('orders') },
        { to: '/clientes/orcamentos', label: 'Orçamentos', desc: 'Criar e enviar para aprovação', icon: FileText, access: access('quotes') },
        { to: '/clientes/dashboard', label: 'Dashboard', desc: `${segment.orderPlural} por tipo, técnico e período`, icon: PieChart, access: access('orders') },
        { to: '/clientes/chamados', label: 'Chamados', desc: 'Pedidos abertos pelos clientes no portal', icon: LifeBuoy, access: access('orders') },
        { to: '/tecnico', label: 'Minha agenda', desc: 'Atendimentos do dia, chegada com GPS, checklist e fotos', icon: MapPinned, access: access('orders') },
        { to: '/clientes/relatorios', label: 'Relatórios', desc: 'Clientes, serviços e faturamento', icon: BarChart3, access: perm('reports') === 'none' ? 'none' : 'view' },
      ]}
    />
  )
}

export function CompanyHub() {
  const { access, can, current, isFree, perm } = useAuth()
  const admin = can('owner', 'admin')
  return (
    <ModuleHub
      title={current?.tenant.name ?? 'Empresa'}
      subtitle={current ? `Plano ${PLAN_LABEL[current.tenant.plan]}` : undefined}
      tiles={[
        { to: '/empresa/dados', label: 'Dados da empresa', desc: 'Nome, CNPJ, contato, logo e ramo', icon: Building2, access: perm('company') },
        { to: '/empresa/contratos', label: 'Contratos', desc: 'Contratos dos clientes', icon: FileSignature, access: access('contracts') },
        { to: '/empresa/planos', label: 'Meu plano', desc: 'Sua assinatura do sistema e upgrade', icon: Sparkles, access: 'ok' },
        { to: '/metas', label: 'Metas e comissões', desc: 'Metas do mês da empresa e de cada pessoa, com comissão', icon: Target, access: perm('goals') === 'none' ? 'none' : perm('goals') },
        { to: '/empresa/equipe', label: 'Equipe', desc: 'Pessoas, técnicos, setores e equipes', icon: UserCog, access: admin ? (isFree ? 'locked' : 'edit') : 'none' },
        { to: '/empresa/planos-clientes', label: 'Planos para clientes', desc: 'Planos que você vende, com mensalidade automática', icon: Repeat, access: access('contracts') },
        { to: '/empresa/recebimentos', label: 'Recebimentos', desc: 'Cobranças e formas de receber: Pix, Mercado Pago, InfinitePay, Asaas', icon: Wallet, access: access('finance') },
        { to: '/empresa/integracoes', label: 'Integrações', desc: 'WhatsApp da sua conta Meta e nota fiscal (Notaas)', icon: Plug, access: admin ? 'edit' : 'none' },
        { to: '/empresa/api', label: 'API e conexões', desc: 'Chaves de API, conexões com outros sistemas e webhooks', icon: Code2, access: admin ? 'edit' : 'none' },
        { to: '/empresa/auditoria', label: 'Auditoria', desc: 'Quem criou, alterou ou excluiu cada registro', icon: History, access: admin ? 'edit' : 'none' },
        { to: '/empresa/tipos', label: 'Tipos de atendimento', desc: 'Defina os tipos de atendimento e de serviço', icon: ListChecks, access: perm('order_types') === 'edit' ? 'edit' : 'none' },
      ]}
    />
  )
}
