-- =====================================================================
-- 0043: ações em massa nos produtos do estoque
-- ativar, inativar, excluir, zerar estoque e dar entrada de estoque.
-- Produto com variações: a ação vale para ele e para todas as variações
-- (o estoque fica nas variações).
-- =====================================================================
create or replace function public.bulk_products(p_tenant uuid, p_ids uuid[], p_action text, p_qty numeric default null, p_reason text default null)
returns json
as $$
declare r record; n int := 0; v_ids uuid[];
begin
  if not public.can_edit(p_tenant, 'stock') then raise exception 'Sem permissão no estoque' using errcode = '42501'; end if;
  if p_action not in ('activate', 'deactivate', 'delete', 'zero', 'add') then raise exception 'Ação inválida' using errcode = '22023'; end if;
  if coalesce(array_length(p_ids, 1), 0) = 0 then raise exception 'Selecione pelo menos um produto' using errcode = '22023'; end if;
  if array_length(p_ids, 1) > 5000 then raise exception 'Selecione no máximo 5000 produtos por vez' using errcode = '22023'; end if;
  -- os escolhidos + as variações deles (só desta empresa)
  select array_agg(id) into v_ids from public.products
   where tenant_id = p_tenant and (id = any(p_ids) or parent_id = any(p_ids));
  if v_ids is null then raise exception 'Produtos não encontrados' using errcode = 'P0002'; end if;

  if p_action in ('activate', 'deactivate') then
    update public.products set active = (p_action = 'activate'), updated_at = now()
     where tenant_id = p_tenant and id = any(v_ids) and active is distinct from (p_action = 'activate');
    get diagnostics n = row_count;
  elsif p_action = 'delete' then
    delete from public.products where tenant_id = p_tenant and id = any(v_ids) and parent_id is null;
    get diagnostics n = row_count;
    delete from public.products where tenant_id = p_tenant and id = any(v_ids);
  elsif p_action = 'zero' then
    -- só onde o estoque fica: produto sem variações ativas, ou a própria variação
    for r in select p.id, p.stock_qty from public.products p
              where p.tenant_id = p_tenant and p.id = any(v_ids) and p.stock_qty <> 0
                and not exists (select 1 from public.products c where c.tenant_id = p_tenant and c.parent_id = p.id) loop
      perform public.apply_stock_move(p_tenant, r.id, 'adjust', -r.stock_qty, null, coalesce(nullif(trim(p_reason), ''), 'Estoque zerado em massa'), null);
      n := n + 1;
    end loop;
  else
    if coalesce(p_qty, 0) <= 0 or p_qty > 1000000 then raise exception 'Informe a quantidade para dar entrada' using errcode = '22023'; end if;
    for r in select p.id from public.products p
              where p.tenant_id = p_tenant and p.id = any(v_ids) and p.active
                and not exists (select 1 from public.products c where c.tenant_id = p_tenant and c.parent_id = p.id and c.active) loop
      perform public.apply_stock_move(p_tenant, r.id, 'in', p_qty, null, coalesce(nullif(trim(p_reason), ''), 'Entrada em massa'), null);
      n := n + 1;
    end loop;
  end if;
  return json_build_object('count', n);
end $$ language plpgsql security definer set search_path = '';
revoke all on function public.bulk_products(uuid, uuid[], text, numeric, text) from public, anon;
grant execute on function public.bulk_products(uuid, uuid[], text, numeric, text) to authenticated;
