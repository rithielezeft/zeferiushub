-- 0010_nfse_integration.sql — integração de NFS-e (Notaas) por empresa.
-- A chave de API fica numa tabela sem acesso para usuários: só funções do banco
-- (para gravar) e o backend com a secret key (para emitir) a enxergam.

create table if not exists public.tenant_integrations (
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  provider    text not null check (provider in ('notaas')),
  environment text not null default 'sandbox' check (environment in ('sandbox', 'producao')),
  api_key     text,
  enabled     boolean not null default false,
  settings    jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users(id) on delete set null,
  primary key (tenant_id, provider)
);
create index if not exists tenant_integrations_updated_by_idx on public.tenant_integrations (updated_by);
alter table public.tenant_integrations enable row level security;
revoke all on public.tenant_integrations from anon, authenticated;
-- sem políticas: usuários não leem nem gravam direto

create table if not exists public.invoices (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  order_id    uuid not null,
  provider    text not null default 'notaas',
  environment text not null,
  status      text not null default 'processing' check (status in ('processing', 'issued', 'error', 'cancelled')),
  number      text,
  provider_id text,
  pdf_url     text,
  xml_url     text,
  amount      numeric(12,2),
  error       text,
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  foreign key (tenant_id, order_id) references public.service_orders(tenant_id, id) on delete cascade
);
create index if not exists invoices_tenant_order_idx on public.invoices (tenant_id, order_id);
create index if not exists invoices_created_by_idx on public.invoices (created_by);
alter table public.invoices enable row level security;
revoke all on public.invoices from anon;
revoke insert, update, delete on public.invoices from authenticated;
drop policy if exists invoices_select on public.invoices;
create policy invoices_select on public.invoices for select to authenticated using (public.can_view(tenant_id, 'orders'));

-- Status da integração (sem expor a chave: só os 4 últimos caracteres)
create or replace function public.get_integration(p_tenant uuid, p_provider text default 'notaas')
returns json
as $$
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) and not public.is_member(p_tenant) then
    raise exception 'Sem acesso' using errcode = '42501';
  end if;
  return (
    select json_build_object(
      'provider', i.provider, 'environment', i.environment, 'enabled', i.enabled,
      'has_key', i.api_key is not null,
      'key_hint', case when i.api_key is null then null else '••••' || right(i.api_key, 4) end,
      'settings', i.settings, 'updated_at', i.updated_at)
    from public.tenant_integrations i where i.tenant_id = p_tenant and i.provider = p_provider);
end $$
language plpgsql stable security definer set search_path = '';

-- Gravar/atualizar (p_api_key nulo ou vazio mantém a chave atual)
create or replace function public.save_integration(
  p_tenant uuid, p_provider text, p_api_key text, p_environment text, p_enabled boolean, p_settings jsonb)
returns json
as $$
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then
    raise exception 'Apenas o dono ou administradores da empresa' using errcode = '42501';
  end if;
  if p_provider <> 'notaas' then raise exception 'Integração desconhecida' using errcode = '22023'; end if;
  if p_api_key is not null and p_api_key <> '' and (length(p_api_key) < 12 or length(p_api_key) > 300) then
    raise exception 'Chave de API inválida' using errcode = '22023';
  end if;
  insert into public.tenant_integrations (tenant_id, provider, api_key, environment, enabled, settings, updated_at, updated_by)
  values (p_tenant, p_provider, nullif(trim(p_api_key), ''), coalesce(p_environment, 'sandbox'), coalesce(p_enabled, false),
          coalesce(p_settings, '{}'::jsonb), now(), auth.uid())
  on conflict (tenant_id, provider) do update
     set api_key = coalesce(nullif(trim(excluded.api_key), ''), public.tenant_integrations.api_key),
         environment = excluded.environment,
         enabled = excluded.enabled,
         settings = excluded.settings,
         updated_at = now(),
         updated_by = auth.uid();
  return public.get_integration(p_tenant, p_provider);
end $$
language plpgsql security definer set search_path = '';

create or replace function public.remove_integration(p_tenant uuid, p_provider text)
returns void
as $$
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then
    raise exception 'Apenas o dono ou administradores da empresa' using errcode = '42501';
  end if;
  delete from public.tenant_integrations where tenant_id = p_tenant and provider = p_provider;
end $$
language plpgsql security definer set search_path = '';

revoke all on function public.get_integration(uuid, text) from public, anon;
revoke all on function public.save_integration(uuid, text, text, text, boolean, jsonb) from public, anon;
revoke all on function public.remove_integration(uuid, text) from public, anon;
grant execute on function public.get_integration(uuid, text) to authenticated;
grant execute on function public.save_integration(uuid, text, text, text, boolean, jsonb) to authenticated;
grant execute on function public.remove_integration(uuid, text) to authenticated;
