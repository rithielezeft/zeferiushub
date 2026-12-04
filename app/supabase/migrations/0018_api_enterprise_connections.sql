-- 0018 — API para o plano Empresarial e conexões externas
--  • platform_plans.api_access: o admin da plataforma escolhe quais planos têm API (padrão: só Empresarial)
--  • chaves de API com permissões (escopos), validade e IPs permitidos; guardamos só o hash
--  • "Aceitar conexões de outras aplicações": outra aplicação pede acesso com o código de conexão da empresa,
--    o dono aprova e a chave é entregue uma única vez para a aplicação
--  • webhooks: a empresa cadastra URLs que recebem eventos (assinados com HMAC pelo backend)

alter table public.platform_plans add column if not exists api_access boolean not null default false;
update public.platform_plans set api_access = true where plan = 'empresarial';
update public.platform_plans set features = features || array['API e conexões com outros sistemas']
 where plan = 'empresarial' and not ('API e conexões com outros sistemas' = any(features));

alter table public.tenants add column if not exists api_accept_connections boolean not null default false;
alter table public.tenants add column if not exists connect_code text;
create unique index if not exists tenants_connect_code_uq on public.tenants (connect_code) where connect_code is not null;

create or replace function public.tenant_has_api(p_tenant uuid)
returns boolean
as $$
  select exists (
    select 1 from public.tenants t
     where t.id = p_tenant and t.status not in ('suspended', 'cancelled')
       and (t.protected or exists (select 1 from public.platform_plans p where p.plan::text = t.plan::text and p.api_access)))
$$
language sql stable security definer set search_path = '';

create or replace function public.api_scopes_valid(p text[])
returns boolean
as $$
  select coalesce(array_length(p, 1), 0) between 1 and 20 and p <@ array[
    'clients:read', 'clients:write', 'orders:read', 'orders:write', 'products:read', 'products:write',
    'sales:read', 'finance:read', 'contracts:read', 'quotes:read']::text[]
$$
language sql immutable set search_path = '';

-- ---------------------------------------------------------------- chaves
create table if not exists public.api_keys (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  name         text not null check (length(trim(name)) between 1 and 80),
  prefix       text not null,
  key_hash     text not null unique,
  scopes       text[] not null default array['clients:read']::text[] check (public.api_scopes_valid(scopes)),
  allowed_ips  text[] not null default '{}' check (coalesce(array_length(allowed_ips, 1), 0) <= 20),
  source       text not null default 'manual' check (source in ('manual', 'connection')),
  connection_id uuid,
  expires_at   timestamptz,
  created_by   uuid default auth.uid() references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  last_ip      text,
  revoked_at   timestamptz
);
create index if not exists api_keys_tenant_idx on public.api_keys (tenant_id);
create index if not exists api_keys_created_by_idx on public.api_keys (created_by);
alter table public.api_keys enable row level security;
revoke all on public.api_keys from anon, authenticated;
grant select (id, tenant_id, name, prefix, scopes, allowed_ips, source, connection_id, expires_at, created_by, created_at, last_used_at, last_ip, revoked_at)
  on public.api_keys to authenticated;
drop policy if exists api_keys_select on public.api_keys;
create policy api_keys_select on public.api_keys for select to authenticated using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));

create or replace function public.api_new_key(p_tenant uuid, p_name text, p_scopes text[], p_ips text[], p_expires timestamptz,
                                              p_source text, p_connection uuid, p_by uuid)
returns json
as $$
declare v_key text := 'zh_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''); k public.api_keys;
begin
  insert into public.api_keys (tenant_id, name, prefix, key_hash, scopes, allowed_ips, source, connection_id, expires_at, created_by)
  values (p_tenant, left(trim(p_name), 80), left(v_key, 10), encode(sha256(convert_to(v_key, 'UTF8')), 'hex'),
          (select array_agg(distinct s order by s) from unnest(p_scopes) s),
          coalesce((select array_agg(distinct trim(i)) from unnest(p_ips) i where trim(i) <> ''), '{}'),
          p_source, p_connection, p_expires, p_by)
  returning * into k;
  return json_build_object('id', k.id, 'name', k.name, 'prefix', k.prefix, 'scopes', k.scopes, 'key', v_key);
