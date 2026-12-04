import type { FieldDef } from '../lib/segments'
import { Field, Input, Select, Textarea } from './ui'

/** Renderiza os campos específicos do ramo (guardados em jsonb). */
export default function DynamicFields({
  fields, value, onChange, disabled,
}: {
  fields: FieldDef[]
  value: Record<string, string>
  onChange: (v: Record<string, string>) => void
  disabled?: boolean
}) {
  if (!fields.length) return null
  const set = (k: string, v: string) => onChange({ ...value, [k]: v })
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {fields.map((f) => {
        const v = value[f.key] ?? ''
        const label = `${f.label}${f.required ? ' *' : ''}`
        let input
        if (f.type === 'select') {
          input = (
            <Select value={v} onChange={(e) => set(f.key, e.target.value)} disabled={disabled}>
              <option value="">Selecione…</option>
              {f.options?.map((o) => <option key={o} value={o}>{o}</option>)}
              {v && !f.options?.includes(v) && <option value={v}>{v}</option>}
            </Select>
          )
        } else if (f.type === 'textarea') {
          input = <Textarea value={v} placeholder={f.placeholder} onChange={(e) => set(f.key, e.target.value)} disabled={disabled} />
        } else {
          input = (
            <Input
              type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
              inputMode={f.type === 'number' ? 'decimal' : undefined}
              step={f.type === 'number' ? 'any' : undefined}
              value={v}
              placeholder={f.placeholder}
              onChange={(e) => set(f.key, f.upper ? e.target.value.toUpperCase() : e.target.value)}
              disabled={disabled}
            />
          )
        }
        return (
          <div key={f.key} className={f.wide || f.type === 'textarea' ? 'sm:col-span-2' : ''}>
            <Field label={label}>{input}</Field>
          </div>
        )
      })}
    </div>
  )
}

/** Mostra os campos preenchidos em formato de leitura. */
export function FieldSummary({ fields, value }: { fields: FieldDef[]; value: Record<string, string> }) {
  const filled = fields.filter((f) => (value[f.key] ?? '').toString().trim())
  if (!filled.length) return null
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
      {filled.map((f) => (
        <div key={f.key} className={f.type === 'textarea' ? 'col-span-2' : ''}>
          <dt className="text-slate-400">{f.label}</dt>
          <dd className="whitespace-pre-line text-slate-700">{value[f.key]}</dd>
        </div>
      ))}
    </dl>
  )
}
