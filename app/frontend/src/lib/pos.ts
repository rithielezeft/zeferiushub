import { useAuth } from '../auth/AuthProvider'

/** Maquininha de cartão: manual (só registra e calcula a taxa) ou Mercado Pago Point integrada. */
export interface Machine {
  id: string; name: string; kind: 'manual' | 'mp_point' | 'infinitetap'; terminal_id?: string | null; handle?: string | null
  fee_debit: number; fee_credit: number; fee_installment: number; fee_pix: number; max_installments: number; print_on_terminal?: boolean
}
export type ReceiptModel = 'classico' | 'compacto' | 'grande' | 'pedido' | 'meia' | 'troca'
export interface ReceiptSettings {
  paper: '58' | '80' | 'a4'; auto_print: boolean; show_logo: boolean; show_document: boolean; show_address: boolean; show_seller: boolean; copies: number; footer: string
  model: ReceiptModel; exchange_days: number
}
export interface PosSettings { machines: Machine[]; post_fees: boolean; receipt: ReceiptSettings }

export const RECEIPT_DEFAULTS: ReceiptSettings = { paper: '80', auto_print: false, show_logo: true, show_document: true, show_address: true, show_seller: true, copies: 1, footer: 'Obrigado pela preferência!', model: 'classico', exchange_days: 30 }
export const POS_DEFAULTS: PosSettings = { machines: [], post_fees: false, receipt: RECEIPT_DEFAULTS }

export function usePosSettings(): PosSettings {
  const { current } = useAuth()
  const s = current?.tenant.pos_settings ?? {}
  return { machines: s.machines ?? [], post_fees: !!s.post_fees, receipt: { ...RECEIPT_DEFAULTS, ...(s.receipt ?? {}) } }
}

/** Taxa estimada (a definitiva é calculada no servidor ao fechar a venda). */
export function feeOf(m: Machine | undefined, method: string, installments: number, amount: number) {
  if (!m || amount <= 0) return 0
  const rate = method === 'debito' ? m.fee_debit : method === 'credito' ? (installments > 1 ? m.fee_installment : m.fee_credit) : method === 'pix' ? m.fee_pix : 0
  return Math.round(amount * Number(rate || 0)) / 100
}

export const CARD_BRAND: Record<string, string> = { visa: 'Visa', master: 'Mastercard', mastercard: 'Mastercard', elo: 'Elo', amex: 'Amex', hipercard: 'Hipercard', debvisa: 'Visa Débito', debmaster: 'Master Débito', debelo: 'Elo Débito' }

/** InfiniteTap (InfinitePay no celular): abre o app da InfinitePay com o valor; o app devolve o resultado no endereço informado. */
export const INFINITETAP_STORE = 'zh.infinitetap.pending'
export function infiniteTapLink(o: { amountCents: number; method: 'credit' | 'debit'; installments: number; orderId: string; resultUrl: string; handle?: string | null }) {
  const q = new URLSearchParams({
    amount: String(o.amountCents), payment_method: o.method, order_id: o.orderId, result_url: o.resultUrl, app_client_referrer: 'ZeferiusHub',
  })
  if (o.method === 'credit' && o.installments > 1) q.set('installments', String(o.installments))
  if (o.handle) q.set('handle', o.handle)
  if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) q.set('af_force_deeplink', 'true')
  return `infinitepaydash://infinitetap-app?${q.toString()}`
}
