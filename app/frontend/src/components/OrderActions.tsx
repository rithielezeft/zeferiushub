import { useState } from 'react'
import { Ban, CheckCircle2, Eye, FileText, MessageCircle, Pencil, Printer, QrCode, Receipt, RotateCcw, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { ChargeModal, useCanCharge } from './Charges'
import { CloseOrderModal, ReceiptEditModal, ReceiptModal, orderTotals } from './OrderClose'
import { ActionMenu } from './ui'
import type { Order } from '../pages/Orders'

/** Menu ⋯ de uma OS (lista de ordens e ficha do cliente), com os modais de cada ação. */
export function OrderActions({ order: o, clientName, clientPhone, onView, onEdit, onChanged }: {
  order: Order; clientName?: string; clientPhone?: string | null; onView: () => void; onEdit: () => void; onChanged: () => void
}) {
  const { access, can } = useAuth()
  const canEdit = access('orders') === 'edit'
  const isAdmin = can('owner', 'admin')
  const canCharge = useCanCharge(true)
  const [modal, setModal] = useState<'' | 'close' | 'receipt' | 'receipt-edit' | 'charge'>('')
  const [fresh, setFresh] = useState<Order | null>(null)
  const done = o.status === 'done'
  const cancelled = o.status === 'cancelled'
  const cur = fresh ?? o

  async function reloadAnd(m: typeof modal) {
    const { data } = await supabase.from('service_orders').select('*').eq('id', o.id).maybeSingle()
    if (data) setFresh(data as Order)
    setModal(m)
  }
  async function setStatus(status: Order['status']) {
    if (status === 'cancelled' && !confirm(`Cancelar a OS nº ${o.number}?`)) return
    await supabase.from('service_orders').update({ status, ...(status !== 'done' ? { finished_at: null } : {}) }).eq('id', o.id)
    onChanged()
  }
  async function remove() {
    if (!confirm(`Excluir a OS nº ${o.number}? Esta ação não pode ser desfeita.`)) return
    const { error } = await supabase.from('service_orders').delete().eq('id', o.id)
    if (error) return alert('Não foi possível excluir: a OS tem lançamentos vinculados.')
    onChanged()
  }

  return (
    <>
      <ActionMenu
        label={`Ações da OS ${o.number}`}
        items={[
          { label: 'Ver detalhes', icon: <Eye size={16} />, onClick: onView },
          { label: 'Editar', icon: <Pencil size={16} />, onClick: onEdit, hidden: !canEdit },
          { label: 'Fechar e informar custos', icon: <CheckCircle2 size={16} />, onClick: () => reloadAnd('close'), hidden: !canEdit || done || cancelled },
          { label: 'Editar fechamento', icon: <CheckCircle2 size={16} />, onClick: () => reloadAnd('close'), hidden: !canEdit || !done },
          { label: o.receipt_issued_at ? 'Ver recibo' : 'Gerar recibo', icon: <Printer size={16} />, onClick: () => reloadAnd('receipt'), hidden: !done },
          { label: 'Editar recibo', icon: <Receipt size={16} />, onClick: () => reloadAnd('receipt-edit'), hidden: !done || !canEdit },
          { label: 'Enviar recibo por WhatsApp', icon: <MessageCircle size={16} />, onClick: () => reloadAnd('receipt'), hidden: !done },
          { label: 'Gerar pagamento (Pix / link)', icon: <QrCode size={16} />, onClick: () => reloadAnd('charge'), hidden: !canCharge || cancelled },
          { label: 'Gerar nota fiscal', icon: <FileText size={16} />, onClick: onView, hidden: !done },
          { label: 'Reabrir', icon: <RotateCcw size={16} />, onClick: () => setStatus('in_progress'), hidden: !isAdmin || !done },
          { label: 'Cancelar', icon: <Ban size={16} />, onClick: () => setStatus('cancelled'), hidden: !canEdit || done || cancelled },
          { label: 'Excluir', icon: <Trash2 size={16} />, onClick: remove, danger: true, hidden: !isAdmin },
        ]}
      />
      {modal === 'close' && <CloseOrderModal order={cur} clientName={clientName} onClose={(c) => { setModal(''); if (c) onChanged() }} />}
      {modal === 'receipt' && <ReceiptModal order={cur} onClose={() => setModal('')} onChanged={onChanged} />}
      {modal === 'receipt-edit' && <ReceiptEditModal order={cur} clientName={clientName} onClose={(c) => { setModal(''); if (c) onChanged() }} />}
      {modal === 'charge' && (
        <ChargeModal amount={orderTotals(cur).total || undefined} description={`OS nº ${cur.number} · ${cur.title}`} orderId={cur.id} clientId={cur.client_id}
          clientPhone={clientPhone} onClose={() => { setModal(''); onChanged() }} />
      )}
    </>
  )
}
