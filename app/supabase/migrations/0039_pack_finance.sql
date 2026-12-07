-- =====================================================================
-- 0039: entrada de caixas fechadas com lançamento no financeiro
-- O valor (caixas × custo da caixa) entra em Contas a pagar, já pago ou em aberto.
-- =====================================================================
drop function if exists public.receive_pack(uuid, numeric, text);
create or replace function public.receive_pack(p_parent uuid, p_boxes numeric, p_reason text default null,
                                               p_finance boolean default false, p_paid boolean default false, p_due date default null)
returns json
as $$
declare par public.products; ch record; n int := 0; v_total numeric := 0; v_cost numeric; v_amount numeric := 0; v_entry uuid;
begin
  select * into par from public.products where id = p_parent;
  if par.id is null then raise exception 'Produto não encontrado' using errcode = 'P0002'; end if;
  if not public.can_edit(par.tenant_id, 'stock') then raise exception 'Sem permissão no estoque' using errcode = '42501'; end if;
  if p_boxes is null or p_boxes <= 0 or p_boxes > 10000 or p_boxes <> trunc(p_boxes) then raise exception 'Informe quantas caixas fechadas (número inteiro)' using errcode = '22023'; end if;
  for ch in select id, pack_qty, cost from public.products where tenant_id = par.tenant_id and parent_id = par.id and active and coalesce(pack_qty, 0) > 0 loop
    perform public.apply_stock_move(par.tenant_id, ch.id, 'in', ch.pack_qty * p_boxes, nullif(ch.cost, 0),
      coalesce(nullif(trim(p_reason), ''), format('Entrada de %s caixa(s) fechada(s)', p_boxes)), null);
    n := n + 1; v_total := v_total + ch.pack_qty * p_boxes;
  end loop;
  if n = 0 then raise exception 'Informe quantas peças de cada variação vêm na caixa' using errcode = '22023'; end if;

  if coalesce(p_finance, false) then
    if not public.can_edit(par.tenant_id, 'finance') then raise exception 'Sem permissão para lançar no financeiro' using errcode = '42501'; end if;
    -- custo da caixa; sem ele, a soma do custo das peças
    v_cost := nullif(par.cost, 0);
    if v_cost is null then
      select sum(pack_qty * cost) into v_cost from public.products where tenant_id = par.tenant_id and parent_id = par.id and active and coalesce(pack_qty, 0) > 0;
    end if;
    v_amount := round(coalesce(v_cost, 0) * p_boxes, 2);
    if v_amount > 0 then
      insert into public.financial_entries (tenant_id, type, description, amount, due_date, paid_at, category)
      values (par.tenant_id, 'payable', left(format('Compra de %s caixa(s) fechada(s): %s', p_boxes, par.name), 200), v_amount,
              coalesce(p_due, current_date), case when coalesce(p_paid, false) then now() end, 'Compras de mercadoria')
      returning id into v_entry;
    end if;
  end if;
  return json_build_object('variants', n, 'units', v_total, 'amount', v_amount, 'entry', v_entry);
end $$
language plpgsql security definer set search_path = '';
revoke all on function public.receive_pack(uuid, numeric, text, boolean, boolean, date) from public, anon;
grant execute on function public.receive_pack(uuid, numeric, text, boolean, boolean, date) to authenticated;
