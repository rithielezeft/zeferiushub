-- 0011_payments.sql — cobranças para o cliente final, com a conta de pagamento de cada empresa.
-- Provedores: Mercado Pago, InfinitePay, Asaas (via backend) e Pix direto na chave da empresa
-- (QR Code "copia e cola" gerado aqui no banco, funciona com qualquer banco).
-- O dinheiro cai direto na conta da empresa; o sistema só gera a cobrança e acompanha o status.

-- ---------------------------------------------------------------------
-- Integrações: novos provedores e segredo de webhook fora do settings
-- ---------------------------------------------------------------------
alter table public.tenant_integrations drop constraint if exists tenant_integrations_provider_check;
alter table public.tenant_integrations add constraint tenant_integrations_provider_check
  check (provider in ('notaas', 'mercadopago', 'infinitepay', 'asaas', 'pix'));
alter table public.tenant_integrations add column if not exists webhook_secret text;

-- segredo da Notaas que estava em settings passa para a coluna protegida
update public.tenant_integrations
   set webhook_secret = coalesce(webhook_secret, nullif(settings->>'webhook_secret', '')),
       settings = settings - 'webhook_secret'
 where settings ? 'webhook_secret';

alter table public.financial_entries drop constraint if exists financial_entries_tenant_id_id_key;
alter table public.financial_entries add constraint financial_entries_tenant_id_id_key unique (tenant_id, id);

-- ---------------------------------------------------------------------
-- Cobranças
-- ---------------------------------------------------------------------
create table if not exists public.payment_charges (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants(id) on delete cascade,
  number             integer,
  client_id          uuid,
  order_id           uuid,
  financial_entry_id uuid,
  provider           text not null check (provider in ('mercadopago', 'infinitepay', 'asaas', 'pix')),
  method             text not null default 'pix' check (method in ('pix', 'link', 'boleto', 'card')),
  amount             numeric(12,2) not null check (amount > 0 and amount <= 1000000),
  description        text not null check (length(description) between 1 and 300),
  status             text not null default 'pending' check (status in ('pending', 'paid', 'cancelled', 'expired', 'error')),
  provider_id        text,
  payment_url        text,
  pix_code           text,
  pix_qr_base64      text,
  due_date           date,
  paid_at            timestamptz,
  paid_amount        numeric(12,2),
  paid_via           text,
  error              text,
  public_token       uuid not null default gen_random_uuid() unique,
  created_by         uuid default auth.uid() references auth.users(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, number),
  foreign key (tenant_id, client_id)          references public.clients(tenant_id, id)           on delete set null (client_id),
  foreign key (tenant_id, order_id)           references public.service_orders(tenant_id, id)    on delete set null (order_id),
  foreign key (tenant_id, financial_entry_id) references public.financial_entries(tenant_id, id) on delete set null (financial_entry_id)
);
create index if not exists payment_charges_tenant_created_idx on public.payment_charges (tenant_id, created_at desc);
create index if not exists payment_charges_order_idx  on public.payment_charges (tenant_id, order_id);
create index if not exists payment_charges_client_idx on public.payment_charges (tenant_id, client_id);
create index if not exists payment_charges_entry_idx  on public.payment_charges (tenant_id, financial_entry_id);
create index if not exists payment_charges_created_by_idx on public.payment_charges (created_by);
create index if not exists payment_charges_provider_idx on public.payment_charges (provider, provider_id);

drop trigger if exists payment_charges_number on public.payment_charges;
create trigger payment_charges_number before insert on public.payment_charges
  for each row execute function public.set_tenant_number();

alter table public.payment_charges enable row level security;
revoke all on public.payment_charges from anon;
revoke insert, update, delete on public.payment_charges from authenticated;
drop policy if exists payment_charges_select on public.payment_charges;
create policy payment_charges_select on public.payment_charges for select to authenticated
  using (public.can_view(tenant_id, 'finance') or (order_id is not null and public.can_view(tenant_id, 'orders')));

-- ---------------------------------------------------------------------
-- Pix "copia e cola" (BR Code, padrão EMV do Banco Central)
-- ---------------------------------------------------------------------
create or replace function public.pix_crc16(p text)
returns text
as $$
declare
  b   bytea := convert_to(p, 'UTF8');
  crc integer := 65535;
