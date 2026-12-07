import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { CircleHelp, X } from 'lucide-react'

/** Ícone (?) com uma explicação curta: aparece ao passar o mouse, focar ou tocar. */
export function HelpTip({ children, label = 'Ajuda' }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  return (
    <span ref={ref} className="relative inline-flex align-middle" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button type="button" aria-label={label} onClick={(e) => { e.preventDefault(); setOpen((o) => !o) }} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
        className="ml-1 inline-flex h-4 w-4 items-center justify-center rounded-full text-brand-600 hover:text-brand-700" data-testid="help-tip">
        <CircleHelp size={15} />
      </button>
      {open && (
        <span role="tooltip" className="absolute bottom-full left-1/2 z-50 mb-2 w-64 -translate-x-1/2 rounded-lg bg-slate-900 px-3 py-2 text-left text-xs font-normal leading-relaxed text-white shadow-xl">
          {children}
          <span className="absolute left-1/2 top-full -translate-x-1/2 border-4 border-transparent border-t-slate-900" />
        </span>
      )}
    </span>
  )
}

export interface TourStep { target: string; title: string; text: ReactNode; before?: () => void }

/** Tour guiado: destaca um elemento por vez ([data-tour=...]) com explicação, "1 de N", Anterior e Próximo. */
export function Tour({ steps, open, onClose }: { steps: TourStep[]; open: boolean; onClose: () => void }) {
  const [i, setI] = useState(0)
  const [box, setBox] = useState<DOMRect | null>(null)
  const step = steps[i]
  useEffect(() => { if (open) setI(0) }, [open])
  useLayoutEffect(() => {
    if (!open || !step) return
    step.before?.()
    let raf = 0
    const find = (tries = 0) => {
      const el = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`)
      if (!el) { if (tries < 20) raf = window.setTimeout(() => find(tries + 1), 60) as unknown as number; else setBox(null); return }
      el.scrollIntoView({ block: 'center', behavior: 'smooth' })
      window.setTimeout(() => setBox(el.getBoundingClientRect()), 260)
    }
    find()
    const onResize = () => { const el = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`); if (el) setBox(el.getBoundingClientRect()) }
    window.addEventListener('resize', onResize); window.addEventListener('scroll', onResize, true)
    return () => { clearTimeout(raf); window.removeEventListener('resize', onResize); window.removeEventListener('scroll', onResize, true) }
  }, [open, i]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose() }
      if (e.key === 'ArrowRight') setI((x) => Math.min(steps.length - 1, x + 1))
      if (e.key === 'ArrowLeft') setI((x) => Math.max(0, x - 1))
    }
    document.addEventListener('keydown', k, true)
    return () => document.removeEventListener('keydown', k, true)
  }, [open, steps.length, onClose])
  if (!open || !step) return null
  const pad = 6
  const vw = window.innerWidth, vh = window.innerHeight
  const cardW = Math.min(340, vw - 24)
  let top = box ? box.bottom + 12 : vh / 2 - 90
  let left = box ? Math.min(Math.max(12, box.left), vw - cardW - 12) : vw / 2 - cardW / 2
  if (box && box.right + cardW + 24 < vw && box.height < 220) { left = box.right + 14; top = Math.max(12, box.top - 4) }
  else if (box && top + 190 > vh) top = Math.max(12, box.top - 200)
  const last = i === steps.length - 1
  return (
    <div className="fixed inset-0 z-[70]" data-testid="tour">
      {box ? (
        <div className="pointer-events-none fixed rounded-xl ring-4 ring-brand-400/80 transition-all duration-200"
          style={{ top: box.top - pad, left: box.left - pad, width: box.width + pad * 2, height: box.height + pad * 2, boxShadow: '0 0 0 9999px rgba(15,23,42,.45)' }} />
      ) : <div className="fixed inset-0 bg-slate-900/45" />}
      <div className="fixed rounded-2xl bg-white p-5 shadow-2xl" style={{ top, left, width: cardW }} role="dialog" aria-label={step.title}>
        <button onClick={onClose} className="absolute right-3 top-3 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Fechar tour"><X size={16} /></button>
        <p className="pr-6 text-base font-bold text-slate-900">{step.title}</p>
        <div className="mt-1.5 text-sm leading-relaxed text-slate-600">{step.text}</div>
        <div className="mt-4 flex items-center justify-between">
          <span className="text-xs text-slate-500" data-testid="tour-count">{i + 1} de {steps.length}</span>
          <div className="flex gap-2">
            <button onClick={() => setI((x) => Math.max(0, x - 1))} disabled={i === 0} className="rounded-lg px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-40">Anterior</button>
            <button onClick={() => (last ? onClose() : setI((x) => x + 1))} className="rounded-lg bg-brand-600 px-3.5 py-1.5 text-sm font-semibold text-white shadow hover:bg-brand-700" data-testid="tour-next">{last ? 'Concluir' : 'Próximo'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
