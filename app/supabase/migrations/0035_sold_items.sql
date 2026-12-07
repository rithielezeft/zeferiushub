-- =====================================================================
-- 0035: "Produtos vendidos" — todos os itens vendidos num dia ou período,
-- com filtros e totais; e correção de venda pelo dono/administrador
-- (forma de pagamento lançada errada, vendedor, cliente, observação,
-- custo e descrição do item), sempre registrada na auditoria.
-- =====================================================================

create or replace function public.sold_items(p_tenant uuid, p_from date, p_to date, p_session uuid default null)
returns json
as $$
declare v_admin boolean; r json;
begin
  if not public.can_view(p_tenant, 'sales') then raise exception 'Sem permissão para ver as vendas' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'Período inválido (máximo de 400 dias)' using errcode = '22023'; end if;
  v_admin := public.has_role(p_tenant, array['owner','admin']::public.member_role[]) or public.is_platform_admin();
  with s as (
    select x.* from public.sales x
     where x.tenant_id = p_tenant
       and (x.created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to
       and (p_session is null or x.session_id = p_session)
  ), it as (
    select si.id, si.sale_id, si.product_id, si.description, si.qty, si.returned_qty, si.unit_price, si.discount, si.total,
           case when v_admin then si.unit_cost end as unit_cost,
           s.number as sale_number, s.created_at, s.status, s.seller_id, s.client_id, s.session_id, s.notes,
           pr.category, pr.brand, pr.barcode, pr.variant_label,
           coalesce(nullif(pf.full_name, ''), pf.email) as seller_name, c.name as client_name, cs.number as session_number,
           (select string_agg(distinct p->>'method', ',') from jsonb_array_elements(s.payments) p) as methods
      from public.sale_items si
      join s on s.id = si.sale_id
      left join public.products pr on pr.tenant_id = si.tenant_id and pr.id = si.product_id
      left join public.profiles pf on pf.id = s.seller_id
      left join public.clients c on c.tenant_id = s.tenant_id and c.id = s.client_id
      left join public.cash_sessions cs on cs.tenant_id = s.tenant_id and cs.id = s.session_id
     where si.tenant_id = p_tenant
     order by s.created_at desc, si.id
     limit 5000
  )
  select json_build_object(
    'admin', v_admin,
    'items', coalesce((select json_agg(it) from it), '[]'::json),
    'truncated', (select count(*) from public.sale_items si join s on s.id = si.sale_id) > 5000,
    'sales', coalesce((select json_agg(json_build_object('id', s.id, 'number', s.number, 'status', s.status, 'total', s.total,
                 'subtotal', s.subtotal, 'discount', s.discount, 'change_amount', s.change_amount, 'payments', s.payments,
                 'seller_id', s.seller_id, 'client_id', s.client_id, 'notes', s.notes, 'created_at', s.created_at,
                 'session_status', cs.status) order by s.created_at desc)
               from s left join public.cash_sessions cs on cs.tenant_id = s.tenant_id and cs.id = s.session_id), '[]'::json)
  ) into r;
  return r;
end $$
language plpgsql stable security definer set search_path = '';
revoke all on function public.sold_items(uuid, date, date, uuid) from public, anon;
grant execute on function public.sold_items(uuid, date, date, uuid) to authenticated;

-- Correção de venda (só dono/administrador). p_changes aceita:
--   seller_id, client_id (null tira o cliente), notes,
--   payments: [{ index, method }]  -> troca a forma de um pagamento lançado errado (mesmo valor)
--   items:    [{ id, description?, unit_cost? }]
create or replace function public.edit_sale(p_sale uuid, p_changes jsonb)
returns json
as $$
declare v public.sales; c jsonb; i int; n int; v_old text; v_new text; v_amt numeric; v_pays jsonb; v_log text[] := '{}';
        v_it public.sale_items; v_sess public.cash_sessions; v_exp numeric; v_cash_changed boolean := false;
begin
  select * into v from public.sales where id = p_sale for update;
  if v.id is null then raise exception 'Venda não encontrada' using errcode = 'P0002'; end if;
  if not (public.has_role(v.tenant_id, array['owner','admin']::public.member_role[]) or public.is_platform_admin()) then
    raise exception 'Só o dono ou um administrador pode corrigir vendas' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_changes, '{}'::jsonb)) <> 'object' then raise exception 'Alterações inválidas' using errcode = '22023'; end if;
  if v.status <> 'completed' and (p_changes ? 'payments' or p_changes ? 'items' or p_changes ? 'seller_id' or p_changes ? 'client_id') then
    raise exception 'Venda cancelada: só a observação pode ser alterada' using errcode = '22023';
  end if;

  -- vendedor
  if p_changes ? 'seller_id' and (p_changes->>'seller_id') is distinct from v.seller_id::text then
    if nullif(p_changes->>'seller_id', '') is null
       or not exists (select 1 from public.memberships where tenant_id = v.tenant_id and user_id = (p_changes->>'seller_id')::uuid) then
      raise exception 'Vendedor precisa ser alguém da equipe' using errcode = '22023';
    end if;
    update public.sales set seller_id = (p_changes->>'seller_id')::uuid where id = v.id;
    v_log := v_log || 'vendedor'::text;
  end if;

  -- cliente
  if p_changes ? 'client_id' and (nullif(p_changes->>'client_id', '')) is distinct from v.client_id::text then
    if nullif(p_changes->>'client_id', '') is not null
       and not exists (select 1 from public.clients where tenant_id = v.tenant_id and id = (p_changes->>'client_id')::uuid) then
      raise exception 'Cliente não encontrado' using errcode = 'P0002';
    end if;
    if nullif(p_changes->>'client_id', '') is null and exists (select 1 from jsonb_array_elements(v.payments) p where p->>'method' = 'fiado') then
      raise exception 'Venda a prazo precisa de um cliente' using errcode = '22023';
    end if;
    update public.sales set client_id = nullif(p_changes->>'client_id', '')::uuid where id = v.id;
    update public.financial_entries set client_id = nullif(p_changes->>'client_id', '')::uuid
     where tenant_id = v.tenant_id and sale_id = v.id and type = 'receivable';
    v_log := v_log || 'cliente'::text;
  end if;

  -- observação
  if p_changes ? 'notes' and nullif(trim(p_changes->>'notes'), '') is distinct from v.notes then
    update public.sales set notes = left(nullif(trim(p_changes->>'notes'), ''), 500) where id = v.id;
    v_log := v_log || 'observação'::text;
  end if;

  -- forma de pagamento lançada errada (mesmo valor; não mexe em vale, a prazo nem maquininha integrada)
  if jsonb_typeof(p_changes->'payments') = 'array' then
    v_pays := v.payments; n := jsonb_array_length(v_pays);
    for c in select * from jsonb_array_elements(p_changes->'payments') loop
      i := (c->>'index')::int; v_new := c->>'method';
      if i is null or i < 0 or i >= n then raise exception 'Pagamento não encontrado' using errcode = '22023'; end if;
      v_old := v_pays->i->>'method'; v_amt := (v_pays->i->>'amount')::numeric;
      continue when v_new = v_old;
      if v_new not in ('dinheiro', 'pix', 'credito', 'debito', 'outro') then raise exception 'Forma de pagamento inválida' using errcode = '22023'; end if;
      if v_old not in ('dinheiro', 'pix', 'credito', 'debito', 'outro') then
        raise exception 'Pagamento em vale-compra ou a prazo não pode ser trocado aqui' using errcode = '22023';
      end if;
      if v_pays->i ? 'card_payment_id' then raise exception 'Pagamento feito na maquininha integrada não pode ser trocado' using errcode = '22023'; end if;
      if v_old = 'dinheiro' and v.change_amount > 0 then raise exception 'Esta venda teve troco: o pagamento em dinheiro não pode ser trocado' using errcode = '22023'; end if;
      v_pays := jsonb_set(v_pays, array[i::text], jsonb_build_object('method', v_new, 'amount', v_amt, 'edited_from', v_old));
      -- o lançamento no financeiro acompanha
      update public.financial_entries set description = format('Venda nº %s (%s)', v.number, v_new)
       where id = (select id from public.financial_entries
                    where tenant_id = v.tenant_id and sale_id = v.id and type = 'receivable' and category = 'Vendas PDV'
                      and description = format('Venda nº %s (%s)', v.number, v_old) and amount = v_amt
                    order by created_at limit 1);
      v_log := v_log || format('pagamento %s → %s (%s)', v_old, v_new, 'R$ ' || replace(to_char(v_amt, 'FM999999990.00'), '.', ','));
      if v_old = 'dinheiro' or v_new = 'dinheiro' then v_cash_changed := true; end if;
    end loop;
    update public.sales set payments = v_pays where id = v.id;
  end if;

  -- itens: descrição e custo (o custo corrige o lucro real)
  if jsonb_typeof(p_changes->'items') = 'array' then
    for c in select * from jsonb_array_elements(p_changes->'items') loop
      select * into v_it from public.sale_items where tenant_id = v.tenant_id and sale_id = v.id and id = (c->>'id')::uuid;
      if v_it.id is null then raise exception 'Item não encontrado nesta venda' using errcode = 'P0002'; end if;
      if c ? 'description' and nullif(trim(c->>'description'), '') is distinct from v_it.description then
        if nullif(trim(c->>'description'), '') is null then raise exception 'A descrição do item não pode ficar vazia' using errcode = '22023'; end if;
        update public.sale_items set description = left(trim(c->>'description'), 200) where id = v_it.id;
        v_log := v_log || format('descrição "%s"', left(v_it.description, 40));
      end if;
      if c ? 'unit_cost' and (c->>'unit_cost')::numeric is distinct from v_it.unit_cost then
        if (c->>'unit_cost')::numeric < 0 then raise exception 'Custo não pode ser negativo' using errcode = '22023'; end if;
        update public.sale_items set unit_cost = round((c->>'unit_cost')::numeric, 2) where id = v_it.id;
        v_log := v_log || format('custo de "%s"', left(v_it.description, 40));
      end if;
    end loop;
  end if;

  -- caixa já fechado: refaz o valor esperado em dinheiro (a falta/sobra se corrige sozinha)
  if v_cash_changed and v.session_id is not null then
    select * into v_sess from public.cash_sessions where tenant_id = v.tenant_id and id = v.session_id;
    if v_sess.status = 'closed' then
      v_exp := v_sess.opening_amount
        + coalesce((select sum((p->>'amount')::numeric) from public.sales x, jsonb_array_elements(x.payments) p
                     where x.tenant_id = v.tenant_id and x.session_id = v_sess.id and x.status = 'completed' and p->>'method' = 'dinheiro'), 0)
        - coalesce((select sum(change_amount) from public.sales where tenant_id = v.tenant_id and session_id = v_sess.id and status = 'completed'), 0)
        + coalesce((select sum(amount) from public.cash_movements where tenant_id = v.tenant_id and session_id = v_sess.id and kind = 'supply'), 0)
        - coalesce((select sum(amount) from public.cash_movements where tenant_id = v.tenant_id and session_id = v_sess.id and kind = 'withdrawal'), 0)
        - coalesce((select sum(amount) from public.financial_entries where tenant_id = v.tenant_id and type = 'payable' and category = 'Devoluções PDV'
                     and description like '%dinheiro%' and sale_id in (select id from public.sales where tenant_id = v.tenant_id and session_id = v_sess.id)), 0);
      update public.cash_sessions set expected_amount = round(v_exp, 2) where id = v_sess.id;
      v_log := v_log || format('caixa nº %s recalculado', v_sess.number);
    end if;
  end if;

  if array_length(v_log, 1) is not null then
    insert into public.audit_log (tenant_id, table_name, row_id, action, user_id, changed, summary)
    values (v.tenant_id, 'sales', v.id, 'update', auth.uid(), array['correção'],
            left(format('Correção da venda nº %s: %s', v.number, array_to_string(v_log, '; ')), 400));
  end if;
  select * into v from public.sales where id = v.id;
  return json_build_object('sale', row_to_json(v), 'changed', to_json(v_log));
