-- 0005_access_contracts.sql — plano grátis com prazo, permissões por módulo, contratos,
-- cadastro completo de clientes e pedidos de plano.

-- ---------------------------------------------------------------------
-- Empresas: plano grátis por padrão, 3 dias de teste, proteção contra exclusão
-- ---------------------------------------------------------------------
alter table public.tenants add column if not exists protected boolean not null default false;
alter table public.tenants alter column plan set default 'gratis';
alter table public.tenants alter column trial_ends_at set default (now() + interval '3 days');

-- Empresas que têm um admin da plataforma nunca são excluídas
update public.tenants t set protected = true
 where exists (select 1 from public.memberships m join public.profiles p on p.id = m.user_id
               where m.tenant_id = t.id and p.is_platform_admin);

-- ---------------------------------------------------------------------
-- Permissões por módulo para colaboradores: {"clients":"edit","finance":"none",...}
-- ---------------------------------------------------------------------
alter table public.memberships add column if not exists permissions jsonb not null default '{}'::jsonb;

create or replace function public.tenant_module_enabled(p_tenant uuid, p_module text)
returns boolean
as $$
  select coalesce((
    select case
      when t.status in ('suspended', 'cancelled') then false
      when t.plan = 'gratis' then p_module in ('clients', 'orders', 'contracts', 'quotes')
      else true
    end
    from public.tenants t where t.id = p_tenant), false)
$$
language sql stable security definer set search_path = '';

-- 'none' | 'view' | 'edit' para o usuário logado
create or replace function public.module_access(p_tenant uuid, p_module text)
returns text
as $$
declare
  v_role public.member_role;
  v_perms jsonb;
  v_admin boolean := public.is_platform_admin();
begin
  select role, permissions into v_role, v_perms
    from public.memberships where tenant_id = p_tenant and user_id = auth.uid();
  if v_role is null then return 'none'; end if;
  if not v_admin and not public.tenant_module_enabled(p_tenant, p_module) then return 'none'; end if;
  if v_admin or v_role in ('owner', 'admin') then return 'edit'; end if;
  return coalesce(v_perms ->> p_module, case when p_module = 'finance' then 'none' else 'edit' end);
end $$
language plpgsql stable security definer set search_path = '';

create or replace function public.can_view(p_tenant uuid, p_module text)
returns boolean as $$ select public.module_access(p_tenant, p_module) in ('view', 'edit') $$
language sql stable security definer set search_path = '';

create or replace function public.can_edit(p_tenant uuid, p_module text)
returns boolean as $$ select public.module_access(p_tenant, p_module) = 'edit' $$
language sql stable security definer set search_path = '';

-- ---------------------------------------------------------------------
-- Contratos
-- ---------------------------------------------------------------------
do $$ begin
  create type public.contract_status as enum ('draft', 'active', 'suspended', 'ended', 'cancelled');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.billing_cycle as enum ('one_time', 'monthly', 'quarterly', 'yearly');
exception when duplicate_object then null; end $$;

create table if not exists public.contracts (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  client_id     uuid not null,
  number        integer not null,
  title         text not null check (length(trim(title)) between 1 and 200),
  terms         text,
  value         numeric(12,2) not null default 0 check (value >= 0),
  billing_cycle public.billing_cycle not null default 'monthly',
  due_day       smallint check (due_day between 1 and 31),
  start_date    date not null default current_date,
  end_date      date,
  status        public.contract_status not null default 'draft',
  signed_at     timestamptz,
  created_by    uuid default auth.uid() references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, number),
  check (end_date is null or end_date >= start_date),
  foreign key (tenant_id, client_id) references public.clients(tenant_id, id)
);
create index if not exists contracts_tenant_client_idx on public.contracts (tenant_id, client_id);
create index if not exists contracts_tenant_status_idx on public.contracts (tenant_id, status);
create index if not exists contracts_created_by_idx on public.contracts (created_by);

drop trigger if exists contracts_number on public.contracts;
create trigger contracts_number before insert on public.contracts
  for each row execute function public.set_tenant_number();

alter table public.contracts enable row level security;
revoke all on public.contracts from anon;

-- As FKs de clientes eram RESTRICT, o que travaria a exclusão em cascata de uma
-- empresa. NO ACTION continua impedindo apagar um cliente com vínculos, mas
-- permite apagar a empresa inteira de uma vez.
alter table public.quotes drop constraint if exists quotes_tenant_id_client_id_fkey;
alter table public.quotes add constraint quotes_tenant_id_client_id_fkey
  foreign key (tenant_id, client_id) references public.clients(tenant_id, id);
