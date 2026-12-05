-- =====================================================================
-- 0030: controle de caixa — configurações de fechamento, conferência de
-- diferenças (falta/sobra), quebra de caixa no financeiro e relatório
-- =====================================================================

-- configurações de fechamento por empresa
alter table public.tenants add column if not exists cash_settings jsonb not null default '{}'::jsonb;

-- dados do fechamento guardados no próprio caixa (relatório rápido e histórico fiel)
alter table public.cash_sessions add column if not exists difference numeric(12,2)
  generated always as (counted_amount - expected_amount) stored;
alter table public.cash_sessions add column if not exists close_summary jsonb;
alter table public.cash_sessions add column if not exists count_detail jsonb;
alter table public.cash_sessions add column if not exists review_status text
  check (review_status is null or review_status in ('pending', 'ok'));
alter table public.cash_sessions add column if not exists reviewed_by uuid references auth.users(id) on delete set null;
alter table public.cash_sessions add column if not exists reviewed_at timestamptz;
alter table public.cash_sessions add column if not exists review_note text check (review_note is null or length(review_note) <= 500);
create index if not exists cash_sessions_period_idx on public.cash_sessions (tenant_id, opened_at);
create index if not exists cash_sessions_reviewed_by_idx on public.cash_sessions (reviewed_by);
create index if not exists cash_sessions_review_idx on public.cash_sessions (tenant_id) where review_status = 'pending';

-- valor de configuração com padrão
create or replace function public.cash_setting(p_tenant uuid, p_key text, p_default jsonb)
returns jsonb
as $$ select coalesce((select cash_settings -> p_key from public.tenants where id = p_tenant), p_default) $$
language sql stable security definer set search_path = '';
revoke all on function public.cash_setting(uuid, text, jsonb) from public, anon, authenticated;

-- salvar configurações (dono/administrador)
create or replace function public.set_cash_settings(p_tenant uuid, p_settings jsonb)
returns json
as $$
declare v jsonb;
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) and not public.is_platform_admin() then
    raise exception 'Só o dono ou um administrador muda as configurações do caixa' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_settings, '{}'::jsonb)) <> 'object' then raise exception 'Configuração inválida' using errcode = '22023'; end if;
  v := jsonb_build_object(
    'blind_close',       coalesce((p_settings->>'blind_close')::boolean, false),
    'tolerance',         greatest(0, least(coalesce((p_settings->>'tolerance')::numeric, 0), 100000)),
    'require_note',      coalesce((p_settings->>'require_note')::boolean, false),
    'review_over',       coalesce((p_settings->>'review_over')::boolean, true),
    'post_difference',   coalesce((p_settings->>'post_difference')::boolean, false),
    'count_bills',       coalesce((p_settings->>'count_bills')::boolean, false),
    'default_opening',   greatest(0, least(coalesce((p_settings->>'default_opening')::numeric, 0), 1000000)),
    'max_withdrawal',    greatest(0, least(coalesce((p_settings->>'max_withdrawal')::numeric, 0), 1000000)),
    'close_others',      coalesce((p_settings->>'close_others')::boolean, false)
  );
  update public.tenants set cash_settings = v where id = p_tenant;
  return v::json;
end $$
language plpgsql security definer set search_path = '';

-- resumo do caixa: no fechamento cego, quem não é administrador não vê o esperado enquanto o caixa está aberto
create or replace function public.cash_summary(p_session uuid)
returns json
as $$
declare s public.cash_sessions; r json; v_expected numeric; v_blind boolean;
begin
  select * into s from public.cash_sessions where id = p_session;
  if s.id is null or not public.can_view(s.tenant_id, 'sales') then raise exception 'Caixa não encontrado' using errcode = 'P0002'; end if;
  select json_build_object(
    'session', row_to_json(s),
    'sales_count', (select count(*) from public.sales where session_id = s.id and status = 'completed'),
    'sales_total', (select coalesce(sum(total), 0) from public.sales where session_id = s.id and status = 'completed'),
    'cancelled_count', (select count(*) from public.sales where session_id = s.id and status = 'cancelled'),
    'by_method', coalesce((select json_object_agg(m, v) from (
        select p->>'method' m, sum((p->>'amount')::numeric) v from public.sales x, jsonb_array_elements(x.payments) p
         where x.session_id = s.id and x.status = 'completed' group by 1) q), '{}'::json),
    'change', (select coalesce(sum(change_amount), 0) from public.sales where session_id = s.id and status = 'completed'),
    'supplies', (select coalesce(sum(amount), 0) from public.cash_movements where session_id = s.id and kind = 'supply'),
    'withdrawals', (select coalesce(sum(amount), 0) from public.cash_movements where session_id = s.id and kind = 'withdrawal'),
    'refunds_cash', (select coalesce(sum(amount), 0) from public.financial_entries where tenant_id = s.tenant_id and sale_id in (select id from public.sales where session_id = s.id) and type = 'payable' and category = 'Devoluções PDV' and description like '%dinheiro%')
  ) into r;
  v_expected := s.opening_amount
    + coalesce((r->'by_method'->>'dinheiro')::numeric, 0) - (r->>'change')::numeric
    + (r->>'supplies')::numeric - (r->>'withdrawals')::numeric - (r->>'refunds_cash')::numeric;
  v_blind := s.status = 'open' and coalesce((public.cash_setting(s.tenant_id, 'blind_close', 'false'))::text::boolean, false)
             and not public.has_role(s.tenant_id, array['owner','admin']::public.member_role[]) and not public.is_platform_admin();
  if v_blind then
    return json_build_object('summary', json_build_object('session', row_to_json(s), 'sales_count', r->'sales_count', 'blind', true), 'expected_cash', null, 'blind', true);
  end if;
  return json_build_object('summary', r, 'expected_cash', v_expected, 'blind', false);
