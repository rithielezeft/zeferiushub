-- =====================================================================
-- 0024: equipe sem depender do servidor (cadastro com senha), protocolo,
--       recibo e mensagens internas da OS, contato da plataforma
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Equipe: o dono/admin cadastra a pessoa já com senha
-- ---------------------------------------------------------------------
create or replace function public.team_admin_role(p_tenant uuid)
returns text
as $$
  select role::text from public.memberships where tenant_id = p_tenant and user_id = auth.uid() and role in ('owner', 'admin')
$$
language sql stable security definer set search_path = '';

create or replace function public.team_add_member(p_tenant uuid, p_email text, p_password text, p_full_name text, p_role text default 'member')
returns json
as $$
declare
  t public.tenants;
  v_email text := lower(trim(coalesce(p_email, '')));
  v_name text := nullif(trim(coalesce(p_full_name, '')), '');
  v_limit int;
  v_count int;
  v_uid uuid;
  v_new boolean := false;
begin
  if public.team_admin_role(p_tenant) is null and not public.is_platform_admin() then
    raise exception 'Só o dono ou um administrador pode cadastrar pessoas' using errcode = '42501';
  end if;
  if p_role not in ('admin', 'member') then raise exception 'Papel inválido' using errcode = '22023'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 200 then raise exception 'E-mail inválido' using errcode = '22023'; end if;
  if v_name is null then raise exception 'Informe o nome' using errcode = '22023'; end if;

  select * into t from public.tenants where id = p_tenant;
  if t.id is null then raise exception 'Empresa não encontrada' using errcode = 'P0002'; end if;
  if t.status in ('suspended', 'cancelled') then raise exception 'Empresa suspensa ou cancelada' using errcode = '42501'; end if;

  select coalesce((select user_limit from public.platform_plans where plan::text = t.plan::text), 1) into v_limit;
  select count(*) into v_count from public.memberships where tenant_id = p_tenant;
  if v_count >= v_limit then
    raise exception 'Seu plano permite até % usuário(s). Faça upgrade para adicionar mais.', v_limit using errcode = 'P0001';
  end if;

  select id into v_uid from auth.users where lower(email) = v_email and deleted_at is null limit 1;
  if v_uid is null then
    if length(coalesce(p_password, '')) < 8 then raise exception 'A senha precisa ter pelo menos 8 caracteres' using errcode = '22023'; end if;
    if length(p_password) > 72 then raise exception 'Senha longa demais (máximo 72 caracteres)' using errcode = '22023'; end if;
    v_uid := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token,
      email_change_token_new, email_change, email_change_token_current, phone_change, phone_change_token, reauthentication_token)
    values ('00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated', v_email,
      extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}'::jsonb, jsonb_build_object('full_name', v_name),
      now(), now(), '', '', '', '', '', '', '', '');
    insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), v_uid::text, v_uid, jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true), 'email', null, now(), now());
    v_new := true;
  elsif exists (select 1 from public.memberships where tenant_id = p_tenant and user_id = v_uid) then
    raise exception 'Esta pessoa já faz parte da empresa' using errcode = '23505';
  end if;

  insert into public.profiles (id, email, full_name) values (v_uid, v_email, v_name) on conflict (id) do nothing;
  insert into public.memberships (tenant_id, user_id, role) values (p_tenant, v_uid, p_role::public.member_role);
  return json_build_object('user_id', v_uid, 'email', v_email, 'created', v_new);
end $$
language plpgsql security definer set search_path = '';

