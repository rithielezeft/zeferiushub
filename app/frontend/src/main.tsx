import './index.css'
import { isConfigured, loadEnv } from './lib/env'
import { initTheme } from './lib/theme'

initTheme()

// App instalável (PWA): registra o service worker logo no início (o app carrega depois do evento "load",
// então esperar por ele fazia o registro nunca acontecer). Só no site publicado.
type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
const w = window as unknown as { __zhInstall?: BIPEvent | null }
w.__zhInstall = null
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); w.__zhInstall = e as BIPEvent; window.dispatchEvent(new Event('zh-install-change')) })
window.addEventListener('appinstalled', () => { w.__zhInstall = null; window.dispatchEvent(new Event('zh-install-change')) })
if (import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext && window.top === window.self) {
  navigator.serviceWorker.register('/sw.js').catch((e: Error) => { (window as unknown as { __zhSwError?: string }).__zhSwError = e?.message || String(e) })
}

// Primeiro descobre em qual ambiente está (config.json, configuração deste navegador ou .env);
// sem Supabase configurado, abre a tela "Configurar este ambiente".
loadEnv().then(async () => {
  const force = new URLSearchParams(window.location.search).has('configurar')
  if (isConfigured() && !force) (await import('./app')).mount()
  else (await import('./pages/Setup')).mountSetup()
})