end $$
language plpgsql stable security definer set search_path = '';

-- abrir caixa: sem valor informado usa o troco padrão da configuração
create or replace function public.open_cash(p_tenant uuid, p_amount numeric default null)
returns json
as $$
declare s public.cash_sessions;
begin
  if not public.can_edit(p_tenant, 'sales') then raise exception 'Sem permissão na frente de caixa' using errcode = '42501'; end if;
  select * into s from public.cash_sessions where tenant_id = p_tenant and opened_by = auth.uid() and status = 'open';
  if s.id is not null then return row_to_json(s); end if;
  insert into public.cash_sessions (tenant_id, opening_amount)
  values (p_tenant, greatest(coalesce(p_amount, (public.cash_setting(p_tenant, 'default_opening', '0'))::text::numeric, 0), 0)) returning * into s;
  return row_to_json(s);
end $$
language plpgsql security definer set search_path = '';

-- sangria/suprimento: respeita o limite de sangria sem administrador
create or replace function public.cash_move(p_session uuid, p_kind text, p_amount numeric, p_reason text default null)
returns json
as $$
declare s public.cash_sessions; m public.cash_movements; v_max numeric; v_admin boolean;
begin
  select * into s from public.cash_sessions where id = p_session;
  if s.id is null or s.status <> 'open' then raise exception 'Caixa fechado' using errcode = '22023'; end if;
  if not public.can_edit(s.tenant_id, 'sales') then raise exception 'Sem permissão' using errcode = '42501'; end if;
  v_admin := public.has_role(s.tenant_id, array['owner','admin']::public.member_role[]) or public.is_platform_admin();
  if s.opened_by is distinct from auth.uid() and not v_admin then raise exception 'Este caixa é de outra pessoa' using errcode = '42501'; end if;
  if p_kind not in ('supply', 'withdrawal') or coalesce(p_amount, 0) <= 0 then raise exception 'Movimento inválido' using errcode = '22023'; end if;
  v_max := (public.cash_setting(s.tenant_id, 'max_withdrawal', '0'))::text::numeric;
  if p_kind = 'withdrawal' and v_max > 0 and p_amount > v_max and not v_admin then
    raise exception 'Sangria acima de % precisa ser feita por um administrador', to_char(v_max, 'FM999G999G990D00') using errcode = '42501';
  end if;
  insert into public.cash_movements (tenant_id, session_id, kind, amount, reason)
  values (s.tenant_id, s.id, p_kind, round(p_amount, 2), left(p_reason, 200)) returning * into m;
  return public.cash_summary(s.id);
end $$
language plpgsql security definer set search_path = '';

-- fechar caixa: regras da configuração, justificativa, conferência e quebra de caixa no financeiro
drop function if exists public.close_cash(uuid, numeric, text);
create or replace function public.close_cash(p_session uuid, p_counted numeric, p_notes text default null, p_detail jsonb default null)
returns json
as $$
declare
  s public.cash_sessions; sm json; v_exp numeric; v_counted numeric; v_diff numeric; v_tol numeric; v_admin boolean; cfg jsonb;
