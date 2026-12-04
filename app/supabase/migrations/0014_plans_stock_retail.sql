-- 0014_plans_stock_retail.sql
-- 1) Planos da plataforma editáveis pelo admin + compra com pagamento (cobrança na conta da plataforma)
-- 2) Planos que cada empresa cria para os próprios clientes (mensalidades)
-- 3) Ramos de comércio (roupas, brinquedos, utilidades, varejo) e módulo de Estoque
-- 4) Custos da OS lançados automaticamente no Financeiro (+ baixa de estoque das peças)
-- 5) Importação de clientes e produtos de planilha

-- =====================================================================
-- 1) Planos da plataforma
-- =====================================================================
create table if not exists public.platform_plans (
  plan          public.tenant_plan primary key check (plan <> 'gratis'),
  name          text not null check (length(trim(name)) between 1 and 60),
  who           text not null default '',
  price_monthly numeric(10,2) not null check (price_monthly >= 0),
  price_yearly  numeric(10,2) check (price_yearly is null or price_yearly >= 0),
  user_limit    integer not null default 1 check (user_limit between 1 and 1000),
  features      text[] not null default '{}',
  highlight     boolean not null default false,
  active        boolean not null default true,
  position      integer not null default 0,
  updated_at    timestamptz not null default now()
);
insert into public.platform_plans (plan, name, who, price_monthly, price_yearly, user_limit, features, highlight, position) values
  ('inicial', 'Inicial', 'Autônomo', 19.90, 199.00, 1, array['1 usuário','Enviar orçamentos por link e WhatsApp','Orçamento em PDF','Agenda','Financeiro'], false, 1),
  ('profissional', 'Profissional', 'Pequeno negócio', 39.90, 399.00, 3, array['Até 3 usuários','Tudo do Inicial','Permissões por setor','Estoque'], true, 2),
  ('negocios', 'Negócios', 'Empresas pequenas', 79.90, 799.00, 10, array['Até 10 usuários','Tudo do Profissional'], false, 3),
  ('empresarial', 'Empresarial', 'Empresas com equipes', 149.90, 1499.00, 30, array['Até 30 usuários','Tudo do Negócios','Atendimento prioritário'], false, 4)
on conflict (plan) do nothing;
alter table public.platform_plans enable row level security;
revoke all on public.platform_plans from anon;
revoke insert, update, delete on public.platform_plans from authenticated;
drop policy if exists platform_plans_select on public.platform_plans;
drop policy if exists platform_plans_admin on public.platform_plans;
create policy platform_plans_select on public.platform_plans for select to authenticated using (true);
create policy platform_plans_admin on public.platform_plans for all to authenticated
  using ((select public.is_platform_admin())) with check ((select public.is_platform_admin()));
grant insert, update, delete on public.platform_plans to authenticated;

-- Onde a plataforma recebe: as formas de recebimento de uma empresa sua (a do admin)
create table if not exists public.platform_settings (
  id                boolean primary key default true check (id),
  billing_tenant_id uuid references public.tenants(id) on delete set null,
  billing_provider  text not null default 'pix' check (billing_provider in ('pix', 'mercadopago', 'infinitepay', 'asaas')),
  grace_days        integer not null default 5 check (grace_days between 0 and 60),
  updated_at        timestamptz not null default now()
);
insert into public.platform_settings (id) values (true) on conflict do nothing;
alter table public.platform_settings enable row level security;
revoke all on public.platform_settings from anon, authenticated;
drop policy if exists platform_settings_admin on public.platform_settings;
create policy platform_settings_admin on public.platform_settings for all to authenticated
  using ((select public.is_platform_admin())) with check ((select public.is_platform_admin()));
grant select, update on public.platform_settings to authenticated;

alter table public.tenants add column if not exists plan_paid_until date;
alter table public.tenants add column if not exists billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly', 'yearly'));

alter table public.plan_requests add column if not exists cycle text not null default 'monthly' check (cycle in ('monthly', 'yearly'));
alter table public.plan_requests add column if not exists amount numeric(10,2);
alter table public.plan_requests add column if not exists charge_id uuid;

alter table public.payment_charges add column if not exists plan_request_id uuid references public.plan_requests(id) on delete set null;
alter table public.payment_charges add column if not exists buyer_tenant_id uuid references public.tenants(id) on delete set null;
create index if not exists payment_charges_plan_request_idx on public.payment_charges (plan_request_id);
create index if not exists payment_charges_buyer_idx on public.payment_charges (buyer_tenant_id);

