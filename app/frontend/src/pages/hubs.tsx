import { IllustratedTile, TILE_COLORS } from '../components/IllustratedTile'
import {
  Bike, ChefHat, Leaf, ShoppingBasket, ArrowDownCircle, ArrowUpCircle, BarChart3, Building2, Package, Store, TrendingUp, ShoppingCart, Ticket, Settings2, PackagePlus, Tag, Truck, Upload, AlertTriangle, LayoutGrid, Code2, History, LifeBuoy, MapPinned, Plug, Target, ClipboardList, FileSignature, FileText, ListChecks, Lock, PieChart, Sparkles, UserCog, UserPlus, Users, Wallet, Repeat,
  DatabaseBackup, FileArchive,
} from 'lucide-react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth, type Access } from '../auth/AuthProvider'
import { PLAN_LABEL } from '../lib/format'
import { PageHeader } from '../components/ui'

export interface Tile {
  to: string
  label: string
  desc: string
  icon: typeof Users
  access?: Access | 'ok'
  hotkey?: string
}

/** Página de atalhos de um módulo, com cartões ilustrados dos itens que a pessoa pode usar. */
export function ModuleHub({ title, subtitle, tiles }: { title: string; subtitle?: string; tiles: Tile[] }) {
  const visible = tiles.filter((t) => t.access !== 'none')
  return (
    <>
      <PageHeader title={title} subtitle={subtitle} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4" data-testid="module-hub">
        {visible.map((t, i) => (
          <IllustratedTile key={t.to} to={t.to} label={t.label} desc={t.desc} icon={t.icon} color={TILE_COLORS[i % TILE_COLORS.length]}
            hotkey={t.hotkey} locked={t.access === 'locked'} testid="hub-tile" />
        ))}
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
        { to: '/clientes/novo', label: 'Cadastrar cliente', desc: 'Novo cliente com todos os dados', icon: UserPlus, access: c === 'edit' ? 'edit' : c === 'locked' ? 'locked' : 'none', hotkey: 'F3' },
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
        { to: '/empresa/paginas', label: 'Páginas e ramos', desc: 'Escolha as páginas que a empresa usa e some outros ramos', icon: LayoutGrid, access: admin ? 'edit' : 'none' },
        { to: '/empresa/equipe', label: 'Equipe', desc: 'Pessoas, técnicos, setores e equipes', icon: UserCog, access: admin ? (isFree ? 'locked' : 'edit') : 'none' },
        { to: '/empresa/planos-clientes', label: 'Planos para clientes', desc: 'Planos que você vende, com mensalidade automática', icon: Repeat, access: access('contracts') },
        { to: '/empresa/recebimentos', label: 'Recebimentos', desc: 'Cobranças e formas de receber: Pix, Mercado Pago, InfinitePay, Asaas', icon: Wallet, access: access('finance') },
        { to: '/empresa/integracoes', label: 'Integrações', desc: 'WhatsApp oficial (Negócios e Empresarial) e nota fiscal (Notaas)', icon: Plug, access: admin ? 'edit' : 'none' },
        { to: '/empresa/importar', label: 'Trazer dados de outro sistema', desc: 'Produtos, vendas, caixas e contas do seu sistema anterior', icon: FileArchive, access: admin ? 'edit' : 'none' },
        { to: '/empresa/backup', label: 'Backup', desc: 'Baixe todos os dados da empresa ou restaure um backup', icon: DatabaseBackup, access: admin ? 'edit' : 'none' },
        { to: '/empresa/api', label: 'API e conexões', desc: 'Chaves de API, conexões com outros sistemas e webhooks', icon: Code2, access: admin ? 'edit' : 'none' },
        { to: '/empresa/auditoria', label: 'Auditoria', desc: 'Quem criou, alterou ou excluiu cada registro', icon: History, access: admin ? 'edit' : 'none' },
        { to: '/empresa/tipos', label: 'Tipos de atendimento', desc: 'Defina os tipos de atendimento e de serviço', icon: ListChecks, access: perm('order_types') === 'edit' ? 'edit' : 'none' },
      ]}
    />
  )
}

