-- =====================================================================
-- 0029: vale-compra (devolução vira crédito para a pessoa comprar outra peça)
-- =====================================================================
create table if not exists public.store_credits (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  code           text not null check (code ~ '^VC[A-Z0-9]{6}$'),
  client_id      uuid,
  holder_name    text check (holder_name is null or length(holder_name) <= 160),
  amount         numeric(12,2) not null check (amount > 0),
  balance        numeric(12,2) not null check (balance >= 0),
  status         text not null default 'active' check (status in ('active', 'used', 'cancelled')),
  expires_at     date,
  origin_sale_id uuid,
  origin         text not null default 'manual' check (origin in ('cancel', 'return', 'manual')),
  notes          text check (notes is null or length(notes) <= 500),
  created_by     uuid default auth.uid() references auth.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (tenant_id, code),
  unique (tenant_id, id),
  foreign key (tenant_id, client_id) references public.clients(tenant_id, id) on delete set null (client_id),
  foreign key (tenant_id, origin_sale_id) references public.sales(tenant_id, id) on delete set null (origin_sale_id)
);
create index if not exists store_credits_client_idx on public.store_credits (tenant_id, client_id) where status = 'active';
create index if not exists store_credits_sale_idx on public.store_credits (tenant_id, origin_sale_id);
create index if not exists store_credits_created_by_idx on public.store_credits (created_by);

create table if not exists public.store_credit_moves (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  credit_id  uuid not null,
  kind       text not null check (kind in ('issue', 'use', 'cancel')),
  amount     numeric(12,2) not null,
  sale_id    uuid,
  note       text,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, credit_id) references public.store_credits(tenant_id, id) on delete cascade
);
create index if not exists store_credit_moves_credit_idx on public.store_credit_moves (tenant_id, credit_id, created_at);
create index if not exists store_credit_moves_sale_idx on public.store_credit_moves (sale_id);
create index if not exists store_credit_moves_created_by_idx on public.store_credit_moves (created_by);

alter table public.store_credits enable row level security;
alter table public.store_credit_moves enable row level security;
revoke all on public.store_credits, public.store_credit_moves from anon, authenticated;
grant select on public.store_credits, public.store_credit_moves to authenticated;
drop policy if exists store_credits_select on public.store_credits;
create policy store_credits_select on public.store_credits for select to authenticated using (public.can_view(tenant_id, 'sales'));
drop policy if exists store_credit_moves_select on public.store_credit_moves;
create policy store_credit_moves_select on public.store_credit_moves for select to authenticated using (public.can_view(tenant_id, 'sales'));

-- cria um vale (uso interno das funções abaixo)
create or replace function public.issue_store_credit_internal(p_tenant uuid, p_amount numeric, p_client uuid, p_holder text,
                                                              p_origin text, p_sale uuid, p_valid_days int, p_notes text)
returns public.store_credits
as $$
declare vc public.store_credits; v_code text; i int := 0;
begin
  if coalesce(p_amount, 0) <= 0 then raise exception 'Valor do vale inválido' using errcode = '22023'; end if;
  loop
    v_code := 'VC' || upper(substr(translate(encode(extensions.gen_random_bytes(8), 'base64'), '+/=0O1IL', ''), 1, 6));
    exit when length(v_code) = 8 and not exists (select 1 from public.store_credits where tenant_id = p_tenant and code = v_code);
    i := i + 1; if i > 20 then raise exception 'Não foi possível gerar o código do vale' using errcode = 'P0001'; end if;
  end loop;
  insert into public.store_credits (tenant_id, code, client_id, holder_name, amount, balance, expires_at, origin_sale_id, origin, notes)
  values (p_tenant, v_code, p_client, nullif(trim(p_holder), ''), round(p_amount, 2), round(p_amount, 2),
          case when coalesce(p_valid_days, 0) > 0 then current_date + p_valid_days end, p_sale, p_origin, nullif(trim(p_notes), ''))
  returning * into vc;
  insert into public.store_credit_moves (tenant_id, credit_id, kind, amount, sale_id, note)
  values (p_tenant, vc.id, 'issue', vc.amount, p_sale, case p_origin when 'cancel' then 'Cancelamento de venda' when 'return' then 'Devolução de produtos' else 'Emitido manualmente' end);
  return vc;