begin
  select * into s from public.cash_sessions where id = p_session for update;
  if s.id is null or s.status <> 'open' then raise exception 'Caixa já fechado' using errcode = '22023'; end if;
  if not public.can_edit(s.tenant_id, 'sales') then raise exception 'Sem permissão' using errcode = '42501'; end if;
  v_admin := public.has_role(s.tenant_id, array['owner','admin']::public.member_role[]) or public.is_platform_admin();
  cfg := coalesce((select cash_settings from public.tenants where id = s.tenant_id), '{}'::jsonb);
  if s.opened_by is distinct from auth.uid() and not v_admin and not coalesce((cfg->>'close_others')::boolean, false) then
    raise exception 'Só quem abriu ou um administrador fecha este caixa' using errcode = '42501';
  end if;
  if p_counted is null or p_counted < 0 then raise exception 'Informe o dinheiro contado' using errcode = '22023'; end if;
  -- o resumo completo (calculado como administrador não precisa: montamos direto)
  sm := json_build_object(
    'sales_count', (select count(*) from public.sales where session_id = s.id and status = 'completed'),
    'sales_total', (select coalesce(sum(total), 0) from public.sales where session_id = s.id and status = 'completed'),
    'cancelled_count', (select count(*) from public.sales where session_id = s.id and status = 'cancelled'),
    'by_method', coalesce((select json_object_agg(m, v) from (
        select p->>'method' m, sum((p->>'amount')::numeric) v from public.sales x, jsonb_array_elements(x.payments) p
         where x.session_id = s.id and x.status = 'completed' group by 1) q), '{}'::json),
    'change', (select coalesce(sum(change_amount), 0) from public.sales where session_id = s.id and status = 'completed'),
    'supplies', (select coalesce(sum(amount), 0) from public.cash_movements where session_id = s.id and kind = 'supply'),
    'withdrawals', (select coalesce(sum(amount), 0) from public.cash_movements where session_id = s.id and kind = 'withdrawal'),
    'refunds_cash', (select coalesce(sum(amount), 0) from public.financial_entries where tenant_id = s.tenant_id and sale_id in (select id from public.sales where session_id = s.id) and type = 'payable' and category = 'Devoluções PDV' and description like '%dinheiro%')
  );
  v_exp := s.opening_amount + coalesce((sm->'by_method'->>'dinheiro')::numeric, 0) - (sm->>'change')::numeric
           + (sm->>'supplies')::numeric - (sm->>'withdrawals')::numeric - (sm->>'refunds_cash')::numeric;
  v_counted := round(p_counted, 2);
  v_diff := round(v_counted - v_exp, 2);
  v_tol := coalesce((cfg->>'tolerance')::numeric, 0);
  if abs(v_diff) > v_tol and coalesce((cfg->>'require_note')::boolean, false) and coalesce(trim(p_notes), '') = '' then
    raise exception 'Diferença de % no caixa: escreva o motivo para fechar', to_char(v_diff, 'FM999G999G990D00') using errcode = '22023';
  end if;
  update public.cash_sessions set status = 'closed', closed_by = auth.uid(), closed_at = now(),
         expected_amount = round(v_exp, 2), counted_amount = v_counted, notes = left(nullif(trim(p_notes), ''), 500),
         close_summary = sm::jsonb,
         count_detail = case when jsonb_typeof(p_detail) = 'object' then p_detail end,
         review_status = case when abs(v_diff) > v_tol and coalesce((cfg->>'review_over')::boolean, true) then 'pending' end
   where id = s.id;
  -- falta ou sobra vira lançamento no financeiro (opcional)
  if v_diff <> 0 and coalesce((cfg->>'post_difference')::boolean, false) then
    insert into public.financial_entries (tenant_id, type, description, amount, due_date, paid_at, category)
    values (s.tenant_id, (case when v_diff < 0 then 'payable' else 'receivable' end)::public.finance_type,
            format('%s do caixa nº %s', case when v_diff < 0 then 'Falta' else 'Sobra' end, s.number),
            abs(v_diff), current_date, now(), case when v_diff < 0 then 'Quebra de caixa' else 'Sobra de caixa' end);
  end if;
  return json_build_object('summary', sm::jsonb || jsonb_build_object('session', (select row_to_json(x) from public.cash_sessions x where x.id = s.id)),
                           'expected_cash', round(v_exp, 2), 'blind', false);
end $$
language plpgsql security definer set search_path = '';

