import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { allowed, quickActions } from '../lib/shortcuts'

/** Atalhos ilustrados da Central, com a tecla de atalho de cada um. */
export function QuickActions({ max = 8 }: { max?: number }) {
  const { access, segment } = useAuth()
  const list = quickActions(!!segment.retail, segment.orderLabel).filter((a) => allowed(a, access)).slice(0, max)
  if (!list.length) return null
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4" data-testid="quick-actions">
      {list.map((a) => {
        const c = a.tone[1]
        return (
          <Link
            key={a.id}
            to={a.to}
            data-testid={`quick-${a.id}`}
            className="group relative flex min-h-[124px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg sm:min-h-[132px]"
          >
            {/* "ilustração": forma orgânica + ícone em relevo */}
            <span aria-hidden className="pointer-events-none absolute -right-8 -top-6 h-40 w-40 transition-transform duration-500 group-hover:scale-110"
              style={{ background: `color-mix(in oklab, ${c} 13%, transparent)`, borderRadius: '62% 38% 46% 54% / 55% 44% 56% 45%' }} />
            <span aria-hidden className="pointer-events-none absolute right-16 top-4 h-2 w-2 rounded-full opacity-60" style={{ background: c }} />
            <span aria-hidden className="pointer-events-none absolute bottom-10 right-5 h-1.5 w-1.5 rounded-full opacity-40" style={{ background: c }} />
            <span aria-hidden className="relative mb-3 flex h-11 w-11 items-center justify-center rounded-xl text-white shadow-lg transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-105 sm:absolute sm:right-5 sm:top-6 sm:mb-0 sm:h-14 sm:w-14 sm:rounded-2xl"
              style={{ background: `linear-gradient(145deg, color-mix(in oklab, ${c} 75%, white), ${c} 55%, color-mix(in oklab, ${c} 70%, black))`, boxShadow: `0 10px 22px -8px ${c}` }}>
              <a.icon size={26} strokeWidth={2.2} />
            </span>
            <span className="relative z-10 mt-auto flex flex-col gap-1 pr-1 sm:max-w-[62%]">
              <span className="text-[15px] font-semibold leading-tight text-slate-900">{a.label}</span>
              <span className="line-clamp-2 text-xs leading-snug text-slate-500">{a.desc}</span>
            </span>
            {a.key && (
              <span className="absolute bottom-3 right-4 hidden font-mono text-sm font-bold italic opacity-50 lg:block" style={{ color: c }} title={`Atalho: ${a.key}`}>{a.key}</span>
            )}
          </Link>
        )
      })}
    </div>
  )
}