begin
  for i in 0 .. length(b) - 1 loop
    crc := crc # (get_byte(b, i) << 8);
    for j in 1 .. 8 loop
      if (crc & 32768) <> 0 then crc := ((crc << 1) # 4129) & 65535;
      else crc := (crc << 1) & 65535; end if;
    end loop;
  end loop;
  return upper(lpad(to_hex(crc), 4, '0'));
end $$
language plpgsql immutable set search_path = '';

create or replace function public.pix_ascii(p text, p_max int)
returns text
as $$
  select left(trim(regexp_replace(upper(translate(coalesce(p, ''),
    'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
    'aaaaaeeeeiiiiooooouuuucnAAAAAEEEEIIIIOOOOOUUUUCN')), '[^A-Z0-9 .,/-]', '', 'g')), p_max)
$$
language sql immutable set search_path = '';

create or replace function public.pix_brcode(p_key text, p_name text, p_city text, p_amount numeric, p_txid text)
returns text
as $$
declare
  f    text;
  acct text;
  name text := coalesce(nullif(public.pix_ascii(p_name, 25), ''), 'RECEBEDOR');
  city text := coalesce(nullif(public.pix_ascii(p_city, 15), ''), 'BRASIL');
  txid text := coalesce(nullif(left(regexp_replace(coalesce(p_txid, ''), '[^A-Za-z0-9]', '', 'g'), 25), ''), '***');
  amt  text := to_char(round(p_amount, 2), 'FM9999999990.00');
  payload text;
begin
  acct := '0014br.gov.bcb.pix' || '01' || lpad(length(p_key)::text, 2, '0') || p_key;
  payload := '000201'
    || '26' || lpad(length(acct)::text, 2, '0') || acct
    || '52040000' || '5303986'
    || '54' || lpad(length(amt)::text, 2, '0') || amt
    || '5802BR'
    || '59' || lpad(length(name)::text, 2, '0') || name
    || '60' || lpad(length(city)::text, 2, '0') || city
    || '62' || lpad((length(txid) + 4)::text, 2, '0') || '05' || lpad(length(txid)::text, 2, '0') || txid
    || '6304';
  return payload || public.pix_crc16(payload);
end $$
language plpgsql immutable set search_path = '';

-- Normaliza a chave Pix conforme o tipo escolhido
create or replace function public.pix_normalize_key(p_type text, p_key text)
returns text
as $$
declare
  k text := trim(coalesce(p_key, ''));
  d text := regexp_replace(k, '\D', '', 'g');
begin
  case p_type
    when 'cpf'   then if length(d) <> 11 then raise exception 'CPF da chave Pix inválido' using errcode = '22023'; end if; return d;
    when 'cnpj'  then if length(d) <> 14 then raise exception 'CNPJ da chave Pix inválido' using errcode = '22023'; end if; return d;
    when 'phone' then
      if d like '55%' and length(d) in (12, 13) then d := substr(d, 3); end if;
      if length(d) not in (10, 11) then raise exception 'Telefone da chave Pix inválido (use DDD + número)' using errcode = '22023'; end if;
      return '+55' || d;
    when 'email' then
      if k !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(k) > 77 then raise exception 'E-mail da chave Pix inválido' using errcode = '22023'; end if;
      return lower(k);
    when 'random' then
      if lower(k) !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception 'Chave aleatória inválida (formato 0000-…)' using errcode = '22023'; end if;
      return lower(k);
    else raise exception 'Tipo de chave Pix inválido' using errcode = '22023';
  end case;
end $$
language plpgsql immutable set search_path = '';

-- ---------------------------------------------------------------------
-- Integrações: leitura e gravação (substitui as versões da 0010)
-- ---------------------------------------------------------------------
create or replace function public.get_integration(p_tenant uuid, p_provider text default 'notaas')
returns json
as $$
declare
  v_admin boolean := public.has_role(p_tenant, array['owner','admin']::public.member_role[]);
begin
  if not v_admin and not public.is_member(p_tenant) then
    raise exception 'Sem acesso' using errcode = '42501';
  end if;
  return (
    select json_build_object(
      'provider', i.provider, 'environment', i.environment, 'enabled', i.enabled,
      'has_key', i.api_key is not null,
      'key_hint', case when i.api_key is null then null else '••••' || right(i.api_key, 4) end,
      'has_webhook_secret', i.webhook_secret is not null,
      -- o segredo do webhook precisa ser copiado para o painel do provedor: só dono/admin veem
      'webhook_secret', case when v_admin then i.webhook_secret end,
      'settings', i.settings, 'updated_at', i.updated_at)
    from public.tenant_integrations i where i.tenant_id = p_tenant and i.provider = p_provider);
end $$
language plpgsql stable security definer set search_path = '';

-- Formas de cobrança disponíveis para a empresa (sem segredos; para qualquer membro)
create or replace function public.list_payment_providers(p_tenant uuid)
returns json
as $$
begin
  if not public.is_member(p_tenant) and not public.is_platform_admin() then
    raise exception 'Sem acesso' using errcode = '42501';
  end if;
  return coalesce((
    select json_agg(json_build_object('provider', i.provider, 'environment', i.environment) order by i.provider)
      from public.tenant_integrations i
     where i.tenant_id = p_tenant and i.enabled and i.provider <> 'notaas'
       and (i.provider in ('pix', 'infinitepay') or i.api_key is not null)), '[]'::json);
end $$
language plpgsql stable security definer set search_path = '';

create or replace function public.save_integration(
  p_tenant uuid, p_provider text, p_api_key text, p_environment text, p_enabled boolean, p_settings jsonb)
returns json
as $$
declare
  v_settings jsonb := coalesce(p_settings, '{}'::jsonb);
  v_secret   text  := nullif(trim(v_settings->>'webhook_secret'), '');
  v_key      text  := nullif(trim(coalesce(p_api_key, '')), '');
  v_existing public.tenant_integrations;
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then
    raise exception 'Apenas o dono ou administradores da empresa' using errcode = '42501';
  end if;
  if p_provider not in ('notaas', 'mercadopago', 'infinitepay', 'asaas', 'pix') then
    raise exception 'Integração desconhecida' using errcode = '22023';
  end if;
  select * into v_existing from public.tenant_integrations where tenant_id = p_tenant and provider = p_provider;
  v_settings := v_settings - 'webhook_secret';

  if p_provider in ('notaas', 'mercadopago', 'asaas') then
    if v_key is not null and (length(v_key) < 12 or length(v_key) > 400 or v_key ~ '\s') then
      raise exception 'Chave de API inválida' using errcode = '22023';
    end if;
    if v_key is null and v_existing.api_key is null then
      raise exception 'Informe a chave de acesso da sua conta' using errcode = '22023';
    end if;
  else
    v_key := null;  -- Pix e InfinitePay não usam chave secreta
  end if;

  if p_provider = 'mercadopago' and v_key is not null and v_key !~ '^(APP_USR|TEST)-' then
    raise exception 'Use o Access Token do Mercado Pago (começa com APP_USR- ou TEST-)' using errcode = '22023';
  end if;

  if p_provider = 'pix' then
    v_settings := jsonb_build_object(
      'pix_key_type', v_settings->>'pix_key_type',
      'pix_key', public.pix_normalize_key(v_settings->>'pix_key_type', v_settings->>'pix_key'),
      'merchant_name', coalesce(nullif(public.pix_ascii(v_settings->>'merchant_name', 25), ''), 'RECEBEDOR'),
      'merchant_city', coalesce(nullif(public.pix_ascii(v_settings->>'merchant_city', 15), ''), 'BRASIL'),
      'instructions', left(coalesce(v_settings->>'instructions', ''), 300));
  elsif p_provider = 'infinitepay' then
    v_settings := jsonb_set(v_settings, '{handle}', to_jsonb(lower(regexp_replace(trim(coalesce(v_settings->>'handle', '')), '^\$', ''))));
    if (v_settings->>'handle') !~ '^[a-z0-9_.-]{2,60}$' then
      raise exception 'Informe sua InfiniteTag (sem o $)' using errcode = '22023';
    end if;
  elsif p_provider = 'asaas' then
    -- token que o Asaas envia no header asaas-access-token (gerado aqui, 48 caracteres)
    v_secret := coalesce(v_existing.webhook_secret, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));
  end if;

  insert into public.tenant_integrations (tenant_id, provider, api_key, environment, enabled, settings, webhook_secret, updated_at, updated_by)
  values (p_tenant, p_provider, v_key, coalesce(p_environment, 'sandbox'), coalesce(p_enabled, false), v_settings, v_secret, now(), auth.uid())
  on conflict (tenant_id, provider) do update
     set api_key = coalesce(excluded.api_key, case when p_provider in ('pix', 'infinitepay') then null else public.tenant_integrations.api_key end),
         environment = excluded.environment,
         enabled = excluded.enabled,
         settings = excluded.settings,
         webhook_secret = coalesce(excluded.webhook_secret, public.tenant_integrations.webhook_secret),
         updated_at = now(),
         updated_by = auth.uid();
  return public.get_integration(p_tenant, p_provider);
