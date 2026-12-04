-- 0013_sector_permissions_templates.sql
-- 1) Permissões por setor (módulos, itens e configurações). Quem está num setor com regras
--    segue as regras do setor; sem setor (ou setor sem regras), valem as permissões individuais.
-- 2) Valores da Central (recebido, aprovados, total de clientes) só para quem tem permissão "kpis".
-- 3) Modelos fixos de contrato por tipo, com variáveis preenchidas com os dados de cada cliente.

alter table public.sectors add column if not exists permissions jsonb not null default '{}'::jsonb;

-- Chaves aceitas e nível padrão quando não há regra
create or replace function public.perm_default(p_key text)
returns text
as $$
  select case
    when p_key in ('clients', 'quotes', 'orders', 'contracts', 'agenda') then 'edit'
    when p_key in ('finance', 'kpis', 'reports', 'company', 'order_types', 'contract_templates') then 'none'
    else null end
$$
language sql immutable set search_path = '';

create or replace function public.member_perm(p_tenant uuid, p_key text)
returns text
as $$
declare
  v_role   public.member_role;
  v_perms  jsonb;
  v_sector jsonb;
begin
  if public.is_platform_admin() then return 'edit'; end if;
  select m.role, m.permissions, s.permissions into v_role, v_perms, v_sector
    from public.memberships m
    left join public.sectors s on s.tenant_id = m.tenant_id and s.id = m.sector_id
   where m.tenant_id = p_tenant and m.user_id = auth.uid();
  if v_role is null then return 'none'; end if;
  if v_role in ('owner', 'admin') then return 'edit'; end if;
  if v_sector is not null and v_sector <> '{}'::jsonb then v_perms := v_sector; end if;
  return coalesce(v_perms ->> p_key, public.perm_default(p_key), 'none');
end $$
language plpgsql stable security definer set search_path = '';

create or replace function public.module_access(p_tenant uuid, p_module text)
returns text
as $$
begin
  if not public.is_platform_admin() and not public.tenant_module_enabled(p_tenant, p_module) then return 'none'; end if;
  return public.member_perm(p_tenant, p_module);
end $$
language plpgsql stable security definer set search_path = '';