end $$
language plpgsql security definer set search_path = '';
revoke all on function public.issue_store_credit_internal(uuid, numeric, uuid, text, text, uuid, int, text) from public, anon, authenticated;

-- vale avulso (ex.: presente, acordo com o cliente) — dono/administrador
create or replace function public.issue_store_credit(p_tenant uuid, p_amount numeric, p_client uuid, p_holder text, p_valid_days int default null, p_notes text default null)
returns json
as $$
begin
  if public.team_admin_role(p_tenant) is null and not public.is_platform_admin() then raise exception 'Só o dono ou um administrador emite vale avulso' using errcode = '42501'; end if;
  if p_client is not null and not exists (select 1 from public.clients where tenant_id = p_tenant and id = p_client) then raise exception 'Cliente não encontrado' using errcode = 'P0002'; end if;
  return row_to_json(public.issue_store_credit_internal(p_tenant, p_amount, p_client, p_holder, 'manual', null, p_valid_days, p_notes));
end $$
language plpgsql security definer set search_path = '';

-- consulta pelo código (frente de caixa)
create or replace function public.store_credit_lookup(p_tenant uuid, p_code text)
returns json
as $$
declare vc public.store_credits;
begin
  if not public.can_view(p_tenant, 'sales') then raise exception 'Sem permissão' using errcode = '42501'; end if;
  select * into vc from public.store_credits where tenant_id = p_tenant and code = upper(trim(coalesce(p_code, '')));
  if vc.id is null then return null; end if;
  return json_build_object('id', vc.id, 'code', vc.code, 'balance', vc.balance, 'amount', vc.amount, 'status', vc.status, 'expires_at', vc.expires_at,
    'expired', vc.expires_at is not null and vc.expires_at < current_date, 'client_id', vc.client_id,
    'holder', coalesce(vc.holder_name, (select name from public.clients where tenant_id = p_tenant and id = vc.client_id)));
end $$
language plpgsql stable security definer set search_path = '';

create or replace function public.cancel_store_credit(p_credit uuid, p_reason text)
returns json
as $$
declare vc public.store_credits;
begin
  select * into vc from public.store_credits where id = p_credit;
  if vc.id is null then raise exception 'Vale não encontrado' using errcode = 'P0002'; end if;
  if public.team_admin_role(vc.tenant_id) is null and not public.is_platform_admin() then raise exception 'Só o dono ou um administrador cancela vale' using errcode = '42501'; end if;
  if vc.status <> 'active' then raise exception 'Este vale não está ativo' using errcode = '22023'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Informe o motivo' using errcode = '22023'; end if;
  update public.store_credits set status = 'cancelled', updated_at = now() where id = vc.id;
  insert into public.store_credit_moves (tenant_id, credit_id, kind, amount, note) values (vc.tenant_id, vc.id, 'cancel', vc.balance, left(p_reason, 300));
  return json_build_object('cancelled', true);
end $$
language plpgsql security definer set search_path = '';

create or replace function public.create_sale(p_tenant uuid, p_session uuid, p_client uuid, p_items jsonb, p_payments jsonb,
                                              p_discount numeric default 0, p_notes text default null, p_due date default null)
returns json
as $$
declare
  s public.cash_sessions; v public.sales; it jsonb; p jsonb; pr public.products;
  v_sub numeric := 0; v_total numeric; v_paid numeric := 0; v_cash numeric := 0; v_change numeric := 0;
  v_qty numeric; v_price numeric; v_disc numeric; v_line numeric; v_amt numeric; v_method text;
  vc public.store_credits; v_vale numeric := 0;
