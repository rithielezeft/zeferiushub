import React, { useEffect, useRef, useState, type SelectHTMLAttributes, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type Ref, type TextareaHTMLAttributes } from 'react'
import { X } from 'lucide-react'
import { createPortal } from 'react-dom'

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost'
const variants: Record<Variant, string> = {
  primary: 'bg-brand-600 text-white hover:bg-brand-700 disabled:bg-brand-500/60',
  secondary: 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50',
  danger: 'bg-red-600 text-white hover:bg-red-700',
  ghost: 'text-slate-600 hover:bg-slate-100',
}

export function Button({
  variant = 'primary',
  loading,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  return (
    <button
      {...props}
      disabled={props.disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition',
        'disabled:cursor-not-allowed min-h-[44px]',
        variants[variant],
        className,
      )}
    >
      {loading && <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />}
      {children}
    </button>
  )
}

export function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      {children}
      {error && <span className="mt-1 block text-xs text-red-600">{error}</span>}
    </label>
  )
}

const inputCls =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base sm:text-sm outline-none ' +
  'focus:border-brand-500 focus:ring-2 focus:ring-brand-100'
/** Largura fixa passada no className (ex.: "w-20") vale no lugar do w-full padrão. */
const fieldCls = (extra?: string) => {
  const fixed = !!extra && /(^|\s)w-(?!full\b)\S+/.test(extra)
  return cx(fixed ? inputCls.replace('w-full ', 'shrink-0 ') : inputCls, extra)
}

/** Valor em reais digitado de qualquer jeito: "1.234,56", "1234.56", "1.500", "R$ 12,9" → número (ou NaN). */
export function parseMoney(v: unknown): number {
  if (typeof v === 'number') return v
  let s = String(v ?? '').replace(/R\$|\s/g, '').replace(/[^\d,.-]/g, '')
  if (!s || s === '-') return NaN
  const neg = s.startsWith('-'); s = s.replace(/-/g, '')
  const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.')
  if (lc >= 0 && ld >= 0) s = lc > ld ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')       // os dois: o último é o decimal
  else if (lc >= 0) s = s.split(',').length > 2 ? s.replace(/,/g, '') : s.replace(',', '.')                // só vírgula
  else if (ld >= 0 && (s.split('.').length > 2 || /^[1-9]\d{0,2}\.\d{3}$/.test(s))) s = s.replace(/\./g, '')    // 1.500 / 1.234.567 = milhar
  const n = parseFloat(s)
  return Number.isFinite(n) ? (neg ? -n : n) : NaN
}
export const formatMoney = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

