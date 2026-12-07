import { CashReport } from '../components/CashControl'
import { FinanceResult } from '../components/FinanceResult'
import { SoldItems } from '../components/SoldItems'
import { PageHeader } from '../components/ui'
import SalesReport from './SalesReport'

/** Páginas do Financeiro (cada uma com seu endereço, abertas pela central do Financeiro). */
export function FinanceResultPage() {
  return (<><PageHeader title="Resultado e lucro" subtitle="Quanto entrou, quanto foi de taxa e custo, e o lucro real" /><FinanceResult /></>)
}
export function CashPage() {
  return (<><PageHeader title="Caixas" subtitle="Caixas abertos e fechados, falta e sobra" /><CashReport /></>)
}
export function SoldItemsPage() {
  return (<><PageHeader title="Produtos vendidos" subtitle="Tudo o que foi vendido no dia ou no período, com filtros e totais" /><SoldItems /></>)
}
export function SalesReportPage() {
  return (<><PageHeader title="Relatório de vendas" subtitle="O que mais vende, quem vende e em que horário" /><SalesReport embedded /></>)
}