export function FinanceHub() {
  const { access, perm } = useAuth()
  const { search } = useLocation()
  // endereços antigos (?tipo=receber, ?aba=caixas…) abrem a página certa
  const q = new URLSearchParams(search)
  const aba = q.get('aba'), tipo = q.get('tipo')
  if (tipo) return <Navigate to={`/financeiro/contas?tipo=${tipo}`} replace />
  if (aba === 'resultado' || aba === 'caixas' || aba === 'vendidos') return <Navigate to={`/financeiro/${aba}`} replace />
  const f = access('finance'), s = access('sales')
  const lvl = (a: Access) => (a === 'locked' ? 'locked' : a === 'none' ? 'none' : 'view') as Access
  return (
    <ModuleHub
      title="Financeiro"
      subtitle="Contas, caixas, vendas e o lucro real do negócio"
      tiles={[
        { to: '/financeiro/contas?tipo=receber', label: 'Contas a receber', desc: 'O que vai entrar: vendas a prazo, serviços e cobranças', icon: ArrowDownCircle, access: f, hotkey: 'F7' },
        { to: '/financeiro/contas?tipo=pagar', label: 'Contas a pagar', desc: 'Despesas, fornecedores e vencimentos', icon: ArrowUpCircle, access: f, hotkey: 'F8' },
        { to: '/financeiro/resultado', label: 'Resultado e lucro', desc: 'Bruto, taxas, custo das mercadorias e lucro real', icon: TrendingUp, access: f },
        { to: '/financeiro/caixas', label: 'Caixas', desc: 'Abertura e fechamento, falta e sobra de caixa', icon: Store, access: lvl(s) },
        { to: '/financeiro/vendidos', label: 'Produtos vendidos', desc: 'Tudo o que saiu no dia ou no período, com correção de venda', icon: Package, access: lvl(s) },
        { to: '/financeiro/relatorio-vendas', label: 'Relatório de vendas', desc: 'Mais vendidos, vendedores, horários e ticket médio', icon: BarChart3, access: s === 'none' || perm('reports') === 'none' ? 'none' : lvl(s) },
      ]}
    />
  )
}

export function StockHub() {
  const { access, segment } = useAuth()
  const a = access('stock')
  const edit = (a === 'edit' ? 'edit' : a === 'locked' ? 'locked' : 'none') as Access
  return (
    <ModuleHub
      title="Estoque"
      subtitle="Produtos, etiquetas, compras e o que está acabando"
      tiles={[
        { to: '/estoque/produtos', label: segment.delivery ? 'Cardápio' : 'Produtos', desc: segment.delivery ? 'Pratos, bebidas e combos com preço e foto' : 'Lista, variações, entradas, saídas e histórico', icon: Package, access: a, hotkey: 'F10' },
        ...(segment.delivery ? [
          { to: '/estoque/receitas', label: 'Fichas técnicas', desc: 'Insumos de cada prato, custo real, CMV e preço por canal', icon: ChefHat, access: a },
          { to: '/estoque/insumos', label: 'Insumos', desc: 'Ingredientes e embalagens com estoque e custo', icon: Leaf, access: a },
          { to: '/estoque/mercado', label: 'Compra no mercado', desc: 'Lance a compra: estoque, custo e receitas se atualizam', icon: ShoppingBasket, access: edit },
        ] as Tile[] : []),
        { to: '/estoque/produtos/novo', label: 'Cadastrar produto', desc: 'Novo produto com foto, preço, código e variações', icon: PackagePlus, access: edit },
        { to: '/estoque/etiquetas', label: 'Etiquetas', desc: 'Código de barras e preço: rolo, Pimaco e gôndola', icon: Tag, access: a },
        { to: '/estoque/compras', label: 'Compras', desc: 'Pedidos aos fornecedores e recebimento', icon: Truck, access: a },
        { to: '/estoque/produtos?filtro=baixo', label: 'Estoque baixo', desc: 'Produtos e variações abaixo do alerta', icon: AlertTriangle, access: a },
        { to: '/estoque/produtos?importar=1', label: 'Importar planilha', desc: 'Traga os produtos da planilha que você já tem', icon: Upload, access: edit },
      ]}
    />
  )
}

export function SalesHubPage() {
  const { access, can, segment } = useAuth()
  const { search } = useLocation()
  // volta do app da InfinitePay (endereço antigo): segue para o caixa com os dados do pagamento
  if (new URLSearchParams(search).get('infinitetap')) return <Navigate to={`/vendas/caixa${search}`} replace />
  const s = access('sales')
  return (
    <ModuleHub
      title="Frente de caixa"
      subtitle="Vender no balcão, devoluções, vales e maquininhas"
      tiles={[
        ...(segment.delivery ? [{ to: '/delivery', label: 'Pedidos delivery', desc: 'iFood, WhatsApp, telefone e retirada: do preparo à entrega', icon: Bike, access: s }] as Tile[] : []),
        { to: '/vendas/caixa', label: 'Vender', desc: 'Abrir o caixa e vender com leitor ou câmera', icon: ShoppingCart, access: s, hotkey: 'F4' },
        { to: '/vendas/caixa?abrir=vendas', label: 'Vendas e devoluções', desc: 'Buscar a compra do cliente, devolver ou cancelar', icon: History, access: s },
        { to: '/vendas/caixa?abrir=vales', label: 'Vales-compra', desc: 'Vales emitidos, saldos e validade', icon: Ticket, access: s },
        { to: '/vendas/caixa?abrir=config', label: 'Maquininhas e cupom', desc: 'Mercado Pago, InfinitePay, taxas e modelos de notinha', icon: Settings2, access: can('owner', 'admin') ? s : 'none' },
      ]}
    />
  )
}