end $$
language plpgsql security definer set search_path = '';

drop function if exists public.create_api_key(uuid, text);
create or replace function public.create_api_key(p_tenant uuid, p_name text, p_scopes text[], p_allowed_ips text[] default '{}', p_expires_days integer default null)
returns json
as $$
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then raise exception 'Apenas o dono ou administradores' using errcode = '42501'; end if;
  if not public.tenant_has_api(p_tenant) then raise exception 'A API está disponível no plano Empresarial' using errcode = '42501'; end if;
  if not public.api_scopes_valid(p_scopes) then raise exception 'Escolha ao menos uma permissão válida' using errcode = '22023'; end if;
  if (select count(*) from public.api_keys where tenant_id = p_tenant and revoked_at is null) >= 20 then
    raise exception 'Limite de 20 chaves ativas' using errcode = '22023';
  end if;
  return public.api_new_key(p_tenant, p_name, p_scopes, p_allowed_ips,
    case when p_expires_days is not null and p_expires_days > 0 then now() + make_interval(days => least(p_expires_days, 3650)) end,
    'manual', null, auth.uid());
end $$
language plpgsql security definer set search_path = '';

create or replace function public.revoke_api_key(p_key uuid)
returns void
as $$
begin
  update public.api_keys set revoked_at = now()
   where id = p_key and revoked_at is null and public.has_role(tenant_id, array['owner','admin']::public.member_role[]);
  if not found then raise exception 'Chave não encontrada' using errcode = 'P0002'; end if;
end $$
language plpgsql security definer set search_path = '';

-- Usada só pelo backend (secret key): valida a chave recebida no header e devolve a empresa e as permissões
create or replace function public.api_authenticate(p_key text, p_ip text default null)
returns json
as $$
declare k public.api_keys;
begin
  select * into k from public.api_keys where key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex');
  if k.id is null or k.revoked_at is not null or (k.expires_at is not null and k.expires_at < now()) then return null; end if;
  if not public.tenant_has_api(k.tenant_id) then return json_build_object('error', 'plan'); end if;
  if coalesce(array_length(k.allowed_ips, 1), 0) > 0 and not (coalesce(p_ip, '') = any(k.allowed_ips)) then return json_build_object('error', 'ip'); end if;
  if k.last_used_at is null or k.last_used_at < now() - interval '1 minute' or k.last_ip is distinct from p_ip then
    update public.api_keys set last_used_at = now(), last_ip = left(p_ip, 60) where id = k.id;
  end if;
  return json_build_object('key_id', k.id, 'tenant_id', k.tenant_id, 'scopes', k.scopes, 'name', k.name);
end $$
language plpgsql security definer set search_path = '';

-- ---------------------------------------------------- conexões externas
create or replace function public.set_api_connections(p_tenant uuid, p_accept boolean, p_regenerate boolean default false)
returns json
as $$
declare t public.tenants;
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then raise exception 'Apenas o dono ou administradores' using errcode = '42501'; end if;
  if p_accept and not public.tenant_has_api(p_tenant) then raise exception 'Conexões externas estão disponíveis no plano Empresarial' using errcode = '42501'; end if;
  update public.tenants
     set api_accept_connections = coalesce(p_accept, false),
         connect_code = case when p_regenerate or (p_accept and connect_code is null)
                             then 'ZH-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4))
                             else connect_code end
   where id = p_tenant returning * into t;
  return json_build_object('accept', t.api_accept_connections, 'connect_code', t.connect_code, 'has_api', public.tenant_has_api(p_tenant));
end $$
language plpgsql security definer set search_path = '';

