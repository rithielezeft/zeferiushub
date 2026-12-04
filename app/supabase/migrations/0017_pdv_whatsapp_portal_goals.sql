-- 0017 — Frente de caixa, WhatsApp (conta Meta de cada empresa), app do técnico, portal do cliente,
-- metas e comissões, compras e fornecedores, chaves de API, auditoria e contato de suporte.

-- =====================================================================
-- Permissões: novo módulo "sales" (frente de caixa)
-- =====================================================================
create or replace function public.perm_default(p_key text)
returns text
as $$
  select case
    when p_key in ('clients', 'quotes', 'orders', 'contracts', 'agenda', 'stock', 'sales') then 'edit'
    when p_key in ('finance', 'kpis', 'reports', 'company', 'order_types', 'contract_templates') then 'none'
    else null end
$$
language sql immutable set search_path = '';

create or replace function public.my_permissions(p_tenant uuid)
returns jsonb
as $$
  select jsonb_object_agg(k, case when k in ('clients','quotes','orders','contracts','agenda','finance','stock','sales')
                                  then public.module_access(p_tenant, k) else public.member_perm(p_tenant, k) end)
    from unnest(array['clients','quotes','orders','contracts','agenda','finance','stock','sales','kpis','reports','company','order_types','contract_templates']) as k
$$
language sql stable security definer set search_path = '';

-- =====================================================================
-- 1) Frente de caixa (PDV)
-- =====================================================================
alter table public.stock_movements drop constraint if exists stock_movements_kind_check;
alter table public.stock_movements add constraint stock_movements_kind_check
  check (kind in ('in', 'out', 'adjust', 'order', 'order_return', 'import', 'sale', 'sale_return', 'purchase'));

create table if not exists public.cash_sessions (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  number          integer,
  status          text not null default 'open' check (status in ('open', 'closed')),
  opened_by       uuid default auth.uid() references auth.users(id) on delete set null,
  opened_at       timestamptz not null default now(),
  opening_amount  numeric(12,2) not null default 0 check (opening_amount >= 0),
  closed_by       uuid references auth.users(id) on delete set null,
  closed_at       timestamptz,
  expected_amount numeric(12,2),
  counted_amount  numeric(12,2),
  notes           text,
  unique (tenant_id, id),
  unique (tenant_id, number)
);
create unique index if not exists cash_sessions_one_open on public.cash_sessions (tenant_id, opened_by) where status = 'open';
create index if not exists cash_sessions_opened_by_idx on public.cash_sessions (opened_by);
create index if not exists cash_sessions_closed_by_idx on public.cash_sessions (closed_by);
drop trigger if exists cash_sessions_number on public.cash_sessions;
create trigger cash_sessions_number before insert on public.cash_sessions for each row execute function public.set_tenant_number();

create table if not exists public.cash_movements (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  session_id  uuid not null,
  kind        text not null check (kind in ('supply', 'withdrawal')),
  amount      numeric(12,2) not null check (amount > 0),
  reason      text check (reason is null or length(reason) <= 200),
  created_by  uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  foreign key (tenant_id, session_id) references public.cash_sessions(tenant_id, id) on delete cascade
);
create index if not exists cash_movements_session_idx on public.cash_movements (tenant_id, session_id);
create index if not exists cash_movements_created_by_idx on public.cash_movements (created_by);

create table if not exists public.sales (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  number         integer,
  session_id     uuid,
  client_id      uuid,
  seller_id      uuid default auth.uid() references auth.users(id) on delete set null,
  subtotal       numeric(12,2) not null default 0,
  discount       numeric(12,2) not null default 0 check (discount >= 0),
  total          numeric(12,2) not null default 0 check (total >= 0),
  payments       jsonb not null default '[]'::jsonb check (jsonb_typeof(payments) = 'array'),
  change_amount  numeric(12,2) not null default 0,
  status         text not null default 'completed' check (status in ('completed', 'cancelled')),
  notes          text,
  cancelled_at   timestamptz,
  cancel_reason  text,
  created_at     timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, number),
  foreign key (tenant_id, session_id) references public.cash_sessions(tenant_id, id) on delete set null (session_id),
  foreign key (tenant_id, client_id) references public.clients(tenant_id, id) on delete set null (client_id)
);
create index if not exists sales_tenant_created_idx on public.sales (tenant_id, created_at desc);
create index if not exists sales_session_idx on public.sales (tenant_id, session_id);
create index if not exists sales_client_idx on public.sales (tenant_id, client_id);
create index if not exists sales_seller_idx on public.sales (seller_id);
drop trigger if exists sales_number on public.sales;
create trigger sales_number before insert on public.sales for each row execute function public.set_tenant_number();

create table if not exists public.sale_items (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  sale_id      uuid not null,
  product_id   uuid,
  description  text not null,
  qty          numeric(12,3) not null check (qty > 0),
  unit_price   numeric(12,2) not null check (unit_price >= 0),
  unit_cost    numeric(12,2) not null default 0,
  discount     numeric(12,2) not null default 0 check (discount >= 0),
  total        numeric(12,2) not null,
  returned_qty numeric(12,3) not null default 0,
  unique (tenant_id, id),
  foreign key (tenant_id, sale_id) references public.sales(tenant_id, id) on delete cascade,
  foreign key (tenant_id, product_id) references public.products(tenant_id, id) on delete set null (product_id)
);
create index if not exists sale_items_sale_idx on public.sale_items (tenant_id, sale_id);
create index if not exists sale_items_product_idx on public.sale_items (tenant_id, product_id);

alter table public.stock_movements add column if not exists sale_id uuid;
alter table public.financial_entries add column if not exists sale_id uuid;
alter table public.financial_entries add column if not exists purchase_id uuid;
do $$ begin
  alter table public.stock_movements add constraint stock_movements_sale_fkey foreign key (tenant_id, sale_id) references public.sales(tenant_id, id) on delete set null (sale_id);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.financial_entries add constraint financial_entries_sale_fkey foreign key (tenant_id, sale_id) references public.sales(tenant_id, id) on delete set null (sale_id);
exception when duplicate_object then null; end $$;
create index if not exists stock_movements_sale_idx on public.stock_movements (tenant_id, sale_id);
create index if not exists financial_entries_sale_idx on public.financial_entries (tenant_id, sale_id);

do $$
declare t text;
begin
  foreach t in array array['cash_sessions', 'cash_movements', 'sales', 'sale_items'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete on public.%I from authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.can_view(tenant_id, ''sales''))', t || '_select', t);
  end loop;
end $$;

-- versão de apply_stock_move que registra a venda
drop function if exists public.apply_stock_move(uuid, uuid, text, numeric, numeric, text, uuid);
create or replace function public.apply_stock_move(p_tenant uuid, p_product uuid, p_kind text, p_qty numeric, p_unit_cost numeric, p_reason text, p_order uuid, p_sale uuid default null)
returns numeric
as $$
declare v_bal numeric;
begin
  update public.products set stock_qty = stock_qty + p_qty,
         cost = case when p_kind in ('in', 'import', 'purchase') and coalesce(p_unit_cost, 0) > 0 then p_unit_cost else cost end,
         updated_at = now()
   where tenant_id = p_tenant and id = p_product returning stock_qty into v_bal;
  if v_bal is null then raise exception 'Produto não encontrado' using errcode = 'P0002'; end if;
  insert into public.stock_movements (tenant_id, product_id, kind, qty, unit_cost, reason, order_id, sale_id, balance)
  values (p_tenant, p_product, p_kind, p_qty, p_unit_cost, nullif(trim(coalesce(p_reason, '')), ''), p_order, p_sale, v_bal);
  return v_bal;
