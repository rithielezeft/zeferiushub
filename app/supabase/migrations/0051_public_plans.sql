-- 0051: planos visíveis na página inicial (visitante sem login)
create or replace function public.public_plans()
returns json
as $$
  select coalesce(json_agg(json_build_object('plan', p.plan, 'name', p.name, 'who', p.who, 'price_monthly', p.price_monthly,
           'price_yearly', p.price_yearly, 'user_limit', p.user_limit, 'features', p.features, 'highlight', p.highlight) order by p.position), '[]'::json)
    from public.platform_plans p where p.active
$$ language sql stable security definer set search_path = '';
grant execute on function public.public_plans() to anon, authenticated;
