import './index.css'
import { isConfigured, loadEnv } from './lib/env'
import { initTheme } from './lib/theme'

initTheme()

// Primeiro descobre em qual ambiente está (config.json, configuração deste navegador ou .env);
// sem Supabase configurado, abre a tela "Configurar este ambiente".
loadEnv().then(async () => {
  const force = new URLSearchParams(window.location.search).has('configurar')
  if (isConfigured() && !force) (await import('./app')).mount()
  else (await import('./pages/Setup')).mountSetup()
})