alter table public.service_orders drop constraint if exists service_orders_tenant_id_client_id_fkey;
alter table public.service_orders add constraint service_orders_tenant_id_client_id_fkey
  foreign key (tenant_id, client_id) references public.clients(tenant_id, id);

-- ---------------------------------------------------------------------
-- Clientes: cadastro completo (PF/PJ + endereço)
-- ---------------------------------------------------------------------
alter table public.clients
  add column if not exists person_type text not null default 'pf' check (person_type in ('pf', 'pj')),
  add column if not exists social_name text,
  add column if not exists trade_name text,
  add column if not exists state_registration text,
  add column if not exists rg text,
  add column if not exists rg_issuer text,
  add column if not exists birth_date date,
  add column if not exists phone2 text,
  add column if not exists phone3 text,
  add column if not exists email2 text,
  add column if not exists client_group text,
  add column if not exists origin text,
  add column if not exists hiring_reason text,
  add column if not exists father_name text,
  add column if not exists mother_name text,
  add column if not exists marital_status text,
  add column if not exists gender text,
  add column if not exists nationality text,
  add column if not exists profession text,
  add column if not exists contact_name text,
  add column if not exists zip_code text,
  add column if not exists street text,
  add column if not exists street_number text,
  add column if not exists complement text,
  add column if not exists district text,
  add column if not exists city text,
  add column if not exists state text,
  add column if not exists address_reference text;

-- ---------------------------------------------------------------------
-- Políticas: módulo + permissão do usuário + plano da empresa
-- ---------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in select * from (values
      ('clients', 'clients'), ('quotes', 'quotes'), ('quote_items', 'quotes'),
      ('service_orders', 'orders'), ('appointments', 'agenda'),
      ('financial_entries', 'finance'), ('contracts', 'contracts')) as v(tbl, module)
  loop
    execute format('drop policy if exists %1$s_select on public.%1$I', r.tbl);
    execute format('drop policy if exists %1$s_insert on public.%1$I', r.tbl);
    execute format('drop policy if exists %1$s_update on public.%1$I', r.tbl);
    execute format('drop policy if exists %1$s_delete on public.%1$I', r.tbl);
    execute format('create policy %1$s_select on public.%1$I for select to authenticated using (public.can_view(tenant_id, %2$L))', r.tbl, r.module);
    execute format('create policy %1$s_insert on public.%1$I for insert to authenticated with check (public.can_edit(tenant_id, %2$L))', r.tbl, r.module);
    execute format('create policy %1$s_update on public.%1$I for update to authenticated using (public.can_edit(tenant_id, %2$L)) with check (public.can_edit(tenant_id, %2$L))', r.tbl, r.module);
    execute format('create policy %1$s_delete on public.%1$I for delete to authenticated using (public.can_edit(tenant_id, %2$L) and public.has_role(tenant_id, array[''owner'',''admin'']::public.member_role[]))', r.tbl, r.module);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Orçamentos: no plano grátis não se envia nem se abre o link público
-- ---------------------------------------------------------------------
create or replace function public.quotes_plan_guard()
returns trigger
as $$
begin
  if new.status = 'sent' and old.status is distinct from 'sent'
     and exists (select 1 from public.tenants t where t.id = new.tenant_id and t.plan = 'gratis')
     and not public.is_platform_admin() then
    raise exception 'Enviar orçamentos para clientes requer um plano' using errcode = '42501';
  end if;
  return new;
end $$
language plpgsql security definer set search_path = '';

drop trigger if exists quotes_plan_guard on public.quotes;
create trigger quotes_plan_guard before update on public.quotes
  for each row execute function public.quotes_plan_guard();

create or replace function public.save_quote(p_quote jsonb, p_items jsonb)
returns uuid
as $$
declare
  v_id       uuid := nullif(p_quote->>'id', '')::uuid;
  v_tenant   uuid := (p_quote->>'tenant_id')::uuid;
  v_discount numeric := greatest(coalesce(nullif(p_quote->>'discount', '')::numeric, 0), 0);
  v_subtotal numeric;
