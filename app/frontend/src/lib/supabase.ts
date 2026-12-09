import { createClient } from '@supabase/supabase-js'
import { getEnv } from './env'
import { offlineFetch, setTokenProvider, startOffline } from './offline'

// a configuração já foi lida em main.tsx (config.json, tela de configuração ou .env) antes deste módulo carregar
const { supabaseUrl: url, supabaseKey: key } = getEnv()
if (!url || !key) throw new Error('Ambiente sem configuração do Supabase')

export const supabase = createClient(url, key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  // sem internet: leituras vêm da cópia do aparelho e alterações entram na fila (lib/offline.ts)
  global: { fetch: offlineFetch },
})
setTokenProvider(async () => (await supabase.auth.getSession()).data.session?.access_token ?? null)
startOffline()

export type Role = 'owner' | 'admin' | 'member'
export type Plan = 'gratis' | 'inicial' | 'profissional' | 'negocios' | 'empresarial'
export type TenantStatus = 'trial' | 'active' | 'suspended' | 'cancelled'

export interface Profile {
  id: string
  email: string
  full_name: string | null
  phone: string | null
  is_platform_admin: boolean
  avatar_url?: string | null
  theme?: 'light' | 'dark' | 'system' | null
}

export interface Tenant {
  id: string
  name: string
  plan: Plan
  status: TenantStatus
  trial_ends_at: string | null
  plan_paid_until?: string | null
  protected: boolean
  segment: string
  logo?: string | null
  extra_segments?: string[]
  module_overrides?: Record<string, boolean>
  /** Páginas escolhidas pela empresa (somam ou tiram páginas do padrão do ramo). */
  page_settings?: Record<string, boolean>
  cash_settings?: Partial<import('./cash').CashSettings>
  pos_settings?: Partial<import('./pos').PosSettings>
  /** código dos novos produtos: manual, ean (grande automático) ou seq (1, 2, 3…) */
  code_mode?: 'manual' | 'ean' | 'seq'
}

export type Module = 'clients' | 'quotes' | 'orders' | 'contracts' | 'agenda' | 'finance' | 'stock' | 'sales' | 'chat'
export type Level = 'none' | 'view' | 'edit'
/** Itens e configurações liberáveis por pessoa ou setor (além dos módulos). */
export type ItemKey = 'kpis' | 'reports' | 'goals' | 'company' | 'order_types' | 'contract_templates'
export type PermKey = Module | ItemKey

export interface Membership {
  role: Role
  is_technician?: boolean
  permissions: Partial<Record<Module, Level>>
  tenant: Tenant
}

export interface Client {
  id: string
  tenant_id: string
  name: string
  phone: string | null
  email: string | null
  document: string | null
  address: string | null
  notes: string | null
  created_at: string
}