create or replace function public.get_api_settings(p_tenant uuid)
returns json
as $$
  select case when public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then
    json_build_object('accept', t.api_accept_connections, 'connect_code', t.connect_code, 'has_api', public.tenant_has_api(p_tenant), 'plan', t.plan)
  end from public.tenants t where t.id = p_tenant
$$
language sql stable security definer set search_path = '';

create table if not exists public.api_connections (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  app_name      text not null check (length(trim(app_name)) between 2 and 80),
  app_url       text check (app_url is null or app_url ~ '^https://'),
  contact_email text,
  scopes        text[] not null check (public.api_scopes_valid(scopes)),
  status        text not null default 'pending' check (status in ('pending', 'approved', 'denied', 'revoked', 'expired')),
  poll_hash     text not null,
  pending_key   text,               -- chave em texto só até a aplicação buscar (uma vez); só o backend lê
  claimed_at    timestamptz,
  decided_by    uuid references auth.users(id) on delete set null,
  decided_at    timestamptz,
  requested_ip  text,
  created_at    timestamptz not null default now()
);
create index if not exists api_connections_tenant_idx on public.api_connections (tenant_id, created_at desc);
create index if not exists api_connections_decided_by_idx on public.api_connections (decided_by);
alter table public.api_connections enable row level security;
revoke all on public.api_connections from anon, authenticated;
grant select (id, tenant_id, app_name, app_url, contact_email, scopes, status, claimed_at, decided_by, decided_at, requested_ip, created_at)
  on public.api_connections to authenticated;
drop policy if exists api_connections_select on public.api_connections;
create policy api_connections_select on public.api_connections for select to authenticated using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));
do $$ begin
  alter table public.api_keys add constraint api_keys_connection_fkey foreign key (connection_id) references public.api_connections(id) on delete set null;
exception when duplicate_object then null; end $$;
create index if not exists api_keys_connection_idx on public.api_keys (connection_id);

