import { useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'

const KEY = 'zh.notify'
export interface NotifyPrefs { desktop: boolean; sound: boolean }

export function notifyPrefs(): NotifyPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}')
    return { desktop: v.desktop === true, sound: v.sound !== false }
  } catch {
    return { desktop: false, sound: true }
  }
}
export function setNotifyPrefs(p: NotifyPrefs) {
  try { localStorage.setItem(KEY, JSON.stringify(p)) } catch { /* sem armazenamento */ }
}

export async function notifyPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof Notification === 'undefined') return 'unsupported'
  if (Notification.permission === 'default') return Notification.requestPermission()
  return Notification.permission
}

let audioCtx: AudioContext | null = null
/** Som curto de "mensagem nova" gerado no navegador (sem arquivo de áudio). */
export function ping() {
  try {
    audioCtx = audioCtx ?? new AudioContext()
    const t = audioCtx.currentTime
    ;[880, 1320].forEach((f, i) => {
      const o = audioCtx!.createOscillator()
      const g = audioCtx!.createGain()
      o.type = 'sine'
      o.frequency.value = f
      g.gain.setValueAtTime(0.0001, t + i * 0.12)
      g.gain.exponentialRampToValueAtTime(0.18, t + i * 0.12 + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.12 + 0.25)
      o.connect(g).connect(audioCtx!.destination)
      o.start(t + i * 0.12)
      o.stop(t + i * 0.12 + 0.3)
    })
  } catch { /* sem áudio */ }
}

export interface ChatCounts { waiting: number; automation: number; active: number; mine: number; unread: number; latest: string | null }

/**
 * Contadores do atendimento (consulta a cada 10 s). Quando chega mensagem nova,
 * toca o som e mostra a notificação do navegador, conforme a escolha da pessoa.
 */
export function useChatCounts(tenantId: string | undefined, enabled: boolean, every = 10_000) {
  const [counts, setCounts] = useState<ChatCounts | null>(null)
  const last = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (!tenantId || !enabled) { setCounts(null); return }
    let alive = true
    last.current = undefined
    const tick = async () => {
      const { data } = await supabase.rpc('chat_counts', { p_tenant: tenantId })
      if (!alive || !data) return
      const c = data as ChatCounts
      setCounts(c)
      if (last.current !== undefined && c.latest && c.latest !== last.current) {
        const p = notifyPrefs()
        if (p.sound) ping()
        if (p.desktop && typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
          try {
            const n = new Notification('Nova mensagem no atendimento', { body: `${c.waiting} na espera · ${c.unread} não lidas`, tag: 'zh-chat' })
            n.onclick = () => { window.focus(); n.close() }
          } catch { /* sem notificação */ }
        }
      }
      last.current = c.latest
      document.title = document.title.replace(/^\(\d+\) /, '')
      if (c.unread > 0) document.title = `(${c.unread}) ${document.title}`
    }
    tick()
    const id = window.setInterval(tick, every)
    return () => { alive = false; window.clearInterval(id) }
  }, [tenantId, enabled, every])
  return counts
}
