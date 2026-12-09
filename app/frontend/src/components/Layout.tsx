import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  Bike, Building2, Calendar, Megaphone, ChevronDown, CircleHelp, LayoutDashboard, Lightbulb, MapPinned, Lock, LogOut, Menu, MessagesSquare, Package, Search, ShieldCheck, ShoppingCart, Users, Wallet, X,
} from 'lucide-react'
import { useAuth } from '../auth/AuthProvider'
import { supabase, type Module } from '../lib/supabase'
import { PLAN_LABEL, ROLE_LABEL } from '../lib/format'
import { FreeBanner } from './Access'
import { InstallApp, OfflineBar } from './OfflineBar'
import { Assistant } from './Assistant'
import { BrandLogo, BrandMark } from '../lib/brand'
import { appName } from '../lib/env'
import { Avatar, ThemeSwitch } from './UserBits'
import { useChatCounts } from '../lib/notify'
import { CommandPalette } from './CommandPalette'
import { useFeedbackCounts } from './Feedback'
import { ErrorBoundary } from './ErrorBoundary'
import { allowed, Kbd, quickActions } from '../lib/shortcuts'

type Item = { to: string; label: string; icon: typeof LayoutDashboard; module?: Module; anyOf?: Module[]; techOnly?: boolean }
type Sub = { to: string; label: string; show: boolean }

// Menu enxuto: cada módulo abre uma página de atalhos com as subpáginas.
const NAV: Item[] = [
  { to: '/', label: 'Central', icon: LayoutDashboard },
  { to: '/clientes', label: 'Clientes', icon: Users, anyOf: ['clients', 'orders', 'quotes'] },
  { to: '/agenda', label: 'Agenda', icon: Calendar, module: 'agenda' },
  { to: '/tecnico', label: 'Minha agenda', icon: MapPinned, module: 'orders', techOnly: true },
  { to: '/estoque', label: 'Estoque', icon: Package, module: 'stock' },
  { to: '/vendas', label: 'Frente de caixa', icon: ShoppingCart, module: 'sales' },
  { to: '/delivery', label: 'Delivery', icon: Bike, module: 'sales' },
  { to: '/financeiro', label: 'Financeiro', icon: Wallet, anyOf: ['finance', 'sales'] },
  { to: '/atendimento', label: 'Atendimento', icon: MessagesSquare, module: 'chat' },
  { to: '/empresa', label: 'Empresa', icon: Building2 },
]

