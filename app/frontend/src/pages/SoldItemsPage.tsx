import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { SoldItems } from '../components/SoldItems'
import { PageHeader } from '../components/ui'

export default function SoldItemsPage() {
  return (
    <>
      <PageHeader title="Produtos vendidos" subtitle="Tudo o que saiu no dia ou no período, com filtros e totais"
        action={<Link to="/vendas" className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium hover:bg-slate-50"><ArrowLeft size={16} /> Frente de caixa</Link>} />
      <SoldItems />
    </>
  )
}
