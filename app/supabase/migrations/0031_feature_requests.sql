-- =====================================================================
-- 0031: sugestões de melhoria — qualquer usuário pede, o dono da
-- plataforma vê todas, responde e acompanha a situação
-- =====================================================================
create table if not exists public.feature_requests (
  id            uuid primary key default gen_random_uuid(),
  number        integer generated always as identity,
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  user_id       uuid default auth.uid() references auth.users(id) on delete set null,
  title         text not null check (length(trim(title)) between 3 and 120),
  description   text not null check (length(trim(description)) between 10 and 4000),
  category      text not null default 'melhoria' check (category in ('nova_funcao', 'melhoria', 'problema', 'outro')),
  module        text check (module is null or length(module) <= 40),
  image         text check (image is null or (length(image) <= 400000 and image like 'data:image/%')),
  status        text not null default 'new' check (status in ('new', 'review', 'planned', 'doing', 'done', 'declined')),
  user_unread   boolean not null default false,
  admin_unread  boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  last_message_at timestamptz not null default now()
);
create index if not exists feature_requests_tenant_idx on public.feature_requests (tenant_id, created_at desc);
create index if not exists feature_requests_user_idx on public.feature_requests (user_id);
create index if not exists feature_requests_status_idx on public.feature_requests (status, last_message_at desc);

create table if not exists public.feature_request_messages (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references public.feature_requests(id) on delete cascade,
  author_id   uuid default auth.uid() references auth.users(id) on delete set null,
  from_admin  boolean not null default false,
  body        text not null check (length(trim(body)) between 1 and 4000),
  created_at  timestamptz not null default now()
);
create index if not exists feature_request_messages_req_idx on public.feature_request_messages (request_id, created_at);
create index if not exists feature_request_messages_author_idx on public.feature_request_messages (author_id);

-- quem pode ver um pedido: o autor, o dono/administrador da empresa e o administrador da plataforma
create or replace function public.can_see_feature_request(p_tenant uuid, p_user uuid)
returns boolean
as $$ select public.is_platform_admin() or p_user = auth.uid() or public.has_role(p_tenant, array['owner','admin']::public.member_role[]) $$
language sql stable security definer set search_path = '';
revoke all on function public.can_see_feature_request(uuid, uuid) from public, anon;
grant execute on function public.can_see_feature_request(uuid, uuid) to authenticated;

alter table public.feature_requests enable row level security;
alter table public.feature_request_messages enable row level security;
revoke all on public.feature_requests, public.feature_request_messages from anon, authenticated;
grant select on public.feature_requests, public.feature_request_messages to authenticated;
drop policy if exists feature_requests_select on public.feature_requests;
create policy feature_requests_select on public.feature_requests for select to authenticated
  using (public.can_see_feature_request(tenant_id, user_id));
drop policy if exists feature_request_messages_select on public.feature_request_messages;
create policy feature_request_messages_select on public.feature_request_messages for select to authenticated
  using (exists (select 1 from public.feature_requests r where r.id = request_id and public.can_see_feature_request(r.tenant_id, r.user_id)));

-- enviar pedido (qualquer pessoa da empresa)
create or replace function public.submit_feature_request(p_tenant uuid, p_title text, p_description text, p_category text default 'melhoria',
                                                         p_module text default null, p_image text default null)
returns json
as $$
declare r public.feature_requests;
begin
  if not public.is_member(p_tenant) then raise exception 'Você não faz parte desta empresa' using errcode = '42501'; end if;
  if (select count(*) from public.feature_requests where user_id = auth.uid() and created_at > now() - interval '1 day') >= 15 then
    raise exception 'Você já enviou muitas sugestões hoje. Tente amanhã.' using errcode = '54000';
  end if;
  if length(trim(coalesce(p_title, ''))) < 3 then raise exception 'Escreva um título para a sugestão' using errcode = '22023'; end if;
  if length(trim(coalesce(p_description, ''))) < 10 then raise exception 'Explique um pouco mais o que você precisa' using errcode = '22023'; end if;
  insert into public.feature_requests (tenant_id, title, description, category, module, image)
  values (p_tenant, left(trim(p_title), 120), left(trim(p_description), 4000),
          case when p_category in ('nova_funcao', 'melhoria', 'problema', 'outro') then p_category else 'melhoria' end,
          left(nullif(trim(p_module), ''), 40), nullif(p_image, ''))
  returning * into r;
  return row_to_json(r);
end $$
language plpgsql security definer set search_path = '';

