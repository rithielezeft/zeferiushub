-- 0012_pix_test_code.sql — QR de R$ 0,01 para a empresa conferir a própria chave Pix.
create or replace function public.pix_test_code(p_tenant uuid)
returns text
as $$
declare s jsonb;
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then
    raise exception 'Apenas o dono ou administradores da empresa' using errcode = '42501';
  end if;
  select settings into s from public.tenant_integrations where tenant_id = p_tenant and provider = 'pix';
  if s is null or coalesce(s->>'pix_key', '') = '' then return null; end if;
  return public.pix_brcode(s->>'pix_key', s->>'merchant_name', s->>'merchant_city', 0.01, 'TESTE');
end $$
language plpgsql stable security definer set search_path = '';
revoke all on function public.pix_test_code(uuid) from public, anon;
grant execute on function public.pix_test_code(uuid) to authenticated;