end $$
language plpgsql security definer set search_path = '';
revoke all on function public.edit_sale(uuid, jsonb) from public, anon;
grant execute on function public.edit_sale(uuid, jsonb) to authenticated;

-- modelos de notinha: guarda o modelo escolhido e o prazo do cupom de troca
create or replace function public.set_pos_settings(p_tenant uuid, p_settings jsonb)
returns json
as $$
declare v jsonb; m jsonb; machines jsonb := '[]'::jsonb; r jsonb; n int := 0;
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) and not public.is_platform_admin() then
    raise exception 'Só o dono ou um administrador muda as maquininhas e o cupom' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_settings, '{}'::jsonb)) <> 'object' then raise exception 'Configuração inválida' using errcode = '22023'; end if;
  for m in select * from jsonb_array_elements(case when jsonb_typeof(p_settings->'machines') = 'array' then p_settings->'machines' else '[]'::jsonb end) loop
    n := n + 1; exit when n > 10;
    if coalesce(trim(m->>'name'), '') = '' then continue; end if;
    machines := machines || jsonb_build_object(
      'id', left(coalesce(nullif(regexp_replace(m->>'id', '[^a-zA-Z0-9_-]', '', 'g'), ''), md5(random()::text)), 40),
      'name', left(trim(m->>'name'), 60),
      'kind', case when m->>'kind' in ('mp_point', 'infinitetap') then m->>'kind' else 'manual' end,
      'handle', left(nullif(regexp_replace(coalesce(m->>'handle', ''), '[^a-zA-Z0-9_.-]', '', 'g'), ''), 60),
      'terminal_id', left(nullif(trim(m->>'terminal_id'), ''), 80),
      'fee_debit', greatest(0, least(coalesce((m->>'fee_debit')::numeric, 0), 20)),
      'fee_credit', greatest(0, least(coalesce((m->>'fee_credit')::numeric, 0), 20)),
      'fee_installment', greatest(0, least(coalesce((m->>'fee_installment')::numeric, 0), 30)),
      'fee_pix', greatest(0, least(coalesce((m->>'fee_pix')::numeric, 0), 10)),
      'max_installments', greatest(1, least(coalesce((m->>'max_installments')::int, 12), 24)),
      'print_on_terminal', coalesce((m->>'print_on_terminal')::boolean, false));
  end loop;
  r := coalesce(p_settings->'receipt', '{}'::jsonb);
  v := jsonb_build_object(
    'machines', machines,
    'post_fees', coalesce((p_settings->>'post_fees')::boolean, false),
    'receipt', jsonb_build_object(
      'paper', case when r->>'paper' = '58' then '58' when r->>'paper' = 'a4' then 'a4' else '80' end,
      'auto_print', coalesce((r->>'auto_print')::boolean, false),
      'show_logo', coalesce((r->>'show_logo')::boolean, true),
      'show_document', coalesce((r->>'show_document')::boolean, true),
      'show_address', coalesce((r->>'show_address')::boolean, true),
      'show_seller', coalesce((r->>'show_seller')::boolean, true),
      'copies', greatest(1, least(coalesce((r->>'copies')::int, 1), 3)),
      'footer', left(coalesce(r->>'footer', ''), 300),
      'model', case when r->>'model' in ('compacto', 'grande', 'pedido', 'meia', 'troca') then r->>'model' else 'classico' end,
      'exchange_days', greatest(1, least(coalesce((r->>'exchange_days')::int, 30), 365))));
  update public.tenants set pos_settings = v where id = p_tenant;
  return v::json;
end $$
language plpgsql security definer set search_path = '';

