import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'

/* Gráficos próprios em SVG (sem biblioteca): marcas finas, grade discreta, dica ao passar o mouse,
   legenda sempre que houver 2+ séries e cores por variável CSS (claro/escuro escolhidos separadamente). */

export const VIZ = ['var(--viz-1)', 'var(--viz-2)', 'var(--viz-3)', 'var(--viz-4)', 'var(--viz-5)', 'var(--viz-6)', 'var(--viz-7)', 'var(--viz-8)']
export const SEQ = ['var(--seq-1)', 'var(--seq-2)', 'var(--seq-3)', 'var(--seq-4)', 'var(--seq-5)', 'var(--seq-6)', 'var(--seq-7)']
export const ORD = ['var(--ord-1)', 'var(--ord-2)', 'var(--ord-3)', 'var(--ord-4)', 'var(--ord-5)']

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)))
    ro.observe(el)
    setW(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

/** Dica flutuante (posicionada dentro do container relativo). */
function Tip({ x, y, w, children }: { x: number; y: number; w: number; children: ReactNode }) {
  const left = Math.min(Math.max(x, 70), Math.max(70, w - 70))
  return (
    <div className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full rounded-lg border border-slate-200 bg-white/95 px-2.5 py-1.5 text-xs shadow-lg backdrop-blur" style={{ left, top: y - 10 }}>
      {children}
    </div>
  )
}

export function Legend({ items }: { items: { label: string; color: string; value?: string }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: i.color }} />
          {i.label}{i.value != null && <b className="font-semibold text-slate-800">{i.value}</b>}
        </span>
      ))}
    </div>
  )
}

