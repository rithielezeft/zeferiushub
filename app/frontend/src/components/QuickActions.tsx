import { useAuth } from '../auth/AuthProvider'
import { allowed, quickActions } from '../lib/shortcuts'
import { IllustratedTile } from './IllustratedTile'

/** Atalhos ilustrados (ações rápidas com tecla F). */
export function QuickActions({ max = 8 }: { max?: number }) {
  const { access, segment } = useAuth()
  const list = quickActions(!!segment.retail, segment.orderLabel).filter((a) => allowed(a, access)).slice(0, max)
  if (!list.length) return null
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4" data-testid="quick-actions">
      {list.map((a) => <IllustratedTile key={a.id} to={a.to} label={a.label} desc={a.desc} icon={a.icon} color={a.tone[1]} hotkey={a.key} testid={`quick-${a.id}`} />)}
    </div>
  )
}
