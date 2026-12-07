import { useState } from 'react'
import { CreditCard, Plus, Printer, RefreshCw, Trash2, Wifi } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { api } from '../lib/api'
import { num } from '../lib/format'
import { usePosSettings, type Machine, type PosSettings, type ReceiptSettings } from '../lib/pos'
import { RECEIPT_MODELS, paperOf, receiptHtml, type ReceiptData } from '../lib/receipt'
import { Alert, Button, Field, Input, Modal, Select, Textarea } from './ui'

const sample = (name: string): ReceiptData => ({
  company: { name: name || 'Sua loja', document: '12345678000190', phone: '11987654321', address: 'Rua das Flores, 120 · Centro' }, number: 1234, created_at: new Date().toISOString(),
  items: [{ description: 'Camiseta básica - M', qty: 2, unit_price: 49.9, total: 99.8 }, { description: 'Boné aba reta', qty: 1, unit_price: 39.9, total: 39.9 }],
  subtotal: 139.7, discount: 9.7, total: 130, change: 20, payments: [{ label: 'Dinheiro', amount: 150 }], client: 'Maria Souza', seller: 'João',
  clientInfo: { document: '12345678909', phone: '11912345678' },
})

const rid = () => Math.random().toString(36).slice(2, 10)
const pct = (v: number) => (v ? String(v).replace('.', ',') : '')

