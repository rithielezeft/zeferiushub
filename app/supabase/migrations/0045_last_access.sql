-- =====================================================================
-- 0045: último acesso de cada pessoa e contatos das empresas (admin)
-- =====================================================================
alter table public.profiles add column if not exists last_seen_at timestamptz;

-- o app avisa que a pessoa está usando o sistema (no máximo 1 gravação a cada 2 min)
create or replace function public.touch_last_seen()
returns void
as $$
  update public.profiles set last_seen_at = now()
   where id = auth.uid() and (last_seen_at is null or last_seen_at < now() - interval '2 minutes')
$$ language sql security definer set search_path = '';
revoke all on function public.touch_last_seen() from public, anon;
grant execute on function public.touch_last_seen() to authenticated;

-- admin da plataforma: dono (nome, e-mail), e-mails da equipe e último acesso de cada empresa
drop function if exists public.admin_tenant_contacts();
create or replace function public.admin_tenant_contacts()
returns json
as $$
begin
  if not public.is_platform_admin() then raise exception 'Apenas o admin da plataforma' using errcode = '42501'; end if;
  return (
    with m as (
      select ms.tenant_id, ms.role::text as role, ms.created_at, u.email::text as email, p.full_name,
             nullif(greatest(coalesce(u.last_sign_in_at, '-infinity'::timestamptz), coalesce(p.last_seen_at, '-infinity'::timestamptz)), '-infinity'::timestamptz) as seen
        from public.memberships ms
        join auth.users u on u.id = ms.user_id
        left join public.profiles p on p.id = ms.user_id
    ), o as (
      select distinct on (m.tenant_id) m.tenant_id, m.full_name, m.email, m.seen from m where m.role = 'owner' order by m.tenant_id, m.created_at
    )
    select coalesce(json_agg(json_build_object(
      'tenant_id', t.id, 'owner_name', o.full_name, 'owner_email', o.email, 'owner_last_access', o.seen,
      'last_access', (select max(m.seen) from m where m.tenant_id = t.id),
      'emails', coalesce((select array_agg(m.email order by (m.role <> 'owner'), m.created_at) from m where m.tenant_id = t.id), '{}'::text[])
    )), '[]'::json)
    from public.tenants t left join o on o.tenant_id = t.id
  );
end $$ language plpgsql security definer set search_path = '';
revoke all on function public.admin_tenant_contacts() from public, anon;
grant execute on function public.admin_tenant_contacts() to authenticated;
