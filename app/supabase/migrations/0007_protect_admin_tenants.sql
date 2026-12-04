-- 0007_protect_admin_tenants.sql — empresa criada por admin da plataforma nasce protegida
create or replace function public.create_tenant(p_name text, p_document text default null)
returns uuid
as $$
declare v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  insert into public.tenants (name, document, created_by, protected)
  values (trim(p_name), nullif(trim(p_document), ''), auth.uid(), public.is_platform_admin())
  returning id into v_id;
  insert into public.memberships (tenant_id, user_id, role) values (v_id, auth.uid(), 'owner');
  return v_id;
end $$
language plpgsql security definer set search_path = '';

revoke all on function public.create_tenant(text, text) from public, anon;
grant execute on function public.create_tenant(text, text) to authenticated;
