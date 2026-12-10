import { StrictMode, useEffect, type ReactNode } from 'react'
import { supabase } from './lib/supabase'
import { applyPlatform, setPageTitle } from './lib/env'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AuthProvider, useAuth } from './auth/AuthProvider'
import type { Role } from './lib/supabase'
import Layout from './components/Layout'
import { Empty, Spinner } from './components/ui'
import { ForgotPassword, Login, Onboarding, SetPassword, Signup } from './pages/auth'
import Dashboard from './pages/Dashboard'
import Clients from './pages/Clients'
import Team from './pages/Team'
import Admin, { AdminAnnouncement, AdminBillingPage, AdminCompanies, AdminEnvironmentPage, AdminPlanModules, AdminRequests, AdminSegmentModules, AdminSuggestionsPage } from './pages/Admin'
import Quotes from './pages/Quotes'
import PublicQuote from './pages/PublicQuote'
import PublicCharge from './pages/PublicCharge'
import Orders from './pages/Orders'
import Agenda from './pages/Agenda'
import Finance from './pages/Finance'
import { Company, Profile } from './pages/Settings'
import Plans from './pages/Plans'
import Contracts from './pages/Contracts'
import { RequireModule, RequirePerm, Upsell } from './components/Access'
import { ClientsHub, CompanyHub, FinanceHub, SalesHubPage, StockHub } from './pages/hubs'
import ClientDetail from './pages/ClientDetail'
import OrdersDashboard from './pages/OrdersDashboard'
import Reports from './pages/Reports'
import OrderTypes from './pages/OrderTypes'
import Integrations from './pages/Integrations'
import Backup from './pages/Backup'
import SmbImport from './pages/SmbImport'
import Landing from './pages/Landing'
import Receivables from './pages/Receivables'
import Suggestions from './pages/Suggestions'
import Labels from './pages/Labels'
import ProductForm from './pages/ProductForm'
import { CashPage, FinanceResultPage, SalesReportPage, SoldItemsPage } from './pages/FinancePages'
import ServicePlans from './pages/ServicePlans'
import Stock from './pages/Stock'
import Pos from './pages/Pos'
import ApiAccess from './pages/ApiAccess'
import Technician from './pages/Technician'
import Portal from './pages/Portal'
import Tickets from './pages/Tickets'
import Goals from './pages/Goals'
import Purchases from './pages/Purchases'
import DeliveryBoard, { Ingredients, MarketPurchase, Recipes } from './pages/Delivery'
import Audit from './pages/Audit'
import Help from './pages/Help'
import Chat from './pages/Chat'
import CompanyPages from './pages/CompanyPages'
import { SupportContactCard } from './components/SupportContact'
import { MfaChallenge, useNeedsMfa } from './components/TwoFactor'

function PublicOnly({ children }: { children: ReactNode }) {
  const { session, loading } = useAuth()
  if (loading) return <Spinner />
  return session ? <Navigate to="/" replace /> : <>{children}</>
}

/** Exige login + empresa ativa. */
function Protected({ children }: { children: ReactNode }) {
  const { session, loading, memberships, current, isPlatformAdmin, signOut } = useAuth()
  const mfa = useNeedsMfa(session?.access_token)
  const { pathname } = useLocation()
  if (loading) return pathname === '/' && !hasStoredSession() ? <Landing /> : <Spinner />
  if (!session) return pathname === '/' ? <Landing /> : <Navigate to="/login" replace />
  if (mfa.need) return <MfaChallenge onDone={mfa.recheck} onSignOut={signOut} />
  if (memberships.length === 0) return <Onboarding />
  // fim do período grátis (plano grátis ou teste do Profissional sem pagamento): escolher um plano
  if (current && current.tenant.status === 'suspended' && (current.tenant.plan === 'gratis' || (!!current.tenant.trial_ends_at && !current.tenant.plan_paid_until)) && !isPlatformAdmin)
    return <Plans blocked />
  if (current && ['suspended', 'cancelled'].includes(current.tenant.status) && !isPlatformAdmin)
    return (
      <div className="mx-auto flex max-w-md flex-col gap-4 p-6" data-testid="suspended">
        <Empty
          title={current.tenant.status === 'cancelled' ? 'Conta cancelada' : 'Acesso suspenso'}
          text={`A assinatura de ${current.tenant.name} está ${current.tenant.status === 'cancelled' ? 'cancelada' : 'suspensa'}. Fale com a gente para reativar — seus dados continuam guardados.`}
        />
        <SupportContactCard reason={current.tenant.status === 'cancelled' ? 'conta cancelada' : 'conta suspensa'} company={current.tenant.name} />
        <button onClick={signOut} className="text-sm text-brand-600 hover:underline">Sair</button>
      </div>
    )
  return <>{children}</>
}