begin
  if not public.can_edit(p_tenant, 'sales') then raise exception 'Sem permissão na frente de caixa' using errcode = '42501'; end if;
  select * into s from public.cash_sessions where tenant_id = p_tenant and id = p_session;
  if s.id is null or s.status <> 'open' then raise exception 'Abra o caixa antes de vender' using errcode = '22023'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Adicione itens à venda' using errcode = '22023'; end if;
  if jsonb_typeof(p_payments) <> 'array' or jsonb_array_length(p_payments) = 0 then raise exception 'Informe o pagamento' using errcode = '22023'; end if;
  if p_client is not null and not exists (select 1 from public.clients where tenant_id = p_tenant and id = p_client) then
    raise exception 'Cliente não encontrado' using errcode = 'P0002';
  end if;
  for it in select * from jsonb_array_elements(p_items) loop
    v_qty := coalesce((it->>'qty')::numeric, 0); v_price := coalesce((it->>'unit_price')::numeric, 0); v_disc := coalesce((it->>'discount')::numeric, 0);
    if v_qty <= 0 or v_price < 0 or v_disc < 0 or v_disc > v_qty * v_price then raise exception 'Item inválido' using errcode = '22023'; end if;
    v_sub := v_sub + round(v_qty * v_price - v_disc, 2);
  end loop;
  v_total := round(v_sub - coalesce(p_discount, 0), 2);
  if v_total < 0 then raise exception 'Desconto maior que o total' using errcode = '22023'; end if;
  for p in select * from jsonb_array_elements(p_payments) loop
    v_method := p->>'method'; v_amt := round(coalesce((p->>'amount')::numeric, 0), 2);
    if v_method not in ('dinheiro', 'pix', 'credito', 'debito', 'fiado', 'outro', 'vale') or v_amt <= 0 then raise exception 'Pagamento inválido' using errcode = '22023'; end if;
    if v_method = 'vale' then
      select * into vc from public.store_credits where tenant_id = p_tenant and code = upper(trim(coalesce(p->>'code', ''))) for update;
      if vc.id is null then raise exception 'Vale-compra não encontrado' using errcode = 'P0002'; end if;
      if vc.status <> 'active' then raise exception 'Vale-compra % não está disponível', vc.code using errcode = '22023'; end if;
      if vc.expires_at is not null and vc.expires_at < current_date then raise exception 'Vale-compra % venceu em %', vc.code, to_char(vc.expires_at, 'DD/MM/YYYY') using errcode = '22023'; end if;
      if v_amt > vc.balance then raise exception 'O vale % tem só % de saldo', vc.code, vc.balance using errcode = '22023'; end if;
      v_vale := v_vale + v_amt;
    end if;
    if v_method = 'fiado' and p_client is null then raise exception 'Venda a prazo precisa de um cliente' using errcode = '22023'; end if;
    v_paid := v_paid + v_amt;
    if v_method = 'dinheiro' then v_cash := v_cash + v_amt; end if;
  end loop;
  if v_paid < v_total then raise exception 'Pagamento menor que o total da venda' using errcode = '22023'; end if;
  v_change := v_paid - v_total;
  if v_change > v_cash then raise exception 'Troco só pode sair de pagamento em dinheiro' using errcode = '22023'; end if;

  insert into public.sales (tenant_id, session_id, client_id, subtotal, discount, total, payments, change_amount, notes)
  values (p_tenant, s.id, p_client, v_sub, coalesce(p_discount, 0), v_total, p_payments, v_change, left(p_notes, 500)) returning * into v;

  -- baixa dos vales usados
  for p in select * from jsonb_array_elements(p_payments) loop
    continue when p->>'method' <> 'vale';
    v_amt := round((p->>'amount')::numeric, 2);
    update public.store_credits
       set balance = balance - v_amt, status = case when balance - v_amt <= 0 then 'used' else status end, updated_at = now()
     where tenant_id = p_tenant and code = upper(trim(p->>'code')) returning * into vc;
    insert into public.store_credit_moves (tenant_id, credit_id, kind, amount, sale_id, note)
    values (p_tenant, vc.id, 'use', v_amt, v.id, format('Usado na venda nº %s', v.number));
  end loop;

  for it in select * from jsonb_array_elements(p_items) loop
    v_qty := (it->>'qty')::numeric; v_price := (it->>'unit_price')::numeric; v_disc := coalesce((it->>'discount')::numeric, 0);
    v_line := round(v_qty * v_price - v_disc, 2);
    pr := null;
    if nullif(it->>'product_id', '') is not null then
      select * into pr from public.products where tenant_id = p_tenant and id = (it->>'product_id')::uuid;
    end if;
    insert into public.sale_items (tenant_id, sale_id, product_id, description, qty, unit_price, unit_cost, discount, total)
    values (p_tenant, v.id, pr.id, coalesce(nullif(trim(it->>'description'), ''), pr.name, 'Item'), v_qty, v_price, coalesce(pr.cost, 0), v_disc, v_line);
    if pr.id is not null then
      perform public.apply_stock_move(p_tenant, pr.id, 'sale', -v_qty, pr.cost, format('Venda nº %s', v.number), null, v.id);
    end if;
  end loop;

  -- financeiro: recebido por forma de pagamento (dinheiro já sem o troco); a prazo fica em aberto
  for p in select * from jsonb_array_elements(p_payments) loop
    v_method := p->>'method'; v_amt := round((p->>'amount')::numeric, 2);
    if v_method = 'dinheiro' then v_amt := v_amt - v_change; v_change := 0; end if;
    -- vale-compra não é dinheiro novo: o valor já entrou na venda que gerou o vale
    continue when v_amt <= 0 or v_method = 'vale';
    insert into public.financial_entries (tenant_id, type, description, amount, due_date, paid_at, client_id, category, sale_id)
    values (p_tenant, 'receivable', format('Venda nº %s (%s)', v.number, v_method), v_amt,
            case when v_method = 'fiado' then coalesce(p_due, current_date + 30) else current_date end,
            case when v_method = 'fiado' then null else now() end, p_client, 'Vendas PDV', v.id);
  end loop;
  return row_to_json(v);