/** Empresa → maquininhas de cartão (taxas, Mercado Pago Point) e cupom impresso. */
export function PosSettingsModal({ onClose }: { onClose: () => void }) {
  const { current, refresh } = useAuth()
  const saved = usePosSettings()
  const [machines, setMachines] = useState<(Machine & { _fees: Record<string, string> })[]>(() => saved.machines.map((m) => ({ ...m, _fees: { fee_debit: pct(m.fee_debit), fee_credit: pct(m.fee_credit), fee_installment: pct(m.fee_installment), fee_pix: pct(m.fee_pix) } })))
  const [postFees, setPostFees] = useState(saved.post_fees)
  const [receipt, setReceipt] = useState<ReceiptSettings>(saved.receipt)
  const [terminals, setTerminals] = useState<{ id: string; operating_mode: string }[] | null>(null)
  const [msg, setMsg] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const upd = (i: number, v: Partial<Machine & { _fees: Record<string, string> }>) => setMachines((ms) => ms.map((m, j) => (j === i ? { ...m, ...v } : m)))
  const add = (kind: Machine['kind'], name = '') => setMachines((ms) => [...ms, {
    id: rid(), name: name || (kind === 'mp_point' ? 'Mercado Pago Point' : kind === 'infinitetap' ? 'InfinitePay no celular' : ''), kind, handle: null, terminal_id: null, fee_debit: 0, fee_credit: 0, fee_installment: 0, fee_pix: 0, max_installments: 12, print_on_terminal: false,
    _fees: { fee_debit: '', fee_credit: '', fee_installment: '', fee_pix: '' },
  }])

  async function loadTerminals() {
    if (!current) return
    setMsg(null)
    try { setTerminals(await api<{ id: string; operating_mode: string }[]>(`/api/tenants/${current.tenant.id}/pos/terminals`)) }
    catch (e) { setMsg({ kind: 'error', text: (e as Error).message }) }
  }
  async function pdv(terminal: string) {
    if (!current) return
    try {
      const r = await api<{ message: string }>(`/api/tenants/${current.tenant.id}/pos/terminals/pdv`, { method: 'POST', body: JSON.stringify({ terminal_id: terminal }) })
      setMsg({ kind: 'success', text: r.message }); loadTerminals()
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }) }
  }

  async function save() {
    if (!current) return
    if (machines.some((m) => !m.name.trim())) return setMsg({ kind: 'error', text: 'Dê um nome para cada maquininha (ex.: Stone do balcão).' })
    if (machines.some((m) => m.kind === 'mp_point' && !m.terminal_id)) return setMsg({ kind: 'error', text: 'Escolha qual maquininha Point do Mercado Pago será usada.' })
    setBusy(true); setMsg(null)
    const body: PosSettings = {
      machines: machines.map(({ _fees, ...m }) => ({ ...m, fee_debit: num(_fees.fee_debit), fee_credit: num(_fees.fee_credit), fee_installment: num(_fees.fee_installment), fee_pix: num(_fees.fee_pix) })),
      post_fees: postFees, receipt,
    }
    const { error } = await supabase.rpc('set_pos_settings', { p_tenant: current.tenant.id, p_settings: body })
    setBusy(false)
    if (error) return setMsg({ kind: 'error', text: error.message.replace(/^.*?ERROR:\s*/, '') })
    await refresh()
    setMsg({ kind: 'success', text: 'Salvo. As maquininhas já aparecem no caixa.' })
  }

  const feeInput = (i: number, k: 'fee_debit' | 'fee_credit' | 'fee_installment' | 'fee_pix', label: string) => (
    <Field label={label}>
      <div className="relative"><Input inputMode="decimal" placeholder="0" value={machines[i]._fees[k]} onChange={(e) => upd(i, { _fees: { ...machines[i]._fees, [k]: e.target.value } })} className="pr-7" data-testid={`m-${k}-${i}`} /><span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">%</span></div>
    </Field>
  )
  const check = (k: keyof ReceiptSettings, label: string) => (
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!receipt[k]} onChange={(e) => setReceipt({ ...receipt, [k]: e.target.checked })} data-testid={`r-${k}`} /> {label}</label>
  )

  return (
    <Modal open wide title="Maquininhas e cupom" onClose={onClose}>
      <div className="flex flex-col gap-5" data-testid="pos-settings">
        <section>
          <p className="mb-1 flex items-center gap-2 font-semibold"><CreditCard size={17} /> Maquininhas de cartão</p>
          <p className="mb-3 text-xs text-slate-500">
            <b>Manual</b> (Stone, Cielo, PagSeguro, InfinitePay, Rede…): o caixa escolhe a maquininha, as parcelas e o código de autorização, e o sistema calcula a taxa.
            {' '}<b>Mercado Pago Point</b>: o caixa manda o valor direto para a maquininha e a venda só fecha quando o pagamento é aprovado.
          </p>
          <div className="flex flex-col gap-3">
            {machines.map((m, i) => (
              <div key={m.id} className="rounded-xl border border-slate-200 p-3" data-testid="machine-row">
                <div className="mb-2 flex flex-wrap items-end gap-2">
                  <Field label="Nome"><Input value={m.name} onChange={(e) => upd(i, { name: e.target.value })} placeholder="Ex.: Stone do balcão" data-testid={`m-name-${i}`} /></Field>
                  <span className={`mb-2.5 rounded-full px-2 py-0.5 text-xs font-medium ${m.kind === 'manual' ? 'bg-slate-100 text-slate-600' : 'bg-sky-50 text-sky-700'}`}>{m.kind === 'mp_point' ? 'Integrada · Mercado Pago Point' : m.kind === 'infinitetap' ? 'Integrada · InfiniteTap (celular)' : 'Manual'}</span>
                  <button onClick={() => setMachines((ms) => ms.filter((_, j) => j !== i))} className="mb-2 ml-auto rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Remover maquininha"><Trash2 size={16} /></button>
                </div>
                {m.kind === 'mp_point' && (
                  <div className="mb-3 rounded-lg bg-sky-50/60 p-2.5">
                    <div className="flex flex-wrap items-end gap-2">
                      <Field label="Maquininha Point da sua conta">
                        <Select value={m.terminal_id ?? ''} onChange={(e) => upd(i, { terminal_id: e.target.value || null })} className="sm:w-72" data-testid={`m-terminal-${i}`}>
                          <option value="">{terminals ? 'Escolha a maquininha' : 'Toque em "Buscar" para listar'}</option>
                          {m.terminal_id && !terminals?.some((t) => t.id === m.terminal_id) && <option value={m.terminal_id}>{m.terminal_id}</option>}
                          {terminals?.map((t) => <option key={t.id} value={t.id}>{t.id} {t.operating_mode === 'PDV' ? '· PDV' : '· modo comum'}</option>)}
                        </Select>
                      </Field>
                      <Button variant="secondary" onClick={loadTerminals} data-testid="m-load-terminals"><RefreshCw size={15} /> Buscar</Button>
                      {m.terminal_id && terminals?.find((t) => t.id === m.terminal_id && t.operating_mode !== 'PDV') && <Button variant="secondary" onClick={() => pdv(m.terminal_id!)}><Wifi size={15} /> Ativar modo PDV</Button>}
                    </div>
                    <p className="mt-1.5 text-xs text-slate-500">Usa a conta do Mercado Pago conectada em Recebimentos. O final do código é o número de série da etiqueta atrás da maquininha.</p>
                    <label className="mt-1.5 flex items-center gap-2 text-sm"><input type="checkbox" checked={!!m.print_on_terminal} onChange={(e) => upd(i, { print_on_terminal: e.target.checked })} /> Imprimir o comprovante na maquininha</label>
                  </div>
                )}
                {m.kind === 'infinitetap' && (
                  <div className="mb-3 rounded-lg bg-sky-50/60 p-2.5 text-xs text-slate-600">
                    <p>Funciona no <b>celular ou tablet</b> em que o sistema está aberto, com o app da <b>InfinitePay</b> instalado e logado: o caixa toca em "Cobrar", o app abre com o valor, o cliente aproxima o cartão e o resultado volta sozinho para a venda. Não precisa de chave.</p>
                    <Field label="@ da InfinitePay (opcional: confere se o app está na conta certa)"><Input value={m.handle ?? ''} onChange={(e) => upd(i, { handle: e.target.value.replace(/^@/, '') })} placeholder="minhaloja" className="mt-1 sm:w-64" data-testid={`m-handle-${i}`} /></Field>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {feeInput(i, 'fee_debit', 'Taxa débito')}
                  {feeInput(i, 'fee_credit', 'Crédito à vista')}
                  {feeInput(i, 'fee_installment', 'Crédito parcelado')}
                  {feeInput(i, 'fee_pix', 'Pix na maquininha')}
                  <Field label="Parcela até"><Select value={m.max_installments} onChange={(e) => upd(i, { max_installments: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, k) => k + 1).map((n) => <option key={n} value={n}>{n}x</option>)}</Select></Field>
                </div>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => add('manual')} data-testid="add-manual"><Plus size={16} /> Maquininha manual</Button>
              <Button variant="secondary" onClick={() => add('mp_point')} data-testid="add-point"><Plus size={16} /> Mercado Pago Point (integrada)</Button>
              <Button variant="secondary" onClick={() => add('infinitetap')} data-testid="add-infinitetap"><Plus size={16} /> InfinitePay no celular (integrada)</Button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-slate-500">Atalhos para maquininha manual:</span>
              {['Ton', 'InfinitePay', 'Stone', 'Cielo', 'PagSeguro', 'Rede', 'Getnet', 'SumUp'].map((n) => (
                <button key={n} type="button" onClick={() => add('manual', n)} className="rounded-full bg-slate-100 px-2.5 py-1 font-medium hover:bg-slate-200" data-testid={`preset-${n}`}>+ {n}</button>
              ))}
            </div>
            <p className="text-xs text-slate-500">Ton e a maquininha física da InfinitePay ainda não têm integração aberta para outros sistemas: ficam como manual (o caixa passa o cartão nelas e o sistema registra a maquininha, as parcelas, a autorização e a taxa).</p>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={postFees} onChange={(e) => setPostFees(e.target.checked)} data-testid="post-fees" /><span><b>Lançar a taxa da maquininha no financeiro</b><span className="block text-xs text-slate-500">Cada venda no cartão gera uma saída "Taxas de cartão", para você ver o que realmente sobra.</span></span></label>
          </div>
        </section>

        <section>
          <p className="mb-1 flex items-center gap-2 font-semibold"><Printer size={17} /> Cupom impresso (notinha)</p>
          <p className="mb-3 text-xs text-slate-500">Cupom não fiscal para impressora térmica (USB, Bluetooth ou de rede, instalada no computador ou celular) ou folha comum.</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Papel"><Select value={receipt.paper} onChange={(e) => setReceipt({ ...receipt, paper: e.target.value as ReceiptSettings['paper'] })} data-testid="r-paper"><option value="80">Térmica 80 mm</option><option value="58">Térmica 58 mm</option><option value="a4">Folha A4 / carta</option></Select></Field>
            <Field label="Vias"><Select value={receipt.copies} onChange={(e) => setReceipt({ ...receipt, copies: Number(e.target.value) })}><option value={1}>1 via</option><option value={2}>2 vias (cliente e loja)</option><option value={3}>3 vias</option></Select></Field>
            <div className="flex flex-col justify-end gap-1.5">{check('auto_print', 'Imprimir sozinho ao finalizar a venda')}</div>
          </div>
          <p className="mb-1.5 mt-4 text-sm font-medium">Modelo da notinha</p>
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_260px]">
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Modelo da notinha">
              {RECEIPT_MODELS.map((m) => (
                <button key={m.id} type="button" role="radio" aria-checked={receipt.model === m.id} onClick={() => setReceipt({ ...receipt, model: m.id })} data-testid={`r-model-${m.id}`}
                  className={`rounded-lg border p-2.5 text-left transition ${receipt.model === m.id ? 'border-brand-500 bg-brand-50 ring-2 ring-brand-100' : 'border-slate-200 hover:bg-slate-50'}`}>
                  <span className="block text-sm font-semibold">{m.name}</span>
                  <span className="block text-xs text-slate-500">{m.desc}</span>
                </button>
              ))}
            </div>
            <div className="overflow-hidden rounded-lg bg-slate-100" style={{ height: 320 }}>
              <iframe title="Pré-visualização da notinha" srcDoc={receiptHtml(sample(current?.tenant.name ?? ''), { ...receipt, copies: 1 })} className="origin-top-left border-0"
                style={{ width: paperOf(receipt) === 'a4' || paperOf(receipt) === 'a5' ? '250%' : '125%', height: paperOf(receipt) === 'a4' || paperOf(receipt) === 'a5' ? 800 : 400, transform: `scale(${paperOf(receipt) === 'a4' || paperOf(receipt) === 'a5' ? 0.4 : 0.8})` }} data-testid="r-preview" />
            </div>
          </div>
          {receipt.model === 'troca' && <div className="mt-2 sm:w-56"><Field label="Prazo de troca (dias)"><Input inputMode="numeric" value={String(receipt.exchange_days ?? 30)} onChange={(e) => setReceipt({ ...receipt, exchange_days: Math.max(1, Math.min(365, Number(e.target.value.replace(/\D/g, '')) || 0)) })} data-testid="r-exchange-days" /></Field></div>}
          <p className="mt-1 text-xs text-slate-500">Na tela de venda concluída dá para escolher outro modelo na hora (ex.: cupom de troca para presente).</p>
          <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
            {check('show_logo', 'Logo da empresa')}{check('show_document', 'CNPJ/CPF')}{check('show_address', 'Endereço')}{check('show_seller', 'Nome do vendedor')}
          </div>
          <Field label="Mensagem no rodapé"><Textarea rows={2} maxLength={300} value={receipt.footer} onChange={(e) => setReceipt({ ...receipt, footer: e.target.value })} placeholder="Ex.: Trocas em até 30 dias com esta nota." data-testid="r-footer" /></Field>
        </section>

        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
        <Button onClick={save} loading={busy} data-testid="pos-settings-save">Salvar</Button>
      </div>
    </Modal>
  )
}
