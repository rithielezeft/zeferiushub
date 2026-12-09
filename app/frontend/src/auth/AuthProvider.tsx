import { applyTheme, storedTheme } from '../lib/theme'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { composeSegment, segmentModules, segmentOf, type Segment } from '../lib/segments'
import { clearOfflineData } from '../lib/offline'
import { supabase, type ItemKey, type Level, type Membership, type Module, type PermKey, type Profile, type Role } from '../lib/supabase'

const TENANT_KEY = 'gestao.tenant'
const store = {
  get: (k: string) => { try { return localStorage.getItem(k) } catch { return null } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* sem armazenamento */ } },
  del: (k: string) => { try { localStorage.removeItem(k) } catch { /* sem armazenamento */ } },
}

/** Módulos liberados no plano grátis (igual à função tenant_module_enabled do banco). */
export const FREE_MODULES: Module[] = ['clients', 'orders', 'contracts', 'quotes']

/** Regras do admin da plataforma: módulos por plano e por ramo, e o comunicado geral. */
export interface PlatformRules {
  plan_modules: Record<string, Module[]>
  segment_modules: Record<string, Module[]>
  announcement: { text: string; level: 'info' | 'warning' | 'success'; until: string | null } | null
}
const DEFAULT_RULES: PlatformRules = { plan_modules: { gratis: FREE_MODULES }, segment_modules: {}, announcement: null }

/** 'locked' = o plano da empresa não inclui o módulo (mostrar oferta de plano). */
export type Access = Level | 'locked'

interface AuthState {
  session: Session | null
  profile: Profile | null
  memberships: Membership[]
  current: Membership | null
  loading: boolean
  isPlatformAdmin: boolean
  can: (...roles: Role[]) => boolean
  /** Acesso do usuário logado a um módulo, combinando papel, permissões e plano. */
  access: (module: Module) => Access
  /** Itens e configurações (valores da Central, relatórios, dados da empresa…). */
  perm: (key: ItemKey) => Level
  /** Empresa no plano grátis (admin da plataforma nunca é limitado). */
  isFree: boolean
  /** teste grátis de um plano pago (status trial): até quando */
  trialUntil: string | null
  /** Recursos que só existem em planos pagos (enviar orçamento, equipe…). */
  hasPaidPlan: boolean
  /** Ramo de atividade da empresa atual (adapta nomes e campos). */
  segment: Segment
  /** Regras do admin (módulos por plano/ramo, comunicado). */
  rules: PlatformRules
  reloadRules: () => void
  selectTenant: (tenantId: string) => void
  refresh: () => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [memberships, setMemberships] = useState<Membership[]>([])
  const [tenantId, setTenantId] = useState<string | null>(() => store.get(TENANT_KEY))
  const [loading, setLoading] = useState(true)
  const [effective, setEffective] = useState<Partial<Record<PermKey, Level>> | null>(null)
  const [rules, setRules] = useState<PlatformRules>(DEFAULT_RULES)
  const reloadRules = useCallback(() => {
    supabase.rpc('platform_public_rules').then(({ data, error }) => {
      if (error || !data) return
      const r = data as Partial<PlatformRules>
      setRules({ plan_modules: r.plan_modules ?? DEFAULT_RULES.plan_modules, segment_modules: r.segment_modules ?? {}, announcement: r.announcement ?? null })
    })
  }, [])
  useEffect(() => { if (session) reloadRules() }, [session, reloadRules])

