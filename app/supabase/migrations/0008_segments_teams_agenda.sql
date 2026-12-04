-- 0008_segments_teams_agenda.sql — ramo de atividade, setores, equipes, técnicos,
-- bens do cliente (veículos/equipamentos/imóveis/instalações), campos por ramo na OS e notas da agenda.

-- ---------------------------------------------------------------------
-- Ramo de atividade da empresa
-- ---------------------------------------------------------------------
alter table public.tenants add column if not exists segment text not null default 'geral'
  check (segment in ('geral','oficina','eletrica','hidraulica','refrigeracao','internet','assistencia','salao','construcao'));
grant update (name, document, phone, email, address, segment) on public.tenants to authenticated;

drop function if exists public.create_tenant(text, text);
create or replace function public.create_tenant(p_name text, p_document text default null, p_segment text default 'geral')
returns uuid
as $$
declare v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  insert into public.tenants (name, document, created_by, protected, segment)
  values (trim(p_name), nullif(trim(p_document), ''), auth.uid(), public.is_platform_admin(), coalesce(nullif(p_segment, ''), 'geral'))
  returning id into v_id;
  insert into public.memberships (tenant_id, user_id, role) values (v_id, auth.uid(), 'owner');
  return v_id;
end $$
language plpgsql security definer set search_path = '';

-- ---------------------------------------------------------------------
-- Setores e equipes internas
-- ---------------------------------------------------------------------
create table if not exists public.sectors (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  name       text not null check (length(trim(name)) between 1 and 80),
  color      text not null default '#2f6fed' check (color ~ '^#[0-9a-fA-F]{6}$'),
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, name)
);

create table if not exists public.teams (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  sector_id  uuid,
  name       text not null check (length(trim(name)) between 1 and 80),
  color      text not null default '#7c3aed' check (color ~ '^#[0-9a-fA-F]{6}$'),
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, name),
  foreign key (tenant_id, sector_id) references public.sectors(tenant_id, id) on delete set null (sector_id)
);
create index if not exists teams_tenant_sector_idx on public.teams (tenant_id, sector_id);

-- Dados de equipe no vínculo do usuário (todo usuário tem e-mail, via auth.users)
alter table public.memberships
  add column if not exists is_technician boolean not null default false,
  add column if not exists job_title text,
  add column if not exists color text check (color is null or color ~ '^#[0-9a-fA-F]{6}$'),
  add column if not exists sector_id uuid,
  add column if not exists team_id uuid;
do $$ begin
  alter table public.memberships add constraint memberships_sector_fkey
    foreign key (tenant_id, sector_id) references public.sectors(tenant_id, id) on delete set null (sector_id);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.memberships add constraint memberships_team_fkey
    foreign key (tenant_id, team_id) references public.teams(tenant_id, id) on delete set null (team_id);
exception when duplicate_object then null; end $$;
create index if not exists memberships_tenant_sector_idx on public.memberships (tenant_id, sector_id);
create index if not exists memberships_tenant_team_idx on public.memberships (tenant_id, team_id);

alter table public.sectors enable row level security;
alter table public.teams enable row level security;
revoke all on public.sectors, public.teams from anon;

drop policy if exists sectors_select on public.sectors;
drop policy if exists sectors_write on public.sectors;
create policy sectors_select on public.sectors for select to authenticated using (public.is_member(tenant_id));
create policy sectors_write on public.sectors for all to authenticated
  using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]))
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));

drop policy if exists teams_select on public.teams;
drop policy if exists teams_write on public.teams;
create policy teams_select on public.teams for select to authenticated using (public.is_member(tenant_id));
create policy teams_write on public.teams for all to authenticated
  using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]))
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));

-- Dono/admin edita setor, equipe, cargo, cor e se a pessoa é técnico
create or replace function public.update_member_profile(
  p_tenant uuid, p_user uuid, p_sector uuid, p_team uuid, p_job_title text, p_is_technician boolean, p_color text)
returns void
as $$
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then
    raise exception 'Apenas o dono ou administradores da empresa' using errcode = '42501';
  end if;
  update public.memberships
     set sector_id = p_sector,
         team_id = p_team,
         job_title = left(nullif(trim(p_job_title), ''), 80),
         is_technician = coalesce(p_is_technician, false),
         color = nullif(p_color, '')
   where tenant_id = p_tenant and user_id = p_user;
  if not found then raise exception 'Membro não encontrado' using errcode = 'P0002'; end if;
end $$
language plpgsql security definer set search_path = '';