-- backend: outra aplicação pede acesso com o código da empresa; devolve o id e um segredo de consulta
create or replace function public.api_connection_request(p_code text, p_app_name text, p_app_url text, p_email text, p_scopes text[], p_ip text)
returns json
as $$
declare t public.tenants; c public.api_connections; v_secret text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  select * into t from public.tenants where connect_code = upper(trim(coalesce(p_code, '')));
  if t.id is null or not t.api_accept_connections or not public.tenant_has_api(t.id) then
    raise exception 'Código inválido ou a empresa não aceita conexões' using errcode = 'P0002';
  end if;
  if not public.api_scopes_valid(p_scopes) then raise exception 'Permissões inválidas' using errcode = '22023'; end if;
  if (select count(*) from public.api_connections where tenant_id = t.id and status = 'pending') >= 10 then
    raise exception 'Muitos pedidos pendentes para esta empresa' using errcode = '22023';
  end if;
  if (select count(*) from public.api_connections where requested_ip = p_ip and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'Muitos pedidos, tente mais tarde' using errcode = '22023';
  end if;
  insert into public.api_connections (tenant_id, app_name, app_url, contact_email, scopes, poll_hash, requested_ip)
  values (t.id, trim(p_app_name), nullif(trim(p_app_url), ''), left(nullif(trim(p_email), ''), 160), p_scopes,
          encode(sha256(convert_to(v_secret, 'UTF8')), 'hex'), left(p_ip, 60))
  returning * into c;
  return json_build_object('request_id', c.id, 'poll_secret', v_secret, 'status', c.status, 'company', t.name);
end $$
language plpgsql security definer set search_path = '';

-- backend: a aplicação consulta o pedido; se aprovado, recebe a chave uma única vez
create or replace function public.api_connection_poll(p_id uuid, p_secret text)
returns json
as $$
declare c public.api_connections; v_key text;
begin
  select * into c from public.api_connections where id = p_id and poll_hash = encode(sha256(convert_to(coalesce(p_secret, ''), 'UTF8')), 'hex');
  if c.id is null then raise exception 'Pedido não encontrado' using errcode = 'P0002'; end if;
  if c.status = 'pending' and c.created_at < now() - interval '7 days' then
    update public.api_connections set status = 'expired' where id = c.id; c.status := 'expired';
  end if;
  if c.status = 'approved' and c.pending_key is not null then
    v_key := c.pending_key;
    update public.api_connections set pending_key = null, claimed_at = now() where id = c.id;
  end if;
  return json_build_object('status', c.status, 'scopes', c.scopes, 'api_key', v_key, 'claimed', c.claimed_at is not null or v_key is not null);
end $$
language plpgsql security definer set search_path = '';

create or replace function public.decide_api_connection(p_id uuid, p_approve boolean, p_scopes text[] default null)
returns json
as $$
declare c public.api_connections; k json;
begin
  select * into c from public.api_connections where id = p_id;
  if c.id is null or not public.has_role(c.tenant_id, array['owner','admin']::public.member_role[]) then raise exception 'Pedido não encontrado' using errcode = 'P0002'; end if;
  if c.status <> 'pending' then raise exception 'Este pedido já foi decidido' using errcode = '22023'; end if;
  if not p_approve then
    update public.api_connections set status = 'denied', decided_by = auth.uid(), decided_at = now() where id = c.id;
    return json_build_object('status', 'denied');
  end if;
  if not public.tenant_has_api(c.tenant_id) then raise exception 'A API está disponível no plano Empresarial' using errcode = '42501'; end if;
  -- quem aprova pode reduzir as permissões pedidas, nunca aumentar
  if p_scopes is not null then
    if not public.api_scopes_valid(p_scopes) or not (p_scopes <@ c.scopes) then raise exception 'Permissões inválidas' using errcode = '22023'; end if;
  end if;
  k := public.api_new_key(c.tenant_id, 'Conexão: ' || c.app_name, coalesce(p_scopes, c.scopes), '{}', null, 'connection', c.id, auth.uid());
  update public.api_connections set status = 'approved', scopes = coalesce(p_scopes, c.scopes), pending_key = k->>'key',
         decided_by = auth.uid(), decided_at = now() where id = c.id;
  return json_build_object('status', 'approved', 'prefix', k->>'prefix');
end $$
language plpgsql security definer set search_path = '';

create or replace function public.revoke_api_connection(p_id uuid)
returns void
as $$
declare c public.api_connections;
begin
  select * into c from public.api_connections where id = p_id;
  if c.id is null or not public.has_role(c.tenant_id, array['owner','admin']::public.member_role[]) then raise exception 'Conexão não encontrada' using errcode = 'P0002'; end if;
  update public.api_connections set status = 'revoked', pending_key = null where id = c.id;
  update public.api_keys set revoked_at = now() where connection_id = c.id and revoked_at is null;
end $$
language plpgsql security definer set search_path = '';

-- ---------------------------------------------------------------- webhooks
create table if not exists public.webhook_endpoints (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  url         text not null check (url ~ '^https://\S+$' and length(url) <= 500),
  events      text[] not null check (coalesce(array_length(events, 1), 0) >= 1 and events <@ array[
                'client.created', 'client.updated', 'order.created', 'order.updated', 'order.done', 'sale.created', 'sale.cancelled',
                'charge.paid', 'product.updated', 'ticket.created']::text[]),
  secret      text not null,
  enabled     boolean not null default true,
  failures    integer not null default 0,
  last_status integer,
  last_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists webhook_endpoints_tenant_idx on public.webhook_endpoints (tenant_id);
alter table public.webhook_endpoints enable row level security;
revoke all on public.webhook_endpoints from anon, authenticated;
grant select (id, tenant_id, url, events, enabled, failures, last_status, last_at, created_at) on public.webhook_endpoints to authenticated;
drop policy if exists webhook_endpoints_select on public.webhook_endpoints;
create policy webhook_endpoints_select on public.webhook_endpoints for select to authenticated using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));