  const load = useCallback(async (s: Session | null) => {
    if (!s) {
      setProfile(null)
      setMemberships([])
      return
    }
    const [p, m] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', s.user.id).maybeSingle(),
      supabase
        .from('memberships')
        .select('role, permissions, is_technician, tenant:tenants(id,name,plan,status,trial_ends_at,plan_paid_until,protected,segment,logo,extra_segments,module_overrides,page_settings,cash_settings,pos_settings,code_mode)')
        .eq('user_id', s.user.id)
        .order('created_at'),
    ])
    const prof = (p.data as Profile) ?? null
    setProfile(prof)
    // o tema escolhido pela pessoa acompanha a conta em qualquer aparelho
    if (prof?.theme && prof.theme !== storedTheme()) applyTheme(prof.theme)
    setMemberships(((m.data ?? []) as unknown as Membership[]).filter((x) => x.tenant))
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session)
      await load(data.session)
      setLoading(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s)
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') {
        // adia para fora do callback (recomendação do supabase-js)
        setTimeout(() => load(s), 0)
      }
    })
    return () => sub.subscription.unsubscribe()
  }, [load])

  // último acesso (admin da plataforma vê): avisa ao entrar, a cada 5 min e quando a aba volta ao foco
  const uid = session?.user?.id
  useEffect(() => {
    if (!uid) return
    const touch = () => { if (document.visibilityState === 'visible') supabase.rpc('touch_last_seen').then(() => {}, () => {}) }
    touch()
    const id = window.setInterval(touch, 300_000)
    document.addEventListener('visibilitychange', touch)
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', touch) }
  }, [uid])

  const current = useMemo(
    () => memberships.find((m) => m.tenant.id === tenantId) ?? memberships[0] ?? null,
    [memberships, tenantId],
  )

  // permissões efetivas (pessoa ou setor), calculadas pelo banco — a mesma regra do RLS
  // e reconsulta a cada 30 s e quando a aba volta ao foco: mudanças do dono valem sem precisar sair e entrar
  useEffect(() => {
    setEffective(null)
    if (!current || current.role === 'owner' || current.role === 'admin') return
    let last = ''
    const fetchPerms = () => supabase.rpc('my_permissions', { p_tenant: current.tenant.id }).then(({ data }) => {
      const next = JSON.stringify(data ?? {})
      if (next !== last) { last = next; setEffective((data as Record<PermKey, Level>) ?? {}) }
    })
    fetchPerms()
    const id = window.setInterval(fetchPerms, 30_000)
    const onFocus = () => { if (document.visibilityState === 'visible') fetchPerms() }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => { window.clearInterval(id); window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus) }
  }, [current])

  const isPlatformAdmin = !!profile?.is_platform_admin
  const isFree = !!current && current.tenant.plan === 'gratis' && !isPlatformAdmin
  const blocked = !!current && ['suspended', 'cancelled'].includes(current.tenant.status) && !isPlatformAdmin

  const segment = useMemo(() => composeSegment(current?.tenant.segment, current?.tenant.extra_segments), [current])
  // páginas que os ramos da empresa mostram: o admin pode mudar o padrão de cada ramo
  const segmentMods = useMemo(() => {
    const ids = [current?.tenant.segment || 'geral', ...((current?.tenant.extra_segments as string[] | null) ?? [])]
    return new Set(ids.flatMap((id) => rules.segment_modules[id] ?? segmentModules(segmentOf(id))))
  }, [current, rules])

  const access = (module: Module): Access => {
    if (!current) return 'none'
    if (blocked) return 'locked'
    // liberação ou bloqueio feito pelo admin da plataforma para esta empresa vale mais que o plano
    const override = (current.tenant as { module_overrides?: Record<string, boolean> }).module_overrides?.[module]
    if (override === false && !isPlatformAdmin) return 'locked'
    // página que o ramo não usa (ex.: OS numa loja de roupas) some, a não ser que a empresa ou o admin tenha ligado
    const chosen = current.tenant.page_settings?.[module]
    if (override !== true && !(chosen ?? segmentMods.has(module))) return 'none'
    // o plano libera só os módulos que o admin marcou para ele (plano fora da lista libera todos)
    const planMods = rules.plan_modules[current.tenant.plan]
    if (!isPlatformAdmin && planMods && !planMods.includes(module) && override !== true) return 'locked'
    if (isPlatformAdmin || current.role === 'owner' || current.role === 'admin') return 'edit'
    return effective?.[module] ?? current.permissions?.[module] ?? (module === 'finance' ? 'none' : 'edit')
  }

  const perm = (key: ItemKey): Level => {
    if (!current || blocked) return 'none'
    if (isPlatformAdmin || current.role === 'owner' || current.role === 'admin') return 'edit'
    return effective?.[key] ?? 'none'
  }

  const value: AuthState = {
    session,
    profile,
    memberships,
    current,
    loading: loading || (!!current && current.role === 'member' && effective === null),
    isPlatformAdmin,
    can: (...roles) => !!current && roles.includes(current.role),
    access,
    perm,
    isFree,
    trialUntil: current && current.tenant.status === 'trial' && current.tenant.plan !== 'gratis' && !current.tenant.plan_paid_until ? current.tenant.trial_ends_at : null,
    hasPaidPlan: !isFree && !blocked,
    segment,
    rules,
    reloadRules,
    selectTenant: (id) => {
      store.set(TENANT_KEY, id)
      setTenantId(id)
    },
    refresh: () => load(session),
    signOut: async () => {
      store.del(TENANT_KEY)
      await supabase.auth.signOut()
      clearOfflineData()
    },
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth precisa estar dentro de <AuthProvider>')
  return ctx
}
