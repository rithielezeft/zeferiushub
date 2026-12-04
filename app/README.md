# Gestão: plataforma de gestão para negócios de serviço

MVP multi-tenant: cada empresa tem seus dados isolados no banco (RLS do PostgreSQL), com papéis por empresa e um painel de administração da plataforma.

```
gestao/
├── supabase/migrations/               # 0001–0010 (todas aplicadas no zeferius-OS)
├── backend/                            # FastAPI: convites, papéis, admin
└── frontend/                           # React + Vite + Tailwind (responsivo)
```

## Acessos e planos

| Quem | O que pode |
|---|---|
| **Admin da plataforma** (você) | Sem limitações. Painel com todas as empresas, pedidos de plano, ativar planos, estender teste e proteger contra exclusão |
| **Dono / Administrador** de empresa com plano | Acesso total na própria empresa; define as permissões de cada colaborador |
| **Colaborador** | Por módulo: *sem acesso*, *só ver* ou *ver e editar* (Clientes, Orçamentos, OS, Contratos, Agenda, Financeiro). Padrão: edita tudo menos o Financeiro |
| **Conta grátis** (recém-cadastrada) | Clientes, Ordens de serviço e Contratos. Orçamentos podem ser criados, mas enviar ou baixar exige plano. Agenda, Financeiro e Equipe ficam bloqueados |

As permissões e os limites do plano valem **no banco de dados** (RLS), não só na tela.

**Prazo da conta grátis:** faixa no topo mostra os dias restantes. No 3º dia o acesso é bloqueado (tela de escolha de plano); no 7º, a empresa e todos os dados são excluídos. Quem roda isso é o `pg_cron`, de hora em hora (`enforce_free_trials`). Empresas com plano pago ou marcadas como **protegidas** nunca são excluídas — empresas criadas por um admin da plataforma já nascem protegidas.

**Contratar plano:** o cliente clica em "Quero este plano" → o pedido aparece no Admin da plataforma → você clica em **Ativar plano**. (Cobrança automática pelo Mercado Pago é a próxima etapa.)

## 1. Banco (Supabase)

1. As migrações 0001, 0002 e 0003 já estão aplicadas no projeto zeferius-OS. Num projeto novo, rode-as em ordem no **SQL Editor** (consulta nova, sem texto selecionado).
2. Em **Authentication → URL Configuration**:
   - Site URL: `http://localhost:5173` (depois, o domínio de produção)
   - Redirect URLs: `http://localhost:5173/**`
3. (Opcional, para testar mais rápido) Em **Authentication → Providers → Email**, desative "Confirm email".
4. Depois de criar sua conta pelo app, torne-se admin da plataforma:
   ```sql
   update public.profiles set is_platform_admin = true where email = 'seu@email.com';
   ```

## 2. Backend

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Teste: http://localhost:8000/api/health e a documentação em http://localhost:8000/docs

## 3. Frontend

```bash
cd frontend
npm install
npm run dev
```

Abra http://localhost:5173 (ou o IP da máquina na rede, para testar no celular). O Vite repassa `/api` para o backend na porta 8000.

## Segurança

- `backend/.env` contém a **secret key**: ela ignora o RLS e nunca vai para o frontend nem para o git.
- O frontend usa só a **publishable key**; o que cada usuário vê é decidido pelo RLS no banco.
- Usuários não conseguem se promover a admin nem alterar plano ou status (privilégios por coluna).
- Vínculos de equipe (`memberships`) só são alterados pelo backend, depois de checar o papel de quem pediu.
- Chaves estrangeiras compostas `(tenant_id, id)` impedem, no próprio banco, que um orçamento aponte para o cliente de outra empresa.

## Limite de usuários por plano

Fica em `backend/app/config.py` → `PLAN_USER_LIMITS` (Inicial 1, Profissional 3, Negócios 10, Empresarial 30).

## Navegação

Menu enxuto: **Central · Clientes · Agenda · Financeiro · Empresa**. Cada módulo abre uma página de atalhos:

- **Clientes:** lista (busca por nome, código, CPF/CNPJ, telefone), cadastro, ordens de serviço, orçamentos, dashboard e relatórios.
- **Empresa:** dados (com logo), contratos, planos, equipe, integrações e tipos de atendimento.

Cada cliente recebe um **código único** sequencial por empresa (`#000001`) e tem página própria (`/clientes/c/:id`) com resumo, bens (veículos etc.), OS, contratos, orçamentos e financeiro, e o menu **⋯** (editar, abrir OS, novo orçamento, contrato automático, editar contratos, adicionar veículo/plano, excluir).