-- conferência da diferença pelo administrador
create or replace function public.review_cash_session(p_session uuid, p_note text default null)
returns json
as $$
declare s public.cash_sessions;
begin
  select * into s from public.cash_sessions where id = p_session;
  if s.id is null then raise exception 'Caixa não encontrado' using errcode = 'P0002'; end if;
  if not public.has_role(s.tenant_id, array['owner','admin']::public.member_role[]) and not public.is_platform_admin() then
    raise exception 'Só o dono ou um administrador confere o caixa' using errcode = '42501';
  end if;
  if s.status <> 'closed' then raise exception 'Feche o caixa antes de conferir' using errcode = '22023'; end if;
  update public.cash_sessions set review_status = 'ok', reviewed_by = auth.uid(), reviewed_at = now(), review_note = left(nullif(trim(p_note), ''), 500)
   where id = s.id returning * into s;
  return row_to_json(s);
end $$
language plpgsql security definer set search_path = '';

-- relatório de caixas do período (financeiro)
create or replace function public.cash_report(p_tenant uuid, p_from date, p_to date, p_user uuid default null)
returns json
as $$
declare r json; v_open json;
begin
  if not (public.can_view(p_tenant, 'finance') or public.has_role(p_tenant, array['owner','admin']::public.member_role[]) or public.is_platform_admin()) then
    raise exception 'Sem permissão no financeiro' using errcode = '42501';
  end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'Período inválido' using errcode = '22023'; end if;
  with s as (
    select cs.*, (cs.opened_at at time zone 'America/Sao_Paulo')::date as day,
           coalesce(po.full_name, po.email, 'Sem nome') as operator, coalesce(pc.full_name, pc.email) as closer,
           coalesce(pr.full_name, pr.email) as reviewer
      from public.cash_sessions cs
      left join public.profiles po on po.id = cs.opened_by
      left join public.profiles pc on pc.id = cs.closed_by
      left join public.profiles pr on pr.id = cs.reviewed_by
     where cs.tenant_id = p_tenant
       and (cs.opened_at at time zone 'America/Sao_Paulo')::date between p_from and p_to
       and (p_user is null or cs.opened_by = p_user)
  ), live as (
    -- caixas ainda abertos: vendido até agora
    select s.id,
           coalesce(s.close_summary->>'sales_total', (select coalesce(sum(total), 0) from public.sales x where x.session_id = s.id and x.status = 'completed')::text)::numeric as sold,
           coalesce(s.close_summary->>'sales_count', (select count(*) from public.sales x where x.session_id = s.id and x.status = 'completed')::text)::int as cnt
      from s
  )
  select json_build_object(
    'sessions', coalesce((select json_agg(json_build_object(
        'id', s.id, 'number', s.number, 'status', s.status, 'operator', s.operator, 'opened_by', s.opened_by, 'closer', s.closer,
        'opened_at', s.opened_at, 'closed_at', s.closed_at, 'opening_amount', s.opening_amount,
        'expected_amount', s.expected_amount, 'counted_amount', s.counted_amount, 'difference', s.difference,
        'sales_total', l.sold, 'sales_count', l.cnt, 'summary', s.close_summary, 'count_detail', s.count_detail,
        'notes', s.notes, 'review_status', s.review_status, 'reviewer', s.reviewer, 'reviewed_at', s.reviewed_at, 'review_note', s.review_note,
        'movements', (select coalesce(json_agg(json_build_object('kind', m.kind, 'amount', m.amount, 'reason', m.reason, 'created_at', m.created_at) order by m.created_at), '[]'::json)
                        from public.cash_movements m where m.session_id = s.id)
      ) order by s.opened_at desc) from s join live l on l.id = s.id), '[]'::json),
    'totals', (select json_build_object(
        'sessions', count(*), 'open', count(*) filter (where s.status = 'open'),
        'closed', count(*) filter (where s.status = 'closed'),
        'sold', coalesce(sum(l.sold), 0), 'sales_count', coalesce(sum(l.cnt), 0),
        'shortage', coalesce(-sum(s.difference) filter (where s.difference < 0), 0),
        'shortage_count', count(*) filter (where s.difference < 0),
        'overage', coalesce(sum(s.difference) filter (where s.difference > 0), 0),
        'overage_count', count(*) filter (where s.difference > 0),
        'exact_count', count(*) filter (where s.difference = 0),
        'net', coalesce(sum(s.difference), 0),
        'pending_review', count(*) filter (where s.review_status = 'pending'),
        'withdrawals', coalesce((select sum(m.amount) from public.cash_movements m where m.session_id in (select id from s) and m.kind = 'withdrawal'), 0),
        'supplies', coalesce((select sum(m.amount) from public.cash_movements m where m.session_id in (select id from s) and m.kind = 'supply'), 0)
      ) from s join live l on l.id = s.id),
    'by_day', coalesce((select json_agg(d order by d.day) from (
        select gs::date as day,
               coalesce(sum(l.sold), 0) as sold,
               coalesce(-sum(s.difference) filter (where s.difference < 0), 0) as shortage,
               coalesce(sum(s.difference) filter (where s.difference > 0), 0) as overage,
               count(s.id) as sessions
          from generate_series(p_from, p_to, interval '1 day') gs
          left join s on s.day = gs::date
          left join live l on l.id = s.id
         group by gs) d), '[]'::json),
    'by_operator', coalesce((select json_agg(o order by o.shortage desc, o.sold desc) from (
        select s.opened_by as user_id, s.operator, count(*) as sessions, coalesce(sum(l.sold), 0) as sold,
               coalesce(-sum(s.difference) filter (where s.difference < 0), 0) as shortage,
               count(*) filter (where s.difference < 0) as shortage_count,
               coalesce(sum(s.difference) filter (where s.difference > 0), 0) as overage,
               coalesce(sum(s.difference), 0) as net
          from s join live l on l.id = s.id group by s.opened_by, s.operator) o), '[]'::json),
    'by_method', coalesce((select json_object_agg(m, v) from (
        select p->>'method' m, sum((p->>'amount')::numeric) v from public.sales x, jsonb_array_elements(x.payments) p
         where x.session_id in (select id from s) and x.status = 'completed' group by 1) q), '{}'::json),
    'operators', coalesce((select json_agg(json_build_object('id', p.id, 'name', coalesce(p.full_name, p.email)) order by coalesce(p.full_name, p.email))
        from public.profiles p where p.id in (select distinct opened_by from public.cash_sessions where tenant_id = p_tenant)), '[]'::json)
  ) into r;
  return r;