export default function Layout() {
  const { profile, current, memberships, selectTenant, access, isFree, isPlatformAdmin, signOut, segment, perm, can, rules } = useAuth()
  const fr = useFeedbackCounts()
  const navigate = useNavigate()
  const [palette, setPalette] = useState(false)
  const [openSub, setOpenSub] = useState<Record<string, boolean>>({})
  // comércio: Estoque vem logo depois da Central e entra na barra do celular no lugar da Agenda
  const MOBILE_TABS = segment.delivery ? ['/', '/delivery', '/vendas', '/estoque'] : segment.retail ? ['/', '/vendas', '/estoque', '/clientes'] : ['/', '/clientes', '/tecnico', '/agenda']
  const [drawer, setDrawer] = useState(false)
  const location = useLocation()
  const chatOn = access('chat') === 'view' || access('chat') === 'edit'
  const counts = useChatCounts(current?.tenant.id, chatOn)
  // mensagens não lidas do chat interno da equipe
  const [teamUnread, setTeamUnread] = useState(0)
  useEffect(() => {
    if (!current || !chatOn) return
    const f = () => supabase.rpc('team_unread', { p_tenant: current.tenant.id }).then(({ data }) => setTeamUnread(Number(data) || 0), () => {})
    f(); const id = window.setInterval(f, 20000); return () => window.clearInterval(id)
  }, [current, chatOn])
  const wide = location.pathname.startsWith('/atendimento')

  const base = NAV.filter((i) => i.to !== '/delivery' || segment.delivery)
  const by = (to: string) => base.find((i) => i.to === to)
  const first = segment.delivery ? ['/', '/delivery', '/vendas', '/estoque'] : segment.retail ? ['/', '/vendas', '/estoque'] : []
  const nav = first.length ? [...first.map(by).filter((i): i is Item => !!i), ...base.filter((i) => !first.includes(i.to) && i.to !== '/tecnico')] : base
  // "Minha agenda" só aparece no menu para quem foi cadastrado como técnico
  const isTech = !!current?.is_technician
  const items = nav.filter((i) => (!i.techOnly || isTech) && (!i.module || access(i.module) !== 'none') && (!i.anyOf || i.anyOf.some((m) => access(m) !== 'none')))
  // barra do celular: 4 atalhos (os preferidos do ramo, completando com os próximos do menu)
  const mobileTabs = [...items.filter((i) => MOBILE_TABS.includes(i.to)), ...items.filter((i) => !MOBILE_TABS.includes(i.to) && i.to !== '/empresa')].slice(0, 4)
  const isLocked = (i: Item) => (i.module ? access(i.module) === 'locked' : false)

  // atalhos de teclado: Ctrl/⌘+K abre a busca; F2…F10 abrem as ações rápidas
  useEffect(() => {
    const actions = quickActions(!!segment.retail, segment.orderLabel).filter((a) => a.key && allowed(a, access))
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return // a tela atual já usou a tecla (ex.: atalhos da frente de caixa)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true); return }
      const a = actions.find((x) => x.key === e.key)
      if (a && !e.ctrlKey && !e.altKey && !e.metaKey && !document.querySelector('[role=dialog]')) { e.preventDefault(); navigate(a.to) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [segment, access, navigate])

  const ok = (m: Module) => { const l = access(m); return l !== 'none' && l !== 'locked' }
  const admin = can('owner', 'admin')
  const SUBS: Record<string, Sub[]> = {
    '/clientes': [
      { to: '/clientes/lista', label: 'Lista de clientes', show: ok('clients') },
      { to: '/clientes/ordens', label: segment.orderPlural, show: ok('orders') },
      { to: '/clientes/orcamentos', label: 'Orçamentos', show: ok('quotes') },
      { to: '/clientes/chamados', label: 'Chamados', show: ok('orders') },
      { to: '/clientes/relatorios', label: 'Relatórios', show: perm('reports') !== 'none' },
    ],
    '/estoque': [
      { to: '/estoque/produtos', label: segment.delivery ? 'Cardápio' : 'Produtos', show: ok('stock') },
      { to: '/estoque/etiquetas', label: 'Etiquetas', show: ok('stock') },
      { to: '/estoque/compras', label: 'Compras', show: ok('stock') },
      { to: '/estoque/insumos', label: 'Insumos', show: ok('stock') && !!segment.delivery },
      { to: '/estoque/receitas', label: 'Fichas técnicas', show: ok('stock') && !!segment.delivery },
      { to: '/estoque/mercado', label: 'Compra no mercado', show: ok('stock') && !!segment.delivery },
    ],
    '/vendas': [
      { to: '/vendas/caixa', label: 'Vender (caixa)', show: ok('sales') },
      { to: '/vendas/caixa?abrir=vendas', label: 'Vendas e devoluções', show: ok('sales') },
      { to: '/vendas/caixa?abrir=vales', label: 'Vales-compra', show: ok('sales') },
    ],
    '/financeiro': [
      { to: '/financeiro/contas', label: 'Contas a pagar e receber', show: ok('finance') },
      { to: '/financeiro/resultado', label: 'Resultado e lucro', show: ok('finance') },
      { to: '/financeiro/caixas', label: 'Caixas', show: ok('sales') },
      { to: '/financeiro/vendidos', label: 'Produtos vendidos', show: ok('sales') },
      { to: '/financeiro/relatorio-vendas', label: 'Relatório de vendas', show: ok('sales') && perm('reports') !== 'none' },
    ],
    '/empresa': [
      { to: '/empresa/dados', label: 'Dados da empresa', show: perm('company') !== 'none' },
      { to: '/empresa/equipe', label: 'Equipe', show: admin },
      { to: '/empresa/contratos', label: 'Contratos', show: ok('contracts') },
      { to: '/metas', label: 'Metas e comissões', show: perm('goals') !== 'none' },
      { to: '/empresa/planos', label: 'Meu plano', show: true },
      { to: '/empresa/integracoes', label: 'Integrações', show: admin },
      { to: '/empresa/paginas', label: 'Páginas e ramos', show: admin },
    ],
  }
  const MAIN = segment.retail ? ['/', '/delivery', '/vendas', '/estoque', '/clientes', '/atendimento'] : ['/', '/clientes', '/agenda', '/tecnico', '/atendimento']
  const groups = [
    { title: 'Principal', list: items.filter((i) => MAIN.includes(i.to)) },
    { title: 'Gestão', list: items.filter((i) => !MAIN.includes(i.to)) },
  ].filter((g) => g.list.length)

  const linkCls = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
      isActive ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100'
    }`

  const Sidebar = (
    <div className="flex h-full flex-col gap-3 overflow-y-auto p-4">
      <div className="px-1">
        <BrandMark size={34} />
      </div>
      {/* cartão da pessoa e da empresa */}
      <NavLink to="/perfil" onClick={() => setDrawer(false)} data-testid="profile-card" className="block rounded-2xl shadow-md transition hover:shadow-lg">
        <span className="relative block overflow-hidden rounded-2xl p-3.5 text-white" style={{ background: 'linear-gradient(135deg, #1d4ed8 0%, #2f6fed 45%, #6a4ce2 100%)' }}>
        <span aria-hidden className="pointer-events-none absolute -right-6 -top-8 h-24 w-24 rounded-full" style={{ background: 'rgb(255 255 255 / 0.12)' }} />
        <span aria-hidden className="pointer-events-none absolute -bottom-10 right-8 h-20 w-20 rounded-full" style={{ background: 'rgb(255 255 255 / 0.08)' }} />
        <span className="relative flex items-center gap-3">
          <Avatar src={profile?.avatar_url} name={profile?.full_name || profile?.email} size={42} className="ring-2 ring-white/30" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold" style={{ color: '#fff' }}>{profile?.full_name || profile?.email}</span>
            <span className="mt-0.5 inline-block rounded-full px-2 py-px text-[10px] font-semibold" style={{ background: 'rgb(255 255 255 / 0.2)', color: '#fff' }}>{current ? ROLE_LABEL[current.role] : ''}</span>
          </span>
        </span>
        <span className="relative mt-2.5 flex items-center gap-1.5 text-[11px]" style={{ color: 'rgb(255 255 255 / 0.85)' }}>
          {current?.tenant.logo ? <img src={current.tenant.logo} alt="" className="h-4 w-4 rounded object-contain" style={{ background: '#fff' }} /> : <Building2 size={12} />}
          <span className="truncate">{current?.tenant.name}</span>
          {current && <span className="ml-auto shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold" style={{ background: isFree ? '#fbbf24' : 'rgb(255 255 255 / 0.2)', color: isFree ? '#78350f' : '#fff' }}>{PLAN_LABEL[current.tenant.plan]}</span>}
        </span>
        </span>
      </NavLink>

      <button type="button" onClick={() => { setDrawer(false); setPalette(true) }} data-testid="search-open"
        className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500 transition hover:border-brand-500 hover:bg-white">
        <Search size={16} /> <span className="flex-1 text-left">Buscar…</span> <span className="hidden gap-0.5 lg:flex"><Kbd>Ctrl</Kbd><Kbd>K</Kbd></span>
      </button>

      {memberships.length > 1 ? (
        <select
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          value={current?.tenant.id}
          onChange={(e) => selectTenant(e.target.value)}
          aria-label="Empresa"
        >
          {memberships.map((m) => (
            <option key={m.tenant.id} value={m.tenant.id}>{m.tenant.name}</option>
          ))}
        </select>
      ) : null}

      <nav className="flex flex-1 flex-col gap-1">
        {groups.map((g) => (
          <div key={g.title} className="flex flex-col gap-0.5">
            <p className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">{g.title}</p>
            {g.list.map((i) => {
              const subs = (SUBS[i.to] ?? []).filter((x) => x.show)
              const inside = i.to !== '/' && location.pathname.startsWith(i.to)
              const expanded = subs.length > 0 && (openSub[i.to] ?? inside)
              return (
                <div key={i.to}>
                  <div className="relative">
                    <NavLink to={i.to} end={i.to === '/'} className={linkCls} onClick={() => setDrawer(false)}>
                      <i.icon size={18} /> <span className="flex-1">{i.label}</span>
                      {isLocked(i) && <Lock size={14} className="text-slate-400" aria-label="Requer plano" />}
                      {i.to === '/atendimento' && teamUnread > 0 && <span className="rounded-full bg-violet-600 px-1.5 text-[11px] font-semibold text-white" title="Mensagens da equipe" data-testid="team-badge">{teamUnread}</span>}
                      {i.to === '/atendimento' && counts && (counts.waiting + counts.unread > 0) && (
                        <span className="flex items-center gap-1" data-testid="chat-badge">
                          {counts.waiting > 0 && <span className="rounded-full bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-800" title="Na espera">{counts.waiting}</span>}
                          {counts.unread > 0 && <span className="relative rounded-full bg-emerald-600 px-1.5 text-[11px] font-semibold text-white" title="Não lidas"><span className="absolute inset-0 animate-ping rounded-full bg-emerald-500 opacity-40" />{counts.unread}</span>}
                        </span>
                      )}
                      {subs.length > 0 && <span className="w-5" />}
                    </NavLink>
                    {subs.length > 0 && (
                      <button type="button" aria-label={expanded ? `Recolher ${i.label}` : `Expandir ${i.label}`} aria-expanded={expanded} data-testid={`sub-toggle-${i.to.slice(1)}`}
                        onClick={() => setOpenSub((o) => ({ ...o, [i.to]: !expanded }))}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700">
                        <ChevronDown size={15} className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
                      </button>
                    )}
                  </div>
                  {expanded && (
                    <div className="mb-1 ml-5 mt-0.5 flex flex-col border-l border-slate-200 pl-2">
                      {subs.map((x) => (
                        <NavLink key={x.to} to={x.to} end onClick={() => setDrawer(false)}
                          className={({ isActive }) => { const on = isActive && (x.to.includes('?') ? location.search === x.to.slice(x.to.indexOf('?')) : !location.search.includes('abrir=')); return `rounded-md px-2.5 py-1.5 text-[13px] transition ${on ? 'bg-brand-50 font-medium text-brand-700' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'}` }}>
                          {x.label}
                        </NavLink>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ))}
        {isPlatformAdmin && (
          <>
          <NavLink to={fr.admin_unread > 0 ? "/admin/sugestoes" : "/admin"} end={false} className={linkCls} onClick={() => setDrawer(false)} data-testid="nav-admin">
            <ShieldCheck size={18} /> Admin da plataforma
            {fr.admin_unread > 0 && <span className="ml-auto rounded-full bg-brand-600 px-1.5 py-0.5 text-[10px] font-semibold text-white" title="Sugestões sem resposta" data-testid="nav-admin-fr">{fr.admin_unread}</span>}
          </NavLink>
          {location.pathname.startsWith('/admin') && (
            <div className="mb-1 ml-5 flex flex-col gap-0.5 border-l border-slate-200 pl-3" data-testid="nav-admin-subs">
              {([['/admin/empresas', 'Empresas'], ['/admin/pedidos', 'Pedidos de plano'], ['/admin/sugestoes', 'Sugestões'], ['/admin/modulos-planos', 'Módulos por plano'], ['/admin/modulos-ramos', 'Módulos por ramo'], ['/admin/planos', 'Planos e cobrança'], ['/admin/comunicado', 'Comunicado geral'], ['/admin/ambiente', 'Ambiente e marca']] as const).map(([to, l]) => (
                <NavLink key={to} to={to} onClick={() => setDrawer(false)} className={({ isActive }) => `rounded-md px-2.5 py-1.5 text-[13px] transition ${isActive ? 'bg-brand-50 font-medium text-brand-700' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'}`}>{l}</NavLink>
              ))}
            </div>
          )}
          </>
        )}
      </nav>

      <div className="border-t border-slate-200 pt-3">
        <div className="px-1"><ThemeSwitch compact /></div>
        <NavLink to="/sugestoes" onClick={() => setDrawer(false)} className="mt-2 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100" data-testid="nav-suggestions">
          <Lightbulb size={16} /> Sugestões de melhoria
          {fr.my_unread > 0 && <span className="ml-auto rounded-full bg-brand-600 px-1.5 py-0.5 text-[10px] font-semibold text-white" data-testid="nav-suggestions-badge">{fr.my_unread}</span>}
        </NavLink>
        <InstallApp className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100" />
        <NavLink to="/ajuda" onClick={() => setDrawer(false)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100">
          <CircleHelp size={16} /> Ajuda e suporte
        </NavLink>
        <button onClick={signOut} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100">
          <LogOut size={16} /> Sair
        </button>
      </div>
    </div>
  )

  return (
    <div className="min-h-full lg:flex">
      {/* Desktop: barra lateral fixa */}
      <aside className="hidden w-64 shrink-0 border-r border-slate-200 bg-white lg:fixed lg:inset-y-0 lg:block">
        {Sidebar}
      </aside>

      {/* Celular: barra superior */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur lg:hidden">
        <span className="flex min-w-0 items-center gap-2">
          <BrandLogo size={30} />
          <span className="truncate font-semibold">{current?.tenant.name ?? appName()}</span>
        </span>
        <span className="flex items-center gap-1">
          <button onClick={() => setPalette(true)} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Buscar"><Search size={20} /></button>
          <button onClick={() => setDrawer(true)} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Abrir menu">
            <Menu size={22} />
          </button>
        </span>
      </header>

      {/* Celular: menu lateral deslizante */}
      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden" onClick={() => setDrawer(false)}>
          <div className="absolute inset-0 bg-slate-900/40" />
          <aside className="absolute inset-y-0 right-0 w-72 max-w-[85vw] bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
            <button onClick={() => setDrawer(false)} className="absolute right-3 top-3 rounded-lg p-2 hover:bg-slate-100" aria-label="Fechar menu">
              <X size={20} />
            </button>
            {Sidebar}
          </aside>
        </div>
      )}

      <main className="pb-safe w-full min-w-0 lg:ml-64 lg:w-[calc(100%-16rem)]">
        <OfflineBar />
        <FreeBanner />
        {rules.announcement && <Announcement a={rules.announcement} />}
        {wide ? <div className="p-0 sm:p-3 lg:p-4"><ErrorBoundary key={location.pathname}><Outlet /></ErrorBoundary></div> : (
          <div className="mx-auto max-w-6xl p-4 sm:p-6 lg:p-8">
            <ErrorBoundary key={location.pathname}><Outlet /></ErrorBoundary>
          </div>
        )}
      </main>

      {!wide && <Assistant />}
      <CommandPalette open={palette} onClose={() => setPalette(false)} />

      {/* Celular: barra inferior de navegação */}
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
        {mobileTabs
          .map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                `flex flex-col items-center gap-0.5 py-2 text-[11px] ${isActive ? 'text-brand-600' : 'text-slate-500'}`
              }
            >
              <Icon size={22} />
              {label.split(' ')[0]}
            </NavLink>
          ))}
        <button
          onClick={() => setDrawer(true)}
          className={`flex flex-col items-center gap-0.5 py-2 text-[11px] ${
            mobileTabs.some(({ to: t }) => (t === '/' ? location.pathname === '/' : location.pathname.startsWith(t))) ? 'text-slate-500' : 'text-brand-600'
          }`}
        >
          <Menu size={22} /> Mais
        </button>
      </nav>
    </div>
  )
}

/** Comunicado do admin da plataforma para todas as empresas (some ao fechar, volta se o texto mudar). */
function Announcement({ a }: { a: { text: string; level: 'info' | 'warning' | 'success' } }) {
  const key = `zh.ann.${[...a.text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)}`
  const [hidden, setHidden] = useState(() => { try { return sessionStorage.getItem(key) === '1' } catch { return false } })
  if (hidden) return null
  const tone = a.level === 'warning' ? 'bg-amber-50 text-amber-900 border-amber-200' : a.level === 'success' ? 'bg-emerald-50 text-emerald-900 border-emerald-200' : 'bg-sky-50 text-sky-900 border-sky-200'
  return (
    <div className={`flex items-start gap-2 border-b px-4 py-2.5 text-sm ${tone}`} role="status" data-testid="announcement">
      <Megaphone size={16} className="mt-0.5 shrink-0" />
      <span className="flex-1">{a.text}</span>
      <button onClick={() => { setHidden(true); try { sessionStorage.setItem(key, '1') } catch { /* */ } }} className="rounded p-0.5 opacity-60 hover:opacity-100" aria-label="Fechar aviso"><X size={15} /></button>
    </div>
  )
}