-- Compra de plano: gera a cobrança na conta de recebimento da plataforma
create or replace function public.buy_plan(p_tenant uuid, p_plan public.tenant_plan, p_cycle text default 'monthly')
returns json
as $$
declare
  s       public.platform_settings;
  pp      public.platform_plans;
  integ   public.tenant_integrations;
  t       public.tenants;
  v_amount numeric;
  v_req   uuid;
  v_entry uuid;
  c       public.payment_charges;
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then
    raise exception 'Apenas o dono ou administradores da empresa' using errcode = '42501';
  end if;
  if p_cycle not in ('monthly', 'yearly') then raise exception 'Ciclo inválido' using errcode = '22023'; end if;
  select * into pp from public.platform_plans where plan = p_plan and active;
  if pp.plan is null then raise exception 'Plano indisponível' using errcode = 'P0002'; end if;
  v_amount := case when p_cycle = 'yearly' then pp.price_yearly else pp.price_monthly end;
  if v_amount is null or v_amount <= 0 then raise exception 'Este plano não tem preço para esse período' using errcode = '22023'; end if;
  select * into s from public.platform_settings where id;
  select * into t from public.tenants where id = p_tenant;
  if s.billing_tenant_id is null then
    -- sem pagamento configurado: vira pedido para o admin ativar à mão
    insert into public.plan_requests (tenant_id, plan, cycle, amount, requested_by) values (p_tenant, p_plan, p_cycle, v_amount, auth.uid()) returning id into v_req;
    return json_build_object('request_id', v_req, 'charge', null);
  end if;
  select * into integ from public.tenant_integrations where tenant_id = s.billing_tenant_id and provider = s.billing_provider and enabled;
  if integ.provider is null then
    insert into public.plan_requests (tenant_id, plan, cycle, amount, requested_by) values (p_tenant, p_plan, p_cycle, v_amount, auth.uid()) returning id into v_req;
    return json_build_object('request_id', v_req, 'charge', null);
  end if;

  -- cancela checkouts anteriores ainda em aberto desta empresa
  update public.payment_charges set status = 'cancelled', updated_at = now()
   where buyer_tenant_id = p_tenant and plan_request_id is not null and status = 'pending';
  update public.plan_requests set status = 'dismissed' where tenant_id = p_tenant and status = 'pending';

  insert into public.plan_requests (tenant_id, plan, cycle, amount, requested_by) values (p_tenant, p_plan, p_cycle, v_amount, auth.uid()) returning id into v_req;
  insert into public.financial_entries (tenant_id, type, description, amount, due_date, category)
  values (s.billing_tenant_id, 'receivable', format('Plano %s (%s) — %s', pp.name, case when p_cycle = 'yearly' then 'anual' else 'mensal' end, t.name), v_amount, current_date, 'Assinaturas')
  returning id into v_entry;
  insert into public.payment_charges (tenant_id, financial_entry_id, provider, method, amount, description, due_date, plan_request_id, buyer_tenant_id, created_by)
  values (s.billing_tenant_id, v_entry, s.billing_provider, case when s.billing_provider = 'pix' then 'pix' else 'link' end,
          v_amount, format('Plano %s %s — %s', pp.name, case when p_cycle = 'yearly' then 'anual' else 'mensal' end, t.name), current_date + 3, v_req, p_tenant, auth.uid())
  returning * into c;
  if s.billing_provider = 'pix' then
    update public.payment_charges
       set pix_code = public.pix_brcode(integ.settings->>'pix_key', integ.settings->>'merchant_name', integ.settings->>'merchant_city', c.amount,
                                        'PLANO' || lpad(c.number::text, 6, '0') || left(replace(c.id::text, '-', ''), 8))
     where id = c.id returning * into c;
  end if;
  update public.plan_requests set charge_id = c.id where id = v_req;
  return json_build_object('request_id', v_req, 'charge', json_build_object(
    'id', c.id, 'provider', c.provider, 'amount', c.amount, 'status', c.status, 'public_token', c.public_token,
    'pix_code', c.pix_code, 'payment_url', c.payment_url, 'needs_backend', c.provider <> 'pix'));
end $$
language plpgsql security definer set search_path = '';

-- Checkout de plano em aberto (para a empresa compradora acompanhar)
create or replace function public.my_plan_checkout(p_tenant uuid)
returns json
as $$
  select case when public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then (
    select json_build_object('request_id', r.id, 'plan', r.plan, 'cycle', r.cycle, 'amount', r.amount, 'created_at', r.created_at,
      'charge', case when c.id is null then null else json_build_object('id', c.id, 'provider', c.provider, 'status', c.status,
        'public_token', c.public_token, 'pix_code', c.pix_code, 'pix_qr_base64', c.pix_qr_base64, 'payment_url', c.payment_url, 'error', c.error) end)
      from public.plan_requests r left join public.payment_charges c on c.id = r.charge_id
     where r.tenant_id = p_tenant and r.status = 'pending'
     order by r.created_at desc limit 1) end
$$
language sql stable security definer set search_path = '';

