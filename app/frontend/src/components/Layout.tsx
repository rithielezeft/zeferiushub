import { useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  Building2, Calendar, CircleHelp, LayoutDashboard, MapPinned, Lock, LogOut, Menu, MessagesSquare, Package, ShieldCheck, ShoppingCart, Users, Wallet, X,
} from 'lucide-react'
import { useAuth } from '../auth/AuthProvider'
import type { Module } from '../lib/supabase'
import { PLAN_LABEL, ROLE_LABEL } from '../lib/format'
import { FreeBanner } from './Access'
import { Assistant } from './Assistant'
import { BrandLogo, BrandMark } from '../lib/brand'
import { appName } from '../lib/env'
import { Avatar, ThemeSwitch } from './UserBits'
import { useChatCounts } from '../lib/notify'

type Item = { to: string; label: string; icon: typeof LayoutDashboard; module?: Module; anyOf?: Module[]; techOnly?: boolean }

// Menu enxuto: cada módulo abre uma página de atalhos com as subpáginas.
const NAV: Item[] = [
  { to: '/', label: 'Central', icon: LayoutDashboard },
  { to: '/clientes', label: 'Clientes', icon: Users, anyOf: ['clients', 'orders', 'quotes'] },
  { to: '/agenda', label: 'Agenda', icon: Calendar, module: 'agenda' },
  { to: '/tecnico', label: 'Minha agenda', icon: MapPinned, module: 'orders', techOnly: true },
  { to: '/estoque', label: 'Estoque', icon: Package, module: 'stock' },
  { to: '/vendas', label: 'Frente de caixa', icon: ShoppingCart, module: 'sales' },
  { to: '/financeiro', label: 'Financeiro', icon: Wallet, module: 'finance' },
  { to: '/atendimento', label: 'Atendimento', icon: MessagesSquare, module: 'chat' },
  { to: '/empresa', label: 'Empresa', icon: Building2 },
]

export default function Layout() {
  const { profile, current, memberships, selectTenant, access, isFree, isPlatformAdmin, signOut, segment } = useAuth()
  // comércio: Estoque vem logo depois da Central e entra na barra do celular no lugar da Agenda
  const MOBILE_TABS = segment.retail ? ['/', '/vendas', '/estoque', '/clientes'] : ['/', '/clientes', '/tecnico', '/agenda']
  const [drawer, setDrawer] = useState(false)
  const location = useLocation()
  const chatOn = access('chat') === 'view' || access('chat') === 'edit'
  const counts = useChatCounts(current?.tenant.id, chatOn)
  const wide = location.pathname.startsWith('/atendimento')

  const nav = segment.retail ? [NAV[0], NAV[5], NAV[4], ...NAV.filter((_, i) => ![0, 3, 4, 5].includes(i))] : NAV
  // "Minha agenda" só aparece no menu para quem foi cadastrado como técnico
  const isTech = !!current?.is_technician
  const items = nav.filter((i) => (!i.techOnly || isTech) && (!i.module || access(i.module) !== 'none') && (!i.anyOf || i.anyOf.some((m) => access(m) !== 'none')))
  // barra do celular: 4 atalhos (os preferidos do ramo, completando com os próximos do menu)
  const mobileTabs = [...items.filter((i) => MOBILE_TABS.includes(i.to)), ...items.filter((i) => !MOBILE_TABS.includes(i.to) && i.to !== '/empresa')].slice(0, 4)
  const isLocked = (i: Item) => (i.module ? access(i.module) === 'locked' : false)

  const linkCls = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
      isActive ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100'
    }`

  const Sidebar = (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-4">
      <div className="px-1">
        <BrandMark size={38} />
      </div>
      {current?.tenant.logo && (
        <div className="-mt-1 flex items-center gap-2 px-1">
          <img src={current.tenant.logo} alt="" className="h-7 w-7 rounded-md object-contain" />
          <span className="truncate text-sm font-medium text-slate-600">{current.tenant.name}</span>
        </div>
      )}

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
      ) : (
        <div className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-medium">{current?.tenant.name}</div>
      )}

      <nav className="flex flex-1 flex-col gap-1">
        {items.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.to === '/'} className={linkCls} onClick={() => setDrawer(false)}>
            <i.icon size={18} /> <span className="flex-1">{i.label}</span>
            {isLocked(i) && <Lock size={14} className="text-slate-400" aria-label="Requer plano" />}
            {i.to === '/atendimento' && counts && (counts.waiting + counts.unread > 0) && (
              <span className="flex items-center gap-1" data-testid="chat-badge">
                {counts.waiting > 0 && <span className="rounded-full bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-800" title="Na espera">{counts.waiting}</span>}
                {counts.unread > 0 && <span className="relative rounded-full bg-emerald-600 px-1.5 text-[11px] font-semibold text-white" title="Não lidas"><span className="absolute inset-0 animate-ping rounded-full bg-emerald-500 opacity-40" />{counts.unread}</span>}
              </span>
            )}
            {i.to === '/empresa' && current && <span className={`rounded-full px-2 py-0.5 text-[11px] ${isFree ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'}`}>{PLAN_LABEL[current.tenant.plan]}</span>}
          </NavLink>
        ))}
        {isPlatformAdmin && (
          <NavLink to="/admin" className={linkCls} onClick={() => setDrawer(false)}>
            <ShieldCheck size={18} /> Admin da plataforma
          </NavLink>
        )}
      </nav>

      <div className="border-t border-slate-200 pt-3">
        <NavLink to="/perfil" onClick={() => setDrawer(false)} className="flex items-center gap-2 rounded-lg px-1 py-1 hover:bg-slate-100">
          <Avatar src={profile?.avatar_url} name={profile?.full_name || profile?.email} size={34} />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{profile?.full_name || profile?.email}</span>
            <span className="block text-xs text-slate-500">{current ? ROLE_LABEL[current.role] : ''} · Meu perfil</span>
          </span>
        </NavLink>
        <div className="mt-2 px-1"><ThemeSwitch compact /></div>
        <NavLink to="/ajuda" onClick={() => setDrawer(false)} className="mt-2 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100">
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
        <button onClick={() => setDrawer(true)} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Abrir menu">
          <Menu size={22} />
        </button>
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
        <FreeBanner />
        {wide ? <div className="p-0 sm:p-3 lg:p-4"><Outlet /></div> : (
          <div className="mx-auto max-w-6xl p-4 sm:p-6 lg:p-8">
            <Outlet />
          </div>
        )}
      </main>

      {!wide && <Assistant />}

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
