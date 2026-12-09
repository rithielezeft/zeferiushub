// Página inicial pública (visitante sem login). Também é pré-renderizada no build para o Google
// (scripts/prerender: o HTML desta página vai dentro do index.html). Por isso nada aqui pode
// depender de window durante a renderização, e os links são <a href> comuns.
import { useEffect, useState } from 'react'
import logo from '../assets/brand/padrao.webp'
import {
  BadgeCheck, BarChart3, Boxes, CalendarClock, CloudOff, CreditCard, FileSignature, FileText, Globe, KeyRound, MessageCircle,
  MonitorSmartphone, Printer, ScanBarcode, ShieldCheck, ShoppingCart, Truck, Users, Wallet, Wrench,
} from 'lucide-react'

export interface PublicPlan {
  plan: string; name: string; who: string; price_monthly: number; price_yearly: number | null; user_limit: number; features: string[]; highlight: boolean
}

/** Planos atuais (o site busca os valores do banco; isto é só o que aparece antes, e para o Google). */
export const FALLBACK_PLANS: PublicPlan[] = [
  { plan: 'inicial', name: 'Inicial', who: 'Para profissionais autônomos', price_monthly: 19.9, price_yearly: 199, user_limit: 1, highlight: false,
    features: ['1 usuário', 'Clientes, ordens de serviço e agenda', 'Orçamentos em PDF com envio por link', 'Controle financeiro de contas a pagar e a receber', 'Backup completo dos seus dados a qualquer momento'] },
  { plan: 'profissional', name: 'Profissional', who: 'Para pequenos negócios em crescimento', price_monthly: 39.9, price_yearly: 399, user_limit: 3, highlight: true,
    features: ['Até 3 usuários', 'Tudo do plano Inicial', 'Estoque com código de barras e etiquetas', 'Frente de caixa (PDV) com controle de caixa', 'Permissões de acesso por setor', 'App instalável que funciona mesmo sem internet', 'Teste grátis de 15 dias, sem cartão'] },
  { plan: 'negocios', name: 'Negócios', who: 'Para empresas com equipe', price_monthly: 79.9, price_yearly: 799, user_limit: 10, highlight: false,
    features: ['Até 10 usuários', 'Tudo do plano Profissional', 'WhatsApp oficial integrado: avisos automáticos, cobranças e atendimento', 'Vários ramos de atividade e páginas extras na mesma empresa'] },
  { plan: 'empresarial', name: 'Empresarial', who: 'Para operações maiores e integradas', price_monthly: 149.9, price_yearly: 1499, user_limit: 30, highlight: false,
    features: ['Até 30 usuários', 'Tudo do plano Negócios', 'API, webhooks e conexões com outros sistemas', 'Proteção contra exclusão da conta', 'Suporte prioritário', 'Prioridade nas sugestões de melhorias'] },
]

export const SEGMENT_NAMES = [
  'Assistência técnica', 'Oficina mecânica', 'Loja de roupas e calçados', 'Delivery e alimentação', 'Elétrica', 'Ar-condicionado e refrigeração',
  'Hidráulica', 'Provedor de internet', 'Salão de beleza e estética', 'Construção e reformas', 'Loja de brinquedos', 'Utilidades e utensílios', 'Comércio e varejo', 'Serviços em geral',
]

export const FAQ: { q: string; a: string }[] = [
  { q: 'Preciso de cartão de crédito para testar?', a: 'Não. Você cria a conta com e-mail e senha e usa o plano Profissional completo por 15 dias. No fim do teste, escolhe o plano que quiser.' },
  { q: 'Funciona sem internet?', a: 'Sim. Instale o sistema no computador ou no celular. Sem conexão, você continua consultando, cadastrando e vendendo no caixa; tudo é enviado sozinho quando a internet volta.' },
  { q: 'Consigo trazer meus clientes e produtos de outra planilha ou sistema?', a: 'Sim. Importe clientes e produtos de planilhas Excel ou CSV. O sistema reconhece as colunas sozinho, inclusive preços, códigos de barras, tamanhos e cores.' },
  { q: 'Serve para o meu ramo?', a: 'O sistema se adapta ao ramo que você escolher no cadastro: oficina mostra placa e quilometragem, loja de roupas mostra grade de tamanhos e cores, delivery mostra pedidos por canal e ficha técnica, e assim por diante.' },
  { q: 'Como recebo dos meus clientes?', a: 'Gere cobranças por Pix direto na sua chave (sem taxa) ou conecte Mercado Pago, InfinitePay ou Asaas. O cliente paga pelo link e a baixa entra no financeiro.' },
  { q: 'Meus dados ficam seguros?', a: 'Cada empresa só enxerga os próprios dados, o acesso pode ter verificação em duas etapas e você baixa um backup completo quando quiser.' },
]

