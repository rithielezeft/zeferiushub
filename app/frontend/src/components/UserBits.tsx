import { Monitor, Moon, Sun } from 'lucide-react'
import { useAuth } from '../auth/AuthProvider'
import { supabase } from '../lib/supabase'
import { applyTheme, useTheme, type ThemePref } from '../lib/theme'

const AV_COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647']

export function initials(name?: string | null) {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  return ((parts[0][0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}

function colorFor(seed: string) {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return AV_COLORS[h % AV_COLORS.length]
}

/** Foto da pessoa ou, sem foto, as iniciais num círculo colorido (cor fixa por nome). */
export function Avatar({ src, name, size = 32, ring = false, className = '' }: { src?: string | null; name?: string | null; size?: number; ring?: boolean; className?: string }) {
  const safe = src && (src.startsWith('data:image/') || src.startsWith('https://')) ? src : null
  const style = { width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.38)) }
  const ringCls = ring ? 'ring-2 ring-white' : ''
  if (safe) return <img src={safe} alt="" style={style} className={`shrink-0 rounded-full object-cover ${ringCls} ${className}`} />
  return (
    <span
      aria-hidden
      style={{ ...style, background: colorFor(name || '?') }}
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white ${ringCls} ${className}`}
    >
      {initials(name)}
    </span>
  )
}

const OPTS: { v: ThemePref; label: string; icon: typeof Sun }[] = [
  { v: 'light', label: 'Claro', icon: Sun },
  { v: 'dark', label: 'Escuro', icon: Moon },
  { v: 'system', label: 'Automático', icon: Monitor },
]

/** Escolha de tema: vale para esta pessoa (salvo no perfil) e aplica na hora. */
export function ThemeSwitch({ compact = false }: { compact?: boolean }) {
  const { session } = useAuth()
  const { pref } = useTheme()
  const choose = (v: ThemePref) => {
    applyTheme(v, true)
    if (session) supabase.from('profiles').update({ theme: v }).eq('id', session.user.id).then(() => undefined)
  }
  return (
    <div className={`flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 ${compact ? 'text-xs' : 'text-sm'}`} role="radiogroup" aria-label="Tema" data-testid="theme-switch">
      {OPTS.map(({ v, label, icon: Icon }) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={pref === v}
          title={label}
          data-testid={`theme-${v}`}
          onClick={() => choose(v)}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 font-medium transition ${pref === v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
        >
          <Icon size={compact ? 14 : 16} /> {!compact && label}
        </button>
      ))}
    </div>
  )
}
