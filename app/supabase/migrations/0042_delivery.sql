-- =====================================================================
-- 0042: ramo Delivery
--  • insumos (produtos do tipo 'ingredient') comprados no mercado
--  • ficha técnica: o prato baixa os insumos do estoque ao ser vendido
--    e o custo do prato acompanha o custo dos insumos
--  • pedidos de delivery por canal (iFood, WhatsApp…) com taxa do app
-- =====================================================================
alter table public.tenants drop constraint if exists tenants_segment_check;
alter table public.tenants add constraint tenants_segment_check
  check (segment in ('geral','oficina','eletrica','hidraulica','refrigeracao','internet','assistencia','salao','construcao',
                     'loja_roupas','loja_brinquedos','loja_utilidades','varejo','delivery'));

alter table public.tenants add column if not exists delivery_settings jsonb not null default '{}'::jsonb;

alter table public.products add column if not exists kind text not null default 'product';
alter table public.products drop constraint if exists products_kind_check;
alter table public.products add constraint products_kind_check check (kind in ('product', 'ingredient'));
alter table public.products add column if not exists channel_prices jsonb not null default '{}'::jsonb;
alter table public.products drop constraint if exists products_channel_prices_check;
alter table public.products add constraint products_channel_prices_check check (jsonb_typeof(channel_prices) = 'object');
alter table public.products add column if not exists recipe_yield numeric(12,3) not null default 1;
alter table public.products drop constraint if exists products_recipe_yield_check;
alter table public.products add constraint products_recipe_yield_check check (recipe_yield > 0);
create index if not exists products_kind_idx on public.products (tenant_id, kind);
grant update (kind, channel_prices) on public.products to authenticated;

alter table public.sales add column if not exists channel text;

-- ---------------------------------------------------------------------
-- ficha técnica
-- ---------------------------------------------------------------------
create table if not exists public.recipe_items (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  product_id    uuid not null,
  ingredient_id uuid not null,
  qty           numeric(14,4) not null check (qty > 0),   -- na unidade do insumo (kg, l, un…)
  display_qty   numeric(14,4),                            -- como a pessoa digitou (ex.: 150)
  display_unit  text,                                     -- unidade digitada (ex.: g)
  position      int not null default 0,
  created_at    timestamptz not null default now(),
  foreign key (tenant_id, product_id) references public.products(tenant_id, id) on delete cascade,
  foreign key (tenant_id, ingredient_id) references public.products(tenant_id, id) on delete cascade
);
create index if not exists recipe_items_product_idx on public.recipe_items (tenant_id, product_id);
create index if not exists recipe_items_ingredient_idx on public.recipe_items (tenant_id, ingredient_id);
alter table public.recipe_items enable row level security;
revoke all on public.recipe_items from anon;
revoke insert, update, delete on public.recipe_items from authenticated;
drop policy if exists recipe_items_select on public.recipe_items;
create policy recipe_items_select on public.recipe_items for select to authenticated using (public.can_view(tenant_id, 'stock'));

-- custo do prato = soma (quantidade × custo do insumo) ÷ rendimento
create or replace function public.refresh_recipe_costs(p_tenant uuid, p_products uuid[])
returns void
as $$
  update public.products p
     set cost = round(coalesce((select sum(ri.qty * i.cost) from public.recipe_items ri join public.products i on i.id = ri.ingredient_id
                                 where ri.tenant_id = p.tenant_id and ri.product_id = p.id), 0) / p.recipe_yield, 2),
         updated_at = now()
   where p.tenant_id = p_tenant and p.id = any(p_products)
     and exists (select 1 from public.recipe_items ri where ri.tenant_id = p.tenant_id and ri.product_id = p.id)
$$ language sql security definer set search_path = '';
revoke all on function public.refresh_recipe_costs(uuid, uuid[]) from public, anon, authenticated;