end $$
language plpgsql security definer set search_path = '';

-- ---------------------------------------------------------------------
-- Cobranças: criar, confirmar, cancelar
-- ---------------------------------------------------------------------
create or replace function public.can_charge(p_tenant uuid, p_order uuid)
returns boolean
as $$
  select public.can_edit(p_tenant, 'finance') or (p_order is not null and public.can_edit(p_tenant, 'orders'))
$$
language sql stable security definer set search_path = '';

create or replace function public.create_charge(
  p_tenant uuid, p_provider text, p_method text, p_amount numeric, p_description text,
  p_order uuid default null, p_client uuid default null, p_entry uuid default null, p_due date default null)
returns json
as $$
declare
  v_plan    text;
  v_status  text;
  v_integ   public.tenant_integrations;
  v_client  uuid := p_client;
  v_entry   uuid := p_entry;
  v_charge  public.payment_charges;
  v_desc    text := left(trim(coalesce(p_description, '')), 300);
begin
  select plan::text, status::text into v_plan, v_status from public.tenants where id = p_tenant;
  if public.is_member(p_tenant) and (v_plan = 'gratis' or v_status in ('suspended', 'cancelled')) and not public.is_platform_admin() then
    raise exception 'Gerar cobranças requer um plano ativo' using errcode = '42501';
  end if;
  if not public.can_charge(p_tenant, p_order) then
    raise exception 'Sem permissão para gerar cobranças' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 1000000 then
    raise exception 'Valor inválido' using errcode = '22023';
  end if;
  if v_desc = '' then raise exception 'Informe a descrição' using errcode = '22023'; end if;
  if p_method not in ('pix', 'link', 'boleto', 'card') then raise exception 'Forma de pagamento inválida' using errcode = '22023'; end if;
  if p_provider = 'pix' and p_method <> 'pix' then raise exception 'Pix direto aceita só Pix' using errcode = '22023'; end if;
  if p_provider = 'infinitepay' and p_method <> 'link' then raise exception 'InfinitePay gera link de pagamento (Pix ou cartão)' using errcode = '22023'; end if;
  if p_provider = 'mercadopago' and p_method not in ('pix', 'link') then raise exception 'Mercado Pago: use Pix ou link' using errcode = '22023'; end if;

  select * into v_integ from public.tenant_integrations where tenant_id = p_tenant and provider = p_provider;
  if v_integ is null or not v_integ.enabled then
    raise exception 'Conecte essa forma de pagamento em Empresa → Integrações' using errcode = 'P0001';
  end if;

  if p_order is not null then
    select coalesce(v_client, o.client_id) into v_client from public.service_orders o where o.tenant_id = p_tenant and o.id = p_order;
    if not found then raise exception 'Ordem de serviço não encontrada' using errcode = 'P0002'; end if;
  end if;
  if v_client is not null and not exists (select 1 from public.clients c where c.tenant_id = p_tenant and c.id = v_client) then
    raise exception 'Cliente não encontrado' using errcode = 'P0002';
  end if;

  -- lançamento a receber vinculado (reaproveita o da OS se já existir em aberto)
  if v_entry is not null then
    if not exists (select 1 from public.financial_entries f where f.tenant_id = p_tenant and f.id = v_entry and f.type = 'receivable') then
      raise exception 'Lançamento não encontrado' using errcode = 'P0002';
    end if;
  elsif p_order is not null then
    select f.id into v_entry from public.financial_entries f
     where f.tenant_id = p_tenant and f.order_id = p_order and f.type = 'receivable' and f.paid_at is null
       and f.amount = round(p_amount, 2)
       and not exists (select 1 from public.payment_charges pc where pc.financial_entry_id = f.id and pc.status in ('pending', 'paid'))
     order by f.created_at limit 1;
  end if;
  if v_entry is null then
    insert into public.financial_entries (tenant_id, type, description, amount, due_date, client_id, order_id, category, created_by)
    values (p_tenant, 'receivable', v_desc, round(p_amount, 2), coalesce(p_due, current_date), v_client, p_order, 'Serviços', auth.uid())
    returning id into v_entry;
  end if;

  insert into public.payment_charges (tenant_id, client_id, order_id, financial_entry_id, provider, method, amount, description, due_date, created_by)
  values (p_tenant, v_client, p_order, v_entry, p_provider, p_method, round(p_amount, 2), v_desc, p_due, auth.uid())
  returning * into v_charge;

  if p_provider = 'pix' then
    update public.payment_charges
       set pix_code = public.pix_brcode(v_integ.settings->>'pix_key', v_integ.settings->>'merchant_name',
                                        v_integ.settings->>'merchant_city', v_charge.amount,
                                        'GST' || lpad(v_charge.number::text, 6, '0') || left(replace(v_charge.id::text, '-', ''), 8))
     where id = v_charge.id
     returning * into v_charge;
  end if;
  return row_to_json(v_charge);