/** Links internos: na prévia (roteador por #) viram #/caminho; no site, endereço normal. */
const to = (p: string) => (typeof window !== 'undefined' && (window as unknown as { __zhHashRouter?: boolean }).__zhHashRouter ? `#${p}` : p)

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

const GROUPS = [
  {
    title: 'Atender', text: 'Do primeiro contato ao serviço entregue.', color: 'border-[#6D3BFF]',
    items: [
      { icon: Wrench, t: 'Ordens de serviço com checklist, fotos e assinatura do cliente' },
      { icon: FileText, t: 'Orçamento em PDF que o cliente aprova pelo link' },
      { icon: CalendarClock, t: 'Agenda da equipe e app do técnico com chegada por GPS' },
      { icon: MessageCircle, t: 'Atendimento pelo WhatsApp oficial, com filas e transferência' },
      { icon: Globe, t: 'Portal do cliente para acompanhar serviços e pagar' },
    ],
  },
  {
    title: 'Vender', text: 'Balcão, estoque e delivery no mesmo lugar.', color: 'border-[#E8358F]',
    items: [
      { icon: ShoppingCart, t: 'Frente de caixa com leitor de código de barras e controle de gaveta' },
      { icon: Boxes, t: 'Estoque com grade de tamanhos e cores, compras e fornecedores' },
      { icon: ScanBarcode, t: 'Etiquetas com código de barras para imprimir em lote' },
      { icon: Truck, t: 'Pedidos de delivery por canal, ficha técnica e custo de cada prato' },
      { icon: Printer, t: 'Cupom e comprovante para imprimir ou mandar ao cliente' },
    ],
  },
  {
    title: 'Controlar', text: 'Números claros para decidir rápido.', color: 'border-[#FF7A2E]',
    items: [
      { icon: Wallet, t: 'Contas a pagar e a receber, com fechamento de caixa' },
      { icon: CreditCard, t: 'Cobranças por Pix, Mercado Pago, InfinitePay e Asaas' },
      { icon: FileSignature, t: 'Contratos e planos com mensalidade para seus clientes' },
      { icon: BarChart3, t: 'Relatórios de vendas, metas e comissões da equipe' },
      { icon: Users, t: 'Equipe com permissões por setor e auditoria de alterações' },
    ],
  },
]