-- Ativa o plano quando a cobrança é paga (estende settle_charge)
create or replace function public.activate_plan_from_request(p_request uuid)
returns void
as $$
declare r public.plan_requests; t public.tenants; v_base date;
begin
  select * into r from public.plan_requests where id = p_request;
  if r.id is null or r.status = 'done' then return; end if;
  select * into t from public.tenants where id = r.tenant_id;
  v_base := greatest(coalesce(t.plan_paid_until, current_date), current_date);
  update public.tenants
     set plan = r.plan, status = 'active', billing_cycle = r.cycle, trial_ends_at = null,
         plan_paid_until = v_base + case when r.cycle = 'yearly' then interval '1 year' else interval '1 month' end
   where id = r.tenant_id;
  update public.plan_requests set status = 'done' where id = r.id;
end $$
language plpgsql security definer set search_path = '';

create or replace function public.settle_charge(p_charge uuid, p_paid_amount numeric, p_via text)
returns json
as $$
declare v public.payment_charges;
begin
  update public.payment_charges
     set status = 'paid', paid_at = coalesce(paid_at, now()), paid_amount = coalesce(p_paid_amount, amount),
         paid_via = left(p_via, 40), error = null, updated_at = now()
   where id = p_charge and status <> 'paid'
   returning * into v;
  if v.id is null then
    select * into v from public.payment_charges where id = p_charge;
    return row_to_json(v);
  end if;
  if v.financial_entry_id is not null then
    update public.financial_entries set paid_at = coalesce(paid_at, v.paid_at)
     where tenant_id = v.tenant_id and id = v.financial_entry_id;
  end if;
  if v.plan_request_id is not null then
    perform public.activate_plan_from_request(v.plan_request_id);
  end if;
  return row_to_json(v);
end $$
language plpgsql security definer set search_path = '';

-- Admin ativa à mão um pedido (ex.: pagou por fora)
create or replace function public.admin_activate_plan_request(p_request uuid)
returns void
as $$
begin
  if not public.is_platform_admin() then raise exception 'Apenas o admin da plataforma' using errcode = '42501'; end if;
  perform public.activate_plan_from_request(p_request);
end $$
language plpgsql security definer set search_path = '';

-- Formas de recebimento disponíveis na empresa de cobrança (para o admin escolher)
create or replace function public.platform_billing_options()
returns json
as $$
declare s public.platform_settings;
begin
  if not public.is_platform_admin() then raise exception 'Apenas o admin da plataforma' using errcode = '42501'; end if;
  select * into s from public.platform_settings where id;
  return json_build_object(
    'billing_tenant_id', s.billing_tenant_id, 'billing_provider', s.billing_provider, 'grace_days', s.grace_days,
    'tenant_name', (select name from public.tenants where id = s.billing_tenant_id),
    'providers', coalesce((select json_agg(i.provider order by i.provider) from public.tenant_integrations i
                            where i.tenant_id = s.billing_tenant_id and i.enabled and i.provider <> 'notaas'
                              and (i.provider in ('pix','infinitepay') or i.api_key is not null)), '[]'::json),
    'my_tenants', coalesce((select json_agg(json_build_object('id', t.id, 'name', t.name) order by t.name)
                             from public.tenants t join public.memberships m on m.tenant_id = t.id
                            where m.user_id = auth.uid() and m.role in ('owner','admin')), '[]'::json));
end $$
language plpgsql stable security definer set search_path = '';

-- =====================================================================
-- 2) Planos para clientes (mensalidades)
-- =====================================================================
create table if not exists public.service_plans (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  name          text not null check (length(trim(name)) between 1 and 80),
  description   text check (description is null or length(description) <= 1000),
  price         numeric(12,2) not null check (price >= 0),
  billing_cycle public.billing_cycle not null default 'monthly' check (billing_cycle <> 'one_time'),
  features      text[] not null default '{}',
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, name)
);
alter table public.service_plans enable row level security;
revoke all on public.service_plans from anon;
drop policy if exists service_plans_select on public.service_plans;
drop policy if exists service_plans_write on public.service_plans;
create policy service_plans_select on public.service_plans for select to authenticated using (public.can_view(tenant_id, 'contracts'));
create policy service_plans_write on public.service_plans for all to authenticated
  using (public.can_edit(tenant_id, 'contracts')) with check (public.can_edit(tenant_id, 'contracts'));

create table if not exists public.client_subscriptions (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  client_id     uuid not null,
  plan_id       uuid not null,
  price         numeric(12,2) not null check (price >= 0),
  billing_cycle public.billing_cycle not null default 'monthly' check (billing_cycle <> 'one_time'),
  due_day       smallint not null default 10 check (due_day between 1 and 28),
  start_date    date not null default current_date,
  end_date      date,
  status        text not null default 'active' check (status in ('active', 'paused', 'cancelled')),
  notes         text,
  created_by    uuid default auth.uid() references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, client_id) references public.clients(tenant_id, id) on delete cascade,
  foreign key (tenant_id, plan_id) references public.service_plans(tenant_id, id)
);
create index if not exists client_subscriptions_client_idx on public.client_subscriptions (tenant_id, client_id);
create index if not exists client_subscriptions_plan_idx on public.client_subscriptions (tenant_id, plan_id);
create index if not exists client_subscriptions_created_by_idx on public.client_subscriptions (created_by);
alter table public.client_subscriptions enable row level security;
revoke all on public.client_subscriptions from anon;
drop policy if exists client_subscriptions_select on public.client_subscriptions;
drop policy if exists client_subscriptions_write on public.client_subscriptions;
create policy client_subscriptions_select on public.client_subscriptions for select to authenticated using (public.can_view(tenant_id, 'contracts'));
create policy client_subscriptions_write on public.client_subscriptions for all to authenticated
  using (public.can_edit(tenant_id, 'contracts')) with check (public.can_edit(tenant_id, 'contracts'));

