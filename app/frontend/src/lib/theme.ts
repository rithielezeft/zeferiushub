import { useEffect, useState } from 'react'

export type ThemePref = 'light' | 'dark' | 'system'
const KEY = 'zh.theme'
const listeners = new Set<(t: ThemePref) => void>()

export function storedTheme(): ThemePref {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'dark' || v === 'light' || v === 'system' ? v : 'system'
  } catch {
    return 'system'
  }
}

function systemDark() {
  try { return window.matchMedia('(prefers-color-scheme: dark)').matches } catch { return false }
}

export function isDark(pref: ThemePref = storedTheme()) {
  return pref === 'dark' || (pref === 'system' && systemDark())
}

/** Aplica o tema na página inteira (classe "dark" no <html>) e lembra neste navegador. */
export function applyTheme(pref: ThemePref, animate = false) {
  try { localStorage.setItem(KEY, pref) } catch { /* sem armazenamento */ }
  const root = document.documentElement
  if (animate) {
    root.classList.add('theme-anim')
    window.setTimeout(() => root.classList.remove('theme-anim'), 350)
  }
  const dark = isDark(pref)
  root.classList.toggle('dark', dark)
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0b1120' : '#ffffff')
  listeners.forEach((l) => l(pref))
}

/** Chamado uma vez ao abrir o app, antes de desenhar a tela (evita "piscar" branco). */
export function initTheme() {
  applyTheme(storedTheme())
  try {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (storedTheme() === 'system') applyTheme('system')
    })
  } catch { /* navegador antigo */ }
}

/** Tema atual + se está escuro agora (reage a mudanças). */
export function useTheme() {
  const [pref, setPref] = useState<ThemePref>(storedTheme)
  const [dark, setDark] = useState(() => isDark())
  useEffect(() => {
    const l = (p: ThemePref) => { setPref(p); setDark(isDark(p)) }
    listeners.add(l)
    return () => { listeners.delete(l) }
  }, [])
  return { pref, dark }
}