const hasStoredSession = () => { try { return Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k)) } catch { return false } }

const SEO: Record<string, { title: string; description?: string }> = {
  '/': { title: 'Sistema de gestão para lojas, oficinas, assistências e delivery | 15 dias grátis' },
  '/cadastro': { title: 'Criar conta grátis', description: 'Crie sua conta e use o plano Profissional completo por 15 dias, sem cartão de crédito.' },
  '/login': { title: 'Entrar', description: 'Acesse o sistema de gestão da sua empresa.' },
  '/esqueci-senha': { title: 'Esqueci minha senha' },
}

/** Título da aba e indexação: só as páginas públicas aparecem no Google. */
function SeoSync() {
  const { pathname } = useLocation()
  const { session } = useAuth()
  useEffect(() => {
    const pub = SEO[pathname]
    const isLanding = pathname === '/' && !session
    setPageTitle(pub && (pathname !== '/' || isLanding) ? (name) => (pathname === '/' ? `${name}: ${pub.title}` : `${pub.title} | ${name}`) : null)
    let robots = document.querySelector('meta[name="robots"]')
    if (!robots) { robots = document.createElement('meta'); robots.setAttribute('name', 'robots'); document.head.appendChild(robots) }
    robots.setAttribute('content', pub && (pathname !== '/' || isLanding) ? 'index, follow' : 'noindex, nofollow')
    if (pub?.description) document.querySelector('meta[name="description"]')?.setAttribute('content', pub.description)
  }, [pathname, session])
  return null
}

function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { can } = useAuth()
  return can(...roles) ? <>{children}</> : <Navigate to="/" replace />
}

/** Mantém links antigos funcionando (inclui ?novo=1). */
function OldSales() {
  const { search } = useLocation()
  return <Navigate to={new URLSearchParams(search).get('aba') === 'relatorio' ? '/financeiro/relatorio-vendas' : '/financeiro/vendidos'} replace />
}

function Moved({ to }: { to: string }) {
  const { search } = useLocation()
  return <Navigate to={`${to}${search}`} replace />
}

function RequirePaid({ title, children }: { title: string; children: ReactNode }) {
  const { isFree } = useAuth()
  return isFree ? <Upsell title={title} /> : <>{children}</>
}

function RequirePlatformAdmin({ children }: { children: ReactNode }) {
  const { isPlatformAdmin } = useAuth()
  return isPlatformAdmin ? <>{children}</> : <Navigate to="/" replace />
}

