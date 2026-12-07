import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowRight, BarChart3, Building2, Calendar, CircleHelp, ClipboardList, CornerDownLeft, FileSignature, FileText, LayoutDashboard, LifeBuoy, MessagesSquare,
  Package, Plug, Search, ShoppingCart, Sparkles, Target, User, UserCog, Users, Wallet, Wrench, Lightbulb } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { allowed, Kbd, quickActions } from '../lib/shortcuts'
import { ORDER_STATUS } from '../lib/format'

interface Entry { id: string; group: string; label: string; sub?: string; to: string; icon: typeof Search; key?: string; words?: string }

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Busca geral (Ctrl+K): telas, ações e registros (clientes, ordens, produtos). */
export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { access, perm, can, current, segment, isPlatformAdmin } = useAuth()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const [records, setRecords] = useState<Entry[]>([])
  const input = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => { if (open) { setQ(''); setSel(0); setRecords([]); setTimeout(() => input.current?.focus(), 30) } }, [open])

  const base = useMemo<Entry[]>(() => {
    const ok = (m: Parameters<typeof access>[0]) => { const l = access(m); return l !== 'none' && l !== 'locked' }
    const admin = can('owner', 'admin')
    const pages: (Entry & { show: boolean })[] = [
      { id: 'p-home', group: 'Telas', label: 'Central', to: '/', icon: LayoutDashboard, words: 'inicio painel dashboard', show: true },
      { id: 'p-clients', group: 'Telas', label: 'Lista de clientes', to: '/clientes/lista', icon: Users, words: 'cadastro pessoas', show: ok('clients') },
      { id: 'p-orders', group: 'Telas', label: segment.orderPlural, to: '/clientes/ordens', icon: ClipboardList, words: 'os ordem servico', show: ok('orders') },
      { id: 'p-quotes', group: 'Telas', label: 'Orçamentos', to: '/clientes/orcamentos', icon: FileText, words: 'proposta', show: ok('quotes') },
      { id: 'p-tickets', group: 'Telas', label: 'Chamados do portal', to: '/clientes/chamados', icon: LifeBuoy, show: ok('orders') },
      { id: 'p-tech', group: 'Telas', label: 'Minha agenda', to: '/tecnico', icon: Wrench, words: 'tecnico campo', show: ok('orders') },
      { id: 'p-agenda', group: 'Telas', label: 'Agenda', to: '/agenda', icon: Calendar, words: 'calendario compromissos', show: ok('agenda') },
      { id: 'p-stock', group: 'Telas', label: 'Produtos (estoque)', to: '/estoque/produtos', icon: Package, words: 'estoque produtos', show: ok('stock') },
      { id: 'p-pdv', group: 'Telas', label: 'Frente de caixa (vender)', to: '/vendas/caixa', icon: ShoppingCart, words: 'pdv venda caixa', show: ok('sales') },
      { id: 'p-fin', group: 'Telas', label: 'Contas a pagar e receber', to: '/financeiro/contas', icon: Wallet, words: 'financeiro contas pagar receber lançamentos', show: ok('finance') },
      { id: 'p-suggest', group: 'Telas', label: 'Sugestões de melhoria', to: '/sugestoes', icon: Lightbulb, words: 'ideia pedido melhoria sugestão problema', show: true },
      { id: 'p-cash', group: 'Telas', label: 'Caixas (falta e sobra)', to: '/financeiro/caixas', icon: Wallet, words: 'fechamento caixa quebra sangria', show: ok('sales') },
      { id: 'p-chat', group: 'Telas', label: 'Atendimento', to: '/atendimento', icon: MessagesSquare, words: 'whatsapp conversas chat', show: ok('chat') },
      { id: 'p-contracts', group: 'Telas', label: 'Contratos', to: '/empresa/contratos', icon: FileSignature, show: ok('contracts') },
      { id: 'p-reports', group: 'Telas', label: 'Relatórios', to: '/clientes/relatorios', icon: BarChart3, show: perm('reports') !== 'none' },
      { id: 'p-labels', group: 'Telas', label: 'Etiquetas (código de barras e preço)', to: '/estoque/etiquetas', icon: BarChart3, words: 'etiqueta pimaco zebra imprimir código de barras preço', show: ok('stock') },
      { id: 'p-sold', group: 'Telas', label: 'Produtos vendidos (do dia ou período)', to: '/financeiro/vendidos', icon: BarChart3, words: 'vendidos vendas do dia itens produtos saída caixa', show: ok('sales') },
      { id: 'p-sales-report', group: 'Telas', label: 'Relatório de vendas', to: '/financeiro/relatorio-vendas', icon: BarChart3, words: 'produtos mais vendidos ticket médio vendedor', show: ok('sales') && perm('reports') !== 'none' },
      { id: 'p-result', group: 'Telas', label: 'Resultado e lucro', to: '/financeiro/resultado', icon: BarChart3, words: 'lucro real taxas custo bruto líquido financeiro', show: ok('finance') },
      { id: 'p-goals', group: 'Telas', label: 'Metas e comissões', to: '/metas', icon: Target, show: perm('goals') !== 'none' },
      { id: 'p-company', group: 'Empresa', label: 'Dados da empresa', to: '/empresa/dados', icon: Building2, words: 'cnpj logo', show: perm('company') !== 'none' },
      { id: 'p-team', group: 'Empresa', label: 'Equipe e permissões', to: '/empresa/equipe', icon: UserCog, words: 'usuarios setores tecnicos senha', show: admin },
      { id: 'p-pages', group: 'Empresa', label: 'Páginas e ramos', to: '/empresa/paginas', icon: Building2, words: 'modulos ramo atividade os loja', show: admin },
      { id: 'p-integ', group: 'Empresa', label: 'Integrações (WhatsApp, nota fiscal)', to: '/empresa/integracoes', icon: Plug, show: admin },
      { id: 'p-plans', group: 'Empresa', label: 'Meu plano e assinatura', to: '/empresa/planos', icon: Sparkles, words: 'assinatura pagamento upgrade', show: true },
      { id: 'p-profile', group: 'Conta', label: 'Meu perfil, foto e tema', to: '/perfil', icon: User, words: 'senha escuro claro foto', show: true },
      { id: 'p-help', group: 'Conta', label: 'Ajuda e suporte', to: '/ajuda', icon: CircleHelp, show: true },
      { id: 'p-admin', group: 'Conta', label: 'Admin da plataforma', to: '/admin', icon: Building2, show: isPlatformAdmin },
    ]
    const actions: Entry[] = quickActions(!!segment.retail, segment.orderLabel).filter((a) => allowed(a, access))
      .map((a) => ({ id: `a-${a.id}`, group: 'Ações', label: a.label, sub: a.desc, to: a.to, icon: a.icon, key: a.key }))
    return [...actions, ...pages.filter((p) => p.show)]
  }, [access, perm, can, segment, isPlatformAdmin])

  // registros (debounce)
  useEffect(() => {
    if (!open || !current || q.trim().length < 2) { setRecords([]); return }
    const t = window.setTimeout(async () => {
      const { data } = await supabase.rpc('global_search', { p_tenant: current.tenant.id, p_q: q.trim() })
      const rows = (data ?? []) as { kind: 'client' | 'order' | 'product'; id: string; title: string; sub: string | null }[]
      setRecords(rows.map((r) => ({
        id: `${r.kind}-${r.id}`,
        group: r.kind === 'client' ? 'Clientes' : r.kind === 'order' ? segment.orderPlural : 'Produtos',
        label: r.title, sub: r.kind === 'order' && r.sub ? r.sub.split(' · ').map((x) => (ORDER_STATUS as Record<string, { label: string }>)[x]?.label ?? x).join(' · ') : r.sub ?? undefined,
        to: r.kind === 'client' ? `/clientes/c/${r.id}` : r.kind === 'order' ? `/clientes/ordens?os=${r.id}` : `/estoque/produtos?p=${r.id}`,
        icon: r.kind === 'client' ? Users : r.kind === 'order' ? ClipboardList : Package,
      })))
    }, 220)
    return () => window.clearTimeout(t)
  }, [q, open, current, segment.orderPlural])

  const results = useMemo(() => {
    const t = norm(q.trim())
    const local = t ? base.filter((e) => norm(`${e.label} ${e.sub ?? ''} ${e.words ?? ''} ${e.group}`).includes(t)) : base
    return [...records, ...local].slice(0, 40)
  }, [q, base, records])

  useEffect(() => { setSel(0) }, [q])
  useEffect(() => { listRef.current?.querySelector(`[data-idx="${sel}"]`)?.scrollIntoView({ block: 'nearest' }) }, [sel])

  if (!open) return null
  const go = (e?: Entry) => { if (!e) return; onClose(); nav(e.to) }

  let lastGroup = ''
  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center bg-slate-900/40 p-3 pt-[10vh] backdrop-blur-sm" onMouseDown={onClose} data-testid="palette">
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Buscar">
        <div className="flex items-center gap-3 border-b border-slate-200 px-4">
          <Search size={18} className="shrink-0 text-slate-400" />
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(results.length - 1, s + 1)) }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)) }
              else if (e.key === 'Enter') { e.preventDefault(); go(results[sel]) }
              else if (e.key === 'Escape') { e.preventDefault(); onClose() }
            }}
            placeholder="Buscar tela, ação, cliente, OS ou produto…"
            className="h-14 min-w-0 flex-1 bg-transparent text-[15px] outline-none"
            style={{ background: 'transparent' }}
            data-testid="palette-input"
          />
          <Kbd>Esc</Kbd>
        </div>
        <div ref={listRef} className="max-h-[60vh] overflow-y-auto p-2">
          {results.length === 0 && <p className="px-3 py-8 text-center text-sm text-slate-500">Nada encontrado para “{q}”.</p>}
          {results.map((e, i) => {
            const head = e.group !== lastGroup ? (lastGroup = e.group) : null
            return (
              <div key={e.id}>
                {head && <p className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{head}</p>}
                <button
                  type="button"
                  data-idx={i}
                  data-testid="palette-item"
                  onMouseMove={() => setSel(i)}
                  onClick={() => go(e)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left ${sel === i ? 'bg-brand-50' : ''}`}
                >
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${sel === i ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-500'}`}><e.icon size={16} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-slate-800">{e.label}</span>
                    {e.sub && <span className="block truncate text-xs text-slate-500">{e.sub}</span>}
                  </span>
                  {e.key && <Kbd>{e.key}</Kbd>}
                  {sel === i && <CornerDownLeft size={14} className="text-slate-400" />}
                  {sel !== i && !e.key && <ArrowRight size={14} className="text-slate-300" />}
                </button>
              </div>
            )
          })}
        </div>
        <div className="flex items-center gap-3 border-t border-slate-200 px-4 py-2 text-[11px] text-slate-500">
          <span className="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> navegar</span>
          <span className="flex items-center gap-1"><Kbd>Enter</Kbd> abrir</span>
          <span className="ml-auto hidden sm:block">Atalhos: F2 nova OS · F3 cliente · F4 caixa · F7/F8 financeiro</span>
        </div>
      </div>
    </div>
  )
}
