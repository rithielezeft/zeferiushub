-- 0009_codes_types_costs_logo.sql — código único do cliente, tipos de atendimento/serviço
-- configuráveis, custos no fechamento da OS e logo da empresa.

-- ---------------------------------------------------------------------
-- Código sequencial do cliente por empresa (#000001)
-- ---------------------------------------------------------------------
alter table public.clients add column if not exists number integer;
with numbered as (
  select id, row_number() over (partition by tenant_id order by created_at, id) as n
  from public.clients where number is null
)
update public.clients c set number = n.n + coalesce((select max(number) from public.clients x where x.tenant_id = c.tenant_id), 0)
  from numbered n where n.id = c.id;
alter table public.clients alter column number set not null;
do $$ begin
  alter table public.clients add constraint clients_tenant_number_key unique (tenant_id, number);
exception when duplicate_object or duplicate_table then null; end $$;
drop trigger if exists clients_number on public.clients;
create trigger clients_number before insert on public.clients
  for each row execute function public.set_tenant_number();

-- ---------------------------------------------------------------------
-- Tipos de atendimento e de serviço (se a empresa não criar, valem os padrões do ramo)
-- ---------------------------------------------------------------------
create table if not exists public.order_types (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  kind       text not null check (kind in ('attendance', 'service')),
  name       text not null check (length(trim(name)) between 1 and 80),
  color      text not null default '#7c3aed' check (color ~ '^#[0-9a-fA-F]{6}$'),
  active     boolean not null default true,
  position   integer not null default 0,
  created_at timestamptz not null default now(),
  unique (tenant_id, kind, name)
);
create index if not exists order_types_tenant_idx on public.order_types (tenant_id, kind, position);
alter table public.order_types enable row level security;
revoke all on public.order_types from anon;
drop policy if exists order_types_select on public.order_types;
drop policy if exists order_types_write on public.order_types;
create policy order_types_select on public.order_types for select to authenticated using (public.is_member(tenant_id));
create policy order_types_write on public.order_types for all to authenticated
  using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]))
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));

-- ---------------------------------------------------------------------
-- OS: tipo de serviço e custos do fechamento
-- costs = [{"description","kind","qty","cost","price"}]  (cost = custo interno, price = cobrado do cliente)
-- ---------------------------------------------------------------------
alter table public.service_orders
  add column if not exists service_type text,
  add column if not exists costs jsonb not null default '[]'::jsonb check (jsonb_typeof(costs) = 'array'),
  add column if not exists closing_notes text;
create index if not exists service_orders_tenant_type_idx on public.service_orders (tenant_id, order_type);
create index if not exists service_orders_tenant_finished_idx on public.service_orders (tenant_id, finished_at);

-- ---------------------------------------------------------------------
-- Logo da empresa (imagem pequena em data URL; o app reduz para até 256 px)
-- ---------------------------------------------------------------------
alter table public.tenants add column if not exists logo text
  check (logo is null or (logo like 'data:image/%' and length(logo) <= 400000));
grant update (name, document, phone, email, address, segment, logo) on public.tenants to authenticated;

-- Link público do orçamento passa a mostrar a logo
create or replace function public.get_public_quote(p_token uuid)
returns json
as $$
  select json_build_object(
    'quote', json_build_object(
      'number', q.number, 'title', q.title, 'status',
        case when q.status = 'sent' and q.valid_until < current_date then 'expired' else q.status::text end,
      'total', q.total, 'discount', q.discount, 'valid_until', q.valid_until, 'notes', q.notes,
      'created_at', q.created_at, 'approved_at', q.approved_at, 'rejected_at', q.rejected_at),
    'company', json_build_object('name', t.name, 'phone', t.phone, 'email', t.email, 'document', t.document, 'address', t.address, 'logo', t.logo),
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

revoke all on function public.get_public_quote(uuid) from public;
grant execute on function public.get_public_quote(uuid) to anon, authenticated;