-- troca a senha de quem só pertence a esta empresa (para não mexer em contas de outras empresas)
create or replace function public.team_set_password(p_tenant uuid, p_user uuid, p_password text)
returns void
as $$
declare r text := public.team_admin_role(p_tenant);
begin
  if r is null then raise exception 'Só o dono ou um administrador pode trocar senhas' using errcode = '42501'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'A senha precisa ter pelo menos 8 caracteres' using errcode = '22023'; end if;
  if length(p_password) > 72 then raise exception 'Senha longa demais (máximo 72 caracteres)' using errcode = '22023'; end if;
  if p_user = auth.uid() then raise exception 'Para a sua senha use Meu perfil' using errcode = '22023'; end if;
  if not exists (select 1 from public.memberships where tenant_id = p_tenant and user_id = p_user and role <> 'owner') then
    raise exception 'Pessoa não encontrada na equipe' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.memberships where user_id = p_user and tenant_id <> p_tenant)
     or exists (select 1 from public.profiles where id = p_user and is_platform_admin) then
    raise exception 'Esta pessoa também usa outra empresa: ela mesma deve trocar a senha em "Esqueci minha senha"' using errcode = '42501';
  end if;
  if r = 'admin' and exists (select 1 from public.memberships where tenant_id = p_tenant and user_id = p_user and role = 'admin') then
    raise exception 'Só o dono pode trocar a senha de um administrador' using errcode = '42501';
  end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now() where id = p_user;
end $$
language plpgsql security definer set search_path = '';

create or replace function public.team_set_role(p_tenant uuid, p_user uuid, p_role text)
returns void
as $$
begin
  if public.team_admin_role(p_tenant) is null then raise exception 'Só o dono ou um administrador pode mudar papéis' using errcode = '42501'; end if;
  if p_role not in ('admin', 'member') then raise exception 'Papel inválido' using errcode = '22023'; end if;
  if p_user = auth.uid() then raise exception 'Você não pode alterar o próprio papel' using errcode = '22023'; end if;
  if exists (select 1 from public.memberships where tenant_id = p_tenant and user_id = p_user and role = 'owner') then
    raise exception 'O papel do dono não pode ser alterado' using errcode = '42501';
  end if;
  update public.memberships set role = p_role::public.member_role where tenant_id = p_tenant and user_id = p_user;
  if not found then raise exception 'Pessoa não encontrada na equipe' using errcode = 'P0002'; end if;
end $$
language plpgsql security definer set search_path = '';

create or replace function public.team_remove_member(p_tenant uuid, p_user uuid)
returns void
as $$
declare r text := public.team_admin_role(p_tenant); target text;
begin
  if r is null then raise exception 'Só o dono ou um administrador pode remover pessoas' using errcode = '42501'; end if;
  select role::text into target from public.memberships where tenant_id = p_tenant and user_id = p_user;
  if target is null then raise exception 'Pessoa não encontrada na equipe' using errcode = 'P0002'; end if;
  if target = 'owner' then raise exception 'O dono não pode ser removido' using errcode = '42501'; end if;
  if target = 'admin' and r <> 'owner' then raise exception 'Só o dono pode remover administradores' using errcode = '42501'; end if;
  delete from public.memberships where tenant_id = p_tenant and user_id = p_user;
end $$
language plpgsql security definer set search_path = '';

-- ---------------------------------------------------------------------
-- 2) OS: protocolo, recibo e mensagens internas
-- ---------------------------------------------------------------------
alter table public.service_orders add column if not exists protocol text;
update public.service_orders
   set protocol = to_char(created_at at time zone 'America/Sao_Paulo', 'YYYYMMDDHH24MISS') || lpad(floor(random() * 1000)::int::text, 3, '0')
 where protocol is null;
alter table public.service_orders alter column protocol set default (to_char(now() at time zone 'America/Sao_Paulo', 'YYYYMMDDHH24MISS') || lpad(floor(random() * 1000)::int::text, 3, '0'));
alter table public.service_orders alter column protocol set not null;
create index if not exists service_orders_protocol_idx on public.service_orders (tenant_id, protocol);

alter table public.service_orders add column if not exists receipt_issued_at timestamptz;
alter table public.service_orders add column if not exists receipt_payer text check (receipt_payer is null or length(receipt_payer) <= 160);
alter table public.service_orders add column if not exists receipt_method text check (receipt_method is null or length(receipt_method) <= 60);
alter table public.service_orders add column if not exists receipt_notes text check (receipt_notes is null or length(receipt_notes) <= 2000);
alter table public.service_orders add column if not exists receipt_sent_at timestamptz;

