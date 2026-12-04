-- =====================================================================
-- 0025: fechar OS lança o valor cobrado no Financeiro (a receber) e
--       permite marcar como recebido na hora
-- =====================================================================
create or replace function public.sync_order_on_close()
returns trigger
as $$
declare
  v_cost  numeric;
  e       public.financial_entries;
  line    jsonb;
  rec     record;
  v_prod  uuid;
  v_qty   numeric;
  v_total numeric;
  r       public.financial_entries;
begin
  -- custos (soma qty × custo) → conta a pagar "Custos de OS", criada uma vez e atualizada enquanto não for editada nem paga
  if new.status = 'done' and (old.status is distinct from 'done' or old.costs is distinct from new.costs) then
    select coalesce(sum(coalesce((l->>'qty')::numeric, 0) * coalesce((l->>'cost')::numeric, 0)), 0) into v_cost
      from jsonb_array_elements(new.costs) l;
    select * into e from public.financial_entries
     where tenant_id = new.tenant_id and order_id = new.id and type = 'payable' and category = 'Custos de OS'
     order by created_at limit 1;
    if e.id is null and v_cost > 0 then
      insert into public.financial_entries (tenant_id, type, description, amount, due_date, client_id, order_id, category, auto_amount, created_by)
      values (new.tenant_id, 'payable', format('Custos da OS nº %s — %s', new.number, new.title), round(v_cost, 2), current_date,
              new.client_id, new.id, 'Custos de OS', round(v_cost, 2), auth.uid());
    elsif e.id is not null and e.paid_at is null and e.amount = e.auto_amount and round(v_cost, 2) <> e.amount then
      if v_cost > 0 then
        update public.financial_entries set amount = round(v_cost, 2), auto_amount = round(v_cost, 2) where id = e.id;
      else
        delete from public.financial_entries where id = e.id;
      end if;
    end if;
  end if;

  -- valor cobrado (serviço + itens cobrados) → conta a receber "Serviços", criada uma vez ao concluir
  -- e atualizada enquanto não for editada à mão nem recebida
  if new.status = 'done' and (old.status is distinct from 'done' or old.costs is distinct from new.costs or old.amount is distinct from new.amount) then
    select coalesce(new.amount, 0) + coalesce((select sum(coalesce((l->>'qty')::numeric, 0) * coalesce((l->>'price')::numeric, 0))
                                               from jsonb_array_elements(coalesce(new.costs, '[]'::jsonb)) l), 0) into v_total;
    select * into r from public.financial_entries
     where tenant_id = new.tenant_id and order_id = new.id and type = 'receivable'
     order by created_at limit 1;
    if r.id is null and v_total > 0 then
      insert into public.financial_entries (tenant_id, type, description, amount, due_date, client_id, order_id, category, auto_amount, created_by)
      values (new.tenant_id, 'receivable', format('OS nº %s — %s', new.number, new.title), round(v_total, 2), current_date,
              new.client_id, new.id, 'Serviços', round(v_total, 2), auth.uid());
    elsif r.id is not null and r.paid_at is null and r.auto_amount is not null and r.amount = r.auto_amount and round(v_total, 2) <> r.amount then
      if v_total > 0 then
        update public.financial_entries set amount = round(v_total, 2), auto_amount = round(v_total, 2) where id = r.id;
      elsif not exists (select 1 from public.payment_charges pc where pc.financial_entry_id = r.id) then
        delete from public.financial_entries where id = r.id;
      end if;
    end if;
  end if;

  -- baixa de estoque das linhas com produto, uma vez ao concluir; volta se a OS for reaberta
  if new.status = 'done' and not new.stock_posted then
    for line in select * from jsonb_array_elements(new.costs) loop
      v_prod := nullif(line->>'product_id', '')::uuid;
      v_qty := coalesce((line->>'qty')::numeric, 0);
      if v_prod is not null and v_qty > 0 and exists (select 1 from public.products where tenant_id = new.tenant_id and id = v_prod) then
        perform public.apply_stock_move(new.tenant_id, v_prod, 'order', -v_qty, nullif(line->>'cost', '')::numeric, format('OS nº %s', new.number), new.id);
      end if;
    end loop;
    new.stock_posted := true;
  elsif new.status <> 'done' and old.status = 'done' and old.stock_posted then
    for rec in select product_id, sum(qty) q from public.stock_movements
                where tenant_id = new.tenant_id and order_id = new.id group by product_id having sum(qty) <> 0 loop
      perform public.apply_stock_move(new.tenant_id, rec.product_id, 'order_return', -rec.q, null, format('OS nº %s reaberta', new.number), new.id);
    end loop;
    new.stock_posted := false;
  end if;
  return new;
end $$
language plpgsql security definer set search_path = '';


create or replace function public.order_mark_received(p_order uuid, p_method text)
returns json
as $$
declare o public.service_orders; n int;
begin
  select * into o from public.service_orders where id = p_order;
  if o.id is null or not public.can_edit(o.tenant_id, 'orders') then raise exception 'OS não encontrada' using errcode = 'P0002'; end if;
  update public.financial_entries set paid_at = now()
   where tenant_id = o.tenant_id and order_id = o.id and type = 'receivable' and paid_at is null;
  get diagnostics n = row_count;
  update public.service_orders set receipt_method = coalesce(nullif(trim(p_method), ''), receipt_method) where id = o.id;
  return json_build_object('updated', n);
end $$
language plpgsql security definer set search_path = '';

revoke all on function public.order_mark_received(uuid, text) from public, anon;
grant execute on function public.order_mark_received(uuid, text) to authenticated;
