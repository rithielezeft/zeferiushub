import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, RotateCcw } from 'lucide-react'

/** Se uma tela quebrar, mostra um aviso no lugar dela (o menu continua funcionando) em vez de deixar tudo em branco. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('[tela com erro]', error, info.componentStack) }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="mx-auto mt-10 max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm" role="alert" data-testid="screen-error">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-600"><AlertTriangle size={24} /></div>
        <p className="text-lg font-semibold">Esta tela não abriu direito</p>
        <p className="mt-1 text-sm text-slate-500">Algo deu errado ao mostrar esta página. Tente de novo; se continuar, mande uma mensagem em Sugestões de melhoria contando o que estava fazendo.</p>
        <div className="mt-4 flex justify-center gap-2">
          <button onClick={() => this.setState({ error: null })} className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700"><RotateCcw size={16} /> Tentar de novo</button>
          <a href="/" className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 px-4 text-sm font-medium hover:bg-slate-50">Ir para a Central</a>
        </div>
      </div>
    )
  }
}
