-- =====================================================================
-- 0027: uso do plano (para "Minha assinatura") e busca geral (Ctrl+K)
-- =====================================================================
create or replace function public.plan_usage(p_tenant uuid)
returns json
as $$
declare t public.tenants;
begin
  if not public.is_member(p_tenant) and not public.is_platform_admin() then raise exception 'Sem acesso' using errcode = '42501'; end if;
  select * into t from public.tenants where id = p_tenant;
  return json_build_object(
    'plan', t.plan, 'status', t.status, 'trial_ends_at', t.trial_ends_at, 'paid_until', t.plan_paid_until,
    'users', (select count(*) from public.memberships where tenant_id = p_tenant),
    'user_limit', coalesce((select user_limit from public.platform_plans where plan::text = t.plan::text), 1),
    'clients', (select count(*) from public.clients where tenant_id = p_tenant),
    'products', (select count(*) from public.products where tenant_id = p_tenant),
    'orders_month', (select count(*) from public.service_orders where tenant_id = p_tenant and created_at >= date_trunc('month', now())),
    'sales_month', (select count(*) from public.sales where tenant_id = p_tenant and created_at >= date_trunc('month', now()))
  );
end $$
language plpgsql stable security definer set search_path = '';

-- busca geral: clientes, ordens e produtos, só do que a pessoa pode ver
create or replace function public.global_search(p_tenant uuid, p_q text)
returns json
as $$
declare
  q text := trim(coalesce(p_q, ''));
  like_q text;
  digits text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
begin
  if length(q) < 2 then return '[]'::json; end if;
  if not public.is_member(p_tenant) and not public.is_platform_admin() then return '[]'::json; end if;
  like_q := '%' || replace(replace(replace(left(q, 80), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return coalesce((select json_agg(r) from (
    (select 'client' as kind, c.id::text as id, c.name as title,
            concat_ws(' · ', '#' || lpad(c.number::text, 6, '0'), c.phone, c.document) as sub
       from public.clients c
      where c.tenant_id = p_tenant and public.can_view(p_tenant, 'clients')
        and (c.name ilike like_q or (length(digits) >= 3 and (regexp_replace(coalesce(c.phone, ''), '\D', '', 'g') like '%' || digits || '%'
             or regexp_replace(coalesce(c.document, ''), '\D', '', 'g') like '%' || digits || '%' or c.number::text = digits)))
      order by c.name limit 6)
    union all
    (select 'order', o.id::text, concat('OS nº ', o.number, ' — ', o.title), concat_ws(' · ', cl.name, o.status::text, o.protocol)
       from public.service_orders o left join public.clients cl on cl.tenant_id = o.tenant_id and cl.id = o.client_id
      where o.tenant_id = p_tenant and public.can_view(p_tenant, 'orders')
        and (o.title ilike like_q or cl.name ilike like_q or o.number::text = digits or (length(digits) >= 6 and o.protocol like '%' || digits || '%'))
      order by o.created_at desc limit 6)
    union all
    (select 'product', p.id::text, p.name, concat_ws(' · ', p.sku, p.barcode)
       from public.products p
      where p.tenant_id = p_tenant and public.can_view(p_tenant, 'stock')
        and (p.name ilike like_q or p.sku ilike like_q or p.barcode = q)
      order by p.name limit 6)
  ) r), '[]'::json);
end $$
language plpgsql stable security definer set search_path = '';

revoke all on function public.plan_usage(uuid) from public, anon;
grant execute on function public.plan_usage(uuid) to authenticated;
revoke all on function public.global_search(uuid, text) from public, anon;
grant execute on function public.global_search(uuid, text) to authenticated;