begin
  if auth.uid() is null or not public.can_edit(v_tenant, 'quotes') then
    raise exception 'Sem permissão para orçamentos nesta empresa' using errcode = '42501';
  end if;
  if coalesce(trim(p_quote->>'title'), '') = '' then
    raise exception 'Informe o título do orçamento' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then
    raise exception 'Adicione pelo menos um item' using errcode = '22023';
  end if;

  select coalesce(sum(round((i->>'quantity')::numeric * (i->>'unit_price')::numeric, 2)), 0)
    into v_subtotal from jsonb_array_elements(p_items) i;

  if v_id is null then
    insert into public.quotes (tenant_id, client_id, title, valid_until, notes, discount, total, created_by)
    values (v_tenant, (p_quote->>'client_id')::uuid, trim(p_quote->>'title'),
            nullif(p_quote->>'valid_until', '')::date, nullif(trim(p_quote->>'notes'), ''),
            v_discount, greatest(v_subtotal - v_discount, 0), auth.uid())
    returning id into v_id;
  else
    update public.quotes
       set client_id = (p_quote->>'client_id')::uuid,
           title = trim(p_quote->>'title'),
           valid_until = nullif(p_quote->>'valid_until', '')::date,
           notes = nullif(trim(p_quote->>'notes'), ''),
           discount = v_discount,
           total = greatest(v_subtotal - v_discount, 0)
     where id = v_id and tenant_id = v_tenant and status <> 'approved';
    if not found then
      raise exception 'Orçamento não encontrado ou já aprovado' using errcode = 'P0002';
    end if;
    delete from public.quote_items where quote_id = v_id and tenant_id = v_tenant;
  end if;

  insert into public.quote_items (tenant_id, quote_id, description, quantity, unit_price, position)
  select v_tenant, v_id, trim(i->>'description'), (i->>'quantity')::numeric, (i->>'unit_price')::numeric, t.ord::int
    from jsonb_array_elements(p_items) with ordinality as t(i, ord)
   where coalesce(trim(i->>'description'), '') <> '';

  return v_id;
end $$
language plpgsql security definer set search_path = '';

create or replace function public.get_public_quote(p_token uuid)
returns json
as $$
  select json_build_object(
    'quote', json_build_object(
      'number', q.number, 'title', q.title, 'status',
        case when q.status = 'sent' and q.valid_until < current_date then 'expired' else q.status::text end,
      'total', q.total, 'discount', q.discount, 'valid_until', q.valid_until, 'notes', q.notes,
      'created_at', q.created_at, 'approved_at', q.approved_at, 'rejected_at', q.rejected_at),
    'company', json_build_object('name', t.name, 'phone', t.phone, 'email', t.email, 'document', t.document, 'address', t.address),
    'client', json_build_object('name', c.name),
    'items', coalesce((select json_agg(json_build_object('description', i.description, 'quantity', i.quantity, 'unit_price', i.unit_price) order by i.position)
                        from public.quote_items i where i.quote_id = q.id), '[]'::json))
  from public.quotes q
  join public.tenants t on t.id = q.tenant_id
  join public.clients c on c.id = q.client_id and c.tenant_id = q.tenant_id
  where q.public_token = p_token and q.status <> 'draft'
    and t.plan <> 'gratis' and t.status not in ('suspended', 'cancelled')
$$
language sql stable security definer set search_path = '';

create or replace function public.respond_public_quote(p_token uuid, p_approve boolean, p_note text default null)
returns text
as $$
declare v_status text;
begin
  update public.quotes q
     set status = case when p_approve then 'approved'::public.quote_status else 'rejected'::public.quote_status end,
         approved_at = case when p_approve then now() end,
         rejected_at = case when p_approve then null else now() end,
         customer_note = left(nullif(trim(p_note), ''), 1000)
    from public.tenants t
   where q.public_token = p_token and q.status = 'sent' and t.id = q.tenant_id
     and t.plan <> 'gratis' and t.status not in ('suspended', 'cancelled')
     and (q.valid_until is null or q.valid_until >= current_date)
  returning q.status::text into v_status;
  if v_status is null then
    raise exception 'Este orçamento não está disponível para resposta' using errcode = 'P0002';
  end if;
  return v_status;
end $$
language plpgsql security definer set search_path = '';

-- ---------------------------------------------------------------------
-- Permissões dos colaboradores (só dono/admin da empresa)
-- ---------------------------------------------------------------------
create or replace function public.set_member_permissions(p_tenant uuid, p_user uuid, p_permissions jsonb)
returns jsonb
as $$
declare
  v_clean jsonb := '{}'::jsonb;
  k text;
  v text;
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then
    raise exception 'Apenas o dono ou administradores da empresa' using errcode = '42501';
  end if;
  if exists (select 1 from public.memberships where tenant_id = p_tenant and user_id = p_user and role in ('owner','admin')) then
    raise exception 'Dono e administradores já têm acesso total' using errcode = '22023';
  end if;
  for k, v in select key, value #>> '{}' from jsonb_each(coalesce(p_permissions, '{}'::jsonb)) loop
    if k in ('clients','quotes','orders','contracts','agenda','finance') and v in ('none','view','edit') then
      v_clean := v_clean || jsonb_build_object(k, v);
    end if;
  end loop;
  update public.memberships set permissions = v_clean where tenant_id = p_tenant and user_id = p_user;
  if not found then raise exception 'Membro não encontrado' using errcode = 'P0002'; end if;
  return v_clean;
