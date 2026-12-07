-- =====================================================================
-- 0037: código de barras automático (EAN-13 de uso interno, prefixo 20)
-- Contador por empresa + conferência com os códigos já cadastrados + índice
-- único (tenant_id, barcode): nunca gera código repetido, nem com duas pessoas
-- gerando ao mesmo tempo (o contador é travado na atualização).
-- =====================================================================
alter table public.tenants add column if not exists barcode_seq bigint not null default 0;

-- dígito verificador EAN-13 para 12 dígitos
create or replace function public.ean13_check(p_body text)
returns text
as $$
  select ((10 - (sum(substr(p_body, i, 1)::int * case when i % 2 = 0 then 3 else 1 end) % 10)) % 10)::text
    from generate_series(1, 12) i
$$
language sql immutable set search_path = '';

-- próximo código livre da empresa (reserva o número no contador)
create or replace function public.next_barcode(p_tenant uuid)
returns text
as $$
declare n bigint; v_body text; v_code text; tries int := 0;
begin
  if not public.can_edit(p_tenant, 'stock') then raise exception 'Sem permissão no estoque' using errcode = '42501'; end if;
  loop
    tries := tries + 1;
    if tries > 1000 then raise exception 'Não foi possível gerar um código livre' using errcode = 'P0001'; end if;
    update public.tenants set barcode_seq = barcode_seq + 1 where id = p_tenant returning barcode_seq into n;
    if n is null then raise exception 'Empresa não encontrada' using errcode = 'P0002'; end if;
    if n > 9999999999 then raise exception 'Acabaram os códigos internos desta empresa' using errcode = 'P0001'; end if;
    v_body := '20' || lpad(n::text, 10, '0');
    v_code := v_body || public.ean13_check(v_body);
    exit when not exists (select 1 from public.products where tenant_id = p_tenant and barcode = v_code);
  end loop;
  return v_code;
end $$
language plpgsql security definer set search_path = '';
revoke all on function public.next_barcode(uuid) from public, anon;
grant execute on function public.next_barcode(uuid) to authenticated;

-- gera para os produtos sem código (todos, ou só os da lista)
create or replace function public.generate_barcodes(p_tenant uuid, p_ids uuid[] default null)
returns json
as $$
declare r record; v_code text; n int := 0; v_items jsonb := '[]'::jsonb;
begin
  if not public.can_edit(p_tenant, 'stock') then raise exception 'Sem permissão no estoque' using errcode = '42501'; end if;
  for r in select id from public.products
            where tenant_id = p_tenant and barcode is null and active and (p_ids is null or id = any(p_ids))
            order by number limit 5000 for update skip locked loop
    v_code := public.next_barcode(p_tenant);
    update public.products set barcode = v_code, updated_at = now() where id = r.id and barcode is null;
    if found then n := n + 1; v_items := v_items || jsonb_build_object('id', r.id, 'barcode', v_code); end if;
  end loop;
  return json_build_object('count', n, 'items', v_items);
end $$
language plpgsql security definer set search_path = '';
revoke all on function public.generate_barcodes(uuid, uuid[]) from public, anon;
grant execute on function public.generate_barcodes(uuid, uuid[]) to authenticated;
