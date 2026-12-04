-- =====================================================================
-- 0001_init.sql — Base multi-tenant da plataforma de gestão
-- Rode no Supabase: Dashboard → SQL Editor → cole tudo → Run
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------
create type public.member_role       as enum ('owner', 'admin', 'member');
create type public.tenant_status     as enum ('trial', 'active', 'suspended', 'cancelled');
create type public.tenant_plan       as enum ('inicial', 'profissional', 'negocios', 'empresarial');
create type public.quote_status      as enum ('draft', 'sent', 'approved', 'rejected', 'expired');
create type public.order_status      as enum ('open', 'scheduled', 'in_progress', 'done', 'cancelled');
create type public.finance_type      as enum ('receivable', 'payable');

-- ---------------------------------------------------------------------
-- Perfis (1:1 com auth.users)
-- ---------------------------------------------------------------------
create table public.profiles (
  id                 uuid primary key references auth.users(id) on delete cascade,
  email              text not null,
  full_name          text,
  phone              text,
  is_platform_admin  boolean not null default false,
  created_at         timestamptz not null default now()
);
create index profiles_email_idx on public.profiles (lower(email));

-- ---------------------------------------------------------------------
-- Empresas (tenants) e vínculos
-- ---------------------------------------------------------------------
create table public.tenants (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) between 2 and 120),
  document    text,
  phone       text,
  plan        public.tenant_plan   not null default 'inicial',
  status      public.tenant_status not null default 'trial',
  trial_ends_at timestamptz default (now() + interval '14 days'),
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);

create table public.memberships (
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  role        public.member_role not null default 'member',
  created_at  timestamptz not null default now(),
  primary key (tenant_id, user_id)
);
create index memberships_user_idx on public.memberships (user_id);

-- ---------------------------------------------------------------------
-- Funções auxiliares de autorização
-- SECURITY DEFINER evita recursão de RLS ao consultar memberships.
-- ---------------------------------------------------------------------
create or replace function public.is_platform_admin()
returns boolean
as $$
  select coalesce(
    (select p.is_platform_admin from public.profiles p where p.id = auth.uid()),
    false)
$$
language sql stable security definer set search_path = '';

create or replace function public.is_member(p_tenant uuid)
returns boolean
as $$
  select exists (
    select 1 from public.memberships m
    where m.tenant_id = p_tenant and m.user_id = auth.uid()
  )
$$
language sql stable security definer set search_path = '';

create or replace function public.has_role(p_tenant uuid, p_roles public.member_role[])
returns boolean
as $$
  select exists (
    select 1 from public.memberships m
    where m.tenant_id = p_tenant and m.user_id = auth.uid() and m.role = any(p_roles)
  )
$$
language sql stable security definer set search_path = '';

-- ---------------------------------------------------------------------
-- Módulos do MVP
-- unique (tenant_id, id) + FKs compostas garantem que um registro só
-- referencie outro da MESMA empresa (isolamento também no banco).
-- ---------------------------------------------------------------------
create table public.clients (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  name        text not null check (length(trim(name)) between 1 and 160),
  phone       text,
  email       text,
  document    text,
  address     text,
  notes       text,
  created_by  uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (tenant_id, id)
);
create index clients_tenant_name_idx on public.clients (tenant_id, lower(name));

create table public.quotes (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  client_id    uuid not null,
  number       integer not null,
  title        text not null,
  status       public.quote_status not null default 'draft',
  total        numeric(12,2) not null default 0 check (total >= 0),
  valid_until  date,
  notes        text,
  public_token uuid not null default gen_random_uuid() unique,
  approved_at  timestamptz,
  created_by   uuid default auth.uid() references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, number),
  foreign key (tenant_id, client_id) references public.clients(tenant_id, id) on delete restrict
);
create index quotes_tenant_status_idx on public.quotes (tenant_id, status);

