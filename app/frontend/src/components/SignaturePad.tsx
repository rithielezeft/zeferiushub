import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'

/** Assinatura com o dedo (celular) ou mouse. Devolve PNG em data URL. */
export default function SignaturePad({ onChange }: { onChange: (dataUrl: string | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const [empty, setEmpty] = useState(true)

  useEffect(() => {
    const c = canvas.current!
    const ratio = window.devicePixelRatio || 1
    c.width = c.offsetWidth * ratio
    c.height = c.offsetHeight * ratio
    const ctx = c.getContext('2d')!
    ctx.scale(ratio, ratio)
    ctx.lineWidth = 2.2
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#0f172a'
  }, [])

  const pos = (e: RPointerEvent) => {
    const r = canvas.current!.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top] as const
  }

  function down(e: RPointerEvent) {
    e.preventDefault()
    canvas.current!.setPointerCapture(e.pointerId)
    drawing.current = true
    const ctx = canvas.current!.getContext('2d')!
    const [x, y] = pos(e)
    ctx.beginPath()
    ctx.moveTo(x, y)
  }
  function move(e: RPointerEvent) {
    if (!drawing.current) return
    const ctx = canvas.current!.getContext('2d')!
    const [x, y] = pos(e)
    ctx.lineTo(x, y)
    ctx.stroke()
    if (empty) setEmpty(false)
  }
  function up() {
    if (!drawing.current) return
    drawing.current = false
    if (!empty) onChange(exportSmall())
  }
  function exportSmall() {
    // reduz para no máx. 600px de largura para economizar espaço no banco
    const src = canvas.current!
    const w = Math.min(600, src.offsetWidth)
    const h = Math.round((w / src.offsetWidth) * src.offsetHeight)
    const out = document.createElement('canvas')
    out.width = w
    out.height = h
    const ctx = out.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, w, h)
    ctx.drawImage(src, 0, 0, w, h)
    return out.toDataURL('image/png')
  }
  function clear() {
    const c = canvas.current!
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height)
    setEmpty(true)
    onChange(null)
  }

  return (
    <div>
      <div className="relative">
        <canvas
          ref={canvas}
          className="sig-canvas h-40 w-full touch-none rounded-lg border-2 border-dashed border-slate-300 bg-white"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerLeave={up}
        />
        {empty && <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-slate-400">Assine aqui</span>}
      </div>
      <button type="button" onClick={clear} className="mt-1 text-sm text-slate-500 hover:underline">Limpar assinatura</button>
    </div>
  )
}