-- custo do insumo mudou (compra, edição): atualiza o custo dos pratos que usam ele
create or replace function public.ingredient_cost_changed()
returns trigger
as $$
begin
  perform public.refresh_recipe_costs(new.tenant_id, array(select distinct product_id from public.recipe_items where tenant_id = new.tenant_id and ingredient_id = new.id));
  return null;
end $$ language plpgsql security definer set search_path = '';
drop trigger if exists products_ingredient_cost on public.products;
create trigger products_ingredient_cost after update of cost on public.products
  for each row when (new.kind = 'ingredient' and new.cost is distinct from old.cost) execute function public.ingredient_cost_changed();

create or replace function public.save_recipe(p_product uuid, p_items jsonb, p_yield numeric default 1)
returns json
as $$
declare pr public.products; it jsonb; ing public.products; n int := 0;
begin
  select * into pr from public.products where id = p_product;
  if pr.id is null then raise exception 'Produto não encontrado' using errcode = 'P0002'; end if;
  if not public.can_edit(pr.tenant_id, 'stock') then raise exception 'Sem permissão no estoque' using errcode = '42501'; end if;
  if pr.kind <> 'product' then raise exception 'Ficha técnica é para pratos e produtos do cardápio' using errcode = '22023'; end if;
  if coalesce(p_yield, 0) <= 0 or p_yield > 100000 then raise exception 'Rendimento inválido' using errcode = '22023'; end if;
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) > 200 then raise exception 'Itens inválidos' using errcode = '22023'; end if;
  delete from public.recipe_items where tenant_id = pr.tenant_id and product_id = pr.id;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    select * into ing from public.products where tenant_id = pr.tenant_id and id = nullif(it->>'ingredient_id', '')::uuid;
    if ing.id is null or ing.kind <> 'ingredient' then raise exception 'Insumo não encontrado' using errcode = 'P0002'; end if;
    if coalesce((it->>'qty')::numeric, 0) <= 0 then raise exception 'Quantidade do insumo % inválida', ing.name using errcode = '22023'; end if;
    insert into public.recipe_items (tenant_id, product_id, ingredient_id, qty, display_qty, display_unit, position)
    values (pr.tenant_id, pr.id, ing.id, (it->>'qty')::numeric, nullif(it->>'display_qty', '')::numeric, left(nullif(it->>'display_unit', ''), 10), n);
    n := n + 1;
  end loop;
  update public.products set recipe_yield = p_yield, updated_at = now() where id = pr.id;
  perform public.refresh_recipe_costs(pr.tenant_id, array[pr.id]);
  select * into pr from public.products where id = pr.id;
  return json_build_object('items', n, 'cost', pr.cost);
end $$ language plpgsql security definer set search_path = '';
revoke all on function public.save_recipe(uuid, jsonb, numeric) from public, anon;
grant execute on function public.save_recipe(uuid, jsonb, numeric) to authenticated;

-- venda / devolução de um prato com ficha técnica: baixa (ou devolve) os insumos
create or replace function public.apply_stock_move(p_tenant uuid, p_product uuid, p_kind text, p_qty numeric, p_unit_cost numeric, p_reason text, p_order uuid, p_sale uuid default null)
returns numeric
as $$
declare v_bal numeric; r record; v_yield numeric; v_name text;
begin
  if p_kind in ('sale', 'sale_return') and exists (select 1 from public.recipe_items where tenant_id = p_tenant and product_id = p_product) then
    select recipe_yield, name into v_yield, v_name from public.products where tenant_id = p_tenant and id = p_product;
    for r in select ingredient_id, sum(qty) qty from public.recipe_items where tenant_id = p_tenant and product_id = p_product group by ingredient_id loop
      perform public.apply_stock_move(p_tenant, r.ingredient_id, p_kind, round(p_qty * r.qty / coalesce(nullif(v_yield, 0), 1), 3), null,
        left(coalesce(nullif(trim(p_reason), ''), 'Venda') || ' · ' || v_name, 250), p_order, p_sale);
    end loop;
    return 0;
  end if;
  update public.products set stock_qty = stock_qty + p_qty,
         cost = case when p_kind in ('in', 'import', 'purchase') and coalesce(p_unit_cost, 0) > 0 then p_unit_cost else cost end,
         updated_at = now()
   where tenant_id = p_tenant and id = p_product returning stock_qty into v_bal;
  if v_bal is null then raise exception 'Produto não encontrado' using errcode = 'P0002'; end if;
  insert into public.stock_movements (tenant_id, product_id, kind, qty, unit_cost, reason, order_id, sale_id, balance)
  values (p_tenant, p_product, p_kind, p_qty, p_unit_cost, nullif(trim(coalesce(p_reason, '')), ''), p_order, p_sale, v_bal);
  return v_bal;