create table public.quote_items (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  quote_id    uuid not null,
  description text not null,
  quantity    numeric(12,3) not null default 1 check (quantity > 0),
  unit_price  numeric(12,2) not null default 0 check (unit_price >= 0),
  position    integer not null default 0,
  foreign key (tenant_id, quote_id) references public.quotes(tenant_id, id) on delete cascade
);
create index quote_items_quote_idx on public.quote_items (quote_id);

create table public.service_orders (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  client_id     uuid not null,
  quote_id      uuid,
  number        integer not null,
  title         text not null,
  description   text,
  status        public.order_status not null default 'open',
  assigned_to   uuid references auth.users(id) on delete set null,
  scheduled_at  timestamptz,
  finished_at   timestamptz,
  created_by    uuid default auth.uid() references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, number),
  foreign key (tenant_id, client_id) references public.clients(tenant_id, id) on delete restrict,
  foreign key (tenant_id, quote_id)  references public.quotes(tenant_id, id)  on delete set null (quote_id)
);
create index service_orders_tenant_status_idx on public.service_orders (tenant_id, status);

create table public.appointments (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  client_id    uuid,
  order_id     uuid,
  title        text not null,
  starts_at    timestamptz not null,
  ends_at      timestamptz,
  assigned_to  uuid references auth.users(id) on delete set null,
  notes        text,
  created_at   timestamptz not null default now(),
  check (ends_at is null or ends_at >= starts_at),
  foreign key (tenant_id, client_id) references public.clients(tenant_id, id)        on delete set null (client_id),
  foreign key (tenant_id, order_id)  references public.service_orders(tenant_id, id) on delete set null (order_id)
);
create index appointments_tenant_start_idx on public.appointments (tenant_id, starts_at);

create table public.financial_entries (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  type         public.finance_type not null,
  description  text not null,
  amount       numeric(12,2) not null check (amount > 0),
  due_date     date not null,
  paid_at      timestamptz,
  client_id    uuid,
  order_id     uuid,
  created_by   uuid default auth.uid() references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  foreign key (tenant_id, client_id) references public.clients(tenant_id, id)        on delete set null (client_id),
  foreign key (tenant_id, order_id)  references public.service_orders(tenant_id, id) on delete set null (order_id)
);
create index financial_tenant_due_idx on public.financial_entries (tenant_id, due_date);

-- ---------------------------------------------------------------------
-- Numeração sequencial por empresa (orçamento nº 1, 2, 3…)
-- ---------------------------------------------------------------------
create or replace function public.set_tenant_number()
returns trigger
as $$
begin
  if new.number is null then
    perform pg_advisory_xact_lock(hashtext(tg_table_name || new.tenant_id::text));
    execute format('select coalesce(max(number), 0) + 1 from public.%I where tenant_id = $1', tg_table_name)
      into new.number using new.tenant_id;
  end if;
  return new;
end $$
language plpgsql security definer set search_path = '';

create trigger quotes_number         before insert on public.quotes
  for each row execute function public.set_tenant_number();
create trigger service_orders_number before insert on public.service_orders
  for each row execute function public.set_tenant_number();

-- ---------------------------------------------------------------------
-- Novo usuário → cria perfil automaticamente
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, new.raw_user_meta_data ->> 'full_name')
  on conflict (id) do nothing;
  return new;
end $$
language plpgsql security definer set search_path = '';

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- RPC: criar empresa (quem cria vira owner)
-- ---------------------------------------------------------------------
create or replace function public.create_tenant(p_name text, p_document text default null)
returns uuid
as $$
declare v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  insert into public.tenants (name, document, created_by)
  values (trim(p_name), nullif(trim(p_document), ''), auth.uid())
  returning id into v_id;
  insert into public.memberships (tenant_id, user_id, role) values (v_id, auth.uid(), 'owner');
  return v_id;
end $$
language plpgsql security definer set search_path = '';