alter table public.financial_entries add column if not exists subscription_id uuid;
alter table public.financial_entries add column if not exists period text check (period is null or period ~ '^\d{4}-\d{2}$');
alter table public.financial_entries add column if not exists auto_amount numeric(12,2);
do $$ begin
  alter table public.financial_entries add constraint financial_entries_subscription_fkey
    foreign key (tenant_id, subscription_id) references public.client_subscriptions(tenant_id, id) on delete set null (subscription_id);
exception when duplicate_object then null; end $$;
create unique index if not exists financial_entries_subscription_period on public.financial_entries (subscription_id, period) where subscription_id is not null;

-- Gera as mensalidades que vencem até p_days à frente (idempotente: uma por assinatura e período)
create or replace function public.generate_subscription_bills_internal(p_tenant uuid, p_days int default 7)
returns integer
as $$
declare
  sub record; v_due date; v_period text; n int := 0; v_step int; m int;
begin
  for sub in
    select s.*, p.name as plan_name, c.name as client_name
      from public.client_subscriptions s
      join public.service_plans p on p.tenant_id = s.tenant_id and p.id = s.plan_id
      join public.clients c on c.tenant_id = s.tenant_id and c.id = s.client_id
     where s.tenant_id = p_tenant and s.status = 'active' and s.start_date <= current_date + p_days
       and (s.end_date is null or s.end_date >= current_date)
  loop
    v_step := case sub.billing_cycle when 'quarterly' then 3 when 'yearly' then 12 else 1 end;
    -- períodos: do mês de início, de v_step em v_step meses, até o mês atual (+ próximo se dentro da janela)
    for m in 0 .. 36 by v_step loop
      v_due := (date_trunc('month', sub.start_date) + make_interval(months => m))::date + (sub.due_day - 1);
      exit when v_due > current_date + p_days;
      continue when v_due < date_trunc('month', current_date - interval '1 month')::date; -- não volta mais que um mês
      v_period := to_char(v_due, 'YYYY-MM');
      insert into public.financial_entries (tenant_id, type, description, amount, due_date, client_id, category, subscription_id, period)
      values (p_tenant, 'receivable', format('%s — %s (%s)', sub.plan_name, sub.client_name, to_char(v_due, 'MM/YYYY')), sub.price, v_due, sub.client_id, 'Mensalidades', sub.id, v_period)
      on conflict (subscription_id, period) where subscription_id is not null do nothing;
      if found then n := n + 1; end if;
    end loop;
  end loop;
  return n;
end $$
language plpgsql security definer set search_path = '';

create or replace function public.generate_subscription_bills(p_tenant uuid)
returns integer
as $$
begin
  if not public.can_edit(p_tenant, 'contracts') and not public.can_edit(p_tenant, 'finance') then
    raise exception 'Sem permissão' using errcode = '42501';
  end if;
  return public.generate_subscription_bills_internal(p_tenant, 7);
end $$
language plpgsql security definer set search_path = '';

create or replace function public.generate_all_subscription_bills()
returns integer
as $$
declare t uuid; n int := 0;
begin
  for t in select distinct s.tenant_id from public.client_subscriptions s join public.tenants x on x.id = s.tenant_id
            where s.status = 'active' and x.status = 'active' loop
    n := n + public.generate_subscription_bills_internal(t, 7);
  end loop;
  return n;
end $$
language plpgsql security definer set search_path = '';

-- =====================================================================
-- 3) Ramos de comércio e Estoque
-- =====================================================================
alter table public.tenants drop constraint if exists tenants_segment_check;
alter table public.tenants add constraint tenants_segment_check
  check (segment in ('geral','oficina','eletrica','hidraulica','refrigeracao','internet','assistencia','salao','construcao',
                     'loja_roupas','loja_brinquedos','loja_utilidades','varejo'));

create or replace function public.perm_default(p_key text)
returns text
as $$
  select case
    when p_key in ('clients', 'quotes', 'orders', 'contracts', 'agenda', 'stock') then 'edit'
    when p_key in ('finance', 'kpis', 'reports', 'company', 'order_types', 'contract_templates') then 'none'
    else null end
$$
language sql immutable set search_path = '';