type InputProps = InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement>; /** campo de valor em reais: "R$" na frente, aceita vírgula e ponto e arruma ao sair */ money?: boolean }
/** Digitação tipo maquininha: cada número entra pelos centavos ("5" → 0,05; "5000" → 50,00). */
export function centsMask(raw: string) {
  const neg = /^\s*-/.test(raw)
  const digits = raw.replace(/\D/g, '').replace(/^0+/, '')
  if (!digits) return ''
  return (neg ? '-' : '') + formatMoney(parseInt(digits.slice(-13), 10) / 100)
}
export function Input({ money, ...props }: InputProps) {
  const typed = useRef(false)
  if (!money) {
    // quantidade zerada aparece vazia (o "0" fica só de dica), para digitar sem apagar o zero
    const numeric = props.inputMode === 'decimal' || props.inputMode === 'numeric'
    const blank = numeric && !typed.current && typeof props.value === 'string' && /^0([.,]0*)?$/.test(props.value.trim())
    if (!numeric) return <input {...props} className={fieldCls(props.className)} />
    return <input {...props} value={blank ? '' : props.value} placeholder={props.placeholder ?? (blank ? '0' : undefined)}
      onFocus={(e) => { typed.current = false; props.onFocus?.(e) }}
      onChange={(e) => { typed.current = true; props.onChange?.(e) }}
      onBlur={(e) => { typed.current = false; props.onBlur?.(e) }}
      className={fieldCls(props.className)} />
  }
  const fixed = !!props.className && /(^|\s)w-(?!full\b)\S+/.test(props.className)
  const fire = (value: string, e: React.FocusEvent<HTMLInputElement> | React.KeyboardEvent<HTMLInputElement>) => {
    if (value === e.currentTarget.value) return
    props.onChange?.({ ...e, target: { ...e.currentTarget, value }, currentTarget: { ...e.currentTarget, value } } as unknown as React.ChangeEvent<HTMLInputElement>)
  }
  const tidy = (raw: string) => { const n = parseMoney(raw); return raw.trim() === '' || Number.isNaN(n) ? raw : formatMoney(n) }
  const shown = typeof props.value === 'string' ? (parseMoney(props.value) === 0 && !typed.current ? '' : tidy(props.value)) : props.value
  const end = (el: HTMLInputElement) => requestAnimationFrame(() => { try { if (el.selectionStart !== el.selectionEnd) return; const n = el.value.length; el.setSelectionRange(n, n) } catch { /* */ } })
  return (
    <span className={cx('relative inline-flex', fixed ? 'shrink-0' : 'w-full', props.className?.match(/(^|\s)(w-\S+)/)?.[2])}>
      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-slate-400" aria-hidden>R$</span>
      <input {...props} value={shown} type="text" inputMode="numeric" autoComplete="off"
        onFocus={(e) => { typed.current = false; end(e.currentTarget); props.onFocus?.(e) }}
        onChange={(e) => {
          typed.current = true
          // tecla a tecla (ou apagando): entra pelos centavos; colar um valor inteiro ("79,90", "80") mantém o valor colado
          const ne = e.nativeEvent as InputEvent
          const key = (ne.inputType === 'insertText' && (ne.data ?? '').length <= 1) || /^delete/.test(ne.inputType ?? '') || !ne.inputType
          e.target.value = key ? centsMask(e.target.value) : (() => { const n = parseMoney(e.target.value); return Number.isNaN(n) ? '' : formatMoney(n) })()
          props.onChange?.(e); end(e.target)
        }}
        onBlur={(e) => { typed.current = false; fire(tidy(e.currentTarget.value), e); props.onBlur?.(e) }}
        onKeyDown={(e) => { if (e.key === 'Enter') fire(tidy(e.currentTarget.value), e); props.onKeyDown?.(e) }}
        className={cx(fieldCls(props.className), 'w-full pl-9')} />
    </span>
  )
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> }) {
  return <textarea rows={3} {...props} className={fieldCls(props.className)} />
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={fieldCls(props.className)} />
}

export function Card({ className, children, ...rest }: { className?: string; children: ReactNode; 'data-testid'?: string }) {
  return <div {...rest} className={cx('rounded-xl border border-slate-200 bg-white shadow-sm', className)}>{children}</div>
}

export function Alert({ kind = 'error', children }: { kind?: 'error' | 'success' | 'info'; children: ReactNode }) {
  const c = {
    error: 'bg-red-50 text-red-700 border-red-200',
    success: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    info: 'bg-brand-50 text-brand-700 border-brand-100',
  }[kind]
  return <div className={cx('rounded-lg border px-3 py-2 text-sm', c)}>{children}</div>
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="text-xl font-semibold sm:text-2xl">{title}</h1>
        {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
      </div>
      {action}
    </div>
  )
}

export function Empty({ title, text, action }: { title: string; text?: string; action?: ReactNode }) {
  return (
    <Card className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <p className="font-medium">{title}</p>
      {text && <p className="max-w-sm text-sm text-slate-500">{text}</p>}
      {action && <div className="mt-2">{action}</div>}
    </Card>
  )
}

export function Spinner() {
  return (
    <div className="flex h-full min-h-[40vh] items-center justify-center">
      <span className="h-8 w-8 animate-spin rounded-full border-4 border-brand-500 border-t-transparent" />
    </div>
  )
}

/** Modal que vira "folha inferior" no celular. */
const modalStack: symbol[] = []