end $$
language plpgsql security definer set search_path = '';

-- ---------------------------------------------------------------------
-- compra no mercado: registra a compra já recebida (estoque + custo + conta a pagar)
-- itens: [{product_id, qty, unit_cost, description}] na unidade do insumo
-- ---------------------------------------------------------------------
create or replace function public.market_purchase(p_tenant uuid, p_place text, p_items jsonb, p_paid boolean default true, p_due date default null)
returns json
as $$
declare po public.purchase_orders; it jsonb; v_total numeric := 0; v_sup uuid; pr public.products;
begin
  if not public.can_edit(p_tenant, 'stock') then raise exception 'Sem permissão no estoque' using errcode = '42501'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Adicione os itens da compra' using errcode = '22023'; end if;
  if jsonb_array_length(p_items) > 200 then raise exception 'Itens demais' using errcode = '22023'; end if;
  select id into v_sup from public.suppliers where tenant_id = p_tenant and lower(name) = lower(trim(coalesce(p_place, ''))) limit 1;
  insert into public.purchase_orders (tenant_id, supplier_id, status, notes)
  values (p_tenant, v_sup, 'ordered', left(coalesce('Compra no ' || nullif(trim(p_place), ''), 'Compra no mercado'), 500)) returning * into po;
  for it in select * from jsonb_array_elements(p_items) loop
    select * into pr from public.products where tenant_id = p_tenant and id = nullif(it->>'product_id', '')::uuid;
    if pr.id is null then raise exception 'Item da compra não encontrado' using errcode = 'P0002'; end if;
    if coalesce((it->>'qty')::numeric, 0) <= 0 or coalesce((it->>'unit_cost')::numeric, 0) < 0 then raise exception 'Quantidade ou preço inválido em %', pr.name using errcode = '22023'; end if;
    insert into public.purchase_items (tenant_id, purchase_id, product_id, description, qty, unit_cost)
    values (p_tenant, po.id, pr.id, left(coalesce(nullif(trim(it->>'description'), ''), pr.name), 200), round((it->>'qty')::numeric, 3), round((it->>'unit_cost')::numeric, 2));
    v_total := v_total + coalesce((it->>'total')::numeric, round((it->>'qty')::numeric * (it->>'unit_cost')::numeric, 2));
  end loop;
  update public.purchase_orders set total = round(v_total, 2) where id = po.id;
  perform public.receive_purchase(po.id, p_due, coalesce(p_paid, true));
  update public.financial_entries set category = 'Compras de insumos' where tenant_id = p_tenant and purchase_id = po.id;
  select * into po from public.purchase_orders where id = po.id;
  return row_to_json(po);
end $$ language plpgsql security definer set search_path = '';
revoke all on function public.market_purchase(uuid, text, jsonb, boolean, date) from public, anon;
grant execute on function public.market_purchase(uuid, text, jsonb, boolean, date) to authenticated;