end $$
language plpgsql security definer set search_path = '';

create or replace function public.open_cash(p_tenant uuid, p_amount numeric default 0)
returns json
as $$
declare s public.cash_sessions;
begin
  if not public.can_edit(p_tenant, 'sales') then raise exception 'Sem permissão na frente de caixa' using errcode = '42501'; end if;
  select * into s from public.cash_sessions where tenant_id = p_tenant and opened_by = auth.uid() and status = 'open';
  if s.id is not null then return row_to_json(s); end if;
  insert into public.cash_sessions (tenant_id, opening_amount) values (p_tenant, greatest(coalesce(p_amount, 0), 0)) returning * into s;
  return row_to_json(s);
end $$
language plpgsql security definer set search_path = '';

create or replace function public.cash_summary(p_session uuid)
returns json
as $$
declare s public.cash_sessions; r json;
begin
  select * into s from public.cash_sessions where id = p_session;
  if s.id is null or not public.can_view(s.tenant_id, 'sales') then raise exception 'Caixa não encontrado' using errcode = 'P0002'; end if;
  select json_build_object(
    'session', row_to_json(s),
    'sales_count', (select count(*) from public.sales where session_id = s.id and status = 'completed'),
    'sales_total', (select coalesce(sum(total), 0) from public.sales where session_id = s.id and status = 'completed'),
    'by_method', coalesce((select json_object_agg(m, v) from (
        select p->>'method' m, sum((p->>'amount')::numeric) v from public.sales x, jsonb_array_elements(x.payments) p
         where x.session_id = s.id and x.status = 'completed' group by 1) q), '{}'::json),
    'change', (select coalesce(sum(change_amount), 0) from public.sales where session_id = s.id and status = 'completed'),
    'supplies', (select coalesce(sum(amount), 0) from public.cash_movements where session_id = s.id and kind = 'supply'),
    'withdrawals', (select coalesce(sum(amount), 0) from public.cash_movements where session_id = s.id and kind = 'withdrawal'),
    'refunds_cash', (select coalesce(sum(amount), 0) from public.financial_entries where tenant_id = s.tenant_id and sale_id in (select id from public.sales where session_id = s.id) and type = 'payable' and category = 'Devoluções PDV' and description like '%dinheiro%')
  ) into r;
  return json_build_object('summary', r, 'expected_cash',
    s.opening_amount
    + coalesce((r->'by_method'->>'dinheiro')::numeric, 0) - (r->>'change')::numeric
    + (r->>'supplies')::numeric - (r->>'withdrawals')::numeric - (r->>'refunds_cash')::numeric);
end $$
language plpgsql stable security definer set search_path = '';

create or replace function public.cash_move(p_session uuid, p_kind text, p_amount numeric, p_reason text default null)
returns json
as $$
declare s public.cash_sessions;
begin
  select * into s from public.cash_sessions where id = p_session;
  if s.id is null or s.status <> 'open' then raise exception 'Caixa fechado' using errcode = '22023'; end if;
  if not public.can_edit(s.tenant_id, 'sales') then raise exception 'Sem permissão' using errcode = '42501'; end if;
  if p_kind not in ('supply', 'withdrawal') or coalesce(p_amount, 0) <= 0 then raise exception 'Movimento inválido' using errcode = '22023'; end if;
  insert into public.cash_movements (tenant_id, session_id, kind, amount, reason) values (s.tenant_id, s.id, p_kind, round(p_amount, 2), left(p_reason, 200));
  return public.cash_summary(s.id);
end $$
language plpgsql security definer set search_path = '';

create or replace function public.close_cash(p_session uuid, p_counted numeric, p_notes text default null)
returns json
as $$
declare s public.cash_sessions; sm json;
begin
  select * into s from public.cash_sessions where id = p_session;
  if s.id is null or s.status <> 'open' then raise exception 'Caixa já fechado' using errcode = '22023'; end if;
  if not public.can_edit(s.tenant_id, 'sales') then raise exception 'Sem permissão' using errcode = '42501'; end if;
  sm := public.cash_summary(s.id);
  update public.cash_sessions set status = 'closed', closed_by = auth.uid(), closed_at = now(),
         expected_amount = (sm->>'expected_cash')::numeric, counted_amount = round(coalesce(p_counted, 0), 2), notes = left(p_notes, 500)
   where id = s.id;
  return public.cash_summary(s.id);
end $$
language plpgsql security definer set search_path = '';

-- Venda: itens [{product_id?, description, qty, unit_price, discount}], pagamentos [{method, amount}]
-- formas: dinheiro, pix, credito, debito, fiado (a prazo, exige cliente), outro
create or replace function public.create_sale(p_tenant uuid, p_session uuid, p_client uuid, p_items jsonb, p_payments jsonb,
                                              p_discount numeric default 0, p_notes text default null, p_due date default null)
returns json
as $$
declare
  s public.cash_sessions; v public.sales; it jsonb; p jsonb; pr public.products;
  v_sub numeric := 0; v_total numeric; v_paid numeric := 0; v_cash numeric := 0; v_change numeric := 0;
  v_qty numeric; v_price numeric; v_disc numeric; v_line numeric; v_amt numeric; v_method text;
