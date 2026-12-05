-- =====================================================================
-- 0032: maquininhas de cartão (Mercado Pago Point integrada + manuais com
-- taxa), configurações do cupom impresso e venda ligada ao pagamento da maquininha
-- =====================================================================

-- configurações da frente de caixa (não são segredo: lista de maquininhas, taxas e cupom)
alter table public.tenants add column if not exists pos_settings jsonb not null default '{}'::jsonb;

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
      'footer', left(coalesce(r->>'footer', ''), 300)));
  update public.tenants set pos_settings = v where id = p_tenant;
  return v::json;
end $$
language plpgsql security definer set search_path = '';

-- pagamentos feitos na maquininha integrada (cada um só pode fechar uma venda)
create table if not exists public.card_payments (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants(id) on delete cascade,
  session_id         uuid,
  provider           text not null default 'mp_point' check (provider in ('mp_point')),
  machine_id         text,
  terminal_id        text not null,
  amount             numeric(12,2) not null check (amount > 0),
  method             text not null check (method in ('credit_card', 'debit_card', 'qr')),
  installments       int not null default 1 check (installments between 1 and 24),
  status             text not null default 'pending'
                     check (status in ('pending', 'created', 'at_terminal', 'processed', 'canceled', 'failed', 'expired', 'action_required', 'refunded', 'error')),
  external_reference text not null,
  order_id           text,
  payment_id         text,
  card_brand         text,
  card_last4         text,
  authorization_code text,
  error              text,
  sale_id            uuid,
  created_by         uuid default auth.uid() references auth.users(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (tenant_id, id),
  unique (external_reference),
  foreign key (tenant_id, session_id) references public.cash_sessions(tenant_id, id) on delete set null (session_id),
  foreign key (tenant_id, sale_id) references public.sales(tenant_id, id) on delete set null (sale_id)
);
create index if not exists card_payments_tenant_idx on public.card_payments (tenant_id, created_at desc);
create index if not exists card_payments_sale_idx on public.card_payments (tenant_id, sale_id);
create index if not exists card_payments_session_idx on public.card_payments (tenant_id, session_id);
create index if not exists card_payments_created_by_idx on public.card_payments (created_by);
alter table public.card_payments enable row level security;
revoke all on public.card_payments from anon, authenticated;
grant select on public.card_payments to authenticated;
drop policy if exists card_payments_select on public.card_payments;
create policy card_payments_select on public.card_payments for select to authenticated using (public.can_view(tenant_id, 'sales'));

-- começa um pagamento na maquininha (chamado pelo servidor em nome de quem está no caixa)
create or replace function public.card_payment_start(p_tenant uuid, p_session uuid, p_machine text, p_amount numeric, p_method text, p_installments int default 1)
returns json
as $$
declare s public.cash_sessions; m jsonb; c public.card_payments;
begin
  if not public.can_edit(p_tenant, 'sales') then raise exception 'Sem permissão na frente de caixa' using errcode = '42501'; end if;
  select * into s from public.cash_sessions where tenant_id = p_tenant and id = p_session;
  if s.id is null or s.status <> 'open' then raise exception 'Abra o caixa antes de cobrar' using errcode = '22023'; end if;
  if coalesce(p_amount, 0) <= 0 or p_amount > 1000000 then raise exception 'Valor inválido' using errcode = '22023'; end if;
  if p_method not in ('credit_card', 'debit_card', 'qr') then raise exception 'Forma inválida' using errcode = '22023'; end if;
  select x into m from public.tenants t, jsonb_array_elements(coalesce(t.pos_settings->'machines', '[]'::jsonb)) x
   where t.id = p_tenant and x->>'id' = p_machine and x->>'kind' = 'mp_point';
  if m is null or coalesce(m->>'terminal_id', '') = '' then raise exception 'Maquininha não configurada. Veja Empresa → Recebimentos → Maquininhas.' using errcode = '22023'; end if;
  if p_method = 'credit_card' and coalesce(p_installments, 1) > coalesce((m->>'max_installments')::int, 12) then
    raise exception 'Esta maquininha parcela em até %x', m->>'max_installments' using errcode = '22023';
  end if;
  insert into public.card_payments (tenant_id, session_id, machine_id, terminal_id, amount, method, installments, external_reference)
  values (p_tenant, s.id, p_machine, m->>'terminal_id', round(p_amount, 2), p_method,
          case when p_method = 'credit_card' then greatest(1, coalesce(p_installments, 1)) else 1 end,
          'zh_' || replace(gen_random_uuid()::text, '-', ''))
  returning * into c;
  return json_build_object('payment', row_to_json(c), 'print_on_terminal', coalesce((m->>'print_on_terminal')::boolean, false));
end $$
language plpgsql security definer set search_path = '';

-- taxa da maquininha para um pagamento
create or replace function public.card_fee(p_tenant uuid, p_machine text, p_method text, p_installments int, p_amount numeric)
returns numeric
as $$
  select coalesce(round(p_amount * (case
           when p_method = 'debito' then (x->>'fee_debit')::numeric
           when p_method = 'credito' and coalesce(p_installments, 1) > 1 then (x->>'fee_installment')::numeric
           when p_method = 'credito' then (x->>'fee_credit')::numeric
           when p_method = 'pix' then (x->>'fee_pix')::numeric
           else 0 end) / 100, 2), 0)
    from public.tenants t, jsonb_array_elements(coalesce(t.pos_settings->'machines', '[]'::jsonb)) x
   where t.id = p_tenant and x->>'id' = p_machine
$$
language sql stable security definer set search_path = '';
revoke all on function public.card_fee(uuid, text, text, int, numeric) from public, anon, authenticated;

-- venda: aceita maquininha (manual ou integrada) nos pagamentos de cartão/pix, calcula a taxa e liga o pagamento da maquininha à venda
create or replace function public.create_sale(p_tenant uuid, p_session uuid, p_client uuid, p_items jsonb, p_payments jsonb,
                                              p_discount numeric default 0, p_notes text default null, p_due date default null)
returns json
as $$
declare
  s public.cash_sessions; v public.sales; it jsonb; p jsonb; pr public.products;
  v_sub numeric := 0; v_total numeric; v_paid numeric := 0; v_cash numeric := 0; v_change numeric := 0;
  v_qty numeric; v_price numeric; v_disc numeric; v_line numeric; v_amt numeric; v_method text;
  vc public.store_credits; v_vale numeric := 0; cp public.card_payments; v_pays jsonb := '[]'::jsonb; v_fee numeric; v_fees numeric := 0;
  v_machine text; v_inst int; v_mname text;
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
    -- pagamento feito na maquininha integrada: tem que estar aprovado, ser deste caixa, do mesmo valor e ainda não usado
    if nullif(p->>'card_payment_id', '') is not null then
      select * into cp from public.card_payments where tenant_id = p_tenant and id = (p->>'card_payment_id')::uuid for update;
      if cp.id is null or cp.status <> 'processed' then raise exception 'O pagamento na maquininha ainda não foi aprovado' using errcode = '22023'; end if;
      if cp.sale_id is not null then raise exception 'Este pagamento da maquininha já foi usado em outra venda' using errcode = '22023'; end if;
      if cp.amount <> v_amt then raise exception 'O valor pago na maquininha (%) é diferente do informado', cp.amount using errcode = '22023'; end if;
      if (cp.method = 'credit_card' and v_method <> 'credito') or (cp.method = 'debit_card' and v_method <> 'debito') or (cp.method = 'qr' and v_method <> 'pix') then
        raise exception 'A forma de pagamento não confere com a maquininha' using errcode = '22023';
      end if;
    end if;
    if v_method = 'fiado' and p_client is null then raise exception 'Venda a prazo precisa de um cliente' using errcode = '22023'; end if;
    v_paid := v_paid + v_amt;
    if v_method = 'dinheiro' then v_cash := v_cash + v_amt; end if;
  end loop;
  if v_paid < v_total then raise exception 'Pagamento menor que o total da venda' using errcode = '22023'; end if;
  v_change := v_paid - v_total;
  if v_change > v_cash then raise exception 'Troco só pode sair de pagamento em dinheiro' using errcode = '22023'; end if;

  -- guarda o pagamento com a maquininha, parcelas, autorização e a taxa calculada aqui (não confia no navegador)
  for p in select * from jsonb_array_elements(p_payments) loop
    v_method := p->>'method'; v_amt := round((p->>'amount')::numeric, 2);
    v_machine := left(nullif(p->>'machine', ''), 40); v_inst := greatest(1, least(coalesce((p->>'installments')::int, 1), 24));
    cp := null;
    if nullif(p->>'card_payment_id', '') is not null then
      select * into cp from public.card_payments where tenant_id = p_tenant and id = (p->>'card_payment_id')::uuid;
      v_machine := cp.machine_id; v_inst := cp.installments;
    end if;
    v_fee := case when v_method in ('credito', 'debito', 'pix') and v_machine is not null then coalesce(public.card_fee(p_tenant, v_machine, v_method, v_inst, v_amt), 0) else 0 end;
    v_fees := v_fees + v_fee;
    select x->>'name' into v_mname from public.tenants t, jsonb_array_elements(coalesce(t.pos_settings->'machines', '[]'::jsonb)) x where t.id = p_tenant and x->>'id' = v_machine;
    v_pays := v_pays || jsonb_strip_nulls(jsonb_build_object(
      'method', v_method, 'amount', v_amt, 'code', p->>'code',
      'machine', case when v_method in ('credito', 'debito', 'pix') then v_machine end,
      'machine_name', case when v_method in ('credito', 'debito', 'pix') then v_mname end,
      'installments', case when v_method = 'credito' and v_inst > 1 then v_inst end,
      'auth', coalesce(cp.authorization_code, left(nullif(trim(p->>'auth'), ''), 40)),
      'nsu', case when cp.id is null and v_method in ('credito', 'debito') then left(nullif(trim(p->>'nsu'), ''), 60) end,
      'card_brand', coalesce(cp.card_brand, case when v_method in ('credito', 'debito') then left(nullif(lower(trim(p->>'card_brand')), ''), 20) end), 'card_last4', cp.card_last4,
      'card_payment_id', cp.id, 'fee', nullif(v_fee, 0)));
  end loop;

  insert into public.sales (tenant_id, session_id, client_id, subtotal, discount, total, payments, change_amount, notes)
  values (p_tenant, s.id, p_client, v_sub, coalesce(p_discount, 0), v_total, v_pays, v_change, left(p_notes, 500)) returning * into v;

  update public.card_payments set sale_id = v.id, updated_at = now()
   where tenant_id = p_tenant and id in (select (x->>'card_payment_id')::uuid from jsonb_array_elements(v_pays) x where x ? 'card_payment_id');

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

  for p in select * from jsonb_array_elements(p_payments) loop
    v_method := p->>'method'; v_amt := round((p->>'amount')::numeric, 2);
    if v_method = 'dinheiro' then v_amt := v_amt - v_change; v_change := 0; end if;
    continue when v_amt <= 0 or v_method = 'vale';
    insert into public.financial_entries (tenant_id, type, description, amount, due_date, paid_at, client_id, category, sale_id)
    values (p_tenant, 'receivable', format('Venda nº %s (%s)', v.number, v_method), v_amt,
            case when v_method = 'fiado' then coalesce(p_due, current_date + 30) else current_date end,
            case when v_method = 'fiado' then null else now() end, p_client, 'Vendas PDV', v.id);
  end loop;

  -- taxa das maquininhas como saída (opcional, na configuração)
  if v_fees > 0 and coalesce((select (pos_settings->>'post_fees')::boolean from public.tenants where id = p_tenant), false) then
    insert into public.financial_entries (tenant_id, type, description, amount, due_date, paid_at, category, sale_id)
    values (p_tenant, 'payable', format('Taxa da maquininha · venda nº %s', v.number), round(v_fees, 2), current_date, now(), 'Taxas de cartão', v.id);
  end if;
  return row_to_json(v);
end $$
language plpgsql security definer set search_path = '';

do $$
declare f text;
begin
  foreach f in array array['set_pos_settings(uuid, jsonb)', 'card_payment_start(uuid, uuid, text, numeric, text, int)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- relatório de vendas: também por marca
create or replace function public.sales_report(p_tenant uuid, p_from date, p_to date)
returns json
as $$
declare r json;
begin
  if not public.can_view(p_tenant, 'sales') or public.member_perm(p_tenant, 'reports') = 'none' then
    raise exception 'Sem permissão para ver o relatório de vendas' using errcode = '42501';
  end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'Período inválido' using errcode = '22023'; end if;
  with v as (
    select s.*, (s.created_at at time zone 'America/Sao_Paulo') as local_at
      from public.sales s
     where s.tenant_id = p_tenant and (s.created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to
  ), ok as (select * from v where status = 'completed'),
  it as (
    select si.*, ok.seller_id, pr.category, pr.brand
      from public.sale_items si join ok on ok.id = si.sale_id
      left join public.products pr on pr.id = si.product_id
  )
  select json_build_object(
    'totals', json_build_object(
      'count', (select count(*) from ok),
      'gross', (select coalesce(sum(subtotal), 0) from ok),
      'discount', (select coalesce(sum(discount), 0) from ok),
      'net', (select coalesce(sum(total), 0) from ok),
      'avg_ticket', (select coalesce(round(avg(total), 2), 0) from ok),
      'items', (select coalesce(sum(qty - returned_qty), 0) from it),
      'returned_value', (select coalesce(sum(round(total / nullif(qty, 0) * returned_qty, 2)), 0) from it),
      'cost', (select coalesce(sum(round(unit_cost * (qty - returned_qty), 2)), 0) from it),
      'cancelled_count', (select count(*) from v where status = 'cancelled'),
      'cancelled_value', (select coalesce(sum(total), 0) from v where status = 'cancelled')
    ),
    'by_day', coalesce((select json_agg(d order by d.day) from (
        select gs::date as day, count(ok.id) as count, coalesce(sum(ok.total), 0) as total
          from generate_series(p_from, p_to, interval '1 day') gs left join ok on ok.local_at::date = gs::date group by gs) d), '[]'::json),
    'by_hour', coalesce((select json_agg(h order by h.hour) from (
        select extract(hour from local_at)::int as hour, count(*) as count, sum(total) as total from ok group by 1) h), '[]'::json),
    'by_weekday', coalesce((select json_agg(w order by w.dow) from (
        select extract(dow from local_at)::int as dow, count(*) as count, sum(total) as total from ok group by 1) w), '[]'::json),
    'top_products', coalesce((select json_agg(p) from (
        select coalesce(product_id::text, description) as key, max(description) as description, sum(qty - returned_qty) as qty,
               sum(round(total / nullif(qty, 0) * (qty - returned_qty), 2)) as total,
               sum(round(total / nullif(qty, 0) * (qty - returned_qty), 2) - round(unit_cost * (qty - returned_qty), 2)) as profit
          from it group by 1 having sum(qty - returned_qty) > 0 order by 4 desc limit 15) p), '[]'::json),
    'by_category', coalesce((select json_agg(c) from (
        select coalesce(nullif(category, ''), 'Sem categoria') as category, sum(qty - returned_qty) as qty,
               sum(round(total / nullif(qty, 0) * (qty - returned_qty), 2)) as total
          from it group by 1 order by 3 desc limit 10) c), '[]'::json),
    'by_brand', coalesce((select json_agg(c) from (
        select coalesce(nullif(brand, ''), 'Sem marca') as brand, sum(qty - returned_qty) as qty,
               sum(round(total / nullif(qty, 0) * (qty - returned_qty), 2)) as total
          from it group by 1 order by 3 desc limit 10) c), '[]'::json),
    'by_seller', coalesce((select json_agg(x) from (
        select ok.seller_id, coalesce(p.full_name, p.email, 'Sem vendedor') as seller, count(*) as count, sum(ok.total) as total, round(avg(ok.total), 2) as avg_ticket
          from ok left join public.profiles p on p.id = ok.seller_id group by 1, 2 order by 4 desc) x), '[]'::json),
    'by_method', coalesce((select json_object_agg(m, val) from (
        select p->>'method' m, sum((p->>'amount')::numeric) val from ok, jsonb_array_elements(ok.payments) p group by 1) q), '{}'::json)
  ) into r;
  return r;
end $$
language plpgsql stable security definer set search_path = '';