create table if not exists public.order_notes (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  order_id   uuid not null,
  author_id  uuid default auth.uid() references auth.users(id) on delete set null,
  body       text not null check (length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  foreign key (tenant_id, order_id) references public.service_orders(tenant_id, id) on delete cascade
);
create index if not exists order_notes_order_idx on public.order_notes (tenant_id, order_id, created_at);
create index if not exists order_notes_author_idx on public.order_notes (author_id);
alter table public.order_notes enable row level security;
revoke all on public.order_notes from anon;
grant select, insert, delete on public.order_notes to authenticated;
drop policy if exists order_notes_select on public.order_notes;
create policy order_notes_select on public.order_notes for select to authenticated using (public.can_view(tenant_id, 'orders'));
drop policy if exists order_notes_insert on public.order_notes;
create policy order_notes_insert on public.order_notes for insert to authenticated
  with check (public.can_view(tenant_id, 'orders') and author_id = auth.uid());
drop policy if exists order_notes_delete on public.order_notes;
create policy order_notes_delete on public.order_notes for delete to authenticated
  using (author_id = auth.uid() or public.team_admin_role(tenant_id) is not null);

-- envia o recibo (texto) pelo WhatsApp da empresa e marca como enviado
create or replace function public.order_send_receipt(p_order uuid, p_text text)
returns json
as $$
declare o public.service_orders; v_phone text;
begin
  select * into o from public.service_orders where id = p_order;
  if o.id is null or not public.can_edit(o.tenant_id, 'orders') then raise exception 'OS não encontrada' using errcode = 'P0002'; end if;
  select coalesce(phone, phone2) into v_phone from public.clients where tenant_id = o.tenant_id and id = o.client_id;
  if public.wa_phone(v_phone) is null then raise exception 'O cliente não tem telefone de WhatsApp cadastrado' using errcode = '22023'; end if;
  perform public.wa_send(o.tenant_id, v_phone, left(p_text, 4000), null, '[]'::jsonb);
  update public.service_orders set receipt_sent_at = now(), receipt_issued_at = coalesce(receipt_issued_at, now()) where id = o.id;
  return json_build_object('sent', true);
end $$
language plpgsql security definer set search_path = '';

-- ---------------------------------------------------------------------
-- 3) Contato da plataforma (aparece para empresas suspensas)
-- ---------------------------------------------------------------------
alter table public.platform_settings add column if not exists support_phone text check (support_phone is null or length(support_phone) <= 40);
alter table public.platform_settings add column if not exists support_message text check (support_message is null or length(support_message) <= 600);

create or replace function public.get_support_contact()
returns json
as $$
  select json_build_object('whatsapp', support_whatsapp, 'email', support_email, 'phone', support_phone, 'message', support_message,
                           'brand', brand_name)
    from public.platform_settings where id
$$
language sql stable security definer set search_path = '';

create or replace function public.admin_set_support(p_whatsapp text, p_email text, p_phone text, p_message text)
returns json
as $$
begin
  if not public.is_platform_admin() then raise exception 'Apenas o admin da plataforma' using errcode = '42501'; end if;
  if nullif(trim(p_email), '') is not null and trim(p_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'E-mail inválido' using errcode = '22023'; end if;
  update public.platform_settings
     set support_whatsapp = nullif(regexp_replace(coalesce(p_whatsapp, ''), '\D', '', 'g'), ''),
         support_email = nullif(lower(trim(p_email)), ''),
         support_phone = nullif(trim(p_phone), ''),
         support_message = nullif(trim(p_message), ''),
         updated_at = now()
   where id;
  return public.get_support_contact();
end $$
language plpgsql security definer set search_path = '';

-- ---------------------------------------------------------------------
-- Permissões
-- ---------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['team_add_member(uuid, text, text, text, text)', 'team_set_password(uuid, uuid, text)', 'team_set_role(uuid, uuid, text)',
    'team_remove_member(uuid, uuid)', 'order_send_receipt(uuid, text)', 'admin_set_support(text, text, text, text)', 'get_support_contact()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  execute 'revoke all on function public.team_admin_role(uuid) from public, anon';
  execute 'grant execute on function public.team_admin_role(uuid) to authenticated';
end $$;