begin
  if not public.can_edit(p_tenant, 'sales') then raise exception 'Sem permissão na frente de caixa' using errcode = '42501'; end if;
  select * into s from public.cash_sessions where tenant_id = p_tenant and id = p_session;
  if s.id is null or s.status <> 'open' then raise exception 'Abra o caixa antes de vender' using errcode = '22023'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Adicione itens à venda' using errcode = '22023'; end if;
  if jsonb_typeof(p_payments) <> 'array' or jsonb_array_length(p_payments) = 0 then raise exception 'Informe o pagamento' using errcode = '22023'; end if;
  if p_client is not null and not exists (select 1 from public.clients where tenant_id = p_tenant and id = p_client) then
    raise exception 'Cliente não encontrado' using errcode = 'P0002';
  end if;
  for it in select * from jsonb_array_elements(p_items) loop
    v_qty := coalesce((it->>'qty')::numeric, 0); v_price := coalesce((it->>'unit_price')::numeric, 0); v_disc := coalesce((it->>'discount')::numeric, 0);
    if v_qty <= 0 or v_price < 0 or v_disc < 0 or v_disc > v_qty * v_price then raise exception 'Item inválido' using errcode = '22023'; end if;
    v_sub := v_sub + round(v_qty * v_price - v_disc, 2);
  end loop;
  v_total := round(v_sub - coalesce(p_discount, 0), 2);
  if v_total < 0 then raise exception 'Desconto maior que o total' using errcode = '22023'; end if;
  for p in select * from jsonb_array_elements(p_payments) loop
    v_method := p->>'method'; v_amt := round(coalesce((p->>'amount')::numeric, 0), 2);
    if v_method not in ('dinheiro', 'pix', 'credito', 'debito', 'fiado', 'outro') or v_amt <= 0 then raise exception 'Pagamento inválido' using errcode = '22023'; end if;
    if v_method = 'fiado' and p_client is null then raise exception 'Venda a prazo precisa de um cliente' using errcode = '22023'; end if;
    v_paid := v_paid + v_amt;
    if v_method = 'dinheiro' then v_cash := v_cash + v_amt; end if;
  end loop;
  if v_paid < v_total then raise exception 'Pagamento menor que o total da venda' using errcode = '22023'; end if;
  v_change := v_paid - v_total;
  if v_change > v_cash then raise exception 'Troco só pode sair de pagamento em dinheiro' using errcode = '22023'; end if;

  insert into public.sales (tenant_id, session_id, client_id, subtotal, discount, total, payments, change_amount, notes)
  values (p_tenant, s.id, p_client, v_sub, coalesce(p_discount, 0), v_total, p_payments, v_change, left(p_notes, 500)) returning * into v;

  for it in select * from jsonb_array_elements(p_items) loop
    v_qty := (it->>'qty')::numeric; v_price := (it->>'unit_price')::numeric; v_disc := coalesce((it->>'discount')::numeric, 0);
    v_line := round(v_qty * v_price - v_disc, 2);
    pr := null;
    if nullif(it->>'product_id', '') is not null then
      select * into pr from public.products where tenant_id = p_tenant and id = (it->>'product_id')::uuid;
    end if;
    insert into public.sale_items (tenant_id, sale_id, product_id, description, qty, unit_price, unit_cost, discount, total)
    values (p_tenant, v.id, pr.id, coalesce(nullif(trim(it->>'description'), ''), pr.name, 'Item'), v_qty, v_price, coalesce(pr.cost, 0), v_disc, v_line);
    if pr.id is not null then
      perform public.apply_stock_move(p_tenant, pr.id, 'sale', -v_qty, pr.cost, format('Venda nº %s', v.number), null, v.id);
    end if;
  end loop;

  -- financeiro: recebido por forma de pagamento (dinheiro já sem o troco); a prazo fica em aberto
  for p in select * from jsonb_array_elements(p_payments) loop
    v_method := p->>'method'; v_amt := round((p->>'amount')::numeric, 2);
    if v_method = 'dinheiro' then v_amt := v_amt - v_change; v_change := 0; end if;
    continue when v_amt <= 0;
    insert into public.financial_entries (tenant_id, type, description, amount, due_date, paid_at, client_id, category, sale_id)
    values (p_tenant, 'receivable', format('Venda nº %s (%s)', v.number, v_method), v_amt,
            case when v_method = 'fiado' then coalesce(p_due, current_date + 30) else current_date end,
            case when v_method = 'fiado' then null else now() end, p_client, 'Vendas PDV', v.id);
  end loop;
  return row_to_json(v);
end $$
language plpgsql security definer set search_path = '';

create or replace function public.cancel_sale(p_sale uuid, p_reason text)
returns json
as $$
declare v public.sales; it record;
begin
  select * into v from public.sales where id = p_sale;
  if v.id is null then raise exception 'Venda não encontrada' using errcode = 'P0002'; end if;
  if not (public.has_role(v.tenant_id, array['owner','admin']::public.member_role[])
          or (public.can_edit(v.tenant_id, 'sales') and v.seller_id = auth.uid() and v.created_at::date = current_date)) then
    raise exception 'Só administradores cancelam vendas de outros dias ou de outros vendedores' using errcode = '42501';
  end if;
  if v.status = 'cancelled' then return row_to_json(v); end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Informe o motivo do cancelamento' using errcode = '22023'; end if;
  for it in select * from public.sale_items where sale_id = v.id and product_id is not null and qty - returned_qty > 0 loop
    perform public.apply_stock_move(v.tenant_id, it.product_id, 'sale_return', it.qty - it.returned_qty, null, format('Venda nº %s cancelada', v.number), null, v.id);
  end loop;
  delete from public.financial_entries where tenant_id = v.tenant_id and sale_id = v.id;
  update public.sales set status = 'cancelled', cancelled_at = now(), cancel_reason = left(p_reason, 300) where id = v.id returning * into v;
  return row_to_json(v);
end $$
language plpgsql security definer set search_path = '';

-- Devolução parcial: [{item_id, qty}], devolve ao estoque e lança a saída do valor devolvido
create or replace function public.return_sale_items(p_sale uuid, p_items jsonb, p_refund_method text default 'dinheiro')
returns json
as $$
declare v public.sales; r jsonb; it public.sale_items; v_qty numeric; v_amt numeric := 0;
begin
  select * into v from public.sales where id = p_sale;
  if v.id is null or v.status <> 'completed' then raise exception 'Venda não encontrada ou cancelada' using errcode = 'P0002'; end if;
  if not public.can_edit(v.tenant_id, 'sales') then raise exception 'Sem permissão' using errcode = '42501'; end if;
  for r in select * from jsonb_array_elements(p_items) loop
    select * into it from public.sale_items where tenant_id = v.tenant_id and sale_id = v.id and id = (r->>'item_id')::uuid;
    v_qty := coalesce((r->>'qty')::numeric, 0);
    continue when it.id is null or v_qty <= 0;
    if v_qty > it.qty - it.returned_qty then raise exception 'Quantidade maior que a vendida: %', it.description using errcode = '22023'; end if;
    update public.sale_items set returned_qty = returned_qty + v_qty where id = it.id;
    v_amt := v_amt + round(it.total / it.qty * v_qty, 2);
    if it.product_id is not null then
      perform public.apply_stock_move(v.tenant_id, it.product_id, 'sale_return', v_qty, null, format('Devolução da venda nº %s', v.number), null, v.id);
    end if;
  end loop;
  if v_amt > 0 and p_refund_method <> 'troca' then
    insert into public.financial_entries (tenant_id, type, description, amount, due_date, paid_at, client_id, category, sale_id)
    values (v.tenant_id, 'payable', format('Devolução da venda nº %s (%s)', v.number, p_refund_method), v_amt, current_date, now(), v.client_id, 'Devoluções PDV', v.id);
  end if;
  return json_build_object('refunded', v_amt);
end $$
language plpgsql security definer set search_path = '';

-- =====================================================================
-- 2) WhatsApp (Cloud API da Meta, com a conta de cada empresa)
-- =====================================================================
alter table public.tenant_integrations drop constraint if exists tenant_integrations_provider_check;
alter table public.tenant_integrations add constraint tenant_integrations_provider_check
  check (provider in ('notaas', 'mercadopago', 'infinitepay', 'asaas', 'pix', 'whatsapp'));
alter table public.tenant_integrations add column if not exists app_secret text;

create or replace function public.get_integration(p_tenant uuid, p_provider text default 'notaas')
returns json
as $$
declare
  v_admin boolean := public.has_role(p_tenant, array['owner','admin']::public.member_role[]);
begin
  if not v_admin and not public.is_member(p_tenant) then
    raise exception 'Sem acesso' using errcode = '42501';
  end if;
  return (
    select json_build_object(
      'provider', i.provider, 'environment', i.environment, 'enabled', i.enabled,
      'has_key', i.api_key is not null,
      'key_hint', case when i.api_key is null then null else '••••' || right(i.api_key, 4) end,
      'has_webhook_secret', i.webhook_secret is not null,
      'webhook_secret', case when v_admin then i.webhook_secret end,
      'has_app_secret', i.app_secret is not null,
      'settings', i.settings, 'updated_at', i.updated_at)
    from public.tenant_integrations i where i.tenant_id = p_tenant and i.provider = p_provider);