end $$
language plpgsql security definer set search_path = '';

-- ---------------------------------------------------------------------
-- Pedidos de plano (a empresa pede, o admin da plataforma ativa)
-- ---------------------------------------------------------------------
create table if not exists public.plan_requests (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  plan         public.tenant_plan not null check (plan <> 'gratis'),
  requested_by uuid default auth.uid() references auth.users(id) on delete set null,
  status       text not null default 'pending' check (status in ('pending', 'done', 'dismissed')),
  message      text,
  created_at   timestamptz not null default now()
);
create index if not exists plan_requests_tenant_idx on public.plan_requests (tenant_id);
create index if not exists plan_requests_status_idx on public.plan_requests (status, created_at desc);
create index if not exists plan_requests_requested_by_idx on public.plan_requests (requested_by);
alter table public.plan_requests enable row level security;
revoke all on public.plan_requests from anon;

drop policy if exists plan_requests_select on public.plan_requests;
drop policy if exists plan_requests_insert on public.plan_requests;
drop policy if exists plan_requests_update on public.plan_requests;
create policy plan_requests_select on public.plan_requests for select to authenticated
  using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]) or (select public.is_platform_admin()));
create policy plan_requests_insert on public.plan_requests for insert to authenticated
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]) and requested_by = (select auth.uid()) and status = 'pending');
create policy plan_requests_update on public.plan_requests for update to authenticated
  using ((select public.is_platform_admin())) with check ((select public.is_platform_admin()));

-- ---------------------------------------------------------------------
-- Prazo do plano grátis: bloqueia no fim do teste (3 dias), exclui 4 dias depois (7º dia)
-- ---------------------------------------------------------------------
create or replace function public.enforce_free_trials()
returns json
as $$
declare
  v_blocked int;
  v_deleted int;
  v_users int;
begin
  update public.tenants
     set status = 'suspended'
   where plan = 'gratis' and not protected and status = 'trial'
     and trial_ends_at <= now();
  get diagnostics v_blocked = row_count;

  delete from public.tenants
   where plan = 'gratis' and not protected
     and trial_ends_at + interval '4 days' <= now();
  get diagnostics v_deleted = row_count;

  -- contas de login que ficaram sem nenhuma empresa (e não são da plataforma)
  delete from auth.users u
   where u.created_at + interval '7 days' <= now()
     and not exists (select 1 from public.memberships m where m.user_id = u.id)
     and not exists (select 1 from public.profiles p where p.id = u.id and p.is_platform_admin);
  get diagnostics v_users = row_count;

  return json_build_object('blocked', v_blocked, 'deleted_tenants', v_deleted, 'deleted_users', v_users);
end $$
language plpgsql security definer set search_path = '';

-- ---------------------------------------------------------------------
-- Privilégios das funções novas
-- ---------------------------------------------------------------------
revoke all on function public.tenant_module_enabled(uuid, text) from public, anon;
revoke all on function public.module_access(uuid, text) from public, anon;
revoke all on function public.can_view(uuid, text) from public, anon;
revoke all on function public.can_edit(uuid, text) from public, anon;
revoke all on function public.quotes_plan_guard() from public, anon, authenticated;
revoke all on function public.save_quote(jsonb, jsonb) from public, anon;
revoke all on function public.set_member_permissions(uuid, uuid, jsonb) from public, anon;
revoke all on function public.enforce_free_trials() from public, anon, authenticated;
revoke all on function public.get_public_quote(uuid) from public;
grant execute on function public.tenant_module_enabled(uuid, text) to authenticated;
grant execute on function public.module_access(uuid, text) to authenticated;
grant execute on function public.can_view(uuid, text) to authenticated;
grant execute on function public.can_edit(uuid, text) to authenticated;
grant execute on function public.save_quote(jsonb, jsonb) to authenticated;
grant execute on function public.set_member_permissions(uuid, uuid, jsonb) to authenticated;
grant execute on function public.get_public_quote(uuid) to anon, authenticated;