create or replace function public.my_permissions(p_tenant uuid)
returns jsonb
as $$
  select jsonb_object_agg(k, case when k in ('clients','quotes','orders','contracts','agenda','finance','stock')
                                  then public.module_access(p_tenant, k) else public.member_perm(p_tenant, k) end)
    from unnest(array['clients','quotes','orders','contracts','agenda','finance','stock','kpis','reports','company','order_types','contract_templates']) as k
$$
language sql stable security definer set search_path = '';

create table if not exists public.products (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  number      integer,
  name        text not null check (length(trim(name)) between 1 and 200),
  sku         text check (sku is null or length(sku) <= 60),
  barcode     text check (barcode is null or barcode ~ '^[0-9A-Za-z.\-]{3,48}$'),
  category    text check (category is null or length(category) <= 80),
  brand       text check (brand is null or length(brand) <= 80),
  unit        text not null default 'un' check (length(unit) between 1 and 10),
  cost        numeric(12,2) not null default 0 check (cost >= 0),
  price       numeric(12,2) not null default 0 check (price >= 0),
  stock_qty   numeric(12,3) not null default 0,
  min_stock   numeric(12,3) not null default 0 check (min_stock >= 0),
  image       text check (image is null or ((image like 'data:image/%' and length(image) <= 400000) or (image ~ '^https://' and length(image) <= 1000))),
  attributes  jsonb not null default '{}'::jsonb check (jsonb_typeof(attributes) = 'object'),
  description text check (description is null or length(description) <= 2000),
  active      boolean not null default true,
  created_by  uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, number)
);
create unique index if not exists products_barcode_uq on public.products (tenant_id, barcode) where barcode is not null;
create unique index if not exists products_sku_uq on public.products (tenant_id, lower(sku)) where sku is not null;
create index if not exists products_name_idx on public.products (tenant_id, lower(name));
create index if not exists products_category_idx on public.products (tenant_id, category);
create index if not exists products_created_by_idx on public.products (created_by);
drop trigger if exists products_number on public.products;
create trigger products_number before insert on public.products for each row execute function public.set_tenant_number();
alter table public.products enable row level security;
revoke all on public.products from anon;
drop policy if exists products_select on public.products;
drop policy if exists products_write on public.products;
drop policy if exists products_insert on public.products;
drop policy if exists products_update on public.products;
drop policy if exists products_delete on public.products;
create policy products_select on public.products for select to authenticated using (public.can_view(tenant_id, 'stock'));
create policy products_insert on public.products for insert to authenticated with check (public.can_edit(tenant_id, 'stock'));
create policy products_update on public.products for update to authenticated using (public.can_edit(tenant_id, 'stock')) with check (public.can_edit(tenant_id, 'stock'));
create policy products_delete on public.products for delete to authenticated using (public.can_edit(tenant_id, 'stock'));
-- o saldo só muda por movimentação (entrada, saída, ajuste)
revoke update on public.products from authenticated;
grant update (name, sku, barcode, category, brand, unit, cost, price, min_stock, image, attributes, description, active, updated_at) on public.products to authenticated;

create table if not exists public.stock_movements (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  product_id  uuid not null,
  kind        text not null check (kind in ('in', 'out', 'adjust', 'order', 'order_return', 'import')),
  qty         numeric(12,3) not null check (qty <> 0),
  unit_cost   numeric(12,2),
  reason      text check (reason is null or length(reason) <= 300),
  order_id    uuid,
  balance     numeric(12,3),
  created_by  uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  foreign key (tenant_id, product_id) references public.products(tenant_id, id) on delete cascade,
  foreign key (tenant_id, order_id) references public.service_orders(tenant_id, id) on delete set null (order_id)
);
create index if not exists stock_movements_product_idx on public.stock_movements (tenant_id, product_id, created_at desc);
create index if not exists stock_movements_order_idx on public.stock_movements (tenant_id, order_id);
create index if not exists stock_movements_created_by_idx on public.stock_movements (created_by);
alter table public.stock_movements enable row level security;
revoke all on public.stock_movements from anon;
revoke insert, update, delete on public.stock_movements from authenticated;
drop policy if exists stock_movements_select on public.stock_movements;
create policy stock_movements_select on public.stock_movements for select to authenticated using (public.can_view(tenant_id, 'stock'));

create or replace function public.apply_stock_move(p_tenant uuid, p_product uuid, p_kind text, p_qty numeric, p_unit_cost numeric, p_reason text, p_order uuid)
returns numeric
as $$
declare v_bal numeric;
begin
  update public.products set stock_qty = stock_qty + p_qty,
         cost = case when p_kind in ('in', 'import') and coalesce(p_unit_cost, 0) > 0 then p_unit_cost else cost end,
         updated_at = now()
   where tenant_id = p_tenant and id = p_product returning stock_qty into v_bal;
  if v_bal is null then raise exception 'Produto não encontrado' using errcode = 'P0002'; end if;
  insert into public.stock_movements (tenant_id, product_id, kind, qty, unit_cost, reason, order_id, balance)
  values (p_tenant, p_product, p_kind, p_qty, p_unit_cost, nullif(trim(coalesce(p_reason, '')), ''), p_order, v_bal);
  return v_bal;