end $$
language plpgsql stable security definer set search_path = '';

create or replace function public.list_payment_providers(p_tenant uuid)
returns json
as $$
begin
  if not public.is_member(p_tenant) and not public.is_platform_admin() then
    raise exception 'Sem acesso' using errcode = '42501';
  end if;
  return coalesce((
    select json_agg(json_build_object('provider', i.provider, 'environment', i.environment) order by i.provider)
      from public.tenant_integrations i
     where i.tenant_id = p_tenant and i.enabled and i.provider not in ('notaas', 'whatsapp')
       and (i.provider in ('pix', 'infinitepay') or i.api_key is not null)), '[]'::json);
end $$
language plpgsql stable security definer set search_path = '';

create or replace function public.save_integration(
  p_tenant uuid, p_provider text, p_api_key text, p_environment text, p_enabled boolean, p_settings jsonb)
returns json
as $$
declare
  v_settings jsonb := coalesce(p_settings, '{}'::jsonb);
  v_secret   text  := nullif(trim(v_settings->>'webhook_secret'), '');
  v_app      text  := nullif(trim(v_settings->>'app_secret'), '');
  v_key      text  := nullif(trim(coalesce(p_api_key, '')), '');
  v_existing public.tenant_integrations;
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then
    raise exception 'Apenas o dono ou administradores da empresa' using errcode = '42501';
  end if;
  if p_provider not in ('notaas', 'mercadopago', 'infinitepay', 'asaas', 'pix', 'whatsapp') then
    raise exception 'Integração desconhecida' using errcode = '22023';
  end if;
  select * into v_existing from public.tenant_integrations where tenant_id = p_tenant and provider = p_provider;
  v_settings := v_settings - 'webhook_secret' - 'app_secret';

  if p_provider in ('notaas', 'mercadopago', 'asaas', 'whatsapp') then
    if v_key is not null and (length(v_key) < 12 or length(v_key) > 600 or v_key ~ '\s') then
      raise exception 'Chave de acesso inválida' using errcode = '22023';
    end if;
    if v_key is null and v_existing.api_key is null then
      raise exception 'Informe a chave de acesso da sua conta' using errcode = '22023';
    end if;
  else
    v_key := null;
  end if;

  if p_provider = 'mercadopago' and v_key is not null and v_key !~ '^(APP_USR|TEST)-' then
    raise exception 'Use o Access Token do Mercado Pago (começa com APP_USR- ou TEST-)' using errcode = '22023';
  end if;

  if p_provider = 'pix' then
    v_settings := jsonb_build_object(
      'pix_key_type', v_settings->>'pix_key_type',
      'pix_key', public.pix_normalize_key(v_settings->>'pix_key_type', v_settings->>'pix_key'),
      'merchant_name', coalesce(nullif(public.pix_ascii(v_settings->>'merchant_name', 25), ''), 'RECEBEDOR'),
      'merchant_city', coalesce(nullif(public.pix_ascii(v_settings->>'merchant_city', 15), ''), 'BRASIL'),
      'instructions', left(coalesce(v_settings->>'instructions', ''), 300));
  elsif p_provider = 'infinitepay' then
    v_settings := jsonb_set(v_settings, '{handle}', to_jsonb(lower(regexp_replace(trim(coalesce(v_settings->>'handle', '')), '^\$', ''))));
    if (v_settings->>'handle') !~ '^[a-z0-9_.-]{2,60}$' then
      raise exception 'Informe sua InfiniteTag (sem o $)' using errcode = '22023';
    end if;
  elsif p_provider = 'asaas' then
    v_secret := coalesce(v_existing.webhook_secret, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));
  elsif p_provider = 'whatsapp' then
    if coalesce(v_settings->>'phone_number_id', '') !~ '^[0-9]{6,30}$' then
      raise exception 'Informe o ID do número de telefone (Phone number ID) da Meta' using errcode = '22023';
    end if;
    v_settings := jsonb_build_object(
      'phone_number_id', v_settings->>'phone_number_id',
      'waba_id', nullif(regexp_replace(coalesce(v_settings->>'waba_id', ''), '\D', '', 'g'), ''),
      'display_phone', left(coalesce(v_settings->>'display_phone', ''), 30),
      'language', coalesce(nullif(v_settings->>'language', ''), 'pt_BR'),
      'templates', coalesce(v_settings->'templates', '{}'::jsonb),
      'automations', coalesce(v_settings->'automations', '{}'::jsonb));
    -- token de verificação do webhook (gerado aqui) para colar no painel da Meta
    v_secret := coalesce(v_existing.webhook_secret, replace(gen_random_uuid()::text, '-', ''));
  end if;

  insert into public.tenant_integrations (tenant_id, provider, api_key, environment, enabled, settings, webhook_secret, app_secret, updated_at, updated_by)
  values (p_tenant, p_provider, v_key, coalesce(p_environment, 'sandbox'), coalesce(p_enabled, false), v_settings, v_secret, v_app, now(), auth.uid())
  on conflict (tenant_id, provider) do update
     set api_key = coalesce(excluded.api_key, case when p_provider in ('pix', 'infinitepay') then null else public.tenant_integrations.api_key end),
         environment = excluded.environment,
         enabled = excluded.enabled,
         settings = excluded.settings,
         webhook_secret = coalesce(excluded.webhook_secret, public.tenant_integrations.webhook_secret),
         app_secret = coalesce(excluded.app_secret, public.tenant_integrations.app_secret),
         updated_at = now(),
         updated_by = auth.uid();
  return public.get_integration(p_tenant, p_provider);
end $$
language plpgsql security definer set search_path = '';

create table if not exists public.whatsapp_outbox (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  kind         text not null check (kind in ('order_done', 'appointment_reminder', 'charge_created', 'sale_receipt', 'manual', 'test')),
  to_phone     text not null check (to_phone ~ '^[0-9]{10,15}$'),
  template     text,
  params       jsonb not null default '[]'::jsonb,
  text_body    text check (text_body is null or length(text_body) <= 4096),
  status       text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'skipped')),
  attempts     integer not null default 0,
  provider_id  text,
  error        text,
  ref_table    text,
  ref_id       uuid,
  created_by   uuid default auth.uid() references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  sent_at      timestamptz
);
create index if not exists whatsapp_outbox_queue_idx on public.whatsapp_outbox (status, created_at) where status = 'queued';
create index if not exists whatsapp_outbox_tenant_idx on public.whatsapp_outbox (tenant_id, created_at desc);
create index if not exists whatsapp_outbox_provider_idx on public.whatsapp_outbox (provider_id);
create index if not exists whatsapp_outbox_created_by_idx on public.whatsapp_outbox (created_by);
create unique index if not exists whatsapp_outbox_once on public.whatsapp_outbox (tenant_id, kind, ref_id) where ref_id is not null and kind <> 'manual';
alter table public.whatsapp_outbox enable row level security;
revoke all on public.whatsapp_outbox from anon;
revoke insert, update, delete on public.whatsapp_outbox from authenticated;
drop policy if exists whatsapp_outbox_select on public.whatsapp_outbox;
create policy whatsapp_outbox_select on public.whatsapp_outbox for select to authenticated using (public.can_view(tenant_id, 'clients'));