-- ---------------------------------------------------------------------
-- pedidos de delivery
-- ---------------------------------------------------------------------
create table if not exists public.delivery_orders (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  number         integer,
  channel        text not null default 'whatsapp' check (channel ~ '^[a-z0-9_]{2,30}$'),
  channel_ref    text check (char_length(channel_ref) <= 60),
  mode           text not null default 'entrega' check (mode in ('entrega', 'retirada', 'mesa')),
  status         text not null default 'novo' check (status in ('novo', 'preparo', 'pronto', 'saiu', 'entregue', 'cancelado')),
  customer_name  text check (char_length(customer_name) <= 120),
  customer_phone text check (char_length(customer_phone) <= 40),
  address        text check (char_length(address) <= 500),
  items          jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  subtotal       numeric(12,2) not null default 0 check (subtotal >= 0),
  delivery_fee   numeric(12,2) not null default 0 check (delivery_fee >= 0),
  discount       numeric(12,2) not null default 0 check (discount >= 0),
  total          numeric(12,2) not null default 0 check (total >= 0),
  payment        text not null default 'online' check (payment in ('online', 'dinheiro', 'pix', 'credito', 'debito')),
  change_for     numeric(12,2),
  paid           boolean not null default false,
  fee_pct        numeric(5,2) not null default 0 check (fee_pct >= 0 and fee_pct < 100),
  courier        text check (char_length(courier) <= 80),
  notes          text check (char_length(notes) <= 1000),
  cancel_reason  text check (char_length(cancel_reason) <= 300),
  status_at      jsonb not null default '{}'::jsonb,
  sale_id        uuid references public.sales(id) on delete set null,
  created_by     uuid default auth.uid() references auth.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, number)
);
create index if not exists delivery_orders_tenant_idx on public.delivery_orders (tenant_id, created_at desc);
create index if not exists delivery_orders_status_idx on public.delivery_orders (tenant_id, status);
create index if not exists delivery_orders_sale_idx on public.delivery_orders (sale_id);
create index if not exists delivery_orders_created_by_idx on public.delivery_orders (created_by);
drop trigger if exists delivery_orders_number on public.delivery_orders;
create trigger delivery_orders_number before insert on public.delivery_orders for each row execute function public.set_tenant_number();
alter table public.delivery_orders enable row level security;
revoke all on public.delivery_orders from anon;
revoke delete on public.delivery_orders from authenticated;
drop policy if exists delivery_orders_select on public.delivery_orders;
drop policy if exists delivery_orders_insert on public.delivery_orders;
drop policy if exists delivery_orders_update on public.delivery_orders;
create policy delivery_orders_select on public.delivery_orders for select to authenticated using (public.can_view(tenant_id, 'sales'));
create policy delivery_orders_insert on public.delivery_orders for insert to authenticated
  with check (public.can_edit(tenant_id, 'sales') and status = 'novo' and sale_id is null);
-- status, venda e cancelamento só mudam pela função delivery_set_status
create policy delivery_orders_update on public.delivery_orders for update to authenticated
  using (public.can_edit(tenant_id, 'sales') and status not in ('entregue', 'cancelado'))
  with check (public.can_edit(tenant_id, 'sales'));
revoke update on public.delivery_orders from authenticated;
grant update (channel, channel_ref, mode, customer_name, customer_phone, address, items, subtotal, delivery_fee, discount, total,
              payment, change_for, paid, fee_pct, courier, notes, updated_at) on public.delivery_orders to authenticated;