create table if not exists public.webhook_deliveries (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  endpoint_id uuid not null references public.webhook_endpoints(id) on delete cascade,
  event       text not null,
  payload     jsonb not null,
  status      text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed')),
  attempts    integer not null default 0,
  next_at     timestamptz not null default now(),
  response    integer,
  error       text,
  created_at  timestamptz not null default now()
);
create index if not exists webhook_deliveries_queue_idx on public.webhook_deliveries (next_at) where status = 'queued';
create index if not exists webhook_deliveries_endpoint_idx on public.webhook_deliveries (endpoint_id, created_at desc);
create index if not exists webhook_deliveries_tenant_idx on public.webhook_deliveries (tenant_id);
alter table public.webhook_deliveries enable row level security;
revoke all on public.webhook_deliveries from anon, authenticated;
grant select (id, tenant_id, endpoint_id, event, status, attempts, response, error, created_at) on public.webhook_deliveries to authenticated;
drop policy if exists webhook_deliveries_select on public.webhook_deliveries;
create policy webhook_deliveries_select on public.webhook_deliveries for select to authenticated using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));

create or replace function public.save_webhook(p_tenant uuid, p_id uuid, p_url text, p_events text[], p_enabled boolean)
returns json
as $$
declare w public.webhook_endpoints; v_secret text;
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then raise exception 'Apenas o dono ou administradores' using errcode = '42501'; end if;
  if not public.tenant_has_api(p_tenant) then raise exception 'Webhooks estão disponíveis no plano Empresarial' using errcode = '42501'; end if;
  if p_url !~ '^https://' or p_url ~* '^https://(localhost|127\.|10\.|192\.168\.|169\.254\.|\[)' then raise exception 'Use um endereço https público' using errcode = '22023'; end if;
  if p_id is null then
    if (select count(*) from public.webhook_endpoints where tenant_id = p_tenant) >= 10 then raise exception 'Limite de 10 webhooks' using errcode = '22023'; end if;
    v_secret := 'whsec_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into public.webhook_endpoints (tenant_id, url, events, secret, enabled) values (p_tenant, trim(p_url), p_events, v_secret, coalesce(p_enabled, true)) returning * into w;
  else
    update public.webhook_endpoints set url = trim(p_url), events = p_events, enabled = coalesce(p_enabled, enabled),
           failures = case when coalesce(p_enabled, enabled) and not enabled then 0 else failures end
     where id = p_id and tenant_id = p_tenant returning * into w;
    if w.id is null then raise exception 'Webhook não encontrado' using errcode = 'P0002'; end if;
  end if;
  -- o segredo de assinatura aparece só na criação
  return json_build_object('id', w.id, 'url', w.url, 'events', w.events, 'enabled', w.enabled, 'secret', v_secret);
end $$
language plpgsql security definer set search_path = '';

create or replace function public.delete_webhook(p_id uuid)
returns void
as $$
begin
  delete from public.webhook_endpoints where id = p_id and public.has_role(tenant_id, array['owner','admin']::public.member_role[]);
  if not found then raise exception 'Webhook não encontrado' using errcode = 'P0002'; end if;
end $$
language plpgsql security definer set search_path = '';

create or replace function public.webhook_emit(p_tenant uuid, p_event text, p_data jsonb)
returns void
as $$
begin
  insert into public.webhook_deliveries (tenant_id, endpoint_id, event, payload)
  select p_tenant, w.id, p_event, jsonb_build_object('event', p_event, 'created_at', now(), 'data', p_data)
    from public.webhook_endpoints w
   where w.tenant_id = p_tenant and w.enabled and p_event = any(w.events);
end $$
language plpgsql security definer set search_path = '';