create or replace function public.wa_phone(p text)
returns text
as $$
  select case
    when d is null then null
    when length(d) in (10, 11) then '55' || d
    when length(d) in (12, 13) and d like '55%' then d
    when length(d) between 10 and 15 then d
    else null end
  from (select nullif(regexp_replace(coalesce(p, ''), '\D', '', 'g'), '') d) x
$$
language sql immutable set search_path = '';

-- Põe na fila se a empresa ligou essa automação e tem o modelo configurado
create or replace function public.wa_enqueue_auto(p_tenant uuid, p_kind text, p_phone text, p_params jsonb, p_ref_table text, p_ref_id uuid)
returns void
as $$
declare i public.tenant_integrations; v_to text := public.wa_phone(p_phone); v_tpl text;
begin
  if v_to is null then return; end if;
  select * into i from public.tenant_integrations where tenant_id = p_tenant and provider = 'whatsapp' and enabled and api_key is not null;
  if i.tenant_id is null or coalesce((i.settings->'automations'->>p_kind)::boolean, false) is not true then return; end if;
  v_tpl := nullif(i.settings->'templates'->>p_kind, '');
  if v_tpl is null then return; end if;
  insert into public.whatsapp_outbox (tenant_id, kind, to_phone, template, params, ref_table, ref_id, created_by)
  values (p_tenant, p_kind, v_to, v_tpl, p_params, p_ref_table, p_ref_id, null)
  on conflict do nothing;
end $$
language plpgsql security definer set search_path = '';

create or replace function public.wa_on_order_done()
returns trigger
as $$
declare c public.clients; t public.tenants;
begin
  if new.status = 'done' and old.status is distinct from 'done' then
    select * into c from public.clients where tenant_id = new.tenant_id and id = new.client_id;
    select * into t from public.tenants where id = new.tenant_id;
    perform public.wa_enqueue_auto(new.tenant_id, 'order_done', coalesce(c.phone, c.phone2),
      jsonb_build_array(split_part(c.name, ' ', 1), new.number::text, new.title, t.name), 'service_orders', new.id);
  end if;
  return null;
end $$
language plpgsql security definer set search_path = '';
drop trigger if exists service_orders_wa_done on public.service_orders;
create trigger service_orders_wa_done after update of status on public.service_orders for each row execute function public.wa_on_order_done();

create or replace function public.wa_on_charge()
returns trigger
as $$
declare c public.clients; t public.tenants;
begin
  if new.client_id is null or new.plan_request_id is not null then return null; end if;
  if (tg_op = 'INSERT' and new.status = 'pending' and new.provider = 'pix')
     or (tg_op = 'UPDATE' and new.status = 'pending' and old.payment_url is null and new.payment_url is not null) then
    select * into c from public.clients where tenant_id = new.tenant_id and id = new.client_id;
    select * into t from public.tenants where id = new.tenant_id;
    perform public.wa_enqueue_auto(new.tenant_id, 'charge_created', coalesce(c.phone, c.phone2),
      jsonb_build_array(split_part(c.name, ' ', 1), to_char(new.amount, 'FM999G999G990D00'), new.description, new.public_token::text, t.name), 'payment_charges', new.id);
  end if;
  return null;
end $$
language plpgsql security definer set search_path = '';
drop trigger if exists payment_charges_wa on public.payment_charges;
create trigger payment_charges_wa after insert or update of payment_url on public.payment_charges for each row execute function public.wa_on_charge();

create or replace function public.wa_on_sale()
returns trigger
as $$
declare c public.clients; t public.tenants;
begin
  if new.client_id is null then return null; end if;
  select * into c from public.clients where tenant_id = new.tenant_id and id = new.client_id;
  select * into t from public.tenants where id = new.tenant_id;
  perform public.wa_enqueue_auto(new.tenant_id, 'sale_receipt', coalesce(c.phone, c.phone2),
    jsonb_build_array(split_part(c.name, ' ', 1), new.number::text, to_char(new.total, 'FM999G999G990D00'), t.name), 'sales', new.id);
  return null;
end $$
language plpgsql security definer set search_path = '';
drop trigger if exists sales_wa on public.sales;
create trigger sales_wa after insert on public.sales for each row execute function public.wa_on_sale();