const niceMax = (v: number) => {
  if (v <= 0) return 1
  const p = Math.pow(10, Math.floor(Math.log10(v)))
  const n = v / p
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p
}
const shortDate = (d: string) => { const [, m, dd] = d.split('-'); return `${dd}/${m}` }
const compact = (v: number) => (Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(1).replace('.', ',')} mi` : Math.abs(v) >= 1e3 ? `${(v / 1e3).toFixed(v >= 1e4 ? 0 : 1).replace('.', ',')} mil` : String(Math.round(v)))

/** Área suave com várias séries, linha de mira e dica com todos os valores do dia. */
export function AreaChart({ dates, series, height = 240, fmt, masked = false }: {
  dates: string[]; series: { label: string; color: string; values: number[] }[]; height?: number; fmt: (v: number) => string; masked?: boolean
}) {
  const [ref, w] = useWidth<HTMLDivElement>()
  const gid = useId().replace(/:/g, '')
  const [hover, setHover] = useState<number | null>(null)
  const pad = { l: 44, r: 10, t: 12, b: 26 }
  const iw = Math.max(10, w - pad.l - pad.r), ih = height - pad.t - pad.b
  const max = niceMax(Math.max(1, ...series.flatMap((s) => s.values)))
  const n = dates.length
  const X = (i: number) => pad.l + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw)
  const Y = (v: number) => pad.t + ih - (v / max) * ih
  const path = (vals: number[]) => {
    // curva monotônica simples (Catmull-Rom limitada) para não "inventar" picos
    let d = ''
    vals.forEach((v, i) => {
      const x = X(i), y = Y(v)
      if (i === 0) d += `M${x},${y}`
      else {
        const px = X(i - 1), py = Y(vals[i - 1])
        const cx = (px + x) / 2
        d += ` C${cx},${py} ${cx},${y} ${x},${y}`
      }
    })
    return d
  }
  const ticks = [0, 0.5, 1].map((f) => f * max)
  const step = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 70))))
  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = (e.currentTarget as SVGRectElement).getBoundingClientRect()
    const x = e.clientX - r.left
    setHover(Math.max(0, Math.min(n - 1, Math.round((x / r.width) * (n - 1)))))
  }
  return (
    <div ref={ref} className="relative w-full" style={{ height }}>
      {w > 0 && (
        <svg width={w} height={height} role="img" aria-label={`Gráfico de ${series.map((s) => s.label).join(' e ')}`}>
          <defs>
            {series.map((s, i) => (
              <linearGradient key={i} id={`${gid}g${i}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" style={{ stopColor: s.color, stopOpacity: 0.28 }} />
                <stop offset="100%" style={{ stopColor: s.color, stopOpacity: 0 }} />
              </linearGradient>
            ))}
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={w - pad.r} y1={Y(t)} y2={Y(t)} stroke="var(--viz-grid)" strokeDasharray={t === 0 ? undefined : '3 4'} />
              <text x={pad.l - 8} y={Y(t)} dy="0.32em" textAnchor="end" fontSize="10" fill="var(--viz-axis)">{masked ? '•••' : compact(t)}</text>
            </g>
          ))}
          {dates.map((d, i) => ((i % step === 0 && n - 1 - i >= step * 0.6) || i === n - 1) && (
            <text key={d} x={X(i)} y={height - 8} textAnchor="middle" fontSize="10" fill="var(--viz-axis)">{shortDate(d)}</text>
          ))}
          {series.map((s, i) => {
            const line = path(s.values)
            return (
              <g key={s.label} className={masked ? 'opacity-40 blur-[3px]' : ''}>
                <path d={`${line} L${X(n - 1)},${Y(0)} L${X(0)},${Y(0)} Z`} fill={`url(#${gid}g${i})`} className="viz-fade" />
                <path d={line} fill="none" stroke={s.color} strokeWidth={2} strokeLinecap="round" className="viz-draw" style={{ ['--len' as string]: 3000 }} pathLength={3000} />
              </g>
            )
          })}
          {hover != null && (
            <g>
              <line x1={X(hover)} x2={X(hover)} y1={pad.t} y2={pad.t + ih} stroke="var(--viz-axis)" strokeOpacity={0.4} />
              {series.map((s) => <circle key={s.label} cx={X(hover)} cy={Y(s.values[hover])} r={4.5} fill={s.color} stroke="var(--viz-surface)" strokeWidth={2} />)}
            </g>
          )}
          <rect x={pad.l} y={pad.t} width={iw} height={ih} fill="transparent" onPointerMove={onMove} onPointerLeave={() => setHover(null)} style={{ cursor: 'crosshair' }} />
        </svg>
      )}
      {hover != null && w > 0 && (
        <Tip x={X(hover)} y={Math.min(...series.map((s) => Y(s.values[hover])))} w={w}>
          <p className="mb-0.5 font-semibold text-slate-700">{new Date(`${dates[hover]}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' })}</p>
          {series.map((s) => (
            <p key={s.label} className="flex items-center gap-1.5 text-slate-600"><span className="h-2 w-2 rounded-full" style={{ background: s.color }} />{s.label}: <b className="text-slate-800">{masked ? '••••' : fmt(s.values[hover])}</b></p>
          ))}
        </Tip>
      )}
    </div>
  )
}

/** Linha mínima para cartões. */
export function Sparkline({ values, color = 'var(--viz-1)', height = 36 }: { values: number[]; color?: string; height?: number }) {
  const [ref, w] = useWidth<HTMLDivElement>()
  const gid = useId().replace(/:/g, '')
  const max = Math.max(1, ...values)
  const n = values.length
  const pts = values.map((v, i) => [n <= 1 ? w / 2 : (i / (n - 1)) * w, height - 3 - (v / max) * (height - 8)] as const)
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x},${y}`).join(' ')
  return (
    <div ref={ref} className="w-full" style={{ height }}>
      {w > 0 && n > 0 && (
        <svg width={w} height={height} aria-hidden>
          <defs><linearGradient id={gid} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" style={{ stopColor: color, stopOpacity: 0.25 }} /><stop offset="100%" style={{ stopColor: color, stopOpacity: 0 }} /></linearGradient></defs>
          <path d={`${d} L${w},${height} L0,${height} Z`} fill={`url(#${gid})`} />
          <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className="viz-draw" pathLength={1000} style={{ ['--len' as string]: 1000 }} />
          <circle cx={pts[n - 1][0]} cy={pts[n - 1][1]} r={3} fill={color} stroke="var(--viz-surface)" strokeWidth={1.5} />
        </svg>
      )}
    </div>
  )
}

/** Rosca com espaço entre fatias, total no centro e realce ao passar o mouse. */
export function Donut({ items, size = 180, center, fmt, masked = false }: {
  items: { label: string; value: number; color: string }[]; size?: number; center: { label: string; value: string }; fmt: (v: number) => string; masked?: boolean
}) {
  const [hover, setHover] = useState<number | null>(null)
  const total = items.reduce((a, b) => a + b.value, 0)
  const r = size / 2 - 10, sw = 18, C = 2 * Math.PI * r
  let acc = 0
  const h = hover != null ? items[hover] : null
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Rosca: ${items.map((i) => i.label).join(', ')}`} className={masked ? 'blur-[2px]' : ''}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--viz-empty)" strokeWidth={sw} />
        {total > 0 && items.map((it, i) => {
          const len = (it.value / total) * C
          const gap = items.length > 1 ? Math.min(3, len / 3) : 0
          const el = (
            <circle key={it.label} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={it.color} strokeWidth={hover === i ? sw + 6 : sw}
              strokeDasharray={`${Math.max(0, len - gap)} ${C}`} strokeDashoffset={-acc} transform={`rotate(-90 ${size / 2} ${size / 2})`}
              strokeLinecap="butt" style={{ transition: 'stroke-width .2s', cursor: 'pointer' }} className="viz-fade"
              onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} />
          )
          acc += len
          return el
        })}
        <text x="50%" y="46%" textAnchor="middle" fontSize="11" fill="var(--viz-axis)">{h ? h.label : center.label}</text>
        <text x="50%" y="58%" textAnchor="middle" fontSize="17" fontWeight="700" fill="currentColor">{masked ? '••••' : h ? fmt(h.value) : center.value}</text>
      </svg>
      <ul className="flex w-full flex-col gap-1.5 text-sm">
        {items.map((it, i) => (
          <li key={it.label} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} className={`flex items-center gap-2 rounded-md px-1.5 py-0.5 ${hover === i ? 'bg-slate-100' : ''}`}>
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: it.color }} />
            <span className="flex-1 truncate text-slate-600">{it.label}</span>
            <span className="text-xs text-slate-400">{total ? Math.round((it.value / total) * 100) : 0}%</span>
            <b className="w-24 text-right text-slate-800">{masked ? '••••' : fmt(it.value)}</b>
          </li>
        ))}
      </ul>
    </div>
  )
}

const DOW = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
/** Mapa de calor dia da semana × hora (rampa azul de uma só cor). */
export function Heatmap({ cells }: { cells: { w: number; h: number; n: number }[] }) {
  const [ref, w] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<{ w: number; h: number; n: number; x: number; y: number } | null>(null)
  const grid = useMemo(() => { const m = new Map<string, number>(); cells.forEach((c) => m.set(`${c.w}-${c.h}`, c.n)); return m }, [cells])
  const max = Math.max(1, ...cells.map((c) => c.n))
  const lab = 30, gap = 2
  const cw = Math.max(6, (w - lab) / 24 - gap), ch = Math.min(22, Math.max(12, cw))
  const H = 7 * (ch + gap) + 18
  const order = [1, 2, 3, 4, 5, 6, 0]
  const step = (v: number) => (v === 0 ? -1 : Math.min(6, Math.floor((v / max) * 6.999)))
  return (
    <div ref={ref} className="relative w-full">
      {w > 0 && (
        <svg width={w} height={H} role="img" aria-label="Mapa de calor de movimento por dia e hora">
          {order.map((d, row) => (
            <g key={d}>
              <text x={0} y={row * (ch + gap) + ch / 2} dy="0.32em" fontSize="10" fill="var(--viz-axis)">{DOW[d]}</text>
              {Array.from({ length: 24 }, (_, h) => {
                const n = grid.get(`${d}-${h}`) ?? 0
                const s = step(n)
                const x = lab + h * (cw + gap), y = row * (ch + gap)
                return (
                  <rect key={h} x={x} y={y} width={cw} height={ch} rx={3} fill={s < 0 ? 'var(--viz-empty)' : SEQ[s]}
                    className="viz-fade" style={{ animationDelay: `${(h + row * 3) * 12}ms`, cursor: 'pointer' }}
                    stroke={hover && hover.w === d && hover.h === h ? 'var(--viz-axis)' : 'none'} strokeWidth={1.5}
                    onPointerEnter={() => setHover({ w: d, h, n, x: x + cw / 2, y })} onPointerLeave={() => setHover(null)} />
                )
              })}
            </g>
          ))}
          {[0, 6, 12, 18, 23].map((h) => (
            <text key={h} x={lab + h * (cw + gap) + cw / 2} y={H - 4} textAnchor="middle" fontSize="10" fill="var(--viz-axis)">{h}h</text>
          ))}
        </svg>
      )}
      {hover && <Tip x={hover.x} y={hover.y} w={w}><b className="text-slate-800">{DOW[hover.w]}, {hover.h}h–{hover.h + 1}h</b><p className="text-slate-600">{hover.n} {hover.n === 1 ? 'movimento' : 'movimentos'}</p></Tip>}
      <div className="mt-2 flex items-center justify-end gap-1 text-[10px] text-slate-500">
        menos {SEQ.map((c) => <span key={c} className="h-2.5 w-4 rounded-sm" style={{ background: c }} />)} mais
      </div>
    </div>
  )
}

/** Funil afunilado com a conversão entre etapas. */
export function Funnel({ stages }: { stages: { label: string; value: number }[] }) {
  const [ref, w] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const max = Math.max(1, ...stages.map((s) => s.value))
  const rowH = 40, gap = 6, H = stages.length * (rowH + gap)
  const label = Math.min(150, w * 0.32)
  const iw = Math.max(40, w - label - 60)
  const widthOf = (v: number) => Math.max(10, (v / max) * iw)
  return (
    <div ref={ref} className="w-full">
      {w > 0 && (
        <svg width={w} height={H} role="img" aria-label="Funil de conversão">
          {stages.map((s, i) => {
            const y = i * (rowH + gap)
            const top = widthOf(s.value), bot = Math.max(10, top * 0.86)
            const cx = label + iw / 2
            const pts = `${cx - top / 2},${y} ${cx + top / 2},${y} ${cx + bot / 2},${y + rowH} ${cx - bot / 2},${y + rowH}`
            const conv = i > 0 && stages[i - 1].value > 0 && s.value <= stages[i - 1].value ? Math.round((s.value / stages[i - 1].value) * 100) : null
            return (
              <g key={s.label} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} style={{ cursor: 'default' }}>
                <text x={0} y={y + rowH / 2} dy="0.32em" fontSize="12" fill="currentColor" fontWeight={hover === i ? 700 : 500}>{s.label}</text>
                <polygon points={pts} fill={ORD[Math.min(ORD.length - 1, i)]} opacity={hover == null || hover === i ? 1 : 0.55} className="viz-fade" style={{ animationDelay: `${i * 90}ms`, transition: 'opacity .2s' }} />
                <text x={cx} y={y + rowH / 2} dy="0.32em" textAnchor="middle" fontSize="13" fontWeight="700" fill="#fff">{s.value}</text>
                {conv != null && <text x={w - 4} y={y + rowH / 2} dy="0.32em" textAnchor="end" fontSize="11" fill="var(--viz-axis)">{conv}%</text>}
              </g>
            )
          })}
        </svg>
      )}
    </div>
  )
}

/** Barras horizontais com rótulo direto. */
export function HBars({ items, fmt, color = 'var(--viz-1)', masked = false }: { items: { label: string; value: number; color?: string; sub?: string }[]; fmt: (v: number) => string; color?: string; masked?: boolean }) {
  const max = Math.max(1, ...items.map((i) => i.value))
  return (
    <ul className="flex flex-col gap-2.5">
      {items.map((it, i) => (
        <li key={it.label} className="group">
          <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
            <span className="truncate font-medium text-slate-700">{it.label}{it.sub && <span className="ml-1 font-normal text-slate-400">{it.sub}</span>}</span>
            <b className="shrink-0 text-slate-800">{masked ? '••••' : fmt(it.value)}</b>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-slate-100">
            <div className="viz-grow h-full rounded-full transition-[filter] group-hover:brightness-110" style={{ width: `${Math.max(2, (it.value / max) * 100)}%`, background: it.color ?? color, animationDelay: `${i * 70}ms` }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

/** Uma barra segmentada (composição) com 2px de espaço entre partes e legenda. */
export function StackBar({ items }: { items: { label: string; value: number; color: string }[] }) {
  const total = items.reduce((a, b) => a + b.value, 0)
  const [hover, setHover] = useState<number | null>(null)
  return (
    <div className="flex flex-col gap-3">
      <div className="flex h-4 w-full gap-[2px] overflow-hidden rounded-full bg-slate-100">
        {total > 0 && items.filter((i) => i.value > 0).map((it, i) => (
          <div key={it.label} className="viz-grow h-full first:rounded-l-full last:rounded-r-full" title={`${it.label}: ${it.value}`}
            onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}
            style={{ width: `${(it.value / total) * 100}%`, background: it.color, opacity: hover == null || hover === i ? 1 : 0.5, animationDelay: `${i * 80}ms` }} />
        ))}
      </div>
      <Legend items={items.map((i) => ({ label: i.label, color: i.color, value: ` ${i.value}` }))} />
    </div>
  )
}

/** Anel de progresso (ex.: este mês em relação ao mês passado). */
export function Ring({ value, max, size = 120, color = 'var(--viz-1)', children }: { value: number; max: number; size?: number; color?: string; children?: ReactNode }) {
  const r = size / 2 - 8, C = 2 * Math.PI * r
  const f = max > 0 ? Math.min(1, value / max) : 0
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--viz-empty)" strokeWidth={10} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={10} strokeLinecap="round"
          strokeDasharray={`${C * f} ${C}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: 'stroke-dasharray 1s cubic-bezier(.3,.7,.2,1)' }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{children}</div>
    </div>
  )
}