-- responder na conversa do pedido (autor, dono da empresa ou administrador da plataforma)
create or replace function public.reply_feature_request(p_request uuid, p_body text)
returns json
as $$
declare r public.feature_requests; m public.feature_request_messages; v_admin boolean;
begin
  select * into r from public.feature_requests where id = p_request;
  if r.id is null or not public.can_see_feature_request(r.tenant_id, r.user_id) then raise exception 'Sugestão não encontrada' using errcode = 'P0002'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 then raise exception 'Escreva a mensagem' using errcode = '22023'; end if;
  v_admin := public.is_platform_admin();
  insert into public.feature_request_messages (request_id, from_admin, body) values (r.id, v_admin, left(trim(p_body), 4000)) returning * into m;
  update public.feature_requests
     set last_message_at = now(), updated_at = now(),
         user_unread = case when v_admin then true else user_unread end,
         admin_unread = case when v_admin then false else true end,
         status = case when v_admin and status = 'new' then 'review' else status end
   where id = r.id;
  return row_to_json(m);
end $$
language plpgsql security definer set search_path = '';

-- mudar a situação (só administrador da plataforma), com resposta opcional
create or replace function public.admin_set_feature_request(p_request uuid, p_status text, p_reply text default null)
returns json
as $$
declare r public.feature_requests; v_label text;
begin
  if not public.is_platform_admin() then raise exception 'Só o administrador da plataforma' using errcode = '42501'; end if;
  if p_status not in ('new', 'review', 'planned', 'doing', 'done', 'declined') then raise exception 'Situação inválida' using errcode = '22023'; end if;
  select * into r from public.feature_requests where id = p_request for update;
  if r.id is null then raise exception 'Sugestão não encontrada' using errcode = 'P0002'; end if;
  if r.status <> p_status then
    v_label := case p_status when 'new' then 'Recebida' when 'review' then 'Em análise' when 'planned' then 'Planejada'
                 when 'doing' then 'Em desenvolvimento' when 'done' then 'Concluída' else 'Não será feita agora' end;
    insert into public.feature_request_messages (request_id, from_admin, body)
    values (r.id, true, format('Situação alterada para "%s".', v_label) || coalesce(E'\n\n' || nullif(trim(p_reply), ''), ''));
  elsif nullif(trim(p_reply), '') is not null then
    insert into public.feature_request_messages (request_id, from_admin, body) values (r.id, true, left(trim(p_reply), 4000));
  end if;
  update public.feature_requests set status = p_status, updated_at = now(), admin_unread = false,
         user_unread = case when r.status <> p_status or nullif(trim(p_reply), '') is not null then true else user_unread end,
         last_message_at = case when r.status <> p_status or nullif(trim(p_reply), '') is not null then now() else last_message_at end
   where id = r.id returning * into r;
  return row_to_json(r);
end $$
language plpgsql security definer set search_path = '';

-- marcar como lido (quem abriu a conversa)
create or replace function public.read_feature_request(p_request uuid)
returns void
as $$
declare r public.feature_requests;
begin
  select * into r from public.feature_requests where id = p_request;
  if r.id is null or not public.can_see_feature_request(r.tenant_id, r.user_id) then return; end if;
  if public.is_platform_admin() then update public.feature_requests set admin_unread = false where id = r.id; end if;
  if r.user_id = auth.uid() then update public.feature_requests set user_unread = false where id = r.id; end if;
end $$
language plpgsql security definer set search_path = '';

-- contadores para o menu
create or replace function public.feature_request_counts()
returns json
as $$
  select json_build_object(
    'my_unread', (select count(*) from public.feature_requests where user_id = auth.uid() and user_unread),
    'admin_unread', case when public.is_platform_admin() then (select count(*) from public.feature_requests where admin_unread) else 0 end,
    'admin_new', case when public.is_platform_admin() then (select count(*) from public.feature_requests where status = 'new') else 0 end)
$$
language sql stable security definer set search_path = '';

-- lista do administrador: todas as empresas, com nome da empresa e de quem pediu
create or replace function public.admin_feature_requests()
returns json
as $$
begin
  if not public.is_platform_admin() then raise exception 'Só o administrador da plataforma' using errcode = '42501'; end if;
  return coalesce((select json_agg(json_build_object(
      'id', r.id, 'number', r.number, 'title', r.title, 'description', r.description, 'category', r.category, 'module', r.module,
      'image', r.image, 'status', r.status, 'admin_unread', r.admin_unread, 'created_at', r.created_at, 'last_message_at', r.last_message_at,
      'tenant_id', r.tenant_id, 'tenant', t.name, 'plan', t.plan, 'segment', t.segment,
      'author', coalesce(p.full_name, p.email), 'email', p.email,
      'messages', (select count(*) from public.feature_request_messages m where m.request_id = r.id)
    ) order by r.admin_unread desc, r.last_message_at desc)
    from public.feature_requests r join public.tenants t on t.id = r.tenant_id left join public.profiles p on p.id = r.user_id), '[]'::json);
end $$
language plpgsql stable security definer set search_path = '';

do $$
declare f text;
begin
  foreach f in array array['submit_feature_request(uuid, text, text, text, text, text)', 'reply_feature_request(uuid, text)',
    'admin_set_feature_request(uuid, text, text)', 'read_feature_request(uuid)', 'feature_request_counts()', 'admin_feature_requests()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
