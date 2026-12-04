-- 0022 — Foto e tema de cada usuário, central de atendimento (chat) e análises do painel

-- =====================================================================
-- 1) Perfil: foto e tema (claro/escuro) de cada usuário
-- =====================================================================
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles add column if not exists theme text not null default 'system';
alter table public.profiles drop constraint if exists profiles_avatar_check;
alter table public.profiles add constraint profiles_avatar_check
  check (avatar_url is null or (avatar_url ~ '^data:image/(png|jpeg|webp);base64,' and length(avatar_url) <= 250000) or avatar_url ~ '^https://');
alter table public.profiles drop constraint if exists profiles_theme_check;
alter table public.profiles add constraint profiles_theme_check check (theme in ('light', 'dark', 'system'));
grant update (full_name, phone, avatar_url, theme) on public.profiles to authenticated;

-- =====================================================================
-- 2) Permissão do novo módulo "chat"
-- =====================================================================
create or replace function public.perm_default(p_key text)
returns text
as $$
  select case
    when p_key in ('clients', 'quotes', 'orders', 'contracts', 'agenda', 'stock', 'sales', 'chat') then 'edit'
    when p_key in ('finance', 'kpis', 'reports', 'company', 'order_types', 'contract_templates') then 'none'
    else null end
$$
language sql immutable set search_path = '';

create or replace function public.my_permissions(p_tenant uuid)
returns jsonb
as $$
  select jsonb_object_agg(k, case when k in ('clients','quotes','orders','contracts','agenda','finance','stock','sales','chat')
                                  then public.module_access(p_tenant, k) else public.member_perm(p_tenant, k) end)
    from unnest(array['clients','quotes','orders','contracts','agenda','finance','stock','sales','chat','kpis','reports','company','order_types','contract_templates']) as k
$$
language sql stable security definer set search_path = '';

create or replace function public.admin_set_tenant_modules(p_tenant uuid, p_segment text, p_extra_segments text[], p_overrides jsonb)
returns json
as $$
declare
  v_mods text[] := array['clients', 'quotes', 'orders', 'contracts', 'agenda', 'finance', 'stock', 'sales', 'chat'];
  v_over jsonb;
  t public.tenants;