end $$
language plpgsql security definer set search_path = '';

-- Baixa da cobrança (webhook do provedor via backend, ou confirmação manual)
create or replace function public.settle_charge(p_charge uuid, p_paid_amount numeric, p_via text)
returns json
as $$
declare v public.payment_charges;
begin
  update public.payment_charges
     set status = 'paid', paid_at = coalesce(paid_at, now()), paid_amount = coalesce(p_paid_amount, amount),
         paid_via = left(p_via, 40), error = null, updated_at = now()
   where id = p_charge and status <> 'paid'
   returning * into v;
  if v.id is null then
    select * into v from public.payment_charges where id = p_charge;
    return row_to_json(v);
  end if;
  if v.financial_entry_id is not null then
    update public.financial_entries set paid_at = coalesce(paid_at, v.paid_at)
     where tenant_id = v.tenant_id and id = v.financial_entry_id;
  end if;
  return row_to_json(v);
end $$
language plpgsql security definer set search_path = '';

create or replace function public.mark_charge_paid(p_charge uuid)
returns json
as $$
declare v public.payment_charges;
begin
  select * into v from public.payment_charges where id = p_charge;
  if v.id is null or not public.can_charge(v.tenant_id, v.order_id) then
    raise exception 'Sem permissão' using errcode = '42501';
  end if;
  return public.settle_charge(p_charge, v.amount, 'manual');
