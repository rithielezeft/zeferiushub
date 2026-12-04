import { Link } from 'react-router-dom'
import { Lock } from 'lucide-react'
import type { ComponentType } from 'react'

/** Cores dos cartões (mesma ordem sempre, para cada página ficar estável). */
export const TILE_COLORS = ['#257de0', '#00a383', '#e76624', '#6a4ce2', '#0a8a1f', '#d93636', '#c48800', '#d43f7f', '#0891b2', '#7c3aed']

/** Cartão ilustrado: forma orgânica ao fundo, ícone em relevo, título, descrição e tecla de atalho. */
export function IllustratedTile({ to, label, desc, icon: Icon, color, hotkey, locked, testid }: {
  to: string; label: string; desc: string; icon: ComponentType<{ size?: number; strokeWidth?: number }>; color: string; hotkey?: string; locked?: boolean; testid?: string
}) {
  const c = color
  return (
    <Link
      to={to}
      data-testid={testid}
      className={`group relative flex min-h-[124px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg sm:min-h-[140px] ${locked ? 'opacity-75' : ''}`}
    >
      <span aria-hidden className="pointer-events-none absolute -right-8 -top-6 h-40 w-40 transition-transform duration-500 group-hover:scale-110"
        style={{ background: `color-mix(in oklab, ${c} 13%, transparent)`, borderRadius: '62% 38% 46% 54% / 55% 44% 56% 45%' }} />
      <span aria-hidden className="pointer-events-none absolute right-16 top-4 h-2 w-2 rounded-full opacity-60" style={{ background: c }} />
      <span aria-hidden className="pointer-events-none absolute bottom-10 right-5 h-1.5 w-1.5 rounded-full opacity-40" style={{ background: c }} />
      <span aria-hidden className="relative mb-3 flex h-11 w-11 items-center justify-center rounded-xl text-white shadow-lg transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-105 sm:absolute sm:right-5 sm:top-6 sm:mb-0 sm:h-14 sm:w-14 sm:rounded-2xl"
        style={{ background: `linear-gradient(145deg, color-mix(in oklab, ${c} 75%, white), ${c} 55%, color-mix(in oklab, ${c} 70%, black))`, boxShadow: `0 10px 22px -8px ${c}` }}>
        <Icon size={26} strokeWidth={2.2} />
      </span>
      {locked && (
        <span className="absolute left-3 top-3 z-10 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 sm:left-4" title="Requer plano">
          <Lock size={10} /> Plano
        </span>
      )}
      <span className="relative z-10 mt-auto flex flex-col gap-1 pr-1 sm:max-w-[62%]">
        <span className="text-[15px] font-semibold leading-tight text-slate-900">{label}</span>
        <span className="line-clamp-2 text-xs leading-snug text-slate-500">{desc}</span>
      </span>
      {hotkey && (
        <span className="absolute bottom-3 right-4 hidden font-mono text-sm font-bold italic opacity-50 lg:block" style={{ color: c }} title={`Atalho: ${hotkey}`}>{hotkey}</span>
      )}
    </Link>
  )
}