-- ---------------------------------------------------------------------
-- Bens do cliente: veículos, equipamentos, imóveis, instalações (campos por ramo em jsonb)
-- ---------------------------------------------------------------------
create table if not exists public.client_assets (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  client_id  uuid not null,
  kind       text not null check (kind in ('vehicle','equipment','property','installation')),
  title      text not null check (length(trim(title)) between 1 and 160),
  data       jsonb not null default '{}'::jsonb,
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, client_id) references public.clients(tenant_id, id) on delete cascade
);
create index if not exists client_assets_tenant_client_idx on public.client_assets (tenant_id, client_id);
create index if not exists client_assets_title_idx on public.client_assets (tenant_id, lower(title));
alter table public.client_assets enable row level security;
revoke all on public.client_assets from anon;

-- ---------------------------------------------------------------------
-- OS: tipo, bem atendido, equipe e campos do ramo
-- ---------------------------------------------------------------------
alter table public.service_orders
  add column if not exists order_type text,
  add column if not exists asset_id uuid,
  add column if not exists team_id uuid,
  add column if not exists custom jsonb not null default '{}'::jsonb;
do $$ begin
  alter table public.service_orders add constraint service_orders_asset_fkey
    foreign key (tenant_id, asset_id) references public.client_assets(tenant_id, id) on delete set null (asset_id);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.service_orders add constraint service_orders_team_fkey
    foreign key (tenant_id, team_id) references public.teams(tenant_id, id) on delete set null (team_id);
exception when duplicate_object then null; end $$;
create index if not exists service_orders_tenant_asset_idx on public.service_orders (tenant_id, asset_id);
create index if not exists service_orders_tenant_team_idx on public.service_orders (tenant_id, team_id);
create index if not exists service_orders_tenant_scheduled_idx on public.service_orders (tenant_id, scheduled_at);

alter table public.appointments add column if not exists team_id uuid;
do $$ begin
  alter table public.appointments add constraint appointments_team_fkey
    foreign key (tenant_id, team_id) references public.teams(tenant_id, id) on delete set null (team_id);
exception when duplicate_object then null; end $$;
create index if not exists appointments_tenant_team_idx on public.appointments (tenant_id, team_id);

-- ---------------------------------------------------------------------
-- Notas do dia na agenda (ex.: "Uba — não marcar mais nada"), por técnico ou geral
-- ---------------------------------------------------------------------
create table if not exists public.calendar_notes (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  day         date not null,
  text        text not null check (length(trim(text)) between 1 and 500),
  color       text check (color is null or color ~ '^#[0-9a-fA-F]{6}$'),
  assigned_to uuid references auth.users(id) on delete cascade,
  team_id     uuid,
  created_by  uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  foreign key (tenant_id, team_id) references public.teams(tenant_id, id) on delete cascade
);
create index if not exists calendar_notes_tenant_day_idx on public.calendar_notes (tenant_id, day);
create index if not exists calendar_notes_assigned_idx on public.calendar_notes (assigned_to);
create index if not exists calendar_notes_created_by_idx on public.calendar_notes (created_by);
create index if not exists calendar_notes_team_idx on public.calendar_notes (tenant_id, team_id);
alter table public.calendar_notes enable row level security;
revoke all on public.calendar_notes from anon;

-- Políticas por módulo (mesmo padrão da 0005)
do $$
declare r record;
begin
  for r in select * from (values ('client_assets', 'clients'), ('calendar_notes', 'agenda')) as v(tbl, module) loop
    execute format('drop policy if exists %1$s_select on public.%1$I', r.tbl);
    execute format('drop policy if exists %1$s_insert on public.%1$I', r.tbl);
    execute format('drop policy if exists %1$s_update on public.%1$I', r.tbl);
    execute format('drop policy if exists %1$s_delete on public.%1$I', r.tbl);
    execute format('create policy %1$s_select on public.%1$I for select to authenticated using (public.can_view(tenant_id, %2$L))', r.tbl, r.module);
    execute format('create policy %1$s_insert on public.%1$I for insert to authenticated with check (public.can_edit(tenant_id, %2$L))', r.tbl, r.module);
    execute format('create policy %1$s_update on public.%1$I for update to authenticated using (public.can_edit(tenant_id, %2$L)) with check (public.can_edit(tenant_id, %2$L))', r.tbl, r.module);
    execute format('create policy %1$s_delete on public.%1$I for delete to authenticated using (public.can_edit(tenant_id, %2$L))', r.tbl, r.module);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Privilégios
-- ---------------------------------------------------------------------
revoke all on function public.create_tenant(text, text, text) from public, anon;
revoke all on function public.update_member_profile(uuid, uuid, uuid, uuid, text, boolean, text) from public, anon;
grant execute on function public.create_tenant(text, text, text) to authenticated;
grant execute on function public.update_member_profile(uuid, uuid, uuid, uuid, text, boolean, text) to authenticated;