create or replace function public.set_delivery_settings(p_tenant uuid, p_settings jsonb)
returns json
as $$
declare v jsonb := '{}'::jsonb; c jsonb; chans jsonb := '[]'::jsonb; n int := 0;
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) and not public.is_platform_admin() then
    raise exception 'Só o dono ou um administrador muda a configuração do delivery' using errcode = '42501';
  end if;
  if jsonb_typeof(p_settings) <> 'object' then raise exception 'Configuração inválida' using errcode = '22023'; end if;
  for c in select * from jsonb_array_elements(coalesce(p_settings->'channels', '[]'::jsonb)) loop
    n := n + 1; exit when n > 20;
    continue when coalesce(c->>'id', '') !~ '^[a-z0-9_]{2,30}$';
    chans := chans || jsonb_build_object('id', c->>'id', 'name', left(coalesce(nullif(trim(c->>'name'), ''), c->>'id'), 40),
      'fee', least(greatest(coalesce((c->>'fee')::numeric, 0), 0), 99), 'active', coalesce((c->>'active')::boolean, true));
  end loop;
  v := jsonb_build_object(
    'channels', chans,
    'delivery_fee', least(greatest(coalesce((p_settings->>'delivery_fee')::numeric, 0), 0), 9999),
    'tax', least(greatest(coalesce((p_settings->>'tax')::numeric, 0), 0), 99),
    'margin', least(greatest(coalesce((p_settings->>'margin')::numeric, 0), 0), 99),
    'repasse_days', least(greatest(coalesce((p_settings->>'repasse_days')::int, 7), 0), 90),
    'late_minutes', least(greatest(coalesce((p_settings->>'late_minutes')::int, 40), 5), 600),
    'couriers', (select coalesce(jsonb_agg(left(trim(x), 80)), '[]'::jsonb) from (select x from jsonb_array_elements_text(coalesce(p_settings->'couriers', '[]'::jsonb)) x where trim(x) <> '' limit 30) s));
  update public.tenants set delivery_settings = v where id = p_tenant;
  return v;
end $$ language plpgsql security definer set search_path = '';
revoke all on function public.set_delivery_settings(uuid, jsonb) from public, anon;
grant execute on function public.set_delivery_settings(uuid, jsonb) to authenticated;

-- muda o status; "entregue" vira venda (estoque, receita e financeiro); cancelar antes de entregar
create or replace function public.delivery_set_status(p_order uuid, p_status text, p_reason text default null)
returns json
as $$
declare o public.delivery_orders; v public.sales; it jsonb; pr public.products; v_sub numeric := 0; v_total numeric; v_qty numeric; v_price numeric;
        v_method text; v_cname text; v_fee numeric; v_session uuid; v_days int; v_line numeric;