end $$
language plpgsql security definer set search_path = '';

-- Entrada (+), saída (−) ou ajuste para um saldo exato
create or replace function public.stock_move(p_tenant uuid, p_product uuid, p_kind text, p_qty numeric, p_unit_cost numeric default null, p_reason text default null)
returns numeric
as $$
declare v_cur numeric; v_delta numeric;
begin
  if not public.can_edit(p_tenant, 'stock') then raise exception 'Sem permissão no estoque' using errcode = '42501'; end if;
  if p_kind not in ('in', 'out', 'adjust') then raise exception 'Tipo inválido' using errcode = '22023'; end if;
  if p_qty is null or (p_kind <> 'adjust' and p_qty <= 0) or abs(p_qty) > 1000000 then raise exception 'Quantidade inválida' using errcode = '22023'; end if;
  select stock_qty into v_cur from public.products where tenant_id = p_tenant and id = p_product for update;
  if v_cur is null then raise exception 'Produto não encontrado' using errcode = 'P0002'; end if;
  v_delta := case p_kind when 'in' then p_qty when 'out' then -p_qty else p_qty - v_cur end;
  if v_delta = 0 then return v_cur; end if;
  return public.apply_stock_move(p_tenant, p_product, p_kind, v_delta, p_unit_cost, p_reason, null);
end $$
language plpgsql security definer set search_path = '';

-- Saldo inicial ao cadastrar um produto
create or replace function public.product_initial_stock(p_tenant uuid, p_product uuid, p_qty numeric)
returns numeric
as $$
begin
  if not public.can_edit(p_tenant, 'stock') then raise exception 'Sem permissão no estoque' using errcode = '42501'; end if;
  if coalesce(p_qty, 0) = 0 then return 0; end if;
  if exists (select 1 from public.stock_movements where tenant_id = p_tenant and product_id = p_product) then
    raise exception 'O produto já tem movimentações; use ajuste' using errcode = '22023';
  end if;
  return public.apply_stock_move(p_tenant, p_product, 'adjust', p_qty, null, 'Saldo inicial', null);
end $$
language plpgsql security definer set search_path = '';

-- =====================================================================
-- 4) Fechar OS: custos no Financeiro (editável) e baixa de estoque das peças
-- =====================================================================
alter table public.service_orders add column if not exists stock_posted boolean not null default false;

create or replace function public.sync_order_on_close()
returns trigger
as $$
declare
  v_cost  numeric;
  e       public.financial_entries;
  line    jsonb;
  rec     record;
  v_prod  uuid;
  v_qty   numeric;
begin
  -- custos (soma qty × custo) → conta a pagar "Custos de OS", criada uma vez e atualizada enquanto não for editada nem paga
  if new.status = 'done' and (old.status is distinct from 'done' or old.costs is distinct from new.costs) then
    select coalesce(sum(coalesce((l->>'qty')::numeric, 0) * coalesce((l->>'cost')::numeric, 0)), 0) into v_cost
      from jsonb_array_elements(new.costs) l;
    select * into e from public.financial_entries
     where tenant_id = new.tenant_id and order_id = new.id and type = 'payable' and category = 'Custos de OS'
     order by created_at limit 1;
    if e.id is null and v_cost > 0 then
      insert into public.financial_entries (tenant_id, type, description, amount, due_date, client_id, order_id, category, auto_amount, created_by)
      values (new.tenant_id, 'payable', format('Custos da OS nº %s — %s', new.number, new.title), round(v_cost, 2), current_date,
              new.client_id, new.id, 'Custos de OS', round(v_cost, 2), auth.uid());
    elsif e.id is not null and e.paid_at is null and e.amount = e.auto_amount and round(v_cost, 2) <> e.amount then
      if v_cost > 0 then
        update public.financial_entries set amount = round(v_cost, 2), auto_amount = round(v_cost, 2) where id = e.id;
      else
        delete from public.financial_entries where id = e.id;
      end if;
    end if;
  end if;

  -- baixa de estoque das linhas com produto, uma vez ao concluir; volta se a OS for reaberta
  if new.status = 'done' and not new.stock_posted then
    for line in select * from jsonb_array_elements(new.costs) loop
      v_prod := nullif(line->>'product_id', '')::uuid;
      v_qty := coalesce((line->>'qty')::numeric, 0);
      if v_prod is not null and v_qty > 0 and exists (select 1 from public.products where tenant_id = new.tenant_id and id = v_prod) then
        perform public.apply_stock_move(new.tenant_id, v_prod, 'order', -v_qty, nullif(line->>'cost', '')::numeric, format('OS nº %s', new.number), new.id);
      end if;
    end loop;
    new.stock_posted := true;
  elsif new.status <> 'done' and old.status = 'done' and old.stock_posted then
    for rec in select product_id, sum(qty) q from public.stock_movements
                where tenant_id = new.tenant_id and order_id = new.id group by product_id having sum(qty) <> 0 loop
      perform public.apply_stock_move(new.tenant_id, rec.product_id, 'order_return', -rec.q, null, format('OS nº %s reaberta', new.number), new.id);
    end loop;
    new.stock_posted := false;
  end if;
  return new;
