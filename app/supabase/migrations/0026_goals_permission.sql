-- =====================================================================
-- 0026: "Metas e comissões" vira permissão própria (por pessoa ou setor)
--   none = não vê | view = vê as próprias metas e comissão | edit = gerencia metas e comissões
-- =====================================================================
create or replace function public.perm_default(p_key text)
returns text
as $$
  select case
    when p_key in ('clients', 'quotes', 'orders', 'contracts', 'agenda', 'stock', 'sales', 'chat') then 'edit'
    when p_key in ('goals') then 'view'
    when p_key in ('finance', 'kpis', 'reports', 'company', 'order_types', 'contract_templates') then 'none'
    else null end
$$
language sql immutable set search_path = '';

create or replace function public.my_permissions(p_tenant uuid)
returns jsonb
as $$
  select jsonb_object_agg(k, case when k in ('clients','quotes','orders','contracts','agenda','finance','stock','sales','chat')
                                  then public.module_access(p_tenant, k) else public.member_perm(p_tenant, k) end)
    from unnest(array['clients','quotes','orders','contracts','agenda','finance','stock','sales','chat','goals','kpis','reports','company','order_types','contract_templates']) as k
$$
language sql stable security definer set search_path = '';

-- metas: ver exige a permissão; gerenciar exige dono/admin ou "editar" em metas
drop policy if exists goals_select on public.goals;
create policy goals_select on public.goals for select to authenticated
  using (public.is_member(tenant_id) and public.member_perm(tenant_id, 'goals') <> 'none');
drop policy if exists goals_write on public.goals;
create policy goals_write on public.goals for all to authenticated
  using (public.member_perm(tenant_id, 'goals') = 'edit')
  with check (public.member_perm(tenant_id, 'goals') = 'edit');

create or replace function public.set_member_commission(p_tenant uuid, p_user uuid, p_rate numeric)
returns void
as $$
begin
  if public.member_perm(p_tenant, 'goals') <> 'edit' then raise exception 'Sem permissão para gerenciar metas e comissões' using errcode = '42501'; end if;
  update public.memberships set commission_rate = greatest(0, least(100, round(coalesce(p_rate, 0), 2))) where tenant_id = p_tenant and user_id = p_user;
end $$
language plpgsql security definer set search_path = '';

-- progresso: quem não tem a permissão não recebe nada; quem gerencia vê todos
do $$
declare d text;
begin
  select pg_get_functiondef('public.goal_progress(uuid, text)'::regprocedure) into d;
  d := replace(d, 'public.member_perm(p_tenant, ''reports'') <> ''none'' or public.member_perm(p_tenant, ''kpis'') <> ''none''',
                  'public.member_perm(p_tenant, ''reports'') <> ''none'' or public.member_perm(p_tenant, ''kpis'') <> ''none'' or public.member_perm(p_tenant, ''goals'') = ''edit''');
  d := replace(d, 'if not public.is_member(p_tenant) and not public.is_platform_admin() then raise exception ''Sem acesso'' using errcode = ''42501''; end if;',
                  'if (not public.is_member(p_tenant) and not public.is_platform_admin()) or public.member_perm(p_tenant, ''goals'') = ''none'' then raise exception ''Sem acesso a metas e comissões'' using errcode = ''42501''; end if;');
  execute d;
end $$;