begin
  select * into o from public.delivery_orders where id = p_order for update;
  if o.id is null then raise exception 'Pedido não encontrado' using errcode = 'P0002'; end if;
  if not public.can_edit(o.tenant_id, 'sales') then raise exception 'Sem permissão no delivery' using errcode = '42501'; end if;
  if p_status not in ('novo', 'preparo', 'pronto', 'saiu', 'entregue', 'cancelado') then raise exception 'Status inválido' using errcode = '22023'; end if;
  if o.status in ('entregue', 'cancelado') then raise exception 'Este pedido já foi %', case when o.status = 'entregue' then 'entregue' else 'cancelado' end using errcode = '22023'; end if;

  if p_status = 'cancelado' then
    update public.delivery_orders set status = 'cancelado', cancel_reason = left(nullif(trim(p_reason), ''), 300),
           status_at = status_at || jsonb_build_object('cancelado', now()), updated_at = now() where id = o.id returning * into o;
    return row_to_json(o);
  end if;

  if p_status = 'entregue' then
    if jsonb_array_length(o.items) = 0 then raise exception 'O pedido não tem itens' using errcode = '22023'; end if;
    for it in select * from jsonb_array_elements(o.items) loop
      v_qty := coalesce((it->>'qty')::numeric, 0); v_price := coalesce((it->>'price')::numeric, 0);
      if v_qty <= 0 or v_price < 0 then raise exception 'Item inválido no pedido' using errcode = '22023'; end if;
      v_sub := v_sub + round(v_qty * v_price, 2);
    end loop;
    v_total := round(v_sub + o.delivery_fee - least(o.discount, v_sub + o.delivery_fee), 2);
    select x->>'name' into v_cname from public.tenants t, jsonb_array_elements(coalesce(t.delivery_settings->'channels', '[]'::jsonb)) x where t.id = o.tenant_id and x->>'id' = o.channel;
    v_cname := coalesce(v_cname, initcap(o.channel));
    v_method := case o.payment when 'online' then 'outro' else o.payment end;
    select id into v_session from public.cash_sessions where tenant_id = o.tenant_id and status = 'open' order by opened_at desc limit 1;
    select coalesce((delivery_settings->>'repasse_days')::int, 7) into v_days from public.tenants where id = o.tenant_id;

    insert into public.sales (tenant_id, session_id, client_id, subtotal, discount, total, payments, change_amount, notes, channel)
    values (o.tenant_id, v_session, null, v_sub + o.delivery_fee, least(o.discount, v_sub + o.delivery_fee), v_total,
            jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('method', v_method, 'amount', v_total, 'label', case when o.payment = 'online' then 'Pago no ' || v_cname end))),
            0, left(format('Delivery nº %s · %s%s', o.number, v_cname, coalesce(' · ' || o.customer_name, '')), 500), o.channel)
    returning * into v;

    for it in select * from jsonb_array_elements(o.items) loop
      v_qty := (it->>'qty')::numeric; v_price := (it->>'price')::numeric; v_line := round(v_qty * v_price, 2);
      pr := null;
      if nullif(it->>'product_id', '') is not null then
        select * into pr from public.products where tenant_id = o.tenant_id and id = (it->>'product_id')::uuid;
      end if;
      insert into public.sale_items (tenant_id, sale_id, product_id, description, qty, unit_price, unit_cost, discount, total)
      values (o.tenant_id, v.id, pr.id, left(coalesce(nullif(trim(it->>'name'), ''), pr.name, 'Item'), 200), v_qty, v_price, coalesce(pr.cost, 0), 0, v_line);
      if pr.id is not null then
        perform public.apply_stock_move(o.tenant_id, pr.id, 'sale', -v_qty, pr.cost, format('Delivery nº %s', o.number), null, v.id);
      end if;
    end loop;
    if o.delivery_fee > 0 then
      insert into public.sale_items (tenant_id, sale_id, product_id, description, qty, unit_price, unit_cost, discount, total)
      values (o.tenant_id, v.id, null, 'Taxa de entrega', 1, o.delivery_fee, 0, 0, o.delivery_fee);
    end if;

    if v_total > 0 then
      insert into public.financial_entries (tenant_id, type, description, amount, due_date, paid_at, category, sale_id)
      values (o.tenant_id, 'receivable', format('Delivery nº %s (%s)', o.number, case when o.payment = 'online' then 'repasse ' || v_cname else o.payment end), v_total,
              -- pago no app: o dinheiro chega no repasse do aplicativo; nas outras formas, recebido na entrega
              case when o.payment = 'online' then current_date + v_days else current_date end,
              case when o.payment = 'online' then null else now() end, 'Vendas delivery', v.id);
    end if;
    -- comissão do aplicativo sobre os itens
    v_fee := round(v_sub * o.fee_pct / 100, 2);
    if v_fee > 0 then
      insert into public.financial_entries (tenant_id, type, description, amount, due_date, paid_at, category, sale_id)
      values (o.tenant_id, 'payable', format('Taxa %s · delivery nº %s (%s%%)', v_cname, o.number, o.fee_pct), v_fee,
              case when o.payment = 'online' then current_date + v_days else current_date end, null, 'Taxas de delivery', v.id);
    end if;
    update public.delivery_orders set status = 'entregue', sale_id = v.id, subtotal = v_sub, total = v_total,
           status_at = status_at || jsonb_build_object('entregue', now()), updated_at = now() where id = o.id returning * into o;
    return row_to_json(o);
  end if;

  update public.delivery_orders set status = p_status, status_at = status_at || jsonb_build_object(p_status, now()), updated_at = now()
   where id = o.id returning * into o;
  return row_to_json(o);
end $$ language plpgsql security definer set search_path = '';
revoke all on function public.delivery_set_status(uuid, text, text) from public, anon;
grant execute on function public.delivery_set_status(uuid, text, text) to authenticated;
