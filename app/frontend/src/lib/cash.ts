import { useAuth } from '../auth/AuthProvider'

/** Configurações de fechamento de caixa (Financeiro → Caixas → Configurações). */
export interface CashSettings {
  blind_close: boolean      // operador conta sem ver o valor esperado
  tolerance: number         // diferença aceita sem justificativa/conferência (R$)
  require_note: boolean     // exigir motivo quando passar da tolerância
  review_over: boolean      // diferença acima da tolerância fica pendente de conferência
  post_difference: boolean  // lançar falta/sobra no financeiro (quebra de caixa)
  count_bills: boolean      // contagem por cédulas e moedas
  default_opening: number   // troco inicial padrão
  max_withdrawal: number    // sangria acima disso só administrador (0 = sem limite)
  close_others: boolean     // colaborador pode fechar caixa de outra pessoa
}

export const CASH_DEFAULTS: CashSettings = {
  blind_close: false, tolerance: 0, require_note: false, review_over: true, post_difference: false,
  count_bills: false, default_opening: 0, max_withdrawal: 0, close_others: false,
}

export function useCashSettings(): CashSettings {
  const { current } = useAuth()
  return { ...CASH_DEFAULTS, ...(current?.tenant.cash_settings ?? {}) }
}

/** Cédulas e moedas do real para a contagem da gaveta. */
export const BILLS = [200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.25, 0.1, 0.05]