end $$
language plpgsql security definer set search_path = '';


-- cancelar venda: estorno (dinheiro volta, lançamentos saem) ou vale-compra (valor vira crédito)
drop function if exists public.cancel_sale(uuid, text);
create or replace function public.cancel_sale(p_sale uuid, p_reason text, p_refund text default 'estorno', p_valid_days int default null)
returns json
as $$
declare v public.sales; it record; vc public.store_credits;
begin
  select * into v from public.sales where id = p_sale;
  if v.id is null then raise exception 'Venda não encontrada' using errcode = 'P0002'; end if;
  if not (public.has_role(v.tenant_id, array['owner','admin']::public.member_role[])
          or (public.can_edit(v.tenant_id, 'sales') and v.seller_id = auth.uid() and v.created_at::date = current_date)) then
    raise exception 'Só administradores cancelam vendas de outros dias ou de outros vendedores' using errcode = '42501';
  end if;
  if v.status = 'cancelled' then return json_build_object('sale', row_to_json(v), 'credit', null); end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Informe o motivo do cancelamento' using errcode = '22023'; end if;
  if p_refund not in ('estorno', 'vale') then raise exception 'Escolha estorno ou vale-compra' using errcode = '22023'; end if;
  for it in select * from public.sale_items where sale_id = v.id and product_id is not null and qty - returned_qty > 0 loop
    perform public.apply_stock_move(v.tenant_id, it.product_id, 'sale_return', it.qty - it.returned_qty, null, format('Venda nº %s cancelada', v.number), null, v.id);
  end loop;
  if p_refund = 'vale' then
    -- o dinheiro fica na loja (lançamentos continuam) e a pessoa recebe o crédito do que ainda não foi devolvido
    vc := public.issue_store_credit_internal(v.tenant_id,
            v.total - coalesce((select sum(round(si.total / si.qty * si.returned_qty, 2)) from public.sale_items si where si.sale_id = v.id), 0),
            v.client_id, null, 'cancel', v.id, p_valid_days, left(p_reason, 300));
  else
    delete from public.financial_entries where tenant_id = v.tenant_id and sale_id = v.id;
    -- o que foi pago com vale volta para o próprio vale
    for it in select m.credit_id, sum(m.amount) as amt from public.store_credit_moves m
               where m.tenant_id = v.tenant_id and m.sale_id = v.id and m.kind = 'use' group by m.credit_id loop
      update public.store_credits set balance = balance + it.amt, status = 'active' where id = it.credit_id and status <> 'cancelled';
      insert into public.store_credit_moves (tenant_id, credit_id, kind, amount, sale_id, note, created_by)
      values (v.tenant_id, it.credit_id, 'issue', it.amt, v.id, format('Estorno da venda nº %s', v.number), auth.uid());
    end loop;
  end if;
  update public.sales set status = 'cancelled', cancelled_at = now(), cancel_reason = left(p_reason, 300) where id = v.id returning * into v;
  return json_build_object('sale', row_to_json(v), 'credit', case when vc.id is not null then row_to_json(vc) end);
