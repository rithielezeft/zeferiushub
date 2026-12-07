-- =====================================================================
-- 0041: admin da plataforma
--  * módulos por plano (plan_modules): plano listado só libera esses módulos;
--    plano fora da lista libera todos. Padrão: Grátis = clientes, OS, contratos, orçamentos
--  * módulos por ramo (segment_modules): quais páginas cada ramo mostra por padrão
--    (ramo fora da lista segue o padrão do sistema)
--  * comunicado para todas as empresas (aviso no topo)
-- =====================================================================
alter table public.platform_settings add column if not exists plan_modules jsonb not null
  default '{"gratis": ["clients", "orders", "contracts", "quotes"]}'::jsonb check (jsonb_typeof(plan_modules) = 'object');
alter table public.platform_settings add column if not exists segment_modules jsonb not null default '{}'::jsonb check (jsonb_typeof(segment_modules) = 'object');
alter table public.platform_settings add column if not exists announcement text check (announcement is null or length(announcement) <= 500);
alter table public.platform_settings add column if not exists announcement_level text not null default 'info' check (announcement_level in ('info', 'warning', 'success'));
alter table public.platform_settings add column if not exists announcement_until date;

create or replace function public.platform_modules_list()
returns text[]
as $$ select array['clients', 'quotes', 'orders', 'contracts', 'agenda', 'finance', 'stock', 'sales', 'chat'] $$
language sql immutable set search_path = '';

-- o plano decide os módulos (a liberação/bloqueio feito para a empresa vale mais)
create or replace function public.tenant_module_enabled(p_tenant uuid, p_module text)
returns boolean
as $$
  select coalesce((
    select case
      when t.status in ('suspended', 'cancelled') then false
      when t.module_overrides ? p_module then (t.module_overrides ->> p_module)::boolean
      when s.plan_modules ? t.plan::text then (s.plan_modules -> t.plan::text) ? p_module
      else true
    end
    from public.tenants t left join public.platform_settings s on s.id
   where t.id = p_tenant), false)
$$
language sql stable security definer set search_path = '';

-- regras que o app precisa (sem segredos): módulos por plano e por ramo, e o comunicado em vigor
create or replace function public.platform_public_rules()
returns json
as $$
  select json_build_object(
    'plan_modules', s.plan_modules,
    'segment_modules', s.segment_modules,
    'announcement', case when s.announcement is not null and (s.announcement_until is null or s.announcement_until >= current_date)
                         then json_build_object('text', s.announcement, 'level', s.announcement_level, 'until', s.announcement_until) end)
    from public.platform_settings s where s.id
$$
language sql stable security definer set search_path = '';
revoke all on function public.platform_public_rules() from public, anon;
grant execute on function public.platform_public_rules() to authenticated;

create or replace function public.admin_set_module_rules(p_plan_modules jsonb, p_segment_modules jsonb)
returns json
as $$
declare k text; v jsonb; v_plans jsonb := '{}'::jsonb; v_segs jsonb := '{}'::jsonb; v_mods text[] := public.platform_modules_list();
begin
  if not public.is_platform_admin() then raise exception 'Apenas o admin da plataforma' using errcode = '42501'; end if;
  for k, v in select * from jsonb_each(coalesce(p_plan_modules, '{}'::jsonb)) loop
    if k not in ('gratis', 'inicial', 'profissional', 'negocios', 'empresarial') then raise exception 'Plano inválido: %', k using errcode = '22023'; end if;
    if jsonb_typeof(v) <> 'array' then raise exception 'Lista de módulos inválida' using errcode = '22023'; end if;
    v_plans := v_plans || jsonb_build_object(k, (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements_text(v) x where x = any(v_mods)));
  end loop;
  for k, v in select * from jsonb_each(coalesce(p_segment_modules, '{}'::jsonb)) loop
    if k !~ '^[a-z_]{2,40}$' then raise exception 'Ramo inválido: %', k using errcode = '22023'; end if;
    if jsonb_typeof(v) <> 'array' then raise exception 'Lista de módulos inválida' using errcode = '22023'; end if;
    v_segs := v_segs || jsonb_build_object(k, (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements_text(v) x where x = any(v_mods)));
  end loop;
  update public.platform_settings set plan_modules = v_plans, segment_modules = v_segs, updated_at = now() where id;
  return json_build_object('plan_modules', v_plans, 'segment_modules', v_segs);
end $$
language plpgsql security definer set search_path = '';
revoke all on function public.admin_set_module_rules(jsonb, jsonb) from public, anon;
grant execute on function public.admin_set_module_rules(jsonb, jsonb) to authenticated;

create or replace function public.admin_set_announcement(p_text text, p_level text default 'info', p_until date default null)
returns void
as $$
begin
  if not public.is_platform_admin() then raise exception 'Apenas o admin da plataforma' using errcode = '42501'; end if;
  update public.platform_settings set
    announcement = left(nullif(trim(p_text), ''), 500),
    announcement_level = case when p_level in ('info', 'warning', 'success') then p_level else 'info' end,
    announcement_until = p_until, updated_at = now()
   where id;
end $$
language plpgsql security definer set search_path = '';
revoke all on function public.admin_set_announcement(text, text, date) from public, anon;
grant execute on function public.admin_set_announcement(text, text, date) to authenticated;

-- empresas por plano, ramo e situação (painel do admin)
create or replace function public.admin_overview()
returns json
as $$
  select case when not public.is_platform_admin() then null else json_build_object(
    'by_plan', (select coalesce(json_object_agg(plan, n), '{}'::json) from (select plan::text, count(*) n from public.tenants group by plan) x),
    'by_status', (select coalesce(json_object_agg(status, n), '{}'::json) from (select status::text, count(*) n from public.tenants group by status) x),
    'by_segment', (select coalesce(json_object_agg(segment, n), '{}'::json) from (select coalesce(segment, 'geral') segment, count(*) n from public.tenants group by 1) x),
    'new_30d', (select count(*) from public.tenants where created_at > now() - interval '30 days'),
    'expiring_7d', (select count(*) from public.tenants where plan <> 'gratis' and plan_paid_until is not null and plan_paid_until <= current_date + 7),
    'mrr', (select coalesce(sum(case when t.billing_cycle = 'yearly' then p.price_yearly / 12 else p.price_monthly end), 0)
              from public.tenants t join public.platform_plans p on p.plan::text = t.plan::text
             where t.plan <> 'gratis' and t.status = 'active')
  ) end
$$
language sql stable security definer set search_path = '';
revoke all on function public.admin_overview() from public, anon;
grant execute on function public.admin_overview() to authenticated;