-- Lembrete de agendamento de amanhã (pg_cron diário)
create or replace function public.wa_enqueue_reminders()
returns integer
as $$
declare r record; n int := 0;
begin
  for r in
    select a.tenant_id, a.id, a.starts_at, a.title, c.name, coalesce(c.phone, c.phone2) phone, t.name company
      from public.appointments a
      join public.clients c on c.tenant_id = a.tenant_id and c.id = a.client_id
      join public.tenants t on t.id = a.tenant_id
     where a.starts_at >= date_trunc('day', now() at time zone 'America/Sao_Paulo') + interval '1 day'
       and a.starts_at <  date_trunc('day', now() at time zone 'America/Sao_Paulo') + interval '2 day'
    union all
    select o.tenant_id, o.id, o.scheduled_at, o.title, c.name, coalesce(c.phone, c.phone2), t.name
      from public.service_orders o
      join public.clients c on c.tenant_id = o.tenant_id and c.id = o.client_id
      join public.tenants t on t.id = o.tenant_id
     where o.status in ('open', 'scheduled') and o.scheduled_at is not null
       and o.scheduled_at >= date_trunc('day', now() at time zone 'America/Sao_Paulo') + interval '1 day'
       and o.scheduled_at <  date_trunc('day', now() at time zone 'America/Sao_Paulo') + interval '2 day'
  loop
    perform public.wa_enqueue_auto(r.tenant_id, 'appointment_reminder', r.phone,
      jsonb_build_array(split_part(r.name, ' ', 1), to_char(r.starts_at at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI'), r.title, r.company), 'agenda', r.id);
    n := n + 1;
  end loop;
  return n;
end $$
language plpgsql security definer set search_path = '';

-- Envio manual (texto livre — a Meta só entrega se o cliente falou com a empresa nas últimas 24h; fora disso use modelo)
create or replace function public.wa_send(p_tenant uuid, p_phone text, p_text text, p_template text default null, p_params jsonb default '[]'::jsonb)
returns json
as $$
declare v_to text := public.wa_phone(p_phone); o public.whatsapp_outbox;
begin
  if not public.can_edit(p_tenant, 'clients') and not public.can_edit(p_tenant, 'orders') then raise exception 'Sem permissão' using errcode = '42501'; end if;
  if v_to is null then raise exception 'Telefone inválido' using errcode = '22023'; end if;
  if not exists (select 1 from public.tenant_integrations where tenant_id = p_tenant and provider = 'whatsapp' and enabled and api_key is not null) then
    raise exception 'Conecte o WhatsApp em Empresa → Integrações' using errcode = 'P0001';
  end if;
  if coalesce(trim(p_template), '') = '' and coalesce(trim(p_text), '') = '' then raise exception 'Mensagem vazia' using errcode = '22023'; end if;
  insert into public.whatsapp_outbox (tenant_id, kind, to_phone, template, params, text_body)
  values (p_tenant, case when p_template = 'hello_world' then 'test' else 'manual' end, v_to, nullif(trim(p_template), ''), coalesce(p_params, '[]'::jsonb), nullif(trim(p_text), ''))
  returning * into o;
  return row_to_json(o);
end $$
language plpgsql security definer set search_path = '';

-- =====================================================================
-- 3) App do técnico: check-in/out com GPS, checklist e fotos
-- =====================================================================
alter table public.service_orders add column if not exists checkin_at timestamptz;
alter table public.service_orders add column if not exists checkin_lat numeric(9,6);
alter table public.service_orders add column if not exists checkin_lng numeric(9,6);
alter table public.service_orders add column if not exists checkout_at timestamptz;
alter table public.service_orders add column if not exists checkout_lat numeric(9,6);
alter table public.service_orders add column if not exists checkout_lng numeric(9,6);
alter table public.service_orders add column if not exists checklist jsonb not null default '[]'::jsonb;
alter table public.service_orders add column if not exists photos jsonb not null default '[]'::jsonb;
alter table public.service_orders drop constraint if exists service_orders_checklist_check;
alter table public.service_orders add constraint service_orders_checklist_check check (jsonb_typeof(checklist) = 'array' and jsonb_array_length(checklist) <= 60);
alter table public.service_orders drop constraint if exists service_orders_photos_check;
alter table public.service_orders add constraint service_orders_photos_check check (jsonb_typeof(photos) = 'array' and jsonb_array_length(photos) <= 12 and octet_length(photos::text) <= 4500000);

-- =====================================================================
-- 4) Portal do cliente e chamados
-- =====================================================================
alter table public.clients add column if not exists portal_token uuid not null default gen_random_uuid();
create unique index if not exists clients_portal_token_uq on public.clients (portal_token);

create table if not exists public.tickets (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  number      integer,
  client_id   uuid not null,
  subject     text not null check (length(trim(subject)) between 3 and 140),
  description text check (description is null or length(description) <= 3000),
  status      text not null default 'open' check (status in ('open', 'in_progress', 'closed')),
  source      text not null default 'portal' check (source in ('portal', 'internal')),
  order_id    uuid,
  created_at  timestamptz not null default now(),
  closed_at   timestamptz,
  unique (tenant_id, id),
  unique (tenant_id, number),
  foreign key (tenant_id, client_id) references public.clients(tenant_id, id) on delete cascade,
  foreign key (tenant_id, order_id) references public.service_orders(tenant_id, id) on delete set null (order_id)
);
create index if not exists tickets_tenant_status_idx on public.tickets (tenant_id, status, created_at desc);
create index if not exists tickets_client_idx on public.tickets (tenant_id, client_id);
create index if not exists tickets_order_idx on public.tickets (tenant_id, order_id);
drop trigger if exists tickets_number on public.tickets;
create trigger tickets_number before insert on public.tickets for each row execute function public.set_tenant_number();
alter table public.tickets enable row level security;
revoke all on public.tickets from anon;
drop policy if exists tickets_select on public.tickets;
drop policy if exists tickets_write on public.tickets;
create policy tickets_select on public.tickets for select to authenticated using (public.can_view(tenant_id, 'orders'));
create policy tickets_write on public.tickets for all to authenticated using (public.can_edit(tenant_id, 'orders')) with check (public.can_edit(tenant_id, 'orders'));

create or replace function public.order_total(o public.service_orders)
returns numeric
as $$
  select coalesce(o.amount, 0) + coalesce((select sum(coalesce((l->>'qty')::numeric, 0) * coalesce((l->>'price')::numeric, 0)) from jsonb_array_elements(o.costs) l), 0)
$$
language sql immutable set search_path = '';

create or replace function public.get_client_portal(p_token uuid)
returns json
as $$
declare c public.clients; t public.tenants;
begin
  select * into c from public.clients where portal_token = p_token;
  if c.id is null then return null; end if;
  select * into t from public.tenants where id = c.tenant_id;
  if t.status in ('suspended', 'cancelled') then return null; end if;
  return json_build_object(
    'company', json_build_object('name', t.name, 'phone', t.phone, 'email', t.email, 'logo', t.logo, 'segment', t.segment),
    'client', json_build_object('name', c.name, 'code', '#' || lpad(c.number::text, 6, '0')),
    'orders', coalesce((select json_agg(json_build_object('number', o.number, 'title', o.title, 'status', o.status, 'scheduled_at', o.scheduled_at,
                         'finished_at', o.finished_at, 'total', public.order_total(o), 'created_at', o.created_at) order by o.created_at desc)
                        from (select * from public.service_orders where tenant_id = c.tenant_id and client_id = c.id order by created_at desc limit 50) o), '[]'::json),
    'quotes', coalesce((select json_agg(json_build_object('number', q.number, 'title', q.title, 'status', q.status, 'total', q.total, 'token', q.public_token) order by q.created_at desc)
                        from (select * from public.quotes where tenant_id = c.tenant_id and client_id = c.id and status <> 'draft' order by created_at desc limit 30) q), '[]'::json),
    'contracts', coalesce((select json_agg(json_build_object('number', k.number, 'title', k.title, 'status', k.status, 'value', k.value, 'billing_cycle', k.billing_cycle,
                         'start_date', k.start_date, 'end_date', k.end_date, 'terms', k.terms, 'signed_at', k.signed_at) order by k.created_at desc)
                        from public.contracts k where k.tenant_id = c.tenant_id and k.client_id = c.id and k.status <> 'draft'), '[]'::json),
    'charges', coalesce((select json_agg(json_build_object('number', p.number, 'description', p.description, 'amount', p.amount, 'status', p.status,
                         'token', p.public_token, 'due_date', p.due_date, 'paid_at', p.paid_at) order by p.created_at desc)
                        from (select * from public.payment_charges where tenant_id = c.tenant_id and client_id = c.id and status in ('pending', 'paid') order by created_at desc limit 30) p), '[]'::json),
    'tickets', coalesce((select json_agg(json_build_object('number', k.number, 'subject', k.subject, 'status', k.status, 'created_at', k.created_at) order by k.created_at desc)
                        from (select * from public.tickets where tenant_id = c.tenant_id and client_id = c.id order by created_at desc limit 30) k), '[]'::json));
end $$
language plpgsql stable security definer set search_path = '';

create or replace function public.portal_open_ticket(p_token uuid, p_subject text, p_description text)
returns json
as $$
declare c public.clients; k public.tickets;
begin
  select * into c from public.clients where portal_token = p_token;
  if c.id is null then raise exception 'Link inválido' using errcode = 'P0002'; end if;
  if (select count(*) from public.tickets where tenant_id = c.tenant_id and client_id = c.id and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Limite de chamados por dia atingido. Fale com a empresa.' using errcode = '22023';
  end if;
  insert into public.tickets (tenant_id, client_id, subject, description) values (c.tenant_id, c.id, left(trim(p_subject), 140), left(nullif(trim(p_description), ''), 3000))
  returning * into k;
  return json_build_object('number', k.number);
end $$
language plpgsql security definer set search_path = '';

create or replace function public.regenerate_portal_token(p_client uuid)
returns uuid
as $$
declare v uuid;
begin
  update public.clients set portal_token = gen_random_uuid()
   where id = p_client and public.can_edit(tenant_id, 'clients') returning portal_token into v;
  if v is null then raise exception 'Sem permissão' using errcode = '42501'; end if;
  return v;
end $$
language plpgsql security definer set search_path = '';

-- =====================================================================
-- 5) Metas e comissões
-- =====================================================================
alter table public.memberships add column if not exists commission_rate numeric(5,2) not null default 0 check (commission_rate between 0 and 100);

create table if not exists public.goals (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  period     text not null check (period ~ '^\d{4}-\d{2}$'),
  metric     text not null check (metric in ('revenue', 'orders', 'sales')),
  target     numeric(14,2) not null check (target > 0),
  user_id    uuid references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create unique index if not exists goals_unique on public.goals (tenant_id, period, metric, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists goals_user_idx on public.goals (user_id);
alter table public.goals enable row level security;
revoke all on public.goals from anon;
drop policy if exists goals_select on public.goals;
drop policy if exists goals_write on public.goals;
create policy goals_select on public.goals for select to authenticated using (public.is_member(tenant_id));
create policy goals_write on public.goals for all to authenticated
  using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]))
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));