/** Cupom impresso do topo: o que vem na conta, com o teste grátis no total. */
function Receipt({ brand }: { brand: string }) {
  const lines = ['Clientes e ordens de serviço', 'Orçamento por link', 'Frente de caixa', 'Estoque e etiquetas', 'Pix e cobranças', 'Financeiro completo', 'Funciona sem internet']
  return (
    <div className="relative mx-auto w-full max-w-[360px]">
      {/* boca da impressora */}
      <div className="relative z-10 h-5 rounded-full bg-[#120E24] shadow-[0_10px_30px_-10px_rgba(18,14,36,.6)]" aria-hidden />
      <div className="-mt-2.5 overflow-hidden px-4 pb-3">
        <div className="zh-receipt relative bg-[#FFFEF8] px-6 pb-8 pt-8 font-['IBM_Plex_Mono',ui-monospace,monospace] text-[13px] leading-6 text-[#120E24] shadow-[0_24px_50px_-20px_rgba(18,14,36,.35)]">
          <p className="text-center text-[15px] font-semibold tracking-wide">{brand.toUpperCase()}</p>
          <p className="text-center text-[#5b5675]">CUPOM DE BOAS-VINDAS</p>
          <div className="my-3 border-t border-dashed border-[#c9c4dc]" />
          <ul>
            {lines.map((l) => (
              <li key={l} className="flex items-baseline gap-2">
                <span className="whitespace-nowrap">{l}</span>
                <span className="mb-1 flex-1 border-b border-dotted border-[#c9c4dc]" aria-hidden />
                <span className="text-[#0f9f7b]">incluso</span>
              </li>
            ))}
          </ul>
          <div className="my-3 border-t border-dashed border-[#c9c4dc]" />
          <div className="flex items-baseline justify-between text-[15px] font-semibold">
            <span>15 DIAS</span><span>R$ 0,00</span>
          </div>
          <p className="text-[#5b5675]">Sem cartão de crédito</p>
          <div className="mt-4 flex h-10 items-end gap-[3px]" aria-hidden>
            {[3, 1, 2, 1, 3, 2, 1, 1, 3, 1, 2, 3, 1, 2, 1, 3, 1, 1, 2, 3, 1, 2, 1, 3, 2, 1, 3, 1, 2, 1, 1, 3].map((w, i) => (
              <span key={i} className="h-full bg-[#120E24]" style={{ width: w }} />
            ))}
          </div>
          {/* serrilhado do papel */}
          <div className="absolute inset-x-0 -bottom-2 h-3 bg-[radial-gradient(circle_at_6px_0,transparent_6px,#FFFEF8_6.5px)] bg-[length:12px_12px]" aria-hidden />
        </div>
      </div>
    </div>
  )
}