end $$
language plpgsql stable security definer set search_path = '';

do $$
declare f text;
begin
  foreach f in array array['set_cash_settings(uuid, jsonb)', 'cash_summary(uuid)', 'open_cash(uuid, numeric)', 'cash_move(uuid, text, numeric, text)',
    'close_cash(uuid, numeric, text, jsonb)', 'review_cash_session(uuid, text)', 'cash_report(uuid, date, date, uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- =====================================================================
-- relatório de vendas (produtos, vendedores, horários, ticket médio)
-- =====================================================================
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
    select si.*, ok.seller_id, pr.category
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
    'by_seller', coalesce((select json_agg(x) from (
        select ok.seller_id, coalesce(p.full_name, p.email, 'Sem vendedor') as seller, count(*) as count, sum(ok.total) as total, round(avg(ok.total), 2) as avg_ticket
          from ok left join public.profiles p on p.id = ok.seller_id group by 1, 2 order by 4 desc) x), '[]'::json),
    'by_method', coalesce((select json_object_agg(m, val) from (
        select p->>'method' m, sum((p->>'amount')::numeric) val from ok, jsonb_array_elements(ok.payments) p group by 1) q), '{}'::json)
  ) into r;
  return r;
end $$
language plpgsql stable security definer set search_path = '';
revoke all on function public.sales_report(uuid, date, date) from public, anon;
grant execute on function public.sales_report(uuid, date, date) to authenticated;

-- =====================================================================
-- páginas por ramo: ao tirar uma página do padrão de um ramo, empresas
-- que já usam essa página continuam com ela ligada (nada some para o cliente)
-- =====================================================================
update public.tenants t
   set page_settings = t.page_settings || jsonb_build_object('sales', true)
 where t.segment in ('eletrica', 'hidraulica', 'refrigeracao', 'internet', 'construcao')
   and not (t.page_settings ? 'sales')
   and (exists (select 1 from public.sales s where s.tenant_id = t.id) or exists (select 1 from public.cash_sessions c where c.tenant_id = t.id));
update public.tenants t
   set page_settings = t.page_settings || jsonb_build_object('quotes', true)
 where t.segment in ('internet', 'loja_roupas', 'loja_brinquedos', 'loja_utilidades', 'varejo')
   and not (t.page_settings ? 'quotes')
   and exists (select 1 from public.quotes q where q.tenant_id = t.id);
update public.tenants t
   set page_settings = t.page_settings || jsonb_build_object('agenda', true)
 where t.segment = 'assistencia' and not (t.page_settings ? 'agenda')
   and exists (select 1 from public.appointments a where a.tenant_id = t.id);
update public.tenants t
   set page_settings = t.page_settings || jsonb_build_object('contracts', true)
 where t.segment = 'assistencia' and not (t.page_settings ? 'contracts')
   and exists (select 1 from public.contracts c where c.tenant_id = t.id);