end $$
language plpgsql security definer set search_path = '';

drop trigger if exists service_orders_close_sync on public.service_orders;
create trigger service_orders_close_sync before update on public.service_orders
  for each row execute function public.sync_order_on_close();

-- Plano pago vencido além da carência: suspende (empresas protegidas ficam de fora)
create or replace function public.enforce_paid_plans()
returns integer
as $$
declare n int;
begin
  update public.tenants t set status = 'suspended'
   where t.plan <> 'gratis' and t.status = 'active' and not t.protected and t.plan_paid_until is not null
     and t.plan_paid_until + (select grace_days from public.platform_settings where id) < current_date;
  get diagnostics n = row_count;
  return n;
end $$
language plpgsql security definer set search_path = '';
revoke all on function public.enforce_paid_plans() from public, anon, authenticated;

-- =====================================================================
-- 5) Importação de planilhas
-- =====================================================================
create or replace function public.import_clients(p_tenant uuid, p_rows jsonb)
returns json
as $$
declare
  r jsonb; i int := 0; ins int := 0; skipped jsonb := '[]'::jsonb;
  v_doc text; v_name text; v_type text;
begin
  if not public.can_edit(p_tenant, 'clients') then raise exception 'Sem permissão para cadastrar clientes' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then raise exception 'Envie até 5000 linhas por vez' using errcode = '22023'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    v_name := left(trim(coalesce(r->>'name', '')), 200);
    v_doc := nullif(regexp_replace(coalesce(r->>'document', ''), '[^0-9./-]', '', 'g'), '');
    if v_name = '' then skipped := skipped || jsonb_build_object('row', i, 'reason', 'Sem nome'); continue; end if;
    if v_doc is not null and exists (select 1 from public.clients where tenant_id = p_tenant and regexp_replace(document, '\D', '', 'g') = regexp_replace(v_doc, '\D', '', 'g')) then
      skipped := skipped || jsonb_build_object('row', i, 'reason', 'CPF/CNPJ já cadastrado: ' || v_name); continue;
    end if;
    v_type := case when length(regexp_replace(coalesce(v_doc, ''), '\D', '', 'g')) = 14 then 'pj' else 'pf' end;
    begin
      insert into public.clients (tenant_id, person_type, name, document, phone, email, zip_code, street, street_number, district, city, state, notes, client_group)
      values (p_tenant, v_type, v_name, v_doc,
              nullif(left(trim(coalesce(r->>'phone', '')), 30), ''), nullif(lower(left(trim(coalesce(r->>'email', '')), 200)), ''),
              nullif(left(trim(coalesce(r->>'zip_code', '')), 10), ''), nullif(left(trim(coalesce(r->>'street', '')), 200), ''),
              nullif(left(trim(coalesce(r->>'street_number', '')), 20), ''), nullif(left(trim(coalesce(r->>'district', '')), 100), ''),
              nullif(left(trim(coalesce(r->>'city', '')), 100), ''), nullif(upper(left(trim(coalesce(r->>'state', '')), 2)), ''),
              nullif(left(trim(coalesce(r->>'notes', '')), 2000), ''), nullif(left(trim(coalesce(r->>'client_group', '')), 60), ''));
      ins := ins + 1;
    exception when others then
      skipped := skipped || jsonb_build_object('row', i, 'reason', left(sqlerrm, 120));
    end;
  end loop;
  return json_build_object('inserted', ins, 'updated', 0, 'skipped', skipped);
end $$
language plpgsql security definer set search_path = '';

create or replace function public.import_products(p_tenant uuid, p_rows jsonb, p_update boolean default true)
returns json
as $$
declare
  r jsonb; i int := 0; ins int := 0; upd int := 0; skipped jsonb := '[]'::jsonb;
  v_id uuid; v_cur numeric; v_name text; v_bar text; v_sku text; v_qty numeric; v_price numeric; v_cost numeric; v_min numeric;
  num_re constant text := '^-?[0-9]+(\.[0-9]+)?$';
