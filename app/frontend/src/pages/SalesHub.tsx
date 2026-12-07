import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { SoldItems } from '../components/SoldItems'
import { PageHeader } from '../components/ui'
import SalesReport from './SalesReport'

type Tab = 'vendidos' | 'relatorio'

/** Menu → Vendas e relatórios: produtos vendidos (dia/período) e o relatório de vendas, numa página só. */
export default function SalesHub() {
  const { perm } = useAuth()
  const canReport = perm('reports') !== 'none'
  const [params, setParams] = useSearchParams()
  const tab: Tab = params.get('aba') === 'relatorio' && canReport ? 'relatorio' : 'vendidos'
  const tabs: [Tab, string][] = [['vendidos', 'Produtos vendidos'], ...(canReport ? [['relatorio', 'Relatório de vendas'] as [Tab, string]] : [])]
  return (
    <>
      <PageHeader title="Vendas e relatórios" subtitle={tab === 'vendidos' ? 'Tudo o que foi vendido no dia ou no período, com filtros e totais' : 'O que mais vende, quem vende e em que horário'} />
      {tabs.length > 1 && (
        <div className="mb-4 flex gap-1 overflow-x-auto rounded-xl bg-slate-200/70 p-1 sm:inline-flex" role="tablist">
          {tabs.map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setParams(k === 'vendidos' ? {} : { aba: k }, { replace: true })} data-testid={`sales-tab-${k}`}
              className={`shrink-0 rounded-lg px-4 py-2 text-sm font-medium ${tab === k ? 'bg-white shadow-sm' : 'text-slate-600'}`}>{l}</button>
          ))}
        </div>
      )}
      {tab === 'vendidos' ? <SoldItems /> : <SalesReport embedded />}
    </>
  )
}