create or replace function public.set_member_commission(p_tenant uuid, p_user uuid, p_rate numeric)
returns void
as $$
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then raise exception 'Apenas o dono ou administradores' using errcode = '42501'; end if;
  update public.memberships set commission_rate = greatest(0, least(100, round(coalesce(p_rate, 0), 2))) where tenant_id = p_tenant and user_id = p_user;
end $$
language plpgsql security definer set search_path = '';

-- Progresso das metas e comissões do mês (dono/admin ou quem vê relatórios; cada um vê a própria linha)
create or replace function public.goal_progress(p_tenant uuid, p_period text)
returns json
as $$
declare
  v_start date := to_date(p_period || '-01', 'YYYY-MM-DD');
  v_end date := (to_date(p_period || '-01', 'YYYY-MM-DD') + interval '1 month')::date;
  v_all boolean := public.member_perm(p_tenant, 'reports') <> 'none' or public.member_perm(p_tenant, 'kpis') <> 'none';
begin
  if not public.is_member(p_tenant) and not public.is_platform_admin() then raise exception 'Sem acesso' using errcode = '42501'; end if;
  return json_build_object(
    'company', case when v_all then json_build_object(
      'revenue', (select coalesce(sum(amount), 0) from public.financial_entries where tenant_id = p_tenant and type = 'receivable' and paid_at >= v_start and paid_at < v_end),
      'orders', (select count(*) from public.service_orders where tenant_id = p_tenant and status = 'done' and finished_at >= v_start and finished_at < v_end),
      'sales', (select coalesce(sum(total), 0) from public.sales where tenant_id = p_tenant and status = 'completed' and created_at >= v_start and created_at < v_end)) end,
    'people', coalesce((select json_agg(x) from (
      select m.user_id, coalesce(p.full_name, p.email) as name, m.commission_rate,
             (select count(*) from public.service_orders o where o.tenant_id = p_tenant and o.assigned_to = m.user_id and o.status = 'done' and o.finished_at >= v_start and o.finished_at < v_end) as orders,
             (select coalesce(sum(public.order_total(o)), 0) from public.service_orders o where o.tenant_id = p_tenant and o.assigned_to = m.user_id and o.status = 'done' and o.finished_at >= v_start and o.finished_at < v_end) as orders_total,
             (select coalesce(sum(s.total), 0) from public.sales s where s.tenant_id = p_tenant and s.seller_id = m.user_id and s.status = 'completed' and s.created_at >= v_start and s.created_at < v_end) as sales_total
        from public.memberships m join public.profiles p on p.id = m.user_id
       where m.tenant_id = p_tenant and (v_all or m.user_id = auth.uid())) x), '[]'::json),
    'goals', coalesce((select json_agg(json_build_object('id', g.id, 'metric', g.metric, 'target', g.target, 'user_id', g.user_id))
                        from public.goals g where g.tenant_id = p_tenant and g.period = p_period and (v_all or g.user_id = auth.uid() or g.user_id is null)), '[]'::json));
end $$
language plpgsql stable security definer set search_path = '';

-- =====================================================================
-- 6) Compras e fornecedores
-- =====================================================================
create table if not exists public.suppliers (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  name         text not null check (length(trim(name)) between 1 and 160),
  document     text,
  phone        text,
  email        text,
  contact_name text,
  notes        text,
  created_at   timestamptz not null default now(),
  unique (tenant_id, id)
);
create index if not exists suppliers_tenant_name_idx on public.suppliers (tenant_id, lower(name));

create table if not exists public.purchase_orders (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  number        integer,
  supplier_id   uuid,
  status        text not null default 'draft' check (status in ('draft', 'ordered', 'received', 'cancelled')),
  expected_date date,
  total         numeric(12,2) not null default 0,
  notes         text,
  received_at   timestamptz,
  created_by    uuid default auth.uid() references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, number),
  foreign key (tenant_id, supplier_id) references public.suppliers(tenant_id, id) on delete set null (supplier_id)
);
create index if not exists purchase_orders_tenant_idx on public.purchase_orders (tenant_id, created_at desc);
create index if not exists purchase_orders_supplier_idx on public.purchase_orders (tenant_id, supplier_id);
create index if not exists purchase_orders_created_by_idx on public.purchase_orders (created_by);
drop trigger if exists purchase_orders_number on public.purchase_orders;
create trigger purchase_orders_number before insert on public.purchase_orders for each row execute function public.set_tenant_number();

create table if not exists public.purchase_items (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  purchase_id uuid not null,
  product_id  uuid,
  description text not null,
  qty         numeric(12,3) not null check (qty > 0),
  unit_cost   numeric(12,2) not null default 0 check (unit_cost >= 0),
  foreign key (tenant_id, purchase_id) references public.purchase_orders(tenant_id, id) on delete cascade,
  foreign key (tenant_id, product_id) references public.products(tenant_id, id) on delete set null (product_id)
);
create index if not exists purchase_items_purchase_idx on public.purchase_items (tenant_id, purchase_id);
create index if not exists purchase_items_product_idx on public.purchase_items (tenant_id, product_id);
do $$ begin
  alter table public.financial_entries add constraint financial_entries_purchase_fkey foreign key (tenant_id, purchase_id) references public.purchase_orders(tenant_id, id) on delete set null (purchase_id);
exception when duplicate_object then null; end $$;
create index if not exists financial_entries_purchase_idx on public.financial_entries (tenant_id, purchase_id);

do $$
declare t text;
begin
  foreach t in array array['suppliers', 'purchase_orders', 'purchase_items'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_write', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.can_view(tenant_id, ''stock''))', t || '_select', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.can_edit(tenant_id, ''stock'')) with check (public.can_edit(tenant_id, ''stock''))', t || '_write', t);
  end loop;
end $$;