create or replace function public.webhook_on_change()
returns trigger
as $$
declare v_event text; v_data jsonb;
begin
  if not exists (select 1 from public.webhook_endpoints w where w.tenant_id = new.tenant_id and w.enabled) then return null; end if;
  if tg_table_name = 'clients' then
    v_event := case when tg_op = 'INSERT' then 'client.created' else 'client.updated' end;
    v_data := to_jsonb(new) - 'portal_token';
  elsif tg_table_name = 'service_orders' then
    v_event := case when tg_op = 'INSERT' then 'order.created'
                    when new.status = 'done' and old.status is distinct from 'done' then 'order.done' else 'order.updated' end;
    v_data := to_jsonb(new) - 'photos';
  elsif tg_table_name = 'sales' then
    v_event := case when tg_op = 'INSERT' then 'sale.created' when new.status = 'cancelled' and old.status <> 'cancelled' then 'sale.cancelled' end;
    v_data := to_jsonb(new);
  elsif tg_table_name = 'payment_charges' then
    v_event := case when new.status = 'paid' and old.status is distinct from 'paid' then 'charge.paid' end;
    v_data := to_jsonb(new) - 'provider_payload' - 'pix_code';
  elsif tg_table_name = 'products' then
    v_event := 'product.updated'; v_data := to_jsonb(new) - 'image';
  elsif tg_table_name = 'tickets' then
    v_event := 'ticket.created'; v_data := to_jsonb(new);
  end if;
  if v_event is not null then perform public.webhook_emit(new.tenant_id, v_event, v_data); end if;
  return null;
end $$
language plpgsql security definer set search_path = '';

drop trigger if exists clients_webhook on public.clients;
create trigger clients_webhook after insert or update on public.clients for each row execute function public.webhook_on_change();
drop trigger if exists service_orders_webhook on public.service_orders;
create trigger service_orders_webhook after insert or update on public.service_orders for each row execute function public.webhook_on_change();
drop trigger if exists sales_webhook on public.sales;
create trigger sales_webhook after insert or update of status on public.sales for each row execute function public.webhook_on_change();
drop trigger if exists payment_charges_webhook on public.payment_charges;
create trigger payment_charges_webhook after update of status on public.payment_charges for each row execute function public.webhook_on_change();
drop trigger if exists products_webhook on public.products;
create trigger products_webhook after update on public.products for each row execute function public.webhook_on_change();
drop trigger if exists tickets_webhook on public.tickets;
create trigger tickets_webhook after insert on public.tickets for each row execute function public.webhook_on_change();

-- o admin da plataforma liga/desliga a API por plano
create or replace function public.admin_set_plan_api(p_plan text, p_enabled boolean)
returns void
as $$
begin
  if not public.is_platform_admin() then raise exception 'Apenas o admin da plataforma' using errcode = '42501'; end if;
  update public.platform_plans set api_access = coalesce(p_enabled, false), updated_at = now() where plan::text = p_plan;
end $$
language plpgsql security definer set search_path = '';

do $$
declare t text;
begin
  foreach t in array array['api_keys', 'api_connections', 'webhook_endpoints'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row()', t || '_audit', t);
  end loop;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'create_api_key(uuid, text, text[], text[], integer)', 'revoke_api_key(uuid)', 'set_api_connections(uuid, boolean, boolean)',
    'get_api_settings(uuid)', 'decide_api_connection(uuid, boolean, text[])', 'revoke_api_connection(uuid)',
    'save_webhook(uuid, uuid, text, text[], boolean)', 'delete_webhook(uuid)', 'admin_set_plan_api(text, boolean)', 'tenant_has_api(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  -- só o backend (secret key / service_role)
  foreach f in array array[
    'api_new_key(uuid, text, text[], text[], timestamptz, text, uuid, uuid)', 'api_authenticate(text, text)',
    'api_connection_request(text, text, text, text, text[], text)', 'api_connection_poll(uuid, text)',
    'webhook_emit(uuid, text, jsonb)', 'webhook_on_change()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
