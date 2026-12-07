-- =====================================================================
-- 0046: chat interno da equipe (Atendimento › Equipe)
--  • canal Geral (todos da empresa) e um canal por setor
--  • conversas diretas entre duas pessoas e grupos
-- =====================================================================
create table if not exists public.team_threads (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  kind            text not null check (kind in ('general', 'sector', 'direct', 'group')),
  sector_id       uuid references public.sectors(id) on delete cascade,
  name            text check (name is null or length(name) <= 80),
  direct_key      text,   -- "uuid1:uuid2" (ordenado) para não duplicar conversa direta
  created_by      uuid references auth.users(id) on delete set null,
  last_message    text,
  last_author     uuid,
  last_message_at timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  unique (tenant_id, id)
);
create unique index if not exists team_threads_general_uq on public.team_threads (tenant_id) where kind = 'general';
create unique index if not exists team_threads_sector_uq on public.team_threads (tenant_id, sector_id) where kind = 'sector';
create unique index if not exists team_threads_direct_uq on public.team_threads (tenant_id, direct_key) where kind = 'direct';
create index if not exists team_threads_tenant_idx on public.team_threads (tenant_id, last_message_at desc);
create index if not exists team_threads_sector_idx on public.team_threads (sector_id);
create index if not exists team_threads_created_by_idx on public.team_threads (created_by);

