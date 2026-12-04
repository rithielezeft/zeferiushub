import { useEffect, useRef } from 'react'

/**
 * Leitor de código de barras USB ou Bluetooth (como os vendidos na Shopee/Mercado Livre):
 * ele funciona como um teclado que "digita" o código muito rápido e aperta Enter.
 * Este hook escuta a página inteira e separa a leitura do leitor da digitação de uma pessoa
 * pela velocidade (teclas a menos de ~50 ms uma da outra).
 * Se o foco estiver num campo de texto, o leitor digita no campo normalmente (não interceptamos).
 */
export function useBarcodeScanner(onScan: (code: string) => void, enabled = true) {
  const buf = useRef('')
  const times = useRef<number[]>([])
  const cb = useRef(onScan)
  cb.current = onScan

  useEffect(() => {
    if (!enabled) return
    const reset = () => { buf.current = ''; times.current = [] }
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return
      if (e.ctrlKey || e.altKey || e.metaKey) return
      const now = performance.now()
      const last = times.current[times.current.length - 1]
      if (last && now - last > 80) reset() // pausa longa: era digitação humana
      if (e.key === 'Enter' || e.key === 'Tab') {
        const code = buf.current
        const t = times.current
        const avg = t.length > 1 ? (t[t.length - 1] - t[0]) / (t.length - 1) : Infinity
        reset()
        if (code.length >= 6 && avg < 50) { e.preventDefault(); cb.current(code) }
        return
      }
      if (e.key.length === 1) { buf.current += e.key; times.current.push(now) }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [enabled])
}

/** Bipe curto de confirmação (sem arquivo de áudio). */
export function beep(ok = true) {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new Ctx()
    const o = ctx.createOscillator(), g = ctx.createGain()
    o.frequency.value = ok ? 1650 : 320
    g.gain.value = 0.08
    o.connect(g); g.connect(ctx.destination)
    o.start(); o.stop(ctx.currentTime + (ok ? 0.09 : 0.25))
    o.onended = () => ctx.close()
  } catch { /* sem áudio */ }
}
