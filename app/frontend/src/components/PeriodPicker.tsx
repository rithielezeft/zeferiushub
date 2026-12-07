import { useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cap } from '../lib/format'
import { Input } from './ui'

const pad = (n: number) => String(n).padStart(2, '0')
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const br = (s: string) => s.split('-').reverse().join('/')

/** Mês a mês (setas) ou período livre de um dia a outro, de qualquer ano. Máximo de 400 dias por consulta. */
export function usePeriod(testid = 'period', opts: { day?: boolean } = {}): { from: string; to: string; label: string; valid: boolean; node: ReactNode } {
  const now = new Date()
  const [mode, setMode] = useState<'dia' | 'mes' | 'periodo'>(opts.day ? 'dia' : 'mes')
  const [day, setDay] = useState(iso(now))
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() })
  const [range, setRange] = useState({ from: iso(new Date(now.getFullYear(), now.getMonth(), 1)), to: iso(now) })
  const monthFrom = `${ym.y}-${pad(ym.m + 1)}-01`, monthTo = `${ym.y}-${pad(ym.m + 1)}-${pad(new Date(ym.y, ym.m + 1, 0).getDate())}`
  const from = mode === 'dia' ? day : mode === 'mes' ? monthFrom : range.from
  const to = mode === 'dia' ? day : mode === 'mes' ? monthTo : range.to
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)
  const valid = !!from && !!to && days >= 0 && days <= 400
  const shiftDay = (k: number) => setDay((d) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + k); return iso(x) })
  const dayLabel = day === iso(now) ? 'Hoje' : cap(new Date(`${day}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }))
  const label = mode === 'dia' ? (day === iso(now) ? `Hoje, ${br(day)}` : br(day)) : mode === 'mes' ? cap(new Date(ym.y, ym.m, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })) : `${br(from)} a ${br(to)}`
  const shift = (k: number) => setYm(({ y, m }) => { const d = new Date(y, m + k, 1); return { y: d.getFullYear(), m: d.getMonth() } })
  const preset = (f: Date, t: Date) => setRange({ from: iso(f), to: iso(t) })
  const y = now.getFullYear()

  const node = (
    <div className="flex flex-wrap items-center gap-2" data-testid={testid}>
      <div className="inline-flex rounded-xl bg-slate-200/70 p-1">
        {([...(opts.day ? [['dia', 'Dia']] : []), ['mes', 'Mês'], ['periodo', 'Período']] as ['dia' | 'mes' | 'periodo', string][]).map(([k, l]) => (
          <button key={k} onClick={() => setMode(k)} data-testid={`${testid}-${k}`} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${mode === k ? 'bg-white shadow-sm' : 'text-slate-600'}`}>{l}</button>
        ))}
      </div>
      {mode === 'dia' ? (
        <div className="flex items-center gap-1 rounded-xl bg-white px-1 ring-1 ring-slate-200">
          <button onClick={() => shiftDay(-1)} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Dia anterior" data-testid={`${testid}-prev`}><ChevronLeft size={18} /></button>
          <p className="min-w-[120px] text-center text-sm font-medium" data-testid={`${testid}-label`}>{dayLabel}</p>
          <button onClick={() => shiftDay(1)} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Próximo dia"><ChevronRight size={18} /></button>
          <Input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} className="w-40 border-0" aria-label="Escolher dia" data-testid={`${testid}-day`} />
        </div>
      ) : mode === 'mes' ? (
        <div className="flex min-w-[220px] flex-1 items-center justify-between rounded-xl bg-white px-1 ring-1 ring-slate-200 sm:max-w-xs sm:flex-none">
          <button onClick={() => shift(-1)} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Mês anterior"><ChevronLeft size={18} /></button>
          <p className="text-sm font-medium" data-testid={`${testid}-label`}>{label}</p>
          <button onClick={() => shift(1)} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Próximo mês"><ChevronRight size={18} /></button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-sm">De <Input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} className="w-40" data-testid={`${testid}-from`} /></label>
          <label className="flex items-center gap-1.5 text-sm">até <Input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} className="w-40" data-testid={`${testid}-to`} /></label>
          <div className="flex flex-wrap gap-1">
            {([
              ['Últimos 30 dias', () => { const f = new Date(now); f.setDate(f.getDate() - 29); preset(f, now) }],
              ['Este ano', () => preset(new Date(y, 0, 1), now)],
              [`Ano de ${y - 1}`, () => preset(new Date(y - 1, 0, 1), new Date(y - 1, 11, 31))],
            ] as [string, () => void][]).map(([l, fn]) => <button key={l} onClick={fn} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium hover:bg-slate-200">{l}</button>)}
          </div>
          {!valid && <span className="text-xs text-red-600" data-testid={`${testid}-invalid`}>{days < 0 ? 'A data final é antes da inicial.' : 'Escolha no máximo 400 dias por vez.'}</span>}
        </div>
      )}
    </div>
  )
  return { from, to, label, valid, node }
}
