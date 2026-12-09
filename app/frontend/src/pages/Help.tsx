import { useEffect, useMemo, useState } from 'react'
import { appName } from '../lib/env'
import { Link } from 'react-router-dom'
import { Download, FileSpreadsheet, LifeBuoy, Mail, MessageCircle, Search, Sparkles } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { whatsapp } from '../lib/format'
import { exportAllData, accountantCsv } from '../lib/export'
import { saveFile } from '../lib/download'
import { useAiEnabled } from '../lib/ai'
import { Alert, Button, Card, Field, Input, PageHeader } from '../components/ui'

const FAQ: { q: string; a: string; to?: string }[] = [
  { q: 'Como cadastro um cliente?', a: 'Clientes → Cadastrar cliente. Você também pode importar uma planilha que já tenha (Clientes → Lista → Importar).', to: '/clientes/novo' },
  { q: 'Como abro e fecho uma ordem de serviço?', a: 'Clientes → Ordens de serviço → Nova. Ao concluir, use Fechar OS para lançar peças, mão de obra, assinatura do cliente e gerar o recibo. Os custos vão sozinhos para o financeiro.', to: '/clientes/ordens' },
  { q: 'Como uso a frente de caixa?', a: 'Abra o caixa com o troco inicial, bipe os produtos (leitor USB/Bluetooth ou câmera do celular), escolha a forma de pagamento e finalize. No fim do dia, feche o caixa e confira o dinheiro da gaveta.', to: '/vendas/caixa' },
  { q: 'Como meus técnicos usam o celular em campo?', a: 'Cada técnico entra no sistema pelo celular e abre Minha agenda. Lá ele registra a chegada com GPS, marca o checklist, tira fotos e registra a saída. Funciona mesmo sem internet: as alterações sobem quando a conexão volta. Dá para instalar como app: no navegador, use "Adicionar à tela inicial".', to: '/tecnico' },
  { q: 'Como envio mensagens automáticas no WhatsApp?', a: 'Empresa → Integrações → WhatsApp. Você conecta a sua própria conta da Meta (API oficial), cadastra os modelos de mensagem aprovados e escolhe quais avisos enviar: serviço concluído, cobrança, lembrete de horário e comprovante de venda.', to: '/empresa/integracoes' },
  { q: 'Como recebo por Pix ou cartão?', a: 'Empresa → Recebimentos. Conecte Pix direto (sem taxa), Mercado Pago, InfinitePay ou Asaas. Depois gere a cobrança na OS, no financeiro ou no cadastro do cliente.', to: '/empresa/recebimentos' },
  { q: 'Como o cliente acompanha os serviços?', a: 'No cadastro do cliente → Ações → Portal do cliente. Envie o link: o cliente vê as OS, paga cobranças, vê contratos e abre chamados, sem senha.' },
  { q: 'Como limito o que cada pessoa vê?', a: 'Empresa → Equipe. Crie setores e defina o que cada setor pode ver ou editar (páginas, valores da Central, relatórios, configurações).', to: '/empresa/equipe' },
  { q: 'Como conecto outro sistema (ERP, loja virtual)?', a: 'No plano Empresarial: Empresa → API e conexões. Crie uma chave de API ou ligue "Aceitar conexões" e passe o código para o outro sistema pedir acesso. Você aprova o que ele pode ver.', to: '/empresa/api' },
  { q: 'Como protejo minha conta?', a: 'Meu perfil → Verificação em duas etapas. Depois de ativar, o login pede também o código do aplicativo autenticador (Google Authenticator, Microsoft Authenticator, Authy).', to: '/perfil' },
]