export function mount() {
  createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <EnvironmentSync />
        <SeoSync />
        <Routes>
          <Route path="/login" element={<PublicOnly><Login /></PublicOnly>} />
          <Route path="/cadastro" element={<PublicOnly><Signup /></PublicOnly>} />
          <Route path="/esqueci-senha" element={<PublicOnly><ForgotPassword /></PublicOnly>} />
          <Route path="/definir-senha" element={<SetPassword />} />
          <Route path="/orcamento/:token" element={<PublicQuote />} />
          <Route path="/pagar/:token" element={<PublicCharge />} />
          <Route path="/portal/:token" element={<Portal />} />

          <Route path="/atendimento/janela" element={<Protected><RequireModule module="chat"><Chat standalone /></RequireModule></Protected>} />
          <Route element={<Protected><Layout /></Protected>}>
            <Route index element={<Dashboard />} />
            <Route path="clientes" element={<ClientsHub />} />
            <Route path="clientes/lista" element={<RequireModule module="clients"><Clients /></RequireModule>} />
            <Route path="clientes/novo" element={<RequireModule module="clients"><Clients startNew /></RequireModule>} />
            <Route path="clientes/c/:id" element={<RequireModule module="clients"><ClientDetail /></RequireModule>} />
            <Route path="clientes/ordens" element={<RequireModule module="orders"><Orders /></RequireModule>} />
            <Route path="clientes/orcamentos" element={<RequireModule module="quotes"><Quotes /></RequireModule>} />
            <Route path="clientes/dashboard" element={<RequireModule module="orders"><OrdersDashboard /></RequireModule>} />
            <Route path="clientes/relatorios" element={<RequirePerm perm="reports"><Reports /></RequirePerm>} />
            <Route path="tecnico" element={<RequireModule module="orders"><Technician /></RequireModule>} />
            <Route path="clientes/chamados" element={<RequireModule module="orders"><Tickets /></RequireModule>} />
            <Route path="agenda" element={<RequireModule module="agenda"><Agenda /></RequireModule>} />
            <Route path="financeiro" element={<FinanceHub />} />
            <Route path="financeiro/contas" element={<RequireModule module="finance"><Finance /></RequireModule>} />
            <Route path="financeiro/resultado" element={<RequireModule module="finance"><FinanceResultPage /></RequireModule>} />
            <Route path="financeiro/caixas" element={<RequireModule module="sales"><CashPage /></RequireModule>} />
            <Route path="financeiro/vendidos" element={<RequireModule module="sales"><SoldItemsPage /></RequireModule>} />
            <Route path="financeiro/relatorio-vendas" element={<RequireModule module="sales"><RequirePerm perm="reports"><SalesReportPage /></RequirePerm></RequireModule>} />
            <Route path="empresa" element={<CompanyHub />} />
            <Route path="empresa/dados" element={<RequirePerm perm="company"><Company /></RequirePerm>} />
            <Route path="empresa/contratos" element={<RequireModule module="contracts"><Contracts /></RequireModule>} />
            <Route path="empresa/planos" element={<Plans />} />
            <Route path="empresa/equipe" element={<RequireRole roles={['owner', 'admin']}><RequirePaid title="Equipe e permissões"><Team /></RequirePaid></RequireRole>} />
            <Route path="empresa/integracoes" element={<RequireRole roles={['owner', 'admin']}><Integrations /></RequireRole>} />
            <Route path="empresa/importar" element={<RequireRole roles={['owner', 'admin']}><SmbImport /></RequireRole>} />
            <Route path="empresa/backup" element={<RequireRole roles={['owner', 'admin']}><Backup /></RequireRole>} />
            <Route path="empresa/api" element={<RequireRole roles={['owner', 'admin']}><ApiAccess /></RequireRole>} />
            <Route path="empresa/paginas" element={<RequireRole roles={['owner', 'admin']}><CompanyPages /></RequireRole>} />
            <Route path="empresa/tipos" element={<RequirePerm perm="order_types" min="edit"><OrderTypes /></RequirePerm>} />
            <Route path="empresa/recebimentos" element={<RequireModule module="finance"><Receivables /></RequireModule>} />
            <Route path="vendas" element={<RequireModule module="sales"><SalesHubPage /></RequireModule>} />
            <Route path="vendas/caixa" element={<RequireModule module="sales"><Pos /></RequireModule>} />
            <Route path="relatorio-vendas" element={<OldSales />} />
            <Route path="vendas/relatorio" element={<Navigate to="/financeiro/relatorio-vendas" replace />} />
            <Route path="vendas/vendidos" element={<Navigate to="/financeiro/vendidos" replace />} />
            <Route path="estoque/compras" element={<RequireModule module="stock"><Purchases /></RequireModule>} />
            <Route path="delivery" element={<RequireModule module="sales"><DeliveryBoard /></RequireModule>} />
            <Route path="estoque/insumos" element={<RequireModule module="stock"><Ingredients /></RequireModule>} />
            <Route path="estoque/receitas" element={<RequireModule module="stock"><Recipes /></RequireModule>} />
            <Route path="estoque/mercado" element={<RequireModule module="stock"><MarketPurchase /></RequireModule>} />
            <Route path="metas" element={<RequirePerm perm="goals"><Goals /></RequirePerm>} />
            <Route path="estoque" element={<RequireModule module="stock"><StockHub /></RequireModule>} />
            <Route path="estoque/produtos" element={<RequireModule module="stock"><Stock /></RequireModule>} />
            <Route path="estoque/produtos/:id" element={<RequireModule module="stock"><ProductForm /></RequireModule>} />
            <Route path="estoque/etiquetas" element={<RequireModule module="stock"><Labels /></RequireModule>} />
            <Route path="empresa/planos-clientes" element={<RequireModule module="contracts"><ServicePlans /></RequireModule>} />
            <Route path="ordens" element={<Moved to="/clientes/ordens" />} />
            <Route path="orcamentos" element={<Moved to="/clientes/orcamentos" />} />
            <Route path="contratos" element={<Moved to="/empresa/contratos" />} />
            <Route path="planos" element={<Moved to="/empresa/planos" />} />
            <Route path="equipe" element={<Moved to="/empresa/equipe" />} />
            <Route path="atendimento" element={<RequireModule module="chat"><Chat /></RequireModule>} />
            <Route path="perfil" element={<Profile />} />
            <Route path="ajuda" element={<Help />} />
            <Route path="sugestoes" element={<Suggestions />} />
            <Route path="empresa/auditoria" element={<RequireRole roles={['owner', 'admin']}><Audit /></RequireRole>} />
            <Route path="admin" element={<RequirePlatformAdmin><Admin /></RequirePlatformAdmin>} />
            <Route path="admin/empresas" element={<RequirePlatformAdmin><AdminCompanies /></RequirePlatformAdmin>} />
            <Route path="admin/pedidos" element={<RequirePlatformAdmin><AdminRequests /></RequirePlatformAdmin>} />
            <Route path="admin/sugestoes" element={<RequirePlatformAdmin><AdminSuggestionsPage /></RequirePlatformAdmin>} />
            <Route path="admin/modulos-planos" element={<RequirePlatformAdmin><AdminPlanModules /></RequirePlatformAdmin>} />
            <Route path="admin/modulos-ramos" element={<RequirePlatformAdmin><AdminSegmentModules /></RequirePlatformAdmin>} />
            <Route path="admin/planos" element={<RequirePlatformAdmin><AdminBillingPage /></RequirePlatformAdmin>} />
            <Route path="admin/comunicado" element={<RequirePlatformAdmin><AdminAnnouncement /></RequirePlatformAdmin>} />
            <Route path="admin/ambiente" element={<RequirePlatformAdmin><AdminEnvironmentPage /></RequirePlatformAdmin>} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
  )
}

/** Nome, logo e endereço da API deste ambiente (Admin → Ambiente). O admin registra o domínio atual. */
function EnvironmentSync() {
  const { isPlatformAdmin } = useAuth()
  useEffect(() => {
    supabase.rpc('get_platform_environment').then(({ data }) => applyPlatform(data as Parameters<typeof applyPlatform>[0]))
  }, [])
  useEffect(() => {
    const o = window.location.origin
    if (isPlatformAdmin && (/^https:\/\//.test(o) || /^http:\/\/(localhost|127\.0\.0\.1)/.test(o))) supabase.rpc('register_app_url', { p_url: o }).then(() => undefined)
  }, [isPlatformAdmin])
  return null
}

