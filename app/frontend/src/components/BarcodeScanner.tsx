import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Camera, CameraOff, Flashlight, Keyboard, ScanLine, Usb } from 'lucide-react'
import { decodeImage } from '../lib/ean'
import { beep } from '../lib/useScanner'
import { Alert, Button, Input, Modal } from './ui'

// Três formas de ler código de barras:
// 1) câmera do celular/computador: usa o leitor nativo do navegador (BarcodeDetector) quando existe
//    e, se não existir (iPhone, Firefox), o nosso leitor de EAN-13/EAN-8/UPC;
// 2) leitor USB ou Bluetooth (ex.: comprado na Shopee), que funciona como teclado e envia Enter;
// 3) digitação manual.
type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> }
declare global { interface Window { BarcodeDetector?: new (o?: { formats?: string[] }) => Detector } }

export const cameraAvailable = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

export function BarcodeScanner({ title = 'Ler código de barras', continuous = false, onCode, onClose, children }: {
  title?: string
  /** Continua lendo após cada código (entrada rápida de estoque). */
  continuous?: boolean
  onCode: (code: string) => void | Promise<void>
  onClose: () => void
  children?: ReactNode
}) {
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const [typed, setTyped] = useState('')
  const [camera, setCamera] = useState<'off' | 'starting' | 'on' | 'error'>('off')
  const [torch, setTorch] = useState<boolean | null>(null)
  const [last, setLast] = useState('')
  const [help, setHelp] = useState(false)
  const stream = useRef<MediaStream | null>(null)
  const lastAt = useRef<{ code: string; t: number }>({ code: '', t: 0 })
  const candidate = useRef<{ code: string; n: number }>({ code: '', n: 0 })
  const busy = useRef(false)

  async function emit(code: string) {
    const c = code.trim()
    if (!c || busy.current) return
    const now = Date.now()
    if (c === lastAt.current.code && now - lastAt.current.t < 1800) return // mesma etiqueta ainda na frente da câmera
    lastAt.current = { code: c, t: now }
    setLast(c)
    beep()
    if (navigator.vibrate) navigator.vibrate(60)
    busy.current = true
    try { await onCode(c) } finally { busy.current = false }
    if (!continuous) stop()
  }

  function stop() {
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
    setCamera('off')
  }

  async function startCamera() {
    setCamera('starting')
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false,
      })
      const track = stream.current.getVideoTracks()[0]
      const caps = (track.getCapabilities?.() ?? {}) as { torch?: boolean; focusMode?: string[] }
      if (caps.focusMode?.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => {})
      setTorch(caps.torch ? false : null)
      if (!video.current) return
      video.current.srcObject = stream.current
      await video.current.play()
      setCamera('on')
      loop()
    } catch {
      stream.current = null
      setCamera('error')
    }
  }

  async function toggleTorch() {
    const track = stream.current?.getVideoTracks()[0]
    if (!track || torch === null) return
    try { await track.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] }); setTorch(!torch) } catch { /* sem lanterna */ }
  }

  function loop() {
    const native = window.BarcodeDetector ? new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'] }) : null
    const tick = async () => {
      const v = video.current
      if (!stream.current || !v) return
      try {
        let code: string | null = null
        if (native) {
          const found = await native.detect(v)
          code = found[0]?.rawValue ?? null
          if (code) await emit(code)
        } else if (v.videoWidth) {
          // recorte central (onde fica a mira), em boa resolução
          const w = Math.min(1280, v.videoWidth), h = Math.round((w / v.videoWidth) * v.videoHeight * 0.5)
          const c = canvas.current ?? (canvas.current = document.createElement('canvas'))
          c.width = w; c.height = h
          const ctx = c.getContext('2d', { willReadFrequently: true })!
          ctx.drawImage(v, 0, v.videoHeight * 0.25, v.videoWidth, v.videoHeight * 0.5, 0, 0, w, h)
          code = decodeImage(ctx.getImageData(0, 0, w, h).data, w, h)
          // exige duas leituras iguais seguidas para não errar
          if (code) {
            candidate.current = candidate.current.code === code ? { code, n: candidate.current.n + 1 } : { code, n: 1 }
            if (candidate.current.n >= 2) { candidate.current = { code: '', n: 0 }; await emit(code) }
          }
        }
      } catch { /* quadro sem código */ }
      if (stream.current) setTimeout(tick, native ? 200 : 120)
    }
    tick()
  }

  useEffect(() => {
    input.current?.focus()
    return () => { stream.current?.getTracks().forEach((t) => t.stop()) }
  }, [])

  return (
    <Modal open title={title} onClose={() => { stop(); onClose() }}>
      <div className="flex flex-col gap-4" data-testid="barcode-scanner">
        {children}

        <div className={`relative overflow-hidden rounded-xl bg-slate-900 ${camera === 'on' || camera === 'starting' ? '' : 'hidden'}`}>
          <video ref={video} playsInline muted className="aspect-[4/3] w-full object-cover sm:aspect-video" />
          {/* mira */}
          <div className="pointer-events-none absolute inset-x-[10%] top-1/2 h-[38%] -translate-y-1/2 rounded-lg border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]">
            <div className="absolute inset-x-2 top-1/2 h-0.5 -translate-y-1/2 animate-pulse bg-red-500" />
          </div>
          <p className="absolute inset-x-0 bottom-2 text-center text-xs font-medium text-white drop-shadow">Centralize o código na mira, deitado, a uns 10–15 cm</p>
          <div className="absolute right-2 top-2 flex gap-2">
            {torch !== null && <button type="button" onClick={toggleTorch} className={`rounded-full p-2 ${torch ? 'bg-amber-400 text-slate-900' : 'bg-black/50 text-white'}`} aria-label="Lanterna"><Flashlight size={18} /></button>}
            <button type="button" onClick={stop} className="rounded-full bg-black/50 p-2 text-white" aria-label="Desligar câmera"><CameraOff size={18} /></button>
          </div>
        </div>

        {camera !== 'on' && camera !== 'starting' && cameraAvailable() && (
          <Button type="button" onClick={startCamera}><Camera size={18} /> Ler com a câmera do celular</Button>
        )}
        {camera === 'error' && <Alert kind="info">Não foi possível abrir a câmera. Permita o acesso à câmera no navegador (o site precisa estar em https) ou use o leitor/digite o código.</Alert>}

        <form onSubmit={(e) => { e.preventDefault(); emit(typed); setTyped('') }} className="flex gap-2">
          <div className="relative flex-1">
            <ScanLine size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input ref={input} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Passe o leitor ou digite o código" className="pl-10" inputMode="numeric" autoComplete="off" aria-label="Código de barras" />
          </div>
          <Button type="submit">OK</Button>
        </form>
        {last && <p className="text-center text-xs text-slate-500">Último código lido: <span className="font-mono font-medium text-slate-700">{last}</span></p>}

        <button type="button" onClick={() => setHelp(!help)} className="inline-flex items-center gap-1.5 self-start text-xs font-medium text-brand-600 hover:underline">
          <Usb size={14} /> Usar leitor USB ou Bluetooth (ex.: da Shopee)
        </button>
        {help && (
          <div className="rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-600">
            <p className="mb-1 flex items-center gap-1 font-semibold text-slate-700"><Keyboard size={14} /> O leitor funciona como um teclado — não precisa instalar nada.</p>
            <p><b>USB:</b> conecte no computador e leia; o código cai aqui (e também direto na tela do Estoque, sem abrir esta janela).</p>
            <p><b>Bluetooth:</b> pareie como teclado (modo HID — veja no manual, geralmente lendo o código "HID" ou "Keyboard"). Funciona no computador, Android e iPhone.</p>
            <p><b>Configuração:</b> deixe o leitor enviando <b>Enter</b> no final (já vem assim de fábrica) e com o idioma do teclado igual ao do aparelho (US ou ABNT). Leitores 1D leem EAN/UPC dos produtos; para QR Code, use um leitor 2D.</p>
          </div>
        )}
      </div>
    </Modal>
  )
}