## Fechamento da OS e recibo

"Fechar e informar custos": valor do serviço + linhas de custo (custo interno × valor cobrado), com margem calculada. Depois: **Recibo** com nome, CNPJ e logo da empresa (documento sem valor fiscal) e **Gerar cobrança** no financeiro.

## NFS-e (Notaas)

Cada empresa conecta a **própria conta** Notaas em Empresa → Integrações (chave de API, ambiente, código de serviço LC 116, alíquota de ISS, segredo do webhook). A chave fica em `tenant_integrations`, tabela sem acesso para usuários; só o backend (secret key) a lê.

- Emissão: `POST /api/tenants/{id}/orders/{os}/nfse` no backend (`app/nfse.py`) chama `POST https://platform.notaas.com.br/api/v1/emitir` com `X-API-Key` e `Idempotency-Key`. `?dry_run=true` valida sem emitir (botão "Testar dados").
- Webhook: `POST /api/webhooks/notaas/{tenant_id}` com assinatura HMAC-SHA256 (`X-Notaas-Signature`).
- **Antes de produção:** confira os nomes dos campos no OpenAPI da Notaas (https://docs.notaas.com.br/openapi) e faça uma emissão em homologação. O mapeamento está em `_build_payload`.

## Ramos de atividade

Escolhido ao criar a empresa (e alterável em **Empresa**). Cada ramo adapta nomes e campos — tudo configurado em `frontend/src/lib/segments.ts`; os dados extras ficam em jsonb (`client_assets.data`, `service_orders.custom`), então um ramo novo não exige mudança no banco.

| Ramo | No cliente | Na OS |
|---|---|---|
| Oficina | Veículos (placa, marca, modelo, ano, combustível, KM, chassi) | Veículo, KM de entrada, combustível, reclamação, avarias |
| Elétrica | Imóveis (padrão, tensão, disjuntor, UC) | Carga, risco, ART, medições |
| Hidráulica | Imóveis (tubulação, caixa d'água, aquecedor) | Local, urgência, diagnóstico |
| Refrigeração | Equipamentos (tipo, BTUs, gás, série, ambiente) | Pressão, temperatura, próxima manutenção |
| Provedor de internet | Instalações (plano, PPPoE, ONU, MAC, IP, CTO) | Sinal dBm, cabo usado, equipamento retirado |
| Assistência técnica | Aparelhos (IMEI/série) | Defeito, estado, acessórios, garantia |
| Salão / estética | — | "Atendimentos": produtos, preferências |
| Construção | Obras (área, prazos, responsável) | Equipe no local, andamento, materiais |
| Geral | — | Tipos genéricos |

## Equipe

Abas **Pessoas** (usuários e técnicos, sempre com e-mail; cargo, setor, equipe, cor na agenda, papel e permissões), **Setores** (nomes livres) e **Equipes** (ligadas a um setor). Só dono/administrador da empresa cria e edita.

## Agenda

Visões mês / semana / dia / lista, filtro por técnico, equipe ou setor, contador de pendentes, cores por técnico e **notas do dia** (ex.: "Uba — não marcar mais nada") que pintam o fundo do dia.

## Telas

Central de Operações · Clientes (cadastro completo PF/PJ em abas: cadastro, endereço com busca de CEP, contratos e OS do cliente) · Contratos · Planos · Orçamentos (itens, desconto, envio por WhatsApp, link de aprovação) · Página pública do orçamento (`/orcamento/:token`, sem login) · Ordens de serviço (responsável, agendamento, materiais, assinatura do cliente no celular, gerar cobrança) · Agenda (semana, compromissos + OS agendadas) · Financeiro (receber/pagar, vencidos, saldo do mês) · Equipe · Empresa · Meu perfil (alterar senha) · Admin da plataforma.

O colaborador não vê o Financeiro: isso é garantido pelo RLS no banco, não só pela tela.

Defina `VITE_PUBLIC_URL` no `.env` do frontend com o domínio do app em produção, para que os links de orçamento enviados aos clientes apontem para o endereço certo.

## Próximas etapas

1. Fotos na OS (Supabase Storage)
2. PDF gerado no servidor (hoje o cliente usa "Imprimir ou salvar em PDF")
3. Cobrança da assinatura com Mercado Pago
4. Lembretes automáticos por WhatsApp