end $$
language plpgsql security definer set search_path = '';

-- devolução parcial: nova forma "vale" (gera vale-compra do valor devolvido)
drop function if exists public.return_sale_items(uuid, jsonb, text);
create or replace function public.return_sale_items(p_sale uuid, p_items jsonb, p_refund_method text default 'dinheiro', p_valid_days int default null)
returns json
as $$
declare v public.sales; r jsonb; it public.sale_items; v_qty numeric; v_amt numeric := 0; vc public.store_credits;
begin
  select * into v from public.sales where id = p_sale;
  if v.id is null or v.status <> 'completed' then raise exception 'Venda não encontrada ou cancelada' using errcode = 'P0002'; end if;
  if not public.can_edit(v.tenant_id, 'sales') then raise exception 'Sem permissão' using errcode = '42501'; end if;
  for r in select * from jsonb_array_elements(p_items) loop
    select * into it from public.sale_items where tenant_id = v.tenant_id and sale_id = v.id and id = (r->>'item_id')::uuid;
    v_qty := coalesce((r->>'qty')::numeric, 0);
    continue when it.id is null or v_qty <= 0;
    if v_qty > it.qty - it.returned_qty then raise exception 'Quantidade maior que a vendida: %', it.description using errcode = '22023'; end if;
    update public.sale_items set returned_qty = returned_qty + v_qty where id = it.id;
    v_amt := v_amt + round(it.total / it.qty * v_qty, 2);
    if it.product_id is not null then
      perform public.apply_stock_move(v.tenant_id, it.product_id, 'sale_return', v_qty, null, format('Devolução da venda nº %s', v.number), null, v.id);
    end if;
  end loop;
  if v_amt > 0 and p_refund_method = 'vale' then
    vc := public.issue_store_credit_internal(v.tenant_id, v_amt, v.client_id, null, 'return', v.id, p_valid_days, null);
  elsif v_amt > 0 and p_refund_method <> 'troca' then
    insert into public.financial_entries (tenant_id, type, description, amount, due_date, paid_at, client_id, category, sale_id)
    values (v.tenant_id, 'payable', format('Devolução da venda nº %s (%s)', v.number, p_refund_method), v_amt, current_date, now(), v.client_id, 'Devoluções PDV', v.id);
  end if;
  return json_build_object('refunded', v_amt, 'credit', case when vc.id is not null then row_to_json(vc) end);
end $$
language plpgsql security definer set search_path = '';

do $$
declare f text;
begin
  foreach f in array array['issue_store_credit(uuid, numeric, uuid, text, int, text)', 'store_credit_lookup(uuid, text)', 'cancel_store_credit(uuid, text)',
    'cancel_sale(uuid, text, text, int)', 'return_sale_items(uuid, jsonb, text, int)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