begin
  if not public.is_platform_admin() then raise exception 'Apenas o admin da plataforma' using errcode = '42501'; end if;
  select coalesce(jsonb_object_agg(key, (value #>> '{}')::boolean), '{}'::jsonb) into v_over
    from jsonb_each(coalesce(p_overrides, '{}'::jsonb))
   where key = any(v_mods) and (value #>> '{}') in ('true', 'false');
  update public.tenants
     set segment = coalesce(nullif(p_segment, ''), segment),
         extra_segments = coalesce((select array_agg(distinct s order by s) from unnest(p_extra_segments) s
                                     where s ~ '^[a-z_]{2,30}$' and s <> coalesce(nullif(p_segment, ''), segment)), '{}'),
         module_overrides = v_over
   where id = p_tenant
   returning * into t;
  if t.id is null then raise exception 'Empresa não encontrada' using errcode = 'P0002'; end if;
  return json_build_object('segment', t.segment, 'extra_segments', t.extra_segments, 'module_overrides', t.module_overrides);
end $$
language plpgsql security definer set search_path = '';

-- =====================================================================
-- 3) Central de atendimento
-- =====================================================================
create table if not exists public.conversations (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  number          integer,
  client_id       uuid,
  channel         text not null default 'whatsapp' check (channel in ('whatsapp', 'portal', 'internal', 'site')),
  contact_name    text check (contact_name is null or length(contact_name) <= 160),
  contact_phone   text check (contact_phone is null or contact_phone ~ '^[0-9]{8,15}$'),
  status          text not null default 'waiting' check (status in ('automation', 'waiting', 'active', 'closed')),
  assigned_to     uuid references auth.users(id) on delete set null,
  sector_id       uuid,
  protocol        text not null default (to_char(now() at time zone 'America/Sao_Paulo', 'YYYYMMDDHH24MISS') || lpad(floor(random() * 1000)::int::text, 3, '0')),
  tags            text[] not null default '{}' check (coalesce(array_length(tags, 1), 0) <= 20),
  notes           text check (notes is null or length(notes) <= 4000),
  last_message    text,
  last_message_at timestamptz not null default now(),
  last_inbound_at timestamptz,
  unread          integer not null default 0,
  started_at      timestamptz not null default now(),
  accepted_at     timestamptz,
  closed_at       timestamptz,
  unique (tenant_id, id),
  unique (tenant_id, number),
  foreign key (tenant_id, client_id) references public.clients(tenant_id, id) on delete set null (client_id)
);
create index if not exists conversations_inbox_idx on public.conversations (tenant_id, status, last_message_at desc);
create index if not exists conversations_phone_idx on public.conversations (tenant_id, contact_phone) where status <> 'closed';
create index if not exists conversations_assigned_idx on public.conversations (assigned_to);
create index if not exists conversations_client_idx on public.conversations (tenant_id, client_id);
create index if not exists conversations_sector_idx on public.conversations (sector_id);
drop trigger if exists conversations_number on public.conversations;
create trigger conversations_number before insert on public.conversations for each row execute function public.set_tenant_number();

create table if not exists public.chat_messages (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  conversation_id uuid not null,
  direction       text not null check (direction in ('in', 'out', 'internal', 'system')),
  author_id       uuid default auth.uid() references auth.users(id) on delete set null,
  body            text check (body is null or length(body) <= 4096),
  media           jsonb,
  status          text not null default 'sent' check (status in ('pending', 'sent', 'delivered', 'read', 'failed', 'received')),
  provider_id     text,
  error           text,
  created_at      timestamptz not null default now(),
  foreign key (tenant_id, conversation_id) references public.conversations(tenant_id, id) on delete cascade
);
create index if not exists chat_messages_conv_idx on public.chat_messages (tenant_id, conversation_id, created_at);
create index if not exists chat_messages_provider_idx on public.chat_messages (provider_id) where provider_id is not null;
create index if not exists chat_messages_author_idx on public.chat_messages (author_id);

do $$
declare t text;
begin
  foreach t in array array['conversations', 'chat_messages'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete on public.%I from authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.can_view(tenant_id, ''chat''))', t || '_select', t);
  end loop;
end $$;

create or replace function public.chat_user_name(p_user uuid)
returns text
as $$ select coalesce(nullif(split_part(coalesce(p.full_name, ''), ' ', 1), ''), split_part(p.email, '@', 1), 'Alguém') from public.profiles p where p.id = p_user $$
language sql stable security definer set search_path = '';

create or replace function public.chat_log(p_conv public.conversations, p_text text)
returns void
as $$
  insert into public.chat_messages (tenant_id, conversation_id, direction, body, status)
  values (p_conv.tenant_id, p_conv.id, 'system', left(p_text, 600), 'sent')
$$
language sql security definer set search_path = '';

create or replace function public.chat_get(p_conv uuid, p_edit boolean)
returns public.conversations
as $$
declare c public.conversations;
begin
  select * into c from public.conversations where id = p_conv;
  if c.id is null or not (case when p_edit then public.can_edit(c.tenant_id, 'chat') else public.can_view(c.tenant_id, 'chat') end) then
    raise exception 'Atendimento não encontrado' using errcode = 'P0002';
  end if;
  return c;
end $$
language plpgsql stable security definer set search_path = '';

-- enviar mensagem (para o cliente ou interna, só para a equipe)
create or replace function public.chat_send(p_conv uuid, p_body text, p_internal boolean default false)
returns json
as $$
declare c public.conversations := public.chat_get(p_conv, true); m public.chat_messages; v_wa boolean;
begin
  if coalesce(trim(p_body), '') = '' then raise exception 'Mensagem vazia' using errcode = '22023'; end if;
  if c.status = 'closed' and not p_internal then raise exception 'Atendimento encerrado. Reabra para responder.' using errcode = '22023'; end if;
  v_wa := not p_internal and c.channel = 'whatsapp' and c.contact_phone is not null;
  if v_wa and not exists (select 1 from public.tenant_integrations where tenant_id = c.tenant_id and provider = 'whatsapp' and enabled and api_key is not null) then
    raise exception 'Conecte o WhatsApp em Empresa → Integrações para responder pelo chat' using errcode = 'P0001';
  end if;
  insert into public.chat_messages (tenant_id, conversation_id, direction, body, status)
  values (c.tenant_id, c.id, case when p_internal then 'internal' else 'out' end, left(trim(p_body), 4096), case when v_wa then 'pending' else 'sent' end)
  returning * into m;
  if v_wa then
    insert into public.whatsapp_outbox (tenant_id, kind, to_phone, text_body, ref_table, ref_id)
    values (c.tenant_id, 'manual', c.contact_phone, m.body, 'chat_messages', m.id);
  end if;
  update public.conversations
     set last_message = case when p_internal then last_message else left(m.body, 200) end,
         last_message_at = case when p_internal then last_message_at else now() end,
         assigned_to = coalesce(assigned_to, auth.uid()),
         status = case when status in ('waiting', 'automation') and not p_internal then 'active' else status end,
         accepted_at = coalesce(accepted_at, case when not p_internal then now() end),
         unread = 0
   where id = c.id;
  return row_to_json(m);
end $$
language plpgsql security definer set search_path = '';

create or replace function public.chat_accept(p_conv uuid, p_message text default null)
returns json
as $$
declare c public.conversations := public.chat_get(p_conv, true);
begin
  update public.conversations set assigned_to = auth.uid(), status = 'active', accepted_at = coalesce(accepted_at, now()), unread = 0
   where id = c.id returning * into c;
  perform public.chat_log(c, public.chat_user_name(auth.uid()) || ' assumiu o atendimento');
  if nullif(trim(coalesce(p_message, '')), '') is not null then perform public.chat_send(c.id, p_message, false); end if;
  return row_to_json(c);
end $$
language plpgsql security definer set search_path = '';

create or replace function public.chat_transfer(p_conv uuid, p_user uuid, p_sector uuid, p_note text default null)
returns json
as $$
declare c public.conversations := public.chat_get(p_conv, true); v_to text;
begin
  if p_user is not null and not exists (select 1 from public.memberships where tenant_id = c.tenant_id and user_id = p_user) then
    raise exception 'Pessoa não é da equipe' using errcode = '22023';
  end if;
  if p_sector is not null and not exists (select 1 from public.sectors where tenant_id = c.tenant_id and id = p_sector) then
    raise exception 'Setor não encontrado' using errcode = '22023';
  end if;
  v_to := concat_ws(' · ', case when p_user is not null then public.chat_user_name(p_user) end,
                    (select 'setor ' || name from public.sectors where id = p_sector));
  update public.conversations set assigned_to = p_user, sector_id = p_sector, status = case when p_user = auth.uid() then 'active' else 'waiting' end
   where id = c.id returning * into c;
  perform public.chat_log(c, public.chat_user_name(auth.uid()) || ' transferiu para ' || coalesce(nullif(v_to, ''), 'a fila geral')
                             || coalesce(': ' || nullif(trim(p_note), ''), ''));
  return row_to_json(c);
end $$
language plpgsql security definer set search_path = '';

create or replace function public.chat_close(p_conv uuid, p_reopen boolean default false)
returns json
as $$
declare c public.conversations := public.chat_get(p_conv, true);
begin
  if p_reopen then
    update public.conversations set status = 'active', closed_at = null, assigned_to = coalesce(assigned_to, auth.uid()) where id = c.id returning * into c;
    perform public.chat_log(c, public.chat_user_name(auth.uid()) || ' reabriu o atendimento');
  else
    update public.conversations set status = 'closed', closed_at = now(), unread = 0 where id = c.id returning * into c;
    perform public.chat_log(c, public.chat_user_name(auth.uid()) || ' encerrou o atendimento');
  end if;
  return row_to_json(c);
end $$
language plpgsql security definer set search_path = '';

create or replace function public.chat_mark_read(p_conv uuid)
returns void
as $$
declare c public.conversations := public.chat_get(p_conv, false);
begin
  update public.conversations set unread = 0 where id = c.id and unread > 0;
end $$
language plpgsql security definer set search_path = '';

create or replace function public.chat_update(p_conv uuid, p_tags text[], p_notes text, p_client uuid default null)
returns json
as $$
declare c public.conversations := public.chat_get(p_conv, true);
begin
  if p_client is not null and not exists (select 1 from public.clients where tenant_id = c.tenant_id and id = p_client) then
    raise exception 'Cliente não encontrado' using errcode = 'P0002';
  end if;
  update public.conversations
     set tags = coalesce((select array_agg(distinct left(trim(t), 40)) from unnest(p_tags) t where trim(t) <> ''), '{}'),
         notes = nullif(trim(coalesce(p_notes, '')), ''),
         client_id = coalesce(p_client, client_id)
   where id = c.id returning * into c;
  return row_to_json(c);
end $$
language plpgsql security definer set search_path = '';

-- novo atendimento iniciado pela equipe (para um cliente ou um número)
create or replace function public.chat_start(p_tenant uuid, p_client uuid, p_phone text, p_name text)
returns json
as $$
declare cl public.clients; v_phone text; c public.conversations;
begin
  if not public.can_edit(p_tenant, 'chat') then raise exception 'Sem permissão no chat' using errcode = '42501'; end if;
  if p_client is not null then select * into cl from public.clients where tenant_id = p_tenant and id = p_client; end if;
  v_phone := public.wa_phone(coalesce(nullif(p_phone, ''), cl.phone, cl.phone2));
  select * into c from public.conversations where tenant_id = p_tenant and status <> 'closed'
     and ((v_phone is not null and contact_phone = v_phone) or (cl.id is not null and client_id = cl.id)) order by last_message_at desc limit 1;
  if c.id is not null then return row_to_json(c); end if;
  insert into public.conversations (tenant_id, client_id, channel, contact_name, contact_phone, status, assigned_to, accepted_at)
  values (p_tenant, cl.id, case when v_phone is null then 'internal' else 'whatsapp' end, coalesce(nullif(trim(p_name), ''), cl.name, v_phone), v_phone, 'active', auth.uid(), now())
  returning * into c;
  perform public.chat_log(c, public.chat_user_name(auth.uid()) || ' iniciou o atendimento');
  return row_to_json(c);
end $$
language plpgsql security definer set search_path = '';

-- contadores para o sino de notificações e as abas do chat
create or replace function public.chat_counts(p_tenant uuid)
returns json
as $$
  select case when public.can_view(p_tenant, 'chat') then json_build_object(
    'waiting', (select count(*) from public.conversations where tenant_id = p_tenant and status = 'waiting'),
    'automation', (select count(*) from public.conversations where tenant_id = p_tenant and status = 'automation'),
    'active', (select count(*) from public.conversations where tenant_id = p_tenant and status = 'active'),
    'mine', (select count(*) from public.conversations where tenant_id = p_tenant and status = 'active' and assigned_to = auth.uid()),
    'unread', (select coalesce(sum(unread), 0) from public.conversations where tenant_id = p_tenant and status <> 'closed' and (assigned_to = auth.uid() or assigned_to is null)),
    'latest', (select max(last_inbound_at) from public.conversations where tenant_id = p_tenant)) end
$$
language sql stable security definer set search_path = '';

-- backend: mensagem recebida (WhatsApp) entra no chat
create or replace function public.chat_ingest(p_tenant uuid, p_phone text, p_name text, p_body text, p_provider_id text, p_media jsonb default null)
returns json
as $$
declare v_phone text := public.wa_phone(p_phone); c public.conversations; cl public.clients; m public.chat_messages;
begin
  if v_phone is null then raise exception 'Telefone inválido' using errcode = '22023'; end if;
  if p_provider_id is not null and exists (select 1 from public.chat_messages where provider_id = p_provider_id and tenant_id = p_tenant) then
    return json_build_object('duplicate', true);
  end if;
  select * into c from public.conversations where tenant_id = p_tenant and contact_phone = v_phone and status <> 'closed' order by last_message_at desc limit 1;
  if c.id is null then
    select * into cl from public.clients
     where tenant_id = p_tenant and v_phone in (public.wa_phone(phone), public.wa_phone(phone2), public.wa_phone(phone3)) limit 1;
    insert into public.conversations (tenant_id, client_id, channel, contact_name, contact_phone, status)
    values (p_tenant, cl.id, 'whatsapp', coalesce(cl.name, nullif(trim(p_name), ''), v_phone), v_phone, 'waiting') returning * into c;
  end if;
  insert into public.chat_messages (tenant_id, conversation_id, direction, author_id, body, media, status, provider_id)
  values (p_tenant, c.id, 'in', null, left(coalesce(p_body, ''), 4096), p_media, 'received', p_provider_id) returning * into m;
  update public.conversations set last_message = left(coalesce(nullif(p_body, ''), '[mídia]'), 200), last_message_at = now(), last_inbound_at = now(), unread = unread + 1
   where id = c.id;
  return json_build_object('conversation_id', c.id, 'message_id', m.id);
end $$
language plpgsql security definer set search_path = '';

-- =====================================================================
-- 4) Análises do painel (gráficos)
-- =====================================================================
create or replace function public.dashboard_analytics(p_tenant uuid, p_days integer default 30)
returns json
as $$
declare
  v_days int := greatest(7, least(coalesce(p_days, 30), 365));
  v_from date := (now() at time zone 'America/Sao_Paulo')::date - (v_days - 1);
  v_money boolean;
  v_month date := date_trunc('month', now() at time zone 'America/Sao_Paulo')::date;
begin
  if not public.is_member(p_tenant) and not public.is_platform_admin() then raise exception 'Sem acesso' using errcode = '42501'; end if;
  v_money := public.member_perm(p_tenant, 'kpis') <> 'none' or public.is_platform_admin();
  return json_build_object(
    'money', v_money,
    'days', (select json_agg(json_build_object(
        'd', d::date,
        'received', case when v_money then (select coalesce(sum(amount), 0) from public.financial_entries where tenant_id = p_tenant and type = 'receivable' and (paid_at at time zone 'America/Sao_Paulo')::date = d::date) end,
        'expenses', case when v_money then (select coalesce(sum(amount), 0) from public.financial_entries where tenant_id = p_tenant and type = 'payable' and (paid_at at time zone 'America/Sao_Paulo')::date = d::date) end,
        'sales', case when v_money then (select coalesce(sum(total), 0) from public.sales where tenant_id = p_tenant and status = 'completed' and (created_at at time zone 'America/Sao_Paulo')::date = d::date) end,
        'orders_done', (select count(*) from public.service_orders where tenant_id = p_tenant and status = 'done' and (finished_at at time zone 'America/Sao_Paulo')::date = d::date),
        'orders_new', (select count(*) from public.service_orders where tenant_id = p_tenant and (created_at at time zone 'America/Sao_Paulo')::date = d::date),
        'clients_new', (select count(*) from public.clients where tenant_id = p_tenant and (created_at at time zone 'America/Sao_Paulo')::date = d::date)
      ) order by d) from generate_series(v_from, (now() at time zone 'America/Sao_Paulo')::date, interval '1 day') d),
    'heat', (select coalesce(json_agg(json_build_object('w', w, 'h', h, 'n', n)), '[]'::json) from (
        select extract(dow from ts)::int w, extract(hour from ts)::int h, count(*) n from (
          select created_at at time zone 'America/Sao_Paulo' ts from public.service_orders where tenant_id = p_tenant and created_at > now() - interval '90 days'
          union all select created_at at time zone 'America/Sao_Paulo' from public.sales where tenant_id = p_tenant and created_at > now() - interval '90 days'
          union all select created_at at time zone 'America/Sao_Paulo' from public.chat_messages where tenant_id = p_tenant and direction = 'in' and created_at > now() - interval '90 days'
        ) x group by 1, 2) y),
    'orders_status', (select coalesce(json_object_agg(status, n), '{}'::json) from (select status::text, count(*) n from public.service_orders where tenant_id = p_tenant and created_at > now() - make_interval(days => v_days) group by 1) s),
    'funnel', json_build_object(
        'quotes', (select count(*) from public.quotes where tenant_id = p_tenant and status <> 'draft' and created_at > now() - make_interval(days => v_days)),
        'approved', (select count(*) from public.quotes where tenant_id = p_tenant and status = 'approved' and created_at > now() - make_interval(days => v_days)),
        'orders', (select count(*) from public.service_orders where tenant_id = p_tenant and created_at > now() - make_interval(days => v_days)),
        'done', (select count(*) from public.service_orders where tenant_id = p_tenant and status = 'done' and created_at > now() - make_interval(days => v_days)),
        'paid', (select count(*) from public.financial_entries where tenant_id = p_tenant and type = 'receivable' and paid_at is not null and created_at > now() - make_interval(days => v_days))),
    'month', case when v_money then json_build_object(
        'this', (select coalesce(sum(amount), 0) from public.financial_entries where tenant_id = p_tenant and type = 'receivable' and paid_at >= v_month),
        'last', (select coalesce(sum(amount), 0) from public.financial_entries where tenant_id = p_tenant and type = 'receivable' and paid_at >= v_month - interval '1 month' and paid_at < v_month),
        'last_same_day', (select coalesce(sum(amount), 0) from public.financial_entries where tenant_id = p_tenant and type = 'receivable' and paid_at >= v_month - interval '1 month' and paid_at < now() - interval '1 month'),
        'expenses', (select coalesce(sum(amount), 0) from public.financial_entries where tenant_id = p_tenant and type = 'payable' and paid_at >= v_month)) end,
    'aging', case when v_money then (select json_build_object(
        'future', coalesce(sum(amount) filter (where due_date >= current_date), 0),
        'd30', coalesce(sum(amount) filter (where due_date < current_date and due_date >= current_date - 30), 0),
        'd60', coalesce(sum(amount) filter (where due_date < current_date - 30 and due_date >= current_date - 60), 0),
        'd60p', coalesce(sum(amount) filter (where due_date < current_date - 60), 0))
        from public.financial_entries where tenant_id = p_tenant and type = 'receivable' and paid_at is null) end,
    'top_clients', case when v_money then (select coalesce(json_agg(x), '[]'::json) from (
        select c.name, sum(f.amount) total from public.financial_entries f join public.clients c on c.tenant_id = f.tenant_id and c.id = f.client_id
         where f.tenant_id = p_tenant and f.type = 'receivable' and f.paid_at > now() - make_interval(days => v_days) group by c.name order by 2 desc limit 6) x) end,
    'payments', case when v_money then (select coalesce(json_object_agg(m, v), '{}'::json) from (
        select p->>'method' m, sum((p->>'amount')::numeric) v from public.sales s, jsonb_array_elements(s.payments) p
         where s.tenant_id = p_tenant and s.status = 'completed' and s.created_at > now() - make_interval(days => v_days) group by 1) q) end,
    'stock', (select json_build_object('products', count(*) filter (where active), 'low', count(*) filter (where active and min_stock > 0 and stock_qty <= min_stock),
                                       'out', count(*) filter (where active and stock_qty <= 0),
                                       'value', case when v_money then coalesce(sum(greatest(stock_qty, 0) * cost) filter (where active), 0) end)
                from public.products where tenant_id = p_tenant),
    'chat', json_build_object('open', (select count(*) from public.conversations where tenant_id = p_tenant and status <> 'closed'),
                              'today', (select count(*) from public.conversations where tenant_id = p_tenant and started_at >= date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo')),
    'team', (select coalesce(json_agg(x order by x.done desc), '[]'::json) from (
        select coalesce(p.full_name, split_part(p.email, '@', 1)) name, p.avatar_url avatar,
               (select count(*) from public.service_orders o where o.tenant_id = p_tenant and o.assigned_to = m.user_id and o.status = 'done' and o.finished_at > now() - make_interval(days => v_days)) done
          from public.memberships m join public.profiles p on p.id = m.user_id where m.tenant_id = p_tenant) x where x.done > 0)
  );
end $$
language plpgsql stable security definer set search_path = '';

-- =====================================================================
-- Permissões das funções
-- =====================================================================
do $$
declare f text;
begin
  foreach f in array array['chat_send(uuid, text, boolean)', 'chat_accept(uuid, text)', 'chat_transfer(uuid, uuid, uuid, text)',
    'chat_close(uuid, boolean)', 'chat_mark_read(uuid)', 'chat_update(uuid, text[], text, uuid)', 'chat_start(uuid, uuid, text, text)',
    'chat_counts(uuid)', 'dashboard_analytics(uuid, integer)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['chat_user_name(uuid)', 'chat_log(public.conversations, text)', 'chat_get(uuid, boolean)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  execute 'revoke all on function public.chat_ingest(uuid, text, text, text, text, jsonb) from public, anon, authenticated';
  execute 'grant execute on function public.chat_ingest(uuid, text, text, text, text, jsonb) to service_role';
end $$;
