-- =====================================================================
-- 0048: gerar código de barras novo para vários produtos, inclusive
-- substituindo o que já existe (a pessoa confirma antes na tela)
-- =====================================================================
create or replace function public.replace_barcodes(p_tenant uuid, p_ids uuid[], p_replace boolean default false)
returns json
as $$
declare r record; v_code text; n int := 0; v_items jsonb := '[]'::jsonb;
begin
  if not public.can_edit(p_tenant, 'stock') then raise exception 'Sem permissão no estoque' using errcode = '42501'; end if;
  if coalesce(array_length(p_ids, 1), 0) = 0 then raise exception 'Selecione os produtos' using errcode = '22023'; end if;
  if array_length(p_ids, 1) > 5000 then raise exception 'Selecione no máximo 5000 produtos por vez' using errcode = '22023'; end if;
  for r in select id from public.products
            where tenant_id = p_tenant and id = any(p_ids) and (p_replace or barcode is null)
            order by number for update loop
    v_code := public.next_barcode(p_tenant);
    -- código novo pede etiqueta nova: volta para "Sem etiqueta"
    update public.products set barcode = v_code, label_printed_at = null, updated_at = now() where id = r.id;
    n := n + 1; v_items := v_items || jsonb_build_object('id', r.id, 'barcode', v_code);
  end loop;
  return json_build_object('count', n, 'items', v_items);
end $$
language plpgsql security definer set search_path = '';
revoke all on function public.replace_barcodes(uuid, uuid[], boolean) from public, anon;
grant execute on function public.replace_barcodes(uuid, uuid[], boolean) to authenticated;
