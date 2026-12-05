import { brl, num } from '../lib/format'

export type DiscountMode = 'brl' | 'pct'

/** Valor do desconto em reais, a partir do que foi digitado (R$ ou %), sem passar do subtotal. */
export function discountValue(raw: string, mode: DiscountMode, base: number): number {
  const v = Math.max(0, num(raw))
  const d = mode === 'pct' ? (base * Math.min(v, 100)) / 100 : v
  return Math.round(Math.min(d, Math.max(0, base)) * 100) / 100
}

/** Campo de desconto com troca entre R$ e %, mostrando o equivalente na outra unidade. */
export function DiscountInput({ value, mode, base, onChange, disabled, className = '', testid }: {
  value: string; mode: DiscountMode; base: number; onChange: (value: string, mode: DiscountMode) => void; disabled?: boolean; className?: string; testid?: string
}) {
  const d = discountValue(value, mode, base)
  const pct = base > 0 ? (d / base) * 100 : 0
  const switchTo = (m: DiscountMode) => {
    if (m === mode) return
    // converte o que já foi digitado para a outra unidade
    if (!value) return onChange('', m)
    onChange(m === 'pct' ? String(Math.round(pct * 100) / 100).replace('.', ',') : String(d).replace('.', ','), m)
  }
  return (
    <div className={`flex flex-col items-end gap-1 ${className}`}>
      <div className="flex items-stretch overflow-hidden rounded-lg border border-slate-300 focus-within:border-brand-500">
        <div className="flex bg-slate-50 text-xs font-semibold" role="radiogroup" aria-label="Tipo de desconto">
          {(['brl', 'pct'] as const).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} disabled={disabled} onClick={() => switchTo(m)}
              data-testid={testid ? `${testid}-${m}` : undefined}
              className={`px-2.5 transition ${mode === m ? 'bg-brand-600 text-white' : 'text-slate-500 hover:text-slate-800'}`}>{m === 'brl' ? 'R$' : '%'}</button>
          ))}
        </div>
        <input
          inputMode="decimal"
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, ''), mode)}
          placeholder={mode === 'pct' ? '0' : '0,00'}
          className="w-24 bg-white px-2.5 py-2 text-right text-sm outline-none"
          data-testid={testid}
          aria-label={mode === 'pct' ? 'Desconto em porcentagem' : 'Desconto em reais'}
        />
      </div>
      {d > 0 && (
        <span className="text-[11px] text-slate-500" data-testid={testid ? `${testid}-hint` : undefined}>
          {mode === 'pct' ? `= ${brl(d)}` : `= ${pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`}
          {mode === 'pct' && num(value) > 100 ? ' (máximo 100%)' : ''}
        </span>
      )}
    </div>
  )
}