create table if not exists public.team_members (
  thread_id uuid not null references public.team_threads(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id   uuid not null references auth.users(id) on delete cascade,
  primary key (thread_id, user_id)
);
create index if not exists team_members_user_idx on public.team_members (user_id, tenant_id);
create index if not exists team_members_tenant_idx on public.team_members (tenant_id);

create table if not exists public.team_reads (
  thread_id    uuid not null references public.team_threads(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (thread_id, user_id)
);
create index if not exists team_reads_user_idx on public.team_reads (user_id);

create table if not exists public.team_messages (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  thread_id  uuid not null references public.team_threads(id) on delete cascade,
  author_id  uuid references auth.users(id) on delete set null,
  body       text not null check (length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists team_messages_thread_idx on public.team_messages (thread_id, created_at desc);
create index if not exists team_messages_tenant_idx on public.team_messages (tenant_id);
create index if not exists team_messages_author_idx on public.team_messages (author_id);

-- quem participa: Geral = todos; setor = quem é do setor (dono/admin veem todos); direto/grupo = membros
create or replace function public.team_can_access(p_thread uuid)
returns boolean
as $$
  select exists (
    select 1 from public.team_threads t
      join public.memberships m on m.tenant_id = t.tenant_id and m.user_id = auth.uid()
     where t.id = p_thread and (
       t.kind = 'general'
       or (t.kind = 'sector' and (m.sector_id = t.sector_id or m.role in ('owner', 'admin')))
       or (t.kind in ('direct', 'group') and exists (select 1 from public.team_members tm where tm.thread_id = t.id and tm.user_id = auth.uid()))
     ))
$$ language sql stable security definer set search_path = '';
revoke all on function public.team_can_access(uuid) from public, anon;
grant execute on function public.team_can_access(uuid) to authenticated;

alter table public.team_threads enable row level security;
alter table public.team_members enable row level security;
alter table public.team_reads enable row level security;
alter table public.team_messages enable row level security;
revoke all on public.team_threads, public.team_members, public.team_reads, public.team_messages from anon;
revoke insert, update, delete on public.team_threads, public.team_members, public.team_reads, public.team_messages from authenticated;
drop policy if exists team_threads_select on public.team_threads;
drop policy if exists team_members_select on public.team_members;
drop policy if exists team_reads_select on public.team_reads;
drop policy if exists team_messages_select on public.team_messages;
create policy team_threads_select on public.team_threads for select to authenticated using (public.team_can_access(id));
create policy team_members_select on public.team_members for select to authenticated using (public.team_can_access(thread_id));
create policy team_reads_select on public.team_reads for select to authenticated using (user_id = auth.uid());
create policy team_messages_select on public.team_messages for select to authenticated using (public.team_can_access(thread_id));

-- cria o canal Geral e os canais dos setores (se faltarem) e devolve a caixa de entrada com não lidas
create or replace function public.team_inbox(p_tenant uuid)
returns json
as $$
declare me uuid := auth.uid();
begin
  if not public.is_member(p_tenant) then raise exception 'Sem acesso a esta empresa' using errcode = '42501'; end if;
  insert into public.team_threads (tenant_id, kind, name) values (p_tenant, 'general', 'Geral') on conflict do nothing;
  insert into public.team_threads (tenant_id, kind, sector_id, name)
  select p_tenant, 'sector', s.id, s.name from public.sectors s where s.tenant_id = p_tenant
     and not exists (select 1 from public.team_threads t where t.tenant_id = p_tenant and t.kind = 'sector' and t.sector_id = s.id);
  update public.team_threads t set name = s.name from public.sectors s where t.tenant_id = p_tenant and t.kind = 'sector' and s.id = t.sector_id and t.name is distinct from s.name;
  return (
    select coalesce(json_agg(x order by x.kind_order, x.last_message_at desc), '[]'::json) from (
      select t.id, t.kind, t.sector_id, t.name, t.last_message, t.last_author, t.last_message_at,
             case t.kind when 'general' then 0 when 'sector' then 1 else 2 end as kind_order,
             (select array_agg(tm.user_id) from public.team_members tm where tm.thread_id = t.id) as members,
             (select count(*) from public.team_messages msg where msg.thread_id = t.id and msg.author_id is distinct from me
                and msg.created_at > coalesce((select r.last_read_at from public.team_reads r where r.thread_id = t.id and r.user_id = me), '-infinity'::timestamptz))::int as unread
        from public.team_threads t where t.tenant_id = p_tenant and public.team_can_access(t.id)
    ) x);
end $$ language plpgsql security definer set search_path = '';
revoke all on function public.team_inbox(uuid) from public, anon;
grant execute on function public.team_inbox(uuid) to authenticated;

-- conversa direta com uma pessoa da empresa (abre a existente ou cria)
create or replace function public.team_open_direct(p_tenant uuid, p_user uuid)
returns uuid
as $$
declare me uuid := auth.uid(); k text; v uuid;
begin
  if not public.is_member(p_tenant) then raise exception 'Sem acesso a esta empresa' using errcode = '42501'; end if;
  if p_user is null or p_user = me then raise exception 'Escolha outra pessoa' using errcode = '22023'; end if;
  if not exists (select 1 from public.memberships where tenant_id = p_tenant and user_id = p_user) then raise exception 'Pessoa não é da equipe' using errcode = 'P0002'; end if;
  k := least(me::text, p_user::text) || ':' || greatest(me::text, p_user::text);
  select id into v from public.team_threads where tenant_id = p_tenant and kind = 'direct' and direct_key = k;
  if v is null then
    insert into public.team_threads (tenant_id, kind, direct_key, created_by) values (p_tenant, 'direct', k, me) returning id into v;
    insert into public.team_members (thread_id, tenant_id, user_id) values (v, p_tenant, me), (v, p_tenant, p_user);
  end if;
  return v;
end $$ language plpgsql security definer set search_path = '';
revoke all on function public.team_open_direct(uuid, uuid) from public, anon;
grant execute on function public.team_open_direct(uuid, uuid) to authenticated;

create or replace function public.team_create_group(p_tenant uuid, p_name text, p_users uuid[])
returns uuid
as $$
declare me uuid := auth.uid(); v uuid;
begin
  if not public.is_member(p_tenant) then raise exception 'Sem acesso a esta empresa' using errcode = '42501'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Dê um nome ao grupo' using errcode = '22023'; end if;
  if coalesce(array_length(p_users, 1), 0) = 0 then raise exception 'Escolha quem participa' using errcode = '22023'; end if;
  insert into public.team_threads (tenant_id, kind, name, created_by) values (p_tenant, 'group', left(trim(p_name), 80), me) returning id into v;
  insert into public.team_members (thread_id, tenant_id, user_id)
  select v, p_tenant, m.user_id from public.memberships m where m.tenant_id = p_tenant and (m.user_id = any(p_users) or m.user_id = me)
  on conflict do nothing;
  return v;
end $$ language plpgsql security definer set search_path = '';
revoke all on function public.team_create_group(uuid, text, uuid[]) from public, anon;
grant execute on function public.team_create_group(uuid, text, uuid[]) to authenticated;

create or replace function public.team_send(p_thread uuid, p_body text)
returns json
as $$
declare t public.team_threads; msg public.team_messages;
begin
  select * into t from public.team_threads where id = p_thread;
  if t.id is null or not public.team_can_access(p_thread) then raise exception 'Conversa não encontrada' using errcode = 'P0002'; end if;
  if coalesce(trim(p_body), '') = '' then raise exception 'Escreva a mensagem' using errcode = '22023'; end if;
  insert into public.team_messages (tenant_id, thread_id, author_id, body) values (t.tenant_id, t.id, auth.uid(), left(trim(p_body), 4000)) returning * into msg;
  update public.team_threads set last_message = left(msg.body, 200), last_author = auth.uid(), last_message_at = msg.created_at where id = t.id;
  insert into public.team_reads (thread_id, user_id, last_read_at) values (t.id, auth.uid(), msg.created_at)
  on conflict (thread_id, user_id) do update set last_read_at = excluded.last_read_at;
  return row_to_json(msg);
end $$ language plpgsql security definer set search_path = '';
revoke all on function public.team_send(uuid, text) from public, anon;
grant execute on function public.team_send(uuid, text) to authenticated;

create or replace function public.team_mark_read(p_thread uuid)
returns void
as $$
begin
  if not public.team_can_access(p_thread) then return; end if;
  insert into public.team_reads (thread_id, user_id, last_read_at) values (p_thread, auth.uid(), now())
  on conflict (thread_id, user_id) do update set last_read_at = now();
end $$ language plpgsql security definer set search_path = '';
revoke all on function public.team_mark_read(uuid) from public, anon;
grant execute on function public.team_mark_read(uuid) to authenticated;

-- total de não lidas da equipe (badge no menu)
create or replace function public.team_unread(p_tenant uuid)
returns int
as $$
  select coalesce(sum((select count(*) from public.team_messages msg where msg.thread_id = t.id and msg.author_id is distinct from auth.uid()
           and msg.created_at > coalesce((select r.last_read_at from public.team_reads r where r.thread_id = t.id and r.user_id = auth.uid()), '-infinity'::timestamptz))), 0)::int
    from public.team_threads t where t.tenant_id = p_tenant and public.team_can_access(t.id)
$$ language sql stable security definer set search_path = '';
revoke all on function public.team_unread(uuid) from public, anon;
grant execute on function public.team_unread(uuid) to authenticated;