export function Modal({ open, title, onClose, children, wide = false, xl = false, headerAction }: { open: boolean; title: string; onClose: () => void; children: ReactNode; wide?: boolean; xl?: boolean; headerAction?: ReactNode }) {
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    if (!open) return
    // só o modal de cima fecha com Esc (modal dentro de modal não fecha os dois)
    const id = Symbol('modal')
    modalStack.push(id)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && modalStack[modalStack.length - 1] === id) { e.stopPropagation(); closeRef.current() } }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      const i = modalStack.indexOf(id); if (i >= 0) modalStack.splice(i, 1)
      if (!modalStack.length) document.body.style.overflow = ''
    }
  }, [open])

  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        className={`max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl ${xl ? 'sm:max-w-5xl' : wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="min-w-0 truncate text-lg font-semibold">{title}</h2>
          <div className="flex items-center gap-1">
          {headerAction}
          <button onClick={onClose} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Fechar">
            <X size={20} />
          </button>
          </div>
        </div>
        {children}
      </div>
    </div>
  )
}

export function Badge({ children, tone = 'slate' }: { children: ReactNode; tone?: 'slate' | 'green' | 'amber' | 'red' | 'blue' }) {
  const t = {
    slate: 'bg-slate-100 text-slate-700',
    green: 'bg-emerald-100 text-emerald-700',
    amber: 'bg-amber-100 text-amber-800',
    red: 'bg-red-100 text-red-700',
    blue: 'bg-brand-100 text-brand-700',
  }[tone]
  return <span className={cx('inline-flex rounded-full px-2 py-0.5 text-xs font-medium', t)}>{children}</span>
}

export interface MenuItem {
  label: string
  icon?: ReactNode
  onClick: () => void
  danger?: boolean
  hidden?: boolean
}

/** Botão "⋯" com menu de ações. O menu flutua sobre a página (não é cortado por tabelas ou caixas com rolagem). */
export function ActionMenu({ items, label = 'Ações' }: { items: MenuItem[]; label?: string }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number; up: boolean; maxH: number } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const visible = items.filter((i) => !i.hidden)
  const W = 240

  const place = () => {
    const r = btn.current?.getBoundingClientRect()
    if (!r) return
    const vh = window.innerHeight, vw = window.innerWidth
    const want = Math.min(visible.length * 44 + 10, 420)
    const below = vh - r.bottom - 8, above = r.top - 8
    const up = below < want && above > below
    const left = Math.max(8, Math.min(r.right - W, vw - W - 8))
    setPos({ top: up ? r.top - 4 : r.bottom + 4, left, up, maxH: Math.max(140, (up ? above : below) - 4) })
  }

  useEffect(() => {
    if (!open) return
    place()
    const close = (e: MouseEvent) => {
      const t = e.target as Node
      if (!ref.current?.contains(t) && !menu.current?.contains(t)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    const reflow = () => place()
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc, true)
    window.addEventListener('resize', reflow)
    window.addEventListener('scroll', reflow, true)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', esc, true)
      window.removeEventListener('resize', reflow)
      window.removeEventListener('scroll', reflow, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  if (!visible.length) return null
  return (
    <div ref={ref} className="relative" onClick={(e) => e.stopPropagation()}>
      <button
        ref={btn}
        type="button"
        onClick={() => setOpen(!open)}
        aria-label={label}
        aria-expanded={open}
        className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-xl leading-none text-slate-600 hover:bg-slate-50"
      >
        ⋯
      </button>
      {open && pos && createPortal(
        <div
          ref={menu}
          role="menu"
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          style={{ position: 'fixed', top: pos.top, left: pos.left, width: W, maxHeight: pos.maxH, transform: pos.up ? 'translateY(-100%)' : undefined, zIndex: 70 }}
          className="overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl"
        >
          {visible.map((i) => (
            <button
              key={i.label}
              role="menuitem"
              type="button"
              onClick={() => { setOpen(false); i.onClick() }}
              className={`flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-slate-50 ${i.danger ? 'text-red-600' : 'text-slate-700'}`}
            >
              {i.icon}
              {i.label}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  )
}