export default function Landing() {
  const [plans, setPlans] = useState<PublicPlan[]>(FALLBACK_PLANS)
  const [brand, setBrand] = useState('Zeferius Hub')
  const [yearly, setYearly] = useState(false)

  useEffect(() => {
    import('../lib/env').then((m) => setBrand(m.appName())).catch(() => undefined)
    import('../lib/supabase')
      .then(({ supabase }) => supabase.rpc('public_plans'))
      .then(({ data }) => { if (Array.isArray(data) && data.length) setPlans(data as PublicPlan[]) })
      .catch(() => undefined)
  }, [])

  const cta = 'inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl px-6 text-[15px] font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2'

  return (
    <div className="zh-landing min-h-full bg-[#fff] font-['Bricolage_Grotesque',system-ui,sans-serif] text-[#120E24]" data-testid="landing">
      {/* topo */}
      <header className="sticky top-0 z-30 border-b border-[#ebe8f5] bg-[#fff]/90 backdrop-blur">
        <nav className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 sm:gap-6 sm:px-5" aria-label="Principal">
          <a href="/" className="flex items-center gap-2.5 font-semibold" aria-label={`${brand}, página inicial`}>
            <img src={logo} alt="" width={38} height={38} className="h-[38px] w-[38px]" />
            <span className="whitespace-nowrap text-lg tracking-tight">{brand}</span>
          </a>
          <div className="hidden flex-1 items-center gap-6 text-[15px] text-[#4a4566] md:flex">
            <a href="#recursos" className="hover:text-[#120E24]">Recursos</a>
            <a href="#ramos" className="hover:text-[#120E24]">Ramos</a>
            <a href="#planos" className="hover:text-[#120E24]">Planos</a>
            <a href="#duvidas" className="hover:text-[#120E24]">Dúvidas</a>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <a href={to("/login")} className="whitespace-nowrap rounded-lg px-2 py-2 text-[15px] font-medium text-[#4a4566] hover:text-[#120E24] sm:px-3" data-testid="landing-login">Entrar</a>
            <a href={to("/cadastro")} className={`${cta} min-h-[40px] bg-[#6D3BFF] px-4 whitespace-nowrap text-sm text-[#fff] hover:bg-[#5a2ee0] focus-visible:outline-[#6D3BFF]`}><span className="sm:hidden">Começar</span><span className="hidden sm:inline">Criar conta grátis</span></a>
          </div>
        </nav>
      </header>

      <main>
        {/* hero */}
        <section className="relative overflow-hidden bg-[linear-gradient(180deg,#F5F2FF_0%,#ffffff_70%)]">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-5 pb-20 pt-14 md:grid-cols-[1.15fr_.85fr] md:pt-20">
            <div>
              <h1 className="max-w-[16ch] text-[clamp(2.4rem,5.6vw,4.3rem)] font-extrabold leading-[1.02] tracking-[-0.035em]">
                O sistema do seu negócio, do balcão ao WhatsApp.
              </h1>
              <p className="mt-6 max-w-[52ch] text-lg leading-relaxed text-[#4a4566]">
                Ordens de serviço, frente de caixa, estoque, cobranças e financeiro num só lugar, ajustados ao seu ramo.
                Continua funcionando mesmo quando a internet cai.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <a href={to("/cadastro")} className={`${cta} bg-[#6D3BFF] text-[#fff] shadow-[0_12px_30px_-12px_#6D3BFF] hover:bg-[#5a2ee0] focus-visible:outline-[#6D3BFF]`} data-testid="landing-cta">
                  Testar grátis por 15 dias
                </a>
                <a href="#recursos" className={`${cta} border border-[#d9d4ec] bg-[#fff] text-[#120E24] hover:border-[#120E24] focus-visible:outline-[#120E24]`}>Ver o que tem</a>
              </div>
              <p className="mt-4 text-sm text-[#5b5675]">Plano Profissional completo, sem cartão de crédito. Cancele quando quiser.</p>
            </div>
            <Receipt brand={brand} />
          </div>
        </section>

        {/* ramos */}
        <section id="ramos" className="scroll-mt-20 border-y border-[#ebe8f5] bg-[#fff]">
          <div className="mx-auto max-w-6xl px-5 py-14">
            <h2 className="text-[clamp(1.6rem,3vw,2.2rem)] font-bold tracking-tight">Feito para o jeito que o seu ramo trabalha</h2>
            <p className="mt-3 max-w-[60ch] text-[#4a4566]">Escolha o ramo no cadastro e o sistema muda os campos, os nomes e as telas. Oficina vê placa e quilometragem; loja de roupas vê grade de tamanhos; delivery vê pedidos por canal.</p>
            <ul className="mt-8 flex flex-wrap gap-2.5">
              {SEGMENT_NAMES.map((s) => (
                <li key={s} className="rounded-full border border-[#d9d4ec] bg-[#FAF9FE] px-4 py-2 text-[15px]">{s}</li>
              ))}
            </ul>
          </div>
        </section>

        {/* recursos */}
        <section id="recursos" className="scroll-mt-20 bg-[#fff]">
          <div className="mx-auto max-w-6xl px-5 py-20">
            <h2 className="max-w-[22ch] text-[clamp(1.8rem,3.6vw,2.7rem)] font-bold leading-tight tracking-tight">Tudo o que o dia a dia pede, sem juntar cinco programas</h2>
            <div className="mt-12 grid gap-10 md:grid-cols-3">
              {GROUPS.map((g) => (
                <div key={g.title} className={`border-t-4 ${g.color} pt-5`}>
                  <h3 className="text-2xl font-bold">{g.title}</h3>
                  <p className="mt-1 text-[#5b5675]">{g.text}</p>
                  <ul className="mt-5 grid gap-3.5">
                    {g.items.map(({ icon: Icon, t }) => (
                      <li key={t} className="flex gap-3 text-[15px] leading-snug">
                        <Icon size={20} className="mt-0.5 shrink-0 text-[#6D3BFF]" aria-hidden />
                        <span>{t}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* sem internet */}
        <section className="relative overflow-hidden bg-[#120E24] text-[#fff]">
          <div className="pointer-events-none absolute -right-40 -top-40 h-[480px] w-[480px] rounded-full bg-[radial-gradient(circle,#6D3BFF_0%,transparent_65%)] opacity-50" aria-hidden />
          <div className="relative mx-auto grid max-w-6xl gap-10 px-5 py-20 md:grid-cols-2 md:items-center">
            <div>
              <h2 className="text-[clamp(1.8rem,3.6vw,2.7rem)] font-bold leading-tight tracking-tight">Caiu a internet? O caixa continua vendendo.</h2>
              <p className="mt-4 max-w-[50ch] text-lg leading-relaxed text-[#cfc9e6]">
                Instale o {brand} no computador ou no celular como um programa. Sem conexão, você consulta, cadastra e vende normalmente.
                Quando a internet volta, tudo é enviado sozinho.
              </p>
            </div>
            <ul className="grid gap-4 sm:grid-cols-2">
              {[
                { icon: CloudOff, t: 'Funciona sem internet', d: 'Vendas e cadastros ficam guardados no aparelho.' },
                { icon: MonitorSmartphone, t: 'Computador e celular', d: 'Abre em janela própria, com ícone na área de trabalho.' },
                { icon: ShieldCheck, t: 'Dados protegidos', d: 'Cada empresa vê só os próprios dados, com verificação em duas etapas.' },
                { icon: KeyRound, t: 'Seus dados são seus', d: 'Baixe um backup completo em planilhas quando quiser.' },
              ].map(({ icon: Icon, t, d }) => (
                <li key={t} className="rounded-2xl bg-[#fff]/[.06] p-5 ring-1 ring-[#fff]/10">
                  <Icon size={22} className="text-[#FF9A5C]" aria-hidden />
                  <p className="mt-3 font-semibold">{t}</p>
                  <p className="mt-1 text-sm leading-relaxed text-[#cfc9e6]">{d}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* como começar */}
        <section className="bg-[#F5F2FF]">
          <div className="mx-auto max-w-6xl px-5 py-20">
            <h2 className="text-[clamp(1.8rem,3.6vw,2.7rem)] font-bold tracking-tight">Comece hoje, em poucos minutos</h2>
            <ol className="mt-10 grid gap-8 md:grid-cols-3">
              {[
                { t: 'Crie sua conta', d: 'Só nome, e-mail e senha. Sem cartão.' },
                { t: 'Escolha o seu ramo', d: 'O sistema ajusta campos e telas ao seu negócio.' },
                { t: 'Traga seus dados', d: 'Importe clientes e produtos da sua planilha e comece a vender.' },
              ].map((s, i) => (
                <li key={s.t} className="flex gap-4">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#6D3BFF] text-lg font-bold text-[#fff]">{i + 1}</span>
                  <div>
                    <p className="text-xl font-semibold">{s.t}</p>
                    <p className="mt-1 text-[#4a4566]">{s.d}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* planos */}
        <section id="planos" className="scroll-mt-20 bg-[#fff]">
          <div className="mx-auto max-w-6xl px-5 py-20">
            <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
              <div>
                <h2 className="text-[clamp(1.8rem,3.6vw,2.7rem)] font-bold tracking-tight">Planos que crescem com você</h2>
                <p className="mt-2 text-[#4a4566]">Todos começam com 15 dias grátis do Profissional.</p>
              </div>
              <div className="inline-flex self-start rounded-xl bg-[#F1EEFB] p-1 text-sm font-medium" role="group" aria-label="Forma de pagamento">
                <button type="button" onClick={() => setYearly(false)} aria-pressed={!yearly} className={`rounded-lg px-4 py-2 ${!yearly ? 'bg-[#fff] shadow-sm' : 'text-[#5b5675]'}`}>Mensal</button>
                <button type="button" onClick={() => setYearly(true)} aria-pressed={yearly} className={`rounded-lg px-4 py-2 ${yearly ? 'bg-[#fff] shadow-sm' : 'text-[#5b5675]'}`} data-testid="landing-yearly">Anual</button>
              </div>
            </div>
            <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {plans.map((p) => {
                const price = yearly && p.price_yearly ? p.price_yearly / 12 : p.price_monthly
                return (
                  <div key={p.plan} className={`flex flex-col rounded-3xl p-6 ${p.highlight ? 'bg-[#120E24] text-[#fff] ring-2 ring-[#6D3BFF]' : 'bg-[#fff] ring-1 ring-[#e3dff0]'}`} data-testid="landing-plan">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xl font-bold">{p.name}</p>
                      {p.highlight && <span className="rounded-full bg-[#FF7A2E] px-2.5 py-0.5 text-xs font-semibold text-[#120E24]">15 dias grátis</span>}
                    </div>
                    <p className={`mt-1 text-sm ${p.highlight ? 'text-[#cfc9e6]' : 'text-[#5b5675]'}`}>{p.who}</p>
                    <p className="mt-5"><span className="text-4xl font-extrabold tracking-tight">{brl(price)}</span><span className={p.highlight ? 'text-[#cfc9e6]' : 'text-[#5b5675]'}>/mês</span></p>
                    <p className={`text-xs ${p.highlight ? 'text-[#cfc9e6]' : 'text-[#5b5675]'}`}>{yearly && p.price_yearly ? `${brl(p.price_yearly)} cobrados por ano` : 'cobrado todo mês'}</p>
                    <ul className="mt-5 grid flex-1 content-start gap-2.5 text-sm">
                      {p.features.map((f) => (
                        <li key={f} className="flex gap-2"><BadgeCheck size={18} className={`shrink-0 ${p.highlight ? 'text-[#FF9A5C]' : 'text-[#6D3BFF]'}`} aria-hidden /> {f}</li>
                      ))}
                    </ul>
                    <a href={to("/cadastro")} className={`${cta} mt-6 w-full ${p.highlight ? 'bg-[#6D3BFF] text-[#fff] hover:bg-[#7d52ff] focus-visible:outline-[#fff]' : 'border border-[#d9d4ec] hover:border-[#120E24] focus-visible:outline-[#120E24]'}`}>Começar grátis</a>
                  </div>
                )
              })}
            </div>
          </div>
        </section>

        {/* dúvidas */}
        <section id="duvidas" className="scroll-mt-20 border-t border-[#ebe8f5] bg-[#FAF9FE]">
          <div className="mx-auto grid max-w-6xl gap-10 px-5 py-20 md:grid-cols-[.8fr_1.2fr]">
            <div>
              <h2 className="text-[clamp(1.8rem,3.6vw,2.7rem)] font-bold leading-tight tracking-tight">Perguntas frequentes</h2>
              <p className="mt-3 text-[#4a4566]">Ficou alguma dúvida? Crie a conta e fale com o suporte por dentro do sistema.</p>
            </div>
            <div className="divide-y divide-[#e3dff0] border-y border-[#e3dff0]">
              {FAQ.map((f) => (
                <details key={f.q} className="group py-4">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-lg font-semibold">
                    {f.q}
                    <span className="text-2xl leading-none text-[#6D3BFF] transition group-open:rotate-45" aria-hidden>+</span>
                  </summary>
                  <p className="mt-2 max-w-[65ch] leading-relaxed text-[#4a4566]">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* chamada final */}
        <section className="bg-[#fff]">
          <div className="mx-auto max-w-6xl px-5 py-20">
            <div className="relative overflow-hidden rounded-[2rem] bg-[linear-gradient(120deg,#6D3BFF_0%,#E8358F_55%,#FF7A2E_100%)] px-8 py-14 text-[#fff] md:px-14">
              <h2 className="max-w-[20ch] text-[clamp(1.9rem,4vw,3rem)] font-extrabold leading-tight tracking-tight">Organize seu negócio a partir de hoje.</h2>
              <p className="mt-3 max-w-[50ch] text-lg text-[#fff]/90">15 dias grátis com tudo liberado. Sem cartão, sem instalação complicada.</p>
              <a href={to("/cadastro")} className={`${cta} mt-8 bg-[#fff] text-[#120E24] hover:bg-[#F5F2FF] focus-visible:outline-[#fff]`}>Criar minha conta grátis</a>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#ebe8f5] bg-[#fff]">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-5 py-8 text-sm text-[#5b5675] md:flex-row md:items-center md:justify-between">
          <p className="flex items-center gap-2"><img src={logo} alt="" width={22} height={22} className="h-[22px] w-[22px]" /> {brand}: sistema de gestão para empresas de serviços, lojas e delivery.</p>
          <div className="flex gap-5">
            <a href="#planos" className="hover:text-[#120E24]">Planos</a>
            <a href={to("/login")} className="hover:text-[#120E24]">Entrar</a>
            <a href={to("/cadastro")} className="hover:text-[#120E24]">Criar conta</a>
          </div>
        </div>
      </footer>
    </div>
  )
}