/** Colunas por dia (contagens), com dica. */
export function Columns({ dates, values, color = 'var(--viz-3)', height = 120, unit }: { dates: string[]; values: number[]; color?: string; height?: number; unit: string }) {
  const [ref, w] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const max = niceMax(Math.max(1, ...values))
  const n = values.length, gap = 2
  const bw = Math.max(2, (w - gap * (n - 1)) / Math.max(1, n))
  const ih = height - 16
  return (
    <div ref={ref} className="relative w-full" style={{ height }}>
      {w > 0 && (
        <svg width={w} height={height} role="img" aria-label={`Colunas de ${unit} por dia`}>
          <line x1={0} x2={w} y1={ih} y2={ih} stroke="var(--viz-grid)" />
          {values.map((v, i) => {
            const h = v > 0 ? Math.max(3, (v / max) * (ih - 4)) : 0
            return (
              <g key={i} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}>
                <rect x={i * (bw + gap)} y={0} width={bw} height={ih} fill="transparent" />
                {h > 0 && <rect x={i * (bw + gap)} y={ih - h} width={bw} height={h} rx={Math.min(4, bw / 2)} fill={color} opacity={hover == null || hover === i ? 1 : 0.5} className="viz-rise" style={{ animationDelay: `${i * 15}ms` }} />}
              </g>
            )
          })}
          {[0, n - 1].map((i) => dates[i] && <text key={i} x={i === 0 ? 0 : w} y={height - 2} textAnchor={i === 0 ? 'start' : 'end'} fontSize="10" fill="var(--viz-axis)">{shortDate(dates[i])}</text>)}
        </svg>
      )}
      {hover != null && w > 0 && <Tip x={hover * (bw + gap) + bw / 2} y={ih - (values[hover] / max) * (ih - 4)} w={w}><b className="text-slate-800">{shortDate(dates[hover])}</b><p className="text-slate-600">{values[hover]} {unit}</p></Tip>}
    </div>
  )
}

