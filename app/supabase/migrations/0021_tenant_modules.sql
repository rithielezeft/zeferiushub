-- 0021 — Módulos por empresa, controlados pelo admin da plataforma
--  • extra_segments: ramos adicionais (campos, tipos de OS, bens e campos de produto de outros ramos)
--  • module_overrides: libera ou bloqueia um módulo para a empresa, independente do plano
-- A empresa não consegue mudar isso sozinha (as colunas não entram no grant de update dos membros).

alter table public.tenants add column if not exists extra_segments text[] not null default '{}';
alter table public.tenants add column if not exists module_overrides jsonb not null default '{}'::jsonb;
alter table public.tenants drop constraint if exists tenants_extra_segments_check;
alter table public.tenants add constraint tenants_extra_segments_check
  check (coalesce(array_length(extra_segments, 1), 0) <= 12 and array_to_string(extra_segments, ',') ~ '^([a-z_]{2,30}(,[a-z_]{2,30})*)?$');
alter table public.tenants drop constraint if exists tenants_module_overrides_check;
alter table public.tenants add constraint tenants_module_overrides_check check (jsonb_typeof(module_overrides) = 'object');

create or replace function public.tenant_module_enabled(p_tenant uuid, p_module text)
returns boolean
as $$
  select coalesce((
    select case
      when t.status in ('suspended', 'cancelled') then false
      when t.module_overrides ? p_module then (t.module_overrides ->> p_module)::boolean
      when t.plan = 'gratis' then p_module in ('clients', 'orders', 'contracts', 'quotes')
      else true
    end
    from public.tenants t where t.id = p_tenant), false)
$$
language sql stable security definer set search_path = '';

create or replace function public.admin_set_tenant_modules(p_tenant uuid, p_segment text, p_extra_segments text[], p_overrides jsonb)
returns json
as $$
declare
  v_mods text[] := array['clients', 'quotes', 'orders', 'contracts', 'agenda', 'finance', 'stock', 'sales'];
  v_over jsonb;
  t public.tenants;
begin
  if not public.is_platform_admin() then raise exception 'Apenas o admin da plataforma' using errcode = '42501'; end if;
  -- só módulos conhecidos, com true/false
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

-- quantas empresas usam cada ramo e cada módulo liberado/bloqueado (aba Módulos do admin)
create or replace function public.admin_module_usage()
returns json
as $$
begin
  if not public.is_platform_admin() then raise exception 'Apenas o admin da plataforma' using errcode = '42501'; end if;
  return json_build_object(
    'segments', coalesce((select json_object_agg(segment, n) from (select segment, count(*) n from public.tenants group by segment) s), '{}'::json),
    'extras', coalesce((select json_object_agg(s, n) from (select s, count(*) n from public.tenants, unnest(extra_segments) s group by s) x), '{}'::json),
    'overrides', coalesce((select json_object_agg(k, json_build_object('on', on_n, 'off', off_n)) from (
        select key k, count(*) filter (where value = 'true'::jsonb) on_n, count(*) filter (where value = 'false'::jsonb) off_n
          from public.tenants, jsonb_each(module_overrides) group by key) y), '{}'::json));
end $$
language plpgsql stable security definer set search_path = '';

revoke all on function public.admin_set_tenant_modules(uuid, text, text[], jsonb) from public, anon;
grant execute on function public.admin_set_tenant_modules(uuid, text, text[], jsonb) to authenticated;
revoke all on function public.admin_module_usage() from public, anon;
grant execute on function public.admin_module_usage() to authenticated;