end $$
language plpgsql security definer set search_path = '';

create or replace function public.cancel_charge(p_charge uuid)
returns json
as $$
declare v public.payment_charges;
begin
  select * into v from public.payment_charges where id = p_charge;
  if v.id is null or not public.can_charge(v.tenant_id, v.order_id) then
    raise exception 'Sem permissão' using errcode = '42501';
  end if;
  if v.status = 'paid' then raise exception 'Cobrança já paga não pode ser cancelada' using errcode = '22023'; end if;
  update public.payment_charges set status = 'cancelled', updated_at = now() where id = p_charge returning * into v;
  return row_to_json(v);
end $$
language plpgsql security definer set search_path = '';

-- Página pública de pagamento (link enviado ao cliente)
create or replace function public.get_public_charge(p_token uuid)
returns json
as $$
  select json_build_object(
    'number', c.number, 'amount', c.amount, 'description', c.description, 'status', c.status,
    'method', c.method, 'provider', c.provider, 'due_date', c.due_date, 'paid_at', c.paid_at,
    'pix_code', case when c.status = 'pending' then c.pix_code end,
    'pix_qr_base64', case when c.status = 'pending' then c.pix_qr_base64 end,
    'payment_url', case when c.status = 'pending' then c.payment_url end,
    'instructions', case when c.provider = 'pix' then i.settings->>'instructions' end,
    'company', json_build_object('name', t.name, 'document', t.document, 'phone', t.phone, 'logo', t.logo),
    'client_name', cl.name)
  from public.payment_charges c
  join public.tenants t on t.id = c.tenant_id
  left join public.clients cl on cl.tenant_id = c.tenant_id and cl.id = c.client_id
  left join public.tenant_integrations i on i.tenant_id = c.tenant_id and i.provider = c.provider
  where c.public_token = p_token and c.status <> 'error'
$$
language sql stable security definer set search_path = '';

-- ---------------------------------------------------------------------
-- Permissões das funções
-- ---------------------------------------------------------------------
revoke all on function public.pix_crc16(text) from public, anon;
revoke all on function public.pix_ascii(text, int) from public, anon;
revoke all on function public.pix_brcode(text, text, text, numeric, text) from public, anon;
revoke all on function public.pix_normalize_key(text, text) from public, anon;
revoke all on function public.can_charge(uuid, uuid) from public, anon;
revoke all on function public.list_payment_providers(uuid) from public, anon;
revoke all on function public.create_charge(uuid, text, text, numeric, text, uuid, uuid, uuid, date) from public, anon;
revoke all on function public.settle_charge(uuid, numeric, text) from public, anon, authenticated;
revoke all on function public.mark_charge_paid(uuid) from public, anon;
revoke all on function public.cancel_charge(uuid) from public, anon;
revoke all on function public.get_public_charge(uuid) from public;

grant execute on function public.list_payment_providers(uuid) to authenticated;
grant execute on function public.create_charge(uuid, text, text, numeric, text, uuid, uuid, uuid, date) to authenticated;
grant execute on function public.mark_charge_paid(uuid) to authenticated;
grant execute on function public.cancel_charge(uuid) to authenticated;
grant execute on function public.get_public_charge(uuid) to anon, authenticated;
grant execute on function public.settle_charge(uuid, numeric, text) to service_role;
grant execute on function public.pix_brcode(text, text, text, numeric, text) to authenticated, service_role;