-- ---------------------------------------------------------------------
-- RPC: Central de Operações (roda com RLS do usuário)
-- ---------------------------------------------------------------------
create or replace function public.operations_summary(p_tenant uuid)
returns json
as $$
  select json_build_object(
    'quotes_pending',   (select count(*) from public.quotes q where q.tenant_id = p_tenant and q.status = 'sent'),
    'orders_active',    (select count(*) from public.service_orders o where o.tenant_id = p_tenant and o.status in ('open','scheduled','in_progress')),
    'overdue_receivables', (select count(*) from public.financial_entries f where f.tenant_id = p_tenant and f.type = 'receivable' and f.paid_at is null and f.due_date < current_date),
    'appointments_today', (select count(*) from public.appointments a where a.tenant_id = p_tenant and a.starts_at >= date_trunc('day', now()) and a.starts_at < date_trunc('day', now()) + interval '1 day'),
    'revenue_month',    (select coalesce(sum(f.amount), 0) from public.financial_entries f where f.tenant_id = p_tenant and f.type = 'receivable' and f.paid_at >= date_trunc('month', now())),
    'clients_total',    (select count(*) from public.clients c where c.tenant_id = p_tenant)
  )
$$
language sql stable security invoker set search_path = '';

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.profiles          enable row level security;
alter table public.tenants           enable row level security;
alter table public.memberships       enable row level security;
alter table public.clients           enable row level security;
alter table public.quotes            enable row level security;
alter table public.quote_items       enable row level security;
alter table public.service_orders    enable row level security;
alter table public.appointments      enable row level security;
alter table public.financial_entries enable row level security;

-- profiles: vejo o meu, os colegas das minhas empresas; admin da plataforma vê todos
create policy profiles_select on public.profiles for select to authenticated using (
  id = auth.uid()
  or public.is_platform_admin()
  or exists (
    select 1 from public.memberships mine
    join public.memberships theirs on theirs.tenant_id = mine.tenant_id
    where mine.user_id = auth.uid() and theirs.user_id = profiles.id
  )
);
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- tenants: membros veem; owner/admin editam dados básicos
create policy tenants_select on public.tenants for select to authenticated
  using (public.is_member(id) or public.is_platform_admin());
create policy tenants_update on public.tenants for update to authenticated
  using (public.has_role(id, array['owner','admin']::public.member_role[]))
  with check (public.has_role(id, array['owner','admin']::public.member_role[]));

-- memberships: leitura para membros; escrita só pelo backend (secret key)
create policy memberships_select on public.memberships for select to authenticated
  using (public.is_member(tenant_id) or public.is_platform_admin());

-- Tabelas de negócio: mesmo padrão para todas
do $$
declare t text;
begin
  foreach t in array array['clients','quotes','quote_items','service_orders','appointments','financial_entries'] loop
    execute format('create policy %1$s_select on public.%1$I for select to authenticated using (public.is_member(tenant_id))', t);
    execute format('create policy %1$s_insert on public.%1$I for insert to authenticated with check (public.is_member(tenant_id))', t);
    execute format('create policy %1$s_update on public.%1$I for update to authenticated using (public.is_member(tenant_id)) with check (public.is_member(tenant_id))', t);
    execute format('create policy %1$s_delete on public.%1$I for delete to authenticated using (public.has_role(tenant_id, array[''owner'',''admin'']::public.member_role[]))', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Privilégios
-- anon não acessa nada; usuário não pode se promover a admin nem mudar
-- plano/status da empresa (isso é do admin da plataforma, via backend).
-- ---------------------------------------------------------------------
revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon, public;

revoke update on public.profiles from authenticated;
grant  update (full_name, phone) on public.profiles to authenticated;
revoke insert, delete on public.profiles from authenticated;

revoke update on public.tenants from authenticated;
grant  update (name, document, phone) on public.tenants to authenticated;
revoke insert, delete on public.tenants from authenticated;

revoke insert, update, delete on public.memberships from authenticated;

grant execute on function public.is_platform_admin()                      to authenticated;
grant execute on function public.is_member(uuid)                          to authenticated;
grant execute on function public.has_role(uuid, public.member_role[])     to authenticated;
grant execute on function public.create_tenant(text, text)                to authenticated;
grant execute on function public.operations_summary(uuid)                 to authenticated;
