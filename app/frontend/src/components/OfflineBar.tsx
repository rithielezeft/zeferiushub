import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { CloudOff, Download, Monitor, RefreshCw, Smartphone, TriangleAlert, X } from 'lucide-react'
import { clearFailed, onOffline, syncQueue, offlineState } from '../lib/offline'
import { Button, Modal } from './ui'

/** Faixa de conexão: sem internet, enviando a fila ou alterações que não puderam ser enviadas. */
export function OfflineBar() {
  const [s, setS] = useState({ ...offlineState })
  const [details, setDetails] = useState(false)
  useEffect(() => onOffline(setS), [])
  if (s.online && !s.pending && !s.syncing && !s.failed.length) return null
  return (
    <>
      <div className={`flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-1.5 text-xs sm:text-sm ${!s.online ? 'bg-slate-800 text-white' : s.failed.length && !s.pending ? 'bg-red-600 text-white' : 'bg-sky-600 text-white'}`} data-testid="offline-bar">
        {!s.online ? (
          <span className="flex items-center gap-1.5"><CloudOff size={15} /> <b>Sem internet.</b> Você pode continuar usando: {s.pending ? <><b>{s.pending}</b> alteração(ões) guardada(s) neste aparelho</> : 'o que fizer fica guardado neste aparelho'} e será enviado quando a conexão voltar.</span>
        ) : s.syncing || s.pending ? (
          <span className="flex items-center gap-1.5"><RefreshCw size={15} className="animate-spin" /> Conexão de volta: enviando {s.pending} alteração(ões) feita(s) sem internet…</span>
        ) : (
          <span className="flex items-center gap-1.5"><TriangleAlert size={15} /> {s.failed.length} alteração(ões) feita(s) sem internet não puderam ser enviadas.</span>
        )}
        {s.online && s.pending > 0 && !s.syncing && <button onClick={() => syncQueue()} className="font-semibold underline">Enviar agora</button>}
        {s.failed.length > 0 && <button onClick={() => setDetails(true)} className="font-semibold underline" data-testid="offline-failed">Ver detalhes</button>}
      </div>
      {details && createPortal(
        <Modal open title="Alterações não enviadas" onClose={() => setDetails(false)}>
          <div className="flex flex-col gap-3">
            <p className="text-sm text-slate-600">Estas alterações foram feitas sem internet e o servidor recusou ao enviar (por exemplo, o registro mudou em outro aparelho ou faltou permissão). Confira e refaça se precisar.</p>
            <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 text-sm">
              {s.failed.map((f, i) => <li key={i} className="px-3 py-2"><p className="font-medium">{f.label}</p><p className="text-xs text-slate-500">{new Date(f.at).toLocaleString('pt-BR')} · {f.error}</p></li>)}
            </ul>
            <Button variant="secondary" onClick={() => { clearFailed(); setDetails(false) }}><X size={16} /> Limpar a lista</Button>
          </div>
        </Modal>,
        document.body,
      )}
    </>
  )
}

type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
// o pedido de instalação do navegador é guardado em main.tsx (chega antes desta tela existir)
const win = () => window as unknown as { __zhInstall?: BIPEvent | null }
const getDeferred = () => (typeof window !== 'undefined' ? win().__zhInstall ?? null : null)
const standalone = () => typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true)

/** Botão "Instalar o app": instala o sistema como programa no computador ou no celular (abre em janela própria e funciona sem internet). */
export function InstallApp({ className = '' }: { className?: string }) {
  const [, tick] = useState(0)
  const [help, setHelp] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [installed, setInstalled] = useState(false)
  useEffect(() => {
    const f = () => tick((x) => x + 1)
    const done = () => setInstalled(true)
    window.addEventListener('zh-install-change', f); window.addEventListener('appinstalled', done)
    return () => { window.removeEventListener('zh-install-change', f); window.removeEventListener('appinstalled', done) }
  }, [])
  if (standalone() || installed) return null
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent)
  const ready = !!getDeferred()

  /** Abre direto a janela de instalação do navegador. Se o navegador ainda não liberou, espera um instante por ela. */
  async function install() {
    let deferred = getDeferred()
    if (!deferred && !ios) {
      setWaiting(true)
      deferred = await new Promise<BIPEvent | null>((resolve) => {
        const t = setTimeout(() => { window.removeEventListener('zh-install-change', on); resolve(getDeferred()) }, 3000)
        function on() { if (getDeferred()) { clearTimeout(t); window.removeEventListener('zh-install-change', on); resolve(getDeferred()) } }
        window.addEventListener('zh-install-change', on)
      })
      setWaiting(false)
    }
    if (deferred) {
      try {
        await deferred.prompt()
        const choice = await deferred.userChoice.catch(() => null)
        win().__zhInstall = null; tick((x) => x + 1)
        if (choice?.outcome === 'accepted') setInstalled(true)
        return
      } catch { /* o navegador recusou abrir: mostra o passo a passo */ }
    }
    setHelp(true) // iPhone (Safari não tem instalação automática) ou navegador sem suporte
  }
  return (
    <>
      <button onClick={install} disabled={waiting} className={className} data-testid="install-app" data-ready={ready ? '1' : undefined}>
        {waiting ? <RefreshCw size={16} className="animate-spin" /> : <Download size={16} />} {waiting ? 'Abrindo instalação…' : 'Instalar o app'}
        {ready && !waiting && <span className="ml-auto h-2 w-2 rounded-full bg-emerald-500" aria-hidden />}
      </button>
      {help && createPortal(
        <Modal open title="Instalar o Zeferius Hub" onClose={() => setHelp(false)}>
          <div className="flex flex-col gap-3 text-sm text-slate-700" data-testid="install-help">
            <p>Instalado, o sistema abre em janela própria, com ícone na área de trabalho ou na tela inicial, e continua funcionando sem internet: o que você fizer fica guardado e é enviado quando a conexão voltar.</p>
            {ios ? (
              <p className="flex gap-2"><Smartphone size={18} className="shrink-0 text-brand-600" /> <span>No <b>iPhone/iPad</b> (Safari): toque em <b>Compartilhar</b> e depois em <b>Adicionar à Tela de Início</b>.</span></p>
            ) : (
              <>
                <p className="flex gap-2"><Monitor size={18} className="shrink-0 text-brand-600" /> <span>No <b>computador</b> (Chrome ou Edge): clique no ícone de instalar na barra de endereço (um monitor com seta) ou no menu <b>⋮ › Instalar Zeferius Hub</b>.</span></p>
                <p className="flex gap-2"><Smartphone size={18} className="shrink-0 text-brand-600" /> <span>No <b>Android</b> (Chrome): menu <b>⋮ › Instalar app</b> ou <b>Adicionar à tela inicial</b>.</span></p>
              </>
            )}
            {!ios && <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-500">Não aparece a opção? Atualize a página uma vez (F5) e tente de novo. Se o app já estiver instalado, abra pelo atalho na área de trabalho ou no menu Iniciar.</p>}
            <Button onClick={() => setHelp(false)}>Entendi</Button>
          </div>
        </Modal>,
        document.body,
      )}
    </>
  )
}