begin
  if not public.can_edit(p_tenant, 'stock') then raise exception 'Sem permissão no estoque' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then raise exception 'Envie até 5000 linhas por vez' using errcode = '22023'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    v_name := left(trim(coalesce(r->>'name', '')), 200);
    v_bar := nullif(regexp_replace(coalesce(r->>'barcode', ''), '[^0-9A-Za-z.\-]', '', 'g'), '');
    v_sku := nullif(left(trim(coalesce(r->>'sku', '')), 60), '');
    v_price := case when coalesce(r->>'price', '') ~ num_re then (r->>'price')::numeric end;
    v_cost := case when coalesce(r->>'cost', '') ~ num_re then (r->>'cost')::numeric end;
    v_qty := case when coalesce(r->>'stock_qty', '') ~ num_re then (r->>'stock_qty')::numeric end;
    v_min := case when coalesce(r->>'min_stock', '') ~ num_re then (r->>'min_stock')::numeric end;
    if v_name = '' and v_bar is null and v_sku is null then skipped := skipped || jsonb_build_object('row', i, 'reason', 'Sem nome'); continue; end if;
    v_id := null;
    if v_bar is not null then select id into v_id from public.products where tenant_id = p_tenant and barcode = v_bar; end if;
    if v_id is null and v_sku is not null then select id into v_id from public.products where tenant_id = p_tenant and lower(sku) = lower(v_sku); end if;
    begin
      if v_id is not null then
        if not p_update then skipped := skipped || jsonb_build_object('row', i, 'reason', 'Já cadastrado: ' || coalesce(nullif(v_name, ''), v_bar, v_sku)); continue; end if;
        update public.products set
          name = coalesce(nullif(v_name, ''), name), category = coalesce(nullif(trim(coalesce(r->>'category', '')), ''), category),
          brand = coalesce(nullif(trim(coalesce(r->>'brand', '')), ''), brand), price = coalesce(v_price, price), cost = coalesce(v_cost, cost),
          min_stock = coalesce(v_min, min_stock), sku = coalesce(v_sku, sku), barcode = coalesce(v_bar, barcode), updated_at = now()
         where id = v_id;
        select stock_qty into v_cur from public.products where id = v_id;
        if v_qty is not null and v_qty <> v_cur then perform public.apply_stock_move(p_tenant, v_id, 'import', v_qty - v_cur, null, 'Importação de planilha', null); end if;
        upd := upd + 1;
      else
        if v_name = '' then skipped := skipped || jsonb_build_object('row', i, 'reason', 'Produto novo sem nome'); continue; end if;
        insert into public.products (tenant_id, name, sku, barcode, category, brand, unit, cost, price, min_stock)
        values (p_tenant, v_name, v_sku, v_bar, nullif(left(trim(coalesce(r->>'category', '')), 80), ''), nullif(left(trim(coalesce(r->>'brand', '')), 80), ''),
                coalesce(nullif(left(trim(coalesce(r->>'unit', '')), 10), ''), 'un'), coalesce(v_cost, 0), coalesce(v_price, 0), coalesce(v_min, 0))
        returning id into v_id;
        if coalesce(v_qty, 0) <> 0 then perform public.apply_stock_move(p_tenant, v_id, 'import', v_qty, v_cost, 'Importação de planilha', null); end if;
        ins := ins + 1;
      end if;
    exception when others then
      skipped := skipped || jsonb_build_object('row', i, 'reason', left(sqlerrm, 120));
    end;
  end loop;
  return json_build_object('inserted', ins, 'updated', upd, 'skipped', skipped);
end $$
language plpgsql security definer set search_path = '';

-- =====================================================================
-- Permissões das funções
-- =====================================================================
revoke all on function public.buy_plan(uuid, public.tenant_plan, text) from public, anon;
revoke all on function public.my_plan_checkout(uuid) from public, anon;
revoke all on function public.activate_plan_from_request(uuid) from public, anon, authenticated;
revoke all on function public.admin_activate_plan_request(uuid) from public, anon;
revoke all on function public.platform_billing_options() from public, anon;
revoke all on function public.generate_subscription_bills_internal(uuid, int) from public, anon, authenticated;
revoke all on function public.generate_subscription_bills(uuid) from public, anon;
revoke all on function public.generate_all_subscription_bills() from public, anon, authenticated;
revoke all on function public.apply_stock_move(uuid, uuid, text, numeric, numeric, text, uuid) from public, anon, authenticated;
revoke all on function public.stock_move(uuid, uuid, text, numeric, numeric, text) from public, anon;
revoke all on function public.product_initial_stock(uuid, uuid, numeric) from public, anon;
revoke all on function public.sync_order_on_close() from public, anon, authenticated;
revoke all on function public.import_clients(uuid, jsonb) from public, anon;
revoke all on function public.import_products(uuid, jsonb, boolean) from public, anon;
grant execute on function public.buy_plan(uuid, public.tenant_plan, text) to authenticated;
grant execute on function public.my_plan_checkout(uuid) to authenticated;
grant execute on function public.admin_activate_plan_request(uuid) to authenticated;
grant execute on function public.platform_billing_options() to authenticated;
grant execute on function public.generate_subscription_bills(uuid) to authenticated;
grant execute on function public.stock_move(uuid, uuid, text, numeric, numeric, text) to authenticated;
grant execute on function public.product_initial_stock(uuid, uuid, numeric) to authenticated;
grant execute on function public.import_clients(uuid, jsonb) to authenticated;
grant execute on function public.import_products(uuid, jsonb, boolean) to authenticated;
grant execute on function public.generate_all_subscription_bills() to service_role;