create or replace function public.save_purchase(p_tenant uuid, p_po jsonb, p_items jsonb)
returns json
as $$
declare po public.purchase_orders; it jsonb; v_id uuid := nullif(p_po->>'id', '')::uuid; v_total numeric := 0;
begin
  if not public.can_edit(p_tenant, 'stock') then raise exception 'Sem permissão no estoque' using errcode = '42501'; end if;
  if v_id is not null then
    select * into po from public.purchase_orders where tenant_id = p_tenant and id = v_id;
    if po.id is null then raise exception 'Pedido não encontrado' using errcode = 'P0002'; end if;
    if po.status in ('received', 'cancelled') then raise exception 'Pedido já recebido ou cancelado' using errcode = '22023'; end if;
  end if;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_total := v_total + round(coalesce((it->>'qty')::numeric, 0) * coalesce((it->>'unit_cost')::numeric, 0), 2);
  end loop;
  if v_id is null then
    insert into public.purchase_orders (tenant_id, supplier_id, status, expected_date, notes, total)
    values (p_tenant, nullif(p_po->>'supplier_id', '')::uuid, coalesce(nullif(p_po->>'status', ''), 'draft'), nullif(p_po->>'expected_date', '')::date, nullif(trim(p_po->>'notes'), ''), v_total)
    returning * into po;
  else
    update public.purchase_orders set supplier_id = nullif(p_po->>'supplier_id', '')::uuid, status = coalesce(nullif(p_po->>'status', ''), status),
           expected_date = nullif(p_po->>'expected_date', '')::date, notes = nullif(trim(p_po->>'notes'), ''), total = v_total
     where id = v_id returning * into po;
    delete from public.purchase_items where tenant_id = p_tenant and purchase_id = po.id;
  end if;
  insert into public.purchase_items (tenant_id, purchase_id, product_id, description, qty, unit_cost)
  select p_tenant, po.id, nullif(x->>'product_id', '')::uuid, coalesce(nullif(trim(x->>'description'), ''), 'Item'), (x->>'qty')::numeric, coalesce((x->>'unit_cost')::numeric, 0)
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x where coalesce((x->>'qty')::numeric, 0) > 0;
  return row_to_json(po);
end $$
language plpgsql security definer set search_path = '';

create or replace function public.receive_purchase(p_purchase uuid, p_due date default null, p_paid boolean default false)
returns json
as $$
declare po public.purchase_orders; it record; s public.suppliers;
begin
  select * into po from public.purchase_orders where id = p_purchase;
  if po.id is null then raise exception 'Pedido não encontrado' using errcode = 'P0002'; end if;
  if not public.can_edit(po.tenant_id, 'stock') then raise exception 'Sem permissão' using errcode = '42501'; end if;
  if po.status in ('received', 'cancelled') then raise exception 'Pedido já recebido ou cancelado' using errcode = '22023'; end if;
  for it in select * from public.purchase_items where tenant_id = po.tenant_id and purchase_id = po.id and product_id is not null loop
    perform public.apply_stock_move(po.tenant_id, it.product_id, 'purchase', it.qty, it.unit_cost, format('Compra nº %s', po.number), null, null);
  end loop;
  select * into s from public.suppliers where tenant_id = po.tenant_id and id = po.supplier_id;
  if po.total > 0 then
    insert into public.financial_entries (tenant_id, type, description, amount, due_date, paid_at, category, purchase_id)
    values (po.tenant_id, 'payable', format('Compra nº %s%s', po.number, coalesce(' — ' || s.name, '')), po.total, coalesce(p_due, current_date), case when p_paid then now() end, 'Compras', po.id);
  end if;
  update public.purchase_orders set status = 'received', received_at = now() where id = po.id returning * into po;
  return row_to_json(po);
end $$
language plpgsql security definer set search_path = '';

-- =====================================================================
-- 8) Auditoria (quem alterou o quê)
-- =====================================================================
create table if not exists public.audit_log (
  id         bigint generated always as identity primary key,
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  table_name text not null,
  row_id     uuid,
  action     text not null check (action in ('insert', 'update', 'delete')),
  user_id    uuid,
  changed    text[] not null default '{}',
  summary    text,
  created_at timestamptz not null default now()
);
create index if not exists audit_log_tenant_idx on public.audit_log (tenant_id, created_at desc);
alter table public.audit_log enable row level security;
revoke all on public.audit_log from anon;
revoke insert, update, delete on public.audit_log from authenticated;
drop policy if exists audit_log_select on public.audit_log;
create policy audit_log_select on public.audit_log for select to authenticated using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));

create or replace function public.audit_row()
returns trigger
as $$
declare
  n jsonb := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
  o jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  r jsonb := coalesce(n, o);
  v_changed text[] := '{}';
begin
  if r ? 'tenant_id' is false or r->>'tenant_id' is null then return null; end if;
  if tg_op = 'UPDATE' then
    select coalesce(array_agg(k order by k), '{}') into v_changed
      from jsonb_object_keys(n) k
     where k not in ('updated_at', 'stock_posted', 'stock_qty') and (n->k) is distinct from (o->k);
    if array_length(v_changed, 1) is null then return null; end if;
  end if;
  insert into public.audit_log (tenant_id, table_name, row_id, action, user_id, changed, summary)
  values ((r->>'tenant_id')::uuid, tg_table_name, nullif(r->>'id', '')::uuid, lower(tg_op), auth.uid(), v_changed,
          left(coalesce(r->>'name', r->>'title', r->>'description', r->>'provider', r->>'user_id', ''), 140)
            || case when r ? 'number' and r->>'number' is not null then ' (nº ' || (r->>'number') || ')' else '' end);
  return null;
end $$
language plpgsql security definer set search_path = '';

do $$
declare t text;
begin
  foreach t in array array['clients', 'service_orders', 'financial_entries', 'products', 'contracts', 'quotes', 'sales',
                           'purchase_orders', 'memberships', 'tenant_integrations', 'payment_charges', 'client_subscriptions'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row()', t || '_audit', t);
  end loop;
end $$;

-- =====================================================================
-- 9) Suporte da plataforma (ajuda)
-- =====================================================================
alter table public.platform_settings add column if not exists support_whatsapp text;
alter table public.platform_settings add column if not exists support_email text;

create or replace function public.get_support_contact()
returns json
as $$
  select json_build_object('whatsapp', support_whatsapp, 'email', support_email) from public.platform_settings where id
$$
language sql stable security definer set search_path = '';

-- =====================================================================
-- Permissões das funções
-- =====================================================================
do $$
declare f text;
begin
  foreach f in array array[
    'open_cash(uuid, numeric)', 'cash_summary(uuid)', 'cash_move(uuid, text, numeric, text)', 'close_cash(uuid, numeric, text)',
    'create_sale(uuid, uuid, uuid, jsonb, jsonb, numeric, text, date)', 'cancel_sale(uuid, text)', 'return_sale_items(uuid, jsonb, text)',
    'wa_send(uuid, text, text, text, jsonb)', 'regenerate_portal_token(uuid)', 'set_member_commission(uuid, uuid, numeric)',
    'goal_progress(uuid, text)', 'save_purchase(uuid, jsonb, jsonb)', 'receive_purchase(uuid, date, boolean)', 'get_support_contact()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array[
    'apply_stock_move(uuid, uuid, text, numeric, numeric, text, uuid, uuid)',
    'wa_enqueue_auto(uuid, text, text, jsonb, text, uuid)', 'wa_on_order_done()', 'wa_on_charge()', 'wa_on_sale()', 'wa_enqueue_reminders()',
    'audit_row()', 'order_total(public.service_orders)', 'wa_phone(text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['get_client_portal(uuid)', 'portal_open_ticket(uuid, text, text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;