/** Colunas divergentes a partir do zero: acima = sobra, abaixo = falta (uma marca por dia). */
export function DivergingColumns({ dates, up, down, upLabel, downLabel, upColor = 'var(--viz-1)', downColor = 'var(--viz-8)', height = 180, fmt }: {
  dates: string[]; up: number[]; down: number[]; upLabel: string; downLabel: string; upColor?: string; downColor?: string; height?: number; fmt: (v: number) => string
}) {
  const [ref, w] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const max = niceMax(Math.max(1, ...up, ...down))
  const n = dates.length, gap = 2
  const bw = Math.max(2, (w - gap * (n - 1)) / Math.max(1, n))
  const ih = height - 16, mid = ih / 2, half = mid - 4
  const hasAny = up.some((v) => v > 0) || down.some((v) => v > 0)
  return (
    <div className="flex flex-col gap-2">
      <Legend items={[{ label: downLabel, color: downColor }, { label: upLabel, color: upColor }]} />
      <div ref={ref} className="relative w-full" style={{ height }}>
        {w > 0 && (
          <svg width={w} height={height} role="img" aria-label={`${downLabel} e ${upLabel} por dia`}>
            <line x1={0} x2={w} y1={mid} y2={mid} stroke="var(--viz-axis)" strokeOpacity={0.5} />
            <text x={0} y={10} fontSize="10" fill="var(--viz-axis)">+{fmt(max)}</text>
            <text x={0} y={ih - 2} fontSize="10" fill="var(--viz-axis)">−{fmt(max)}</text>
            {dates.map((_, i) => {
              const hu = up[i] > 0 ? Math.max(3, (up[i] / max) * half) : 0
              const hd = down[i] > 0 ? Math.max(3, (down[i] / max) * half) : 0
              const x = i * (bw + gap), r = Math.min(4, bw / 2), dim = hover == null || hover === i ? 1 : 0.45
              return (
                <g key={i} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}>
                  <rect x={x} y={0} width={bw} height={ih} fill="transparent" />
                  {hu > 0 && <path d={`M${x},${mid - 1} v${-(hu - r)} q0,${-r} ${r},${-r} h${bw - 2 * r} q${r},0 ${r},${r} v${hu - r} z`} fill={upColor} opacity={dim} />}
                  {hd > 0 && <path d={`M${x},${mid + 1} v${hd - r} q0,${r} ${r},${r} h${bw - 2 * r} q${r},0 ${r},${-r} v${-(hd - r)} z`} fill={downColor} opacity={dim} />}
                </g>
              )
            })}
            {[0, n - 1].map((i) => dates[i] && <text key={i} x={i === 0 ? 0 : w} y={height - 2} textAnchor={i === 0 ? 'start' : 'end'} fontSize="10" fill="var(--viz-axis)">{shortDate(dates[i])}</text>)}
          </svg>
        )}
        {!hasAny && w > 0 && <div className="pointer-events-none absolute inset-0 flex items-center justify-center"><span className="rounded-full bg-white px-3 py-1 text-xs text-slate-500 ring-1 ring-slate-200">Nenhuma diferença no período</span></div>}
        {hover != null && w > 0 && (
          <Tip x={hover * (bw + gap) + bw / 2} y={mid - (up[hover] / max) * half} w={w}>
            <b className="text-slate-800">{shortDate(dates[hover])}</b>
            <p className="text-slate-600">{downLabel}: {fmt(down[hover])}</p>
            <p className="text-slate-600">{upLabel}: {fmt(up[hover])}</p>
          </Tip>
        )}
      </div>
    </div>
  )
}
