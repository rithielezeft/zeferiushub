-- 0020 — Ambiente: o mesmo sistema rodando em outro domínio, com outro nome.
--  • nome, logo, endereço do site e da API ficam no banco (o admin da plataforma muda dentro do site)
--  • endereços onde o sistema roda (o backend aceita chamadas e monta links só para eles)
--  • chaves de serviços externos (Cosmos, Anthropic…) pedidas dentro do site e guardadas só para o backend

alter table public.platform_settings add column if not exists brand_name text check (brand_name is null or length(trim(brand_name)) between 2 and 60);
alter table public.platform_settings add column if not exists brand_logo text check (brand_logo is null or (brand_logo ~ '^(https://|data:image/(png|jpeg|webp|svg\+xml);base64,)' and length(brand_logo) <= 400000));
alter table public.platform_settings add column if not exists public_url text check (public_url is null or public_url ~ '^https?://[^/\s]+$');
alter table public.platform_settings add column if not exists api_url text check (api_url is null or api_url ~ '^https?://[^\s]+$');
alter table public.platform_settings add column if not exists app_urls text[] not null default '{}' check (coalesce(array_length(app_urls, 1), 0) <= 20);

-- Leitura pública (tela de login, portal, link de pagamento): só o que pode aparecer para qualquer pessoa
create or replace function public.get_platform_environment()
returns json
as $$
  select json_build_object('brand_name', brand_name, 'brand_logo', brand_logo, 'public_url', public_url, 'api_url', api_url,
                           'support_whatsapp', support_whatsapp, 'support_email', support_email)
    from public.platform_settings where id
$$
language sql stable security definer set search_path = '';

create or replace function public.admin_get_environment()
returns json
as $$
begin
  if not public.is_platform_admin() then raise exception 'Apenas o admin da plataforma' using errcode = '42501'; end if;
  return (select json_build_object('brand_name', brand_name, 'brand_logo', brand_logo, 'public_url', public_url, 'api_url', api_url, 'app_urls', app_urls)
            from public.platform_settings where id);
end $$
language plpgsql stable security definer set search_path = '';

create or replace function public.normalize_origin(p text)
returns text
as $$
  select case when x ~ '^https://[a-z0-9.-]+(:[0-9]+)?$' or x ~ '^http://(localhost|127\.0\.0\.1)(:[0-9]+)?$' then x end
    from (select lower(regexp_replace(trim(coalesce(p, '')), '/+$', '')) x) s
$$
language sql immutable set search_path = '';

create or replace function public.admin_set_environment(p_brand_name text, p_brand_logo text, p_public_url text, p_api_url text)
returns json
as $$
declare v_pub text := public.normalize_origin(p_public_url);
begin
  if not public.is_platform_admin() then raise exception 'Apenas o admin da plataforma' using errcode = '42501'; end if;
  if nullif(trim(p_public_url), '') is not null and v_pub is null then raise exception 'Endereço do site inválido (use https://seudominio.com.br)' using errcode = '22023'; end if;
  if nullif(trim(p_api_url), '') is not null and trim(p_api_url) !~ '^https://[^\s]+$' and trim(p_api_url) !~ '^http://(localhost|127\.0\.0\.1)' then
    raise exception 'Endereço da API inválido (use https://)' using errcode = '22023';
  end if;
  update public.platform_settings
     set brand_name = nullif(trim(p_brand_name), ''), brand_logo = nullif(p_brand_logo, ''),
         public_url = v_pub, api_url = nullif(regexp_replace(trim(coalesce(p_api_url, '')), '/+$', ''), ''),
         app_urls = case when v_pub is null or v_pub = any(app_urls) then app_urls else app_urls || v_pub end
   where id;
  return public.admin_get_environment();
end $$
language plpgsql security definer set search_path = '';

-- Quando o admin abre o sistema num domínio novo, esse endereço passa a ser aceito pelo backend
create or replace function public.register_app_url(p_url text)
returns text[]
as $$
declare v text := public.normalize_origin(p_url); r text[];
begin
  if not public.is_platform_admin() then raise exception 'Apenas o admin da plataforma' using errcode = '42501'; end if;
  if v is null then raise exception 'Endereço inválido' using errcode = '22023'; end if;
  update public.platform_settings set app_urls = case when v = any(app_urls) then app_urls else app_urls || v end where id returning app_urls into r;
  return r;
end $$
language plpgsql security definer set search_path = '';

create or replace function public.remove_app_url(p_url text)
returns text[]
as $$
declare r text[];
begin
  if not public.is_platform_admin() then raise exception 'Apenas o admin da plataforma' using errcode = '42501'; end if;
  update public.platform_settings set app_urls = array_remove(app_urls, lower(trim(p_url))) where id returning app_urls into r;
  return r;
end $$
language plpgsql security definer set search_path = '';

-- Chaves de serviços externos usadas pelo backend. Ninguém lê pelo site: só o backend (secret key).
create table if not exists public.platform_secrets (
  name       text primary key check (name in ('cosmos_token', 'anthropic_api_key', 'anthropic_model')),
  value      text not null check (length(value) between 1 and 600),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
create index if not exists platform_secrets_updated_by_idx on public.platform_secrets (updated_by);
alter table public.platform_secrets enable row level security;
revoke all on public.platform_secrets from anon, authenticated;

create or replace function public.admin_list_secrets()
returns json
as $$
begin
  if not public.is_platform_admin() then raise exception 'Apenas o admin da plataforma' using errcode = '42501'; end if;
  return coalesce((select json_agg(json_build_object('name', name, 'hint', case when name = 'anthropic_model' then value else '••••' || right(value, 4) end, 'updated_at', updated_at))
                     from public.platform_secrets), '[]'::json);
end $$
language plpgsql stable security definer set search_path = '';

create or replace function public.admin_set_secret(p_name text, p_value text)
returns json
as $$
begin
  if not public.is_platform_admin() then raise exception 'Apenas o admin da plataforma' using errcode = '42501'; end if;
  if p_name not in ('cosmos_token', 'anthropic_api_key', 'anthropic_model') then raise exception 'Chave desconhecida' using errcode = '22023'; end if;
  if nullif(trim(coalesce(p_value, '')), '') is null then
    delete from public.platform_secrets where name = p_name;
  else
    if trim(p_value) ~ '\s' then raise exception 'A chave não pode ter espaços' using errcode = '22023'; end if;
    insert into public.platform_secrets (name, value, updated_by) values (p_name, trim(p_value), auth.uid())
    on conflict (name) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
  end if;
  return public.admin_list_secrets();
end $$
language plpgsql security definer set search_path = '';

do $$
declare f text;
begin
  foreach f in array array['admin_get_environment()', 'admin_set_environment(text, text, text, text)', 'register_app_url(text)',
                           'remove_app_url(text)', 'admin_list_secrets()', 'admin_set_secret(text, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  execute 'revoke all on function public.get_platform_environment() from public';
  execute 'grant execute on function public.get_platform_environment() to anon, authenticated';
  execute 'revoke all on function public.normalize_origin(text) from public, anon, authenticated';
end $$;
