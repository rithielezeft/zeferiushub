-- =====================================================================
-- 0028: páginas por ramo — a empresa (planos Negócios e Empresarial) escolhe
--       quais páginas usar e pode somar ramos de atividade
-- =====================================================================
alter table public.tenants add column if not exists page_settings jsonb not null default '{}'::jsonb;
alter table public.tenants drop constraint if exists tenants_page_settings_check;
alter table public.tenants add constraint tenants_page_settings_check check (jsonb_typeof(page_settings) = 'object');

create or replace function public.set_company_pages(p_tenant uuid, p_pages jsonb, p_extra_segments text[])
returns json
as $$
declare
  t public.tenants;
  v_mods text[] := array['clients', 'quotes', 'orders', 'contracts', 'agenda', 'finance', 'stock', 'sales', 'chat'];
  v_pages jsonb;
  v_extra text[];
begin
  select * into t from public.tenants where id = p_tenant;
  if t.id is null then raise exception 'Empresa não encontrada' using errcode = 'P0002'; end if;
  if not public.is_platform_admin() then
    if public.team_admin_role(p_tenant) is null then raise exception 'Só o dono ou um administrador' using errcode = '42501'; end if;
    if t.plan::text not in ('negocios', 'empresarial') then
      raise exception 'Escolher páginas e somar ramos está disponível nos planos Negócios e Empresarial' using errcode = '42501';
    end if;
  end if;
  select coalesce(jsonb_object_agg(key, (value #>> '{}')::boolean), '{}'::jsonb) into v_pages
    from jsonb_each(coalesce(p_pages, '{}'::jsonb))
   where key = any(v_mods) and (value #>> '{}') in ('true', 'false');
  select coalesce(array_agg(distinct x), '{}') into v_extra
    from unnest(coalesce(p_extra_segments, '{}')) x
   where x ~ '^[a-z_]{2,30}$' and x is distinct from t.segment;
  if coalesce(array_length(v_extra, 1), 0) > 12 then raise exception 'No máximo 12 ramos adicionais' using errcode = '22023'; end if;
  update public.tenants set page_settings = v_pages, extra_segments = v_extra where id = p_tenant;
  return json_build_object('page_settings', v_pages, 'extra_segments', v_extra);
end $$
language plpgsql security definer set search_path = '';

revoke all on function public.set_company_pages(uuid, jsonb, text[]) from public, anon;
grant execute on function public.set_company_pages(uuid, jsonb, text[]) to authenticated;
