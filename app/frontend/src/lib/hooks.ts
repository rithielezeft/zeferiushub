import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import { useAuth } from '../auth/AuthProvider'

export interface Option {
  id: string
  name: string
  phone?: string | null
}

/** Clientes da empresa atual (para selects). */
export function useClientOptions() {
  const { current } = useAuth()
  const [clients, setClients] = useState<Option[]>([])
  const reload = useCallback(async () => {
    if (!current) return
    const { data } = await supabase.from('clients').select('id, name, phone').eq('tenant_id', current.tenant.id).order('name').limit(500)
    setClients((data as Option[]) ?? [])
  }, [current])
  useEffect(() => { reload() }, [reload])
  return { clients, reload }
}

/** Pessoas da equipe (para "responsável"). */
export function useMembers() {
  const { current } = useAuth()
  const [members, setMembers] = useState<Option[]>([])
  useEffect(() => {
    if (!current) return
    ;(async () => {
      const { data: ms } = await supabase.from('memberships').select('user_id').eq('tenant_id', current.tenant.id)
      const ids = (ms ?? []).map((m: { user_id: string }) => m.user_id)
      if (!ids.length) return setMembers([])
      const { data: ps } = await supabase.from('profiles').select('id, email, full_name').in('id', ids)
      setMembers(((ps ?? []) as { id: string; email: string; full_name: string | null }[]).map((p) => ({ id: p.id, name: p.full_name || p.email })))
    })()
  }, [current])
  return members
}

export interface TeamOption { id: string; name: string; color: string; sector_id: string | null }
export interface SectorOption { id: string; name: string; color: string; permissions?: Record<string, string> }

/** Setores e equipes da empresa atual. */
export function useTeams() {
  const { current } = useAuth()
  const [teams, setTeams] = useState<TeamOption[]>([])
  const [sectors, setSectors] = useState<SectorOption[]>([])
  const reload = useCallback(async () => {
    if (!current) return
    const [t, s] = await Promise.all([
      supabase.from('teams').select('id, name, color, sector_id').eq('tenant_id', current.tenant.id).order('name'),
      supabase.from('sectors').select('id, name, color, permissions').eq('tenant_id', current.tenant.id).order('name'),
    ])
    setTeams((t.data as TeamOption[]) ?? [])
    setSectors((s.data as SectorOption[]) ?? [])
  }, [current])
  useEffect(() => { reload() }, [reload])
  return { teams, sectors, reload }
}

export interface Person { id: string; name: string; email: string; role: string; is_technician: boolean; job_title: string | null; color: string | null; sector_id: string | null; team_id: string | null }

/** Pessoas da empresa com dados de equipe (técnico, setor, equipe, cor). */
export function usePeople() {
  const { current } = useAuth()
  const [people, setPeople] = useState<Person[]>([])
  const reload = useCallback(async () => {
    if (!current) return
    const { data: ms } = await supabase.from('memberships').select('user_id, role, is_technician, job_title, color, sector_id, team_id').eq('tenant_id', current.tenant.id).order('created_at')
    const rows = (ms ?? []) as { user_id: string; role: string; is_technician: boolean; job_title: string | null; color: string | null; sector_id: string | null; team_id: string | null }[]
    if (!rows.length) return setPeople([])
    const { data: ps } = await supabase.from('profiles').select('id, email, full_name').in('id', rows.map((r) => r.user_id))
    const byId = new Map(((ps ?? []) as { id: string; email: string; full_name: string | null }[]).map((p) => [p.id, p]))
    setPeople(rows.map((r) => ({
      id: r.user_id, role: r.role, is_technician: !!r.is_technician, job_title: r.job_title, color: r.color, sector_id: r.sector_id, team_id: r.team_id,
      email: byId.get(r.user_id)?.email ?? '', name: byId.get(r.user_id)?.full_name || byId.get(r.user_id)?.email || '—',
    })))
  }, [current])
  useEffect(() => { reload() }, [reload])
  return { people, reload }
}

export interface OrderTypeRow { id: string; kind: 'attendance' | 'service'; name: string; color: string; active: boolean; position: number }

/** Tipos de atendimento/serviço da empresa; sem cadastro, usa os padrões do ramo. */
export function useOrderTypes() {
  const { current, segment } = useAuth()
  const [rows, setRows] = useState<OrderTypeRow[] | null>(null)
  const reload = useCallback(async () => {
    if (!current) return
    const { data } = await supabase.from('order_types').select('id, kind, name, color, active, position').eq('tenant_id', current.tenant.id).order('position').order('name')
    setRows((data as OrderTypeRow[]) ?? [])
  }, [current])
  useEffect(() => { reload() }, [reload])
  const att = (rows ?? []).filter((r) => r.kind === 'attendance' && r.active)
  const svc = (rows ?? []).filter((r) => r.kind === 'service' && r.active)
  return {
    rows: rows ?? [],
    loaded: rows !== null,
    attendance: att.length ? att.map((r) => r.name) : segment.orderTypes,
    service: svc.map((r) => r.name),
    colorOf: (name: string | null | undefined) => (rows ?? []).find((r) => r.name === name)?.color,
    custom: att.length > 0,
    reload,
  }
}