-- Limpa um mapa de permissões vindo da tela
create or replace function public.clean_permissions(p jsonb)
returns jsonb
as $$
  select coalesce(jsonb_object_agg(key, value #>> '{}'), '{}'::jsonb)
    from jsonb_each(coalesce(p, '{}'::jsonb))
   where public.perm_default(key) is not null
     and (value #>> '{}') in ('none', 'view', 'edit')
     and not (key in ('kpis', 'reports') and (value #>> '{}') = 'edit')
$$
language sql immutable set search_path = '';

create or replace function public.set_member_permissions(p_tenant uuid, p_user uuid, p_permissions jsonb)
returns jsonb
as $$
declare v_clean jsonb := public.clean_permissions(p_permissions);
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then
    raise exception 'Apenas o dono ou administradores da empresa' using errcode = '42501';
  end if;
  if exists (select 1 from public.memberships where tenant_id = p_tenant and user_id = p_user and role in ('owner','admin')) then
    raise exception 'Dono e administradores já têm acesso total' using errcode = '22023';
  end if;
  update public.memberships set permissions = v_clean where tenant_id = p_tenant and user_id = p_user;
  if not found then raise exception 'Membro não encontrado' using errcode = 'P0002'; end if;
  return v_clean;
end $$
language plpgsql security definer set search_path = '';

create or replace function public.set_sector_permissions(p_tenant uuid, p_sector uuid, p_permissions jsonb)
returns jsonb
as $$
declare v_clean jsonb := case when p_permissions is null then '{}'::jsonb else public.clean_permissions(p_permissions) end;
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then
    raise exception 'Apenas o dono ou administradores da empresa' using errcode = '42501';
  end if;
  update public.sectors set permissions = v_clean where tenant_id = p_tenant and id = p_sector;
  if not found then raise exception 'Setor não encontrado' using errcode = 'P0002'; end if;
  return v_clean;
end $$
language plpgsql security definer set search_path = '';

-- Permissões efetivas do usuário logado (a tela usa para esconder o que não pode)
create or replace function public.my_permissions(p_tenant uuid)
returns jsonb
as $$
  select jsonb_object_agg(k, public.member_perm(p_tenant, k))
    from unnest(array['clients','quotes','orders','contracts','agenda','finance','kpis','reports','company','order_types','contract_templates']) as k
$$
language sql stable security definer set search_path = '';

-- Configurações liberáveis por permissão
drop policy if exists order_types_write on public.order_types;
create policy order_types_write on public.order_types for all to authenticated
  using (public.member_perm(tenant_id, 'order_types') = 'edit')
  with check (public.member_perm(tenant_id, 'order_types') = 'edit');

drop policy if exists tenants_update on public.tenants;
create policy tenants_update on public.tenants for update to authenticated
  using (public.member_perm(id, 'company') = 'edit')
  with check (public.member_perm(id, 'company') = 'edit');

-- ---------------------------------------------------------------------
-- Central: valores sensíveis só com permissão
-- ---------------------------------------------------------------------
create or replace function public.operations_summary(p_tenant uuid)
returns json
as $$
  select json_build_object(
    'quotes_pending',   (select count(*) from public.quotes q where q.tenant_id = p_tenant and q.status = 'sent'),
    'orders_active',    (select count(*) from public.service_orders o where o.tenant_id = p_tenant and o.status in ('open','scheduled','in_progress')),
    'overdue_receivables', (select count(*) from public.financial_entries f where f.tenant_id = p_tenant and f.type = 'receivable' and f.paid_at is null and f.due_date < current_date),
    'appointments_today', (select count(*) from public.appointments a where a.tenant_id = p_tenant and a.starts_at >= date_trunc('day', now()) and a.starts_at < date_trunc('day', now()) + interval '1 day')
                        + (select count(*) from public.service_orders o where o.tenant_id = p_tenant and o.status not in ('done','cancelled') and o.scheduled_at >= date_trunc('day', now()) and o.scheduled_at < date_trunc('day', now()) + interval '1 day'),
    'kpis_allowed',     public.member_perm(p_tenant, 'kpis') <> 'none',
    'revenue_month',    case when public.member_perm(p_tenant, 'kpis') <> 'none' then
                          (select coalesce(sum(f.amount), 0) from public.financial_entries f where f.tenant_id = p_tenant and f.type = 'receivable' and f.paid_at >= date_trunc('month', now())) end,
    'clients_total',    case when public.member_perm(p_tenant, 'kpis') <> 'none' then
                          (select count(*) from public.clients c where c.tenant_id = p_tenant) end,
    'quotes_approved_month', case when public.member_perm(p_tenant, 'kpis') <> 'none' then
                          (select count(*) from public.quotes q where q.tenant_id = p_tenant and q.approved_at >= date_trunc('month', now())) end
  )
$$
language sql stable security invoker set search_path = '';

-- ---------------------------------------------------------------------
-- Modelos de contrato
-- ---------------------------------------------------------------------
create table if not exists public.contract_templates (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  name          text not null check (length(trim(name)) between 1 and 120),
  title         text not null check (length(trim(title)) between 1 and 200),
  body          text not null check (length(body) between 1 and 100000),
  value         numeric(12,2) not null default 0 check (value >= 0),
  billing_cycle public.billing_cycle not null default 'monthly',
  due_day       smallint check (due_day between 1 and 31),
  is_default    boolean not null default false,
  active        boolean not null default true,
  created_by    uuid default auth.uid() references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, name)
);
create unique index if not exists contract_templates_one_default on public.contract_templates (tenant_id) where is_default;
create index if not exists contract_templates_created_by_idx on public.contract_templates (created_by);
alter table public.contract_templates enable row level security;
revoke all on public.contract_templates from anon;
drop policy if exists contract_templates_select on public.contract_templates;
drop policy if exists contract_templates_write on public.contract_templates;
create policy contract_templates_select on public.contract_templates for select to authenticated
  using (public.can_view(tenant_id, 'contracts'));
create policy contract_templates_write on public.contract_templates for all to authenticated
  using (public.member_perm(tenant_id, 'contract_templates') = 'edit' and public.tenant_module_enabled(tenant_id, 'contracts'))
  with check (public.member_perm(tenant_id, 'contract_templates') = 'edit' and public.tenant_module_enabled(tenant_id, 'contracts'));

alter table public.contracts add column if not exists template_id uuid;
do $$ begin
  alter table public.contracts add constraint contracts_template_fkey
    foreign key (tenant_id, template_id) references public.contract_templates(tenant_id, id) on delete set null (template_id);
exception when duplicate_object then null; end $$;
create index if not exists contracts_template_idx on public.contracts (tenant_id, template_id);

-- ---------------------------------------------------------------------
-- Permissões das funções
-- ---------------------------------------------------------------------
revoke all on function public.perm_default(text) from public, anon;
revoke all on function public.member_perm(uuid, text) from public, anon;
revoke all on function public.clean_permissions(jsonb) from public, anon, authenticated;
revoke all on function public.set_sector_permissions(uuid, uuid, jsonb) from public, anon;
revoke all on function public.my_permissions(uuid) from public, anon;
revoke all on function public.operations_summary(uuid) from public, anon;
grant execute on function public.member_perm(uuid, text) to authenticated;
grant execute on function public.set_sector_permissions(uuid, uuid, jsonb) to authenticated;
grant execute on function public.my_permissions(uuid) to authenticated;
grant execute on function public.operations_summary(uuid) to authenticated;
