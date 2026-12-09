// Service worker do Zeferius Hub: deixa o app abrir e funcionar sem internet.
// • Telas e arquivos do app: guardados neste aparelho.
// • config.json: rede primeiro, cópia guardada quando sem internet (o app precisa dele para abrir).
// • Dados do banco: quem cuida é o app (lib/offline.ts): cópia das leituras e fila de alterações.
const BUILD = "0bb7d12bc9" // trocado no build pela versão
const CACHE = `zh-shell-${BUILD}`
// arquivos do app deste build (js, css, imagens): guardados na instalação para abrir sem internet
const ASSETS = ["/assets/ano_novo-XCUOOMLM.webp","/assets/app-D64E4F25.css","/assets/app-UJ3OT3VT.js","/assets/carnaval-KCZPQRWN.webp","/assets/chunk-73SC44GM.js","/assets/chunk-BGCUZU2G.js","/assets/chunk-IEBBGOER.js","/assets/chunk-IGBOSOOK.js","/assets/chunk-NEE46VFK.js","/assets/chunk-P7RYCUUM.js","/assets/chunk-R4MY7L2S.js","/assets/chunk-VY3IYABY.js","/assets/chunk-WEHPT6CF.js","/assets/criancas-W2QDHOK2.webp","/assets/natal-UB6IF6KF.webp","/assets/padrao-ZJLGNGII.webp","/assets/pascoa-4SP5JFZF.webp"]
const SHELL = ['/', '/index.html', '/config.json', '/manifest.json', '/favicon.png', '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '/logo.png']

self.addEventListener('install', (e) => {
  // guarda cada arquivo separado: se um falhar, o service worker instala do mesmo jeito (antes um erro travava a instalação do app)
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all([...SHELL, ...ASSETS].map((u) => c.add(u).catch(() => undefined)))).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('zh-shell-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()))
})
const networkFirst = (req, key) => fetch(req).then((res) => {
  if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key || req, copy)) }
  return res
}).catch(() => caches.match(key || req).then((hit) => hit || Promise.reject(new Error('offline'))))

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/v1/')) return
  if (url.pathname === '/config.json') { e.respondWith(networkFirst(req, '/config.json')); return }
  // navegação: rede primeiro (guarda a versão nova), cai para o app guardado quando offline
  if (req.mode === 'navigate') { e.respondWith(networkFirst(req, '/index.html')); return }
  // arquivos do app (js/css/imagens com hash): cache primeiro
  if (/\.(js|css|png|svg|webp|woff2?|ico)$/.test(url.pathname)) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)) }
      return res
    })))
  }
})