export default function Help() {
  const { current, can } = useAuth()
  const aiOn = useAiEnabled()
  const [support, setSupport] = useState<{ whatsapp: string | null; email: string | null } | null>(null)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null)
  const month = new Date().toISOString().slice(0, 7)
  const [range, setRange] = useState({ from: `${month}-01`, to: new Date().toISOString().slice(0, 10) })
  useEffect(() => { supabase.rpc('get_support_contact').then(({ data }) => setSupport((data as typeof support) ?? null)) }, [])

  const faq = useMemo(() => { const t = q.trim().toLowerCase(); return t ? FAQ.filter((f) => (f.q + f.a).toLowerCase().includes(t)) : FAQ }, [q])

  async function backup() {
    if (!current) return
    setBusy('backup'); setMsg(null)
    try {
      const blob = await exportAllData(current.tenant.id, current.tenant.name, (m) => setMsg({ kind: 'info', text: m }))
      await saveFile(`backup-${current.tenant.name.replace(/[^\p{L}\d]+/gu, '-').toLowerCase()}-${new Date().toISOString().slice(0, 10)}.zip`, blob)
      setMsg({ kind: 'success', text: 'Backup gerado.' })
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }) }
    setBusy('')
  }
  async function accountant() {
    if (!current) return
    setBusy('acc'); setMsg(null)
    try {
      const { csv, count } = await accountantCsv(current.tenant.id, range.from, range.to)
      await saveFile(`financeiro-${range.from}-a-${range.to}.csv`, new Blob([csv], { type: 'text/csv;charset=utf-8' }))
      setMsg({ kind: 'success', text: `${count} lançamento(s) exportado(s).` })
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }) }
    setBusy('')
  }

  return (
    <>
      <PageHeader title="Ajuda" subtitle="Dúvidas frequentes, suporte e exportação dos seus dados" />
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div>
          <div className="relative mb-3"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><Input className="pl-9" placeholder="Buscar na ajuda" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <div className="flex flex-col gap-2">
            {faq.map((f) => (
              <Card key={f.q} className="p-0">
                <details className="p-4"><summary className="cursor-pointer font-medium">{f.q}</summary><p className="mt-2 text-sm text-slate-600">{f.a}</p>{f.to && <Link to={f.to} className="mt-2 inline-block text-sm text-brand-600">Ir para a tela →</Link>}</details>
              </Card>
            ))}
            {faq.length === 0 && <p className="text-sm text-slate-500">Nada encontrado. {aiOn ? <>Pergunte ao assistente (botão <Sparkles size={12} className="inline" /> no canto da tela) ou fale com o suporte.</> : 'Fale com o suporte.'}</p>}
          </div>
        </div>
        <div className="flex flex-col gap-4">
          <Card className="p-4">
            <div className="mb-2 flex items-center gap-2 font-semibold"><LifeBuoy size={18} className="text-brand-600" /> Suporte</div>
            {support?.whatsapp || support?.email ? (
              <div className="flex flex-col gap-2">
                {support.whatsapp && <a href={whatsapp(support.whatsapp, `Olá! Preciso de ajuda com o ${appName()} (${current?.tenant.name}).`)} target="_blank" rel="noreferrer"><Button className="w-full"><MessageCircle size={16} /> WhatsApp do suporte</Button></a>}
                {support.email && <a href={`mailto:${support.email}?subject=${encodeURIComponent(`Suporte - ${current?.tenant.name ?? ''}`)}`}><Button variant="secondary" className="w-full"><Mail size={16} /> {support.email}</Button></a>}
              </div>
            ) : <p className="text-sm text-slate-500">O contato do suporte ainda não foi configurado.</p>}
          </Card>
          {can('owner', 'admin') && (
            <Card className="p-4">
              <div className="mb-2 flex items-center gap-2 font-semibold"><Download size={18} className="text-brand-600" /> Seus dados</div>
              <p className="mb-3 text-sm text-slate-500">Os dados são seus. Baixe tudo quando quiser, em planilhas que abrem no Excel. Para restaurar um backup, use <Link to="/empresa/backup" className="text-brand-600 hover:underline">Empresa → Backup</Link>.</p>
              <Button variant="secondary" className="w-full" onClick={backup} loading={busy === 'backup'} data-testid="export-all"><Download size={16} /> Backup completo (.zip)</Button>
              <div className="mt-4 border-t border-slate-100 pt-3">
                <div className="mb-2 flex items-center gap-2 text-sm font-medium"><FileSpreadsheet size={16} /> Para o contador</div>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="De"><Input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field>
                  <Field label="Até"><Input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field>
                </div>
                <Button variant="secondary" className="mt-2 w-full" onClick={accountant} loading={busy === 'acc'} data-testid="export-acc">Baixar lançamentos (.csv)</Button>
              </div>
              {msg && <div className="mt-3"><Alert kind={msg.kind}>{msg.text}</Alert></div>}
            </Card>
          )}
        </div>
      </div>
    </>
  )
}
