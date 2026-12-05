-- =====================================================================
-- 0033: Resultado (lucro real) no Financeiro
-- Receita bruta − taxas de cartão = receita líquida − custo das mercadorias
-- vendidas − custos de OS = lucro bruto − despesas = lucro real.
-- Entradas e despesas pela data do pagamento; custo das mercadorias e taxas
-- pela data da venda. Compras de estoque não são despesa (viram custo quando
-- a mercadoria é vendida), e a taxa lançada no financeiro não é contada duas vezes.
-- =====================================================================
create or replace function public.finance_totals(p_tenant uuid, p_from date, p_to date)
returns jsonb
as $$
  with paid as (
    select * from public.financial_entries
     where tenant_id = p_tenant and paid_at is not null and (paid_at at time zone 'America/Sao_Paulo')::date between p_from and p_to
  ), sales as (
    select * from public.sales where tenant_id = p_tenant and status = 'completed'
       and (created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to
  ), v as (
    select
      (select coalesce(sum(amount), 0) from paid where type = 'receivable') as gross,
      (select coalesce(sum((p->>'fee')::numeric), 0) from sales s, jsonb_array_elements(s.payments) p where p ? 'fee') as fees,
      (select coalesce(sum(round(si.unit_cost * (si.qty - si.returned_qty), 2)), 0) from public.sale_items si join sales s on s.id = si.sale_id) as cogs,
      (select coalesce(sum(amount), 0) from public.financial_entries
        where tenant_id = p_tenant and type = 'payable' and category = 'Custos de OS' and due_date between p_from and p_to) as order_costs,
      (select coalesce(sum(amount), 0) from paid
        where type = 'payable' and coalesce(category, '') not in ('Taxas de cartão', 'Custos de OS') and purchase_id is null) as expenses,
      (select coalesce(sum(amount), 0) from paid where type = 'payable' and purchase_id is not null) as stock_purchases,
      (select count(*) from sales) as sales_count
  )
  select jsonb_build_object(
    'gross', gross, 'fees', fees, 'net_revenue', gross - fees, 'cogs', cogs, 'order_costs', order_costs,
    'gross_profit', gross - fees - cogs - order_costs, 'expenses', expenses,
    'profit', gross - fees - cogs - order_costs - expenses,
    'margin', case when gross > 0 then round((gross - fees - cogs - order_costs - expenses) / gross * 100, 1) else null end,
    'stock_purchases', stock_purchases, 'sales_count', sales_count)
  from v
$$
language sql stable security definer set search_path = '';
revoke all on function public.finance_totals(uuid, date, date) from public, anon, authenticated;

create or replace function public.finance_result(p_tenant uuid, p_from date, p_to date)
returns json
as $$
declare v_len int; r json;
begin
  if not public.can_view(p_tenant, 'finance') then raise exception 'Sem permissão no financeiro' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'Período inválido' using errcode = '22023'; end if;
  v_len := p_to - p_from;
  with sales as (
    select * from public.sales where tenant_id = p_tenant and status = 'completed'
       and (created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to
  ), pays as (
    select p->>'method' as method, coalesce(p->>'machine_name', '') as machine, (p->>'amount')::numeric as amount,
           coalesce((p->>'fee')::numeric, 0) as fee, s.change_amount, s.id as sale_id
      from sales s, jsonb_array_elements(s.payments) p
  ), paid as (
    select * from public.financial_entries
     where tenant_id = p_tenant and paid_at is not null and (paid_at at time zone 'America/Sao_Paulo')::date between p_from and p_to
  )
  select json_build_object(
    'totals', public.finance_totals(p_tenant, p_from, p_to),
    'previous', public.finance_totals(p_tenant, p_from - (v_len + 1), p_from - 1),
    -- formas de pagamento das vendas do caixa: bruto, taxa e líquido (troco já descontado do dinheiro)
    'by_method', coalesce((select json_agg(x order by x.gross desc) from (
        select method, count(distinct sale_id) as sales,
               sum(amount) - case when method = 'dinheiro' then (select coalesce(sum(change_amount), 0) from sales) else 0 end as gross,
               sum(fee) as fee,
               sum(amount) - sum(fee) - case when method = 'dinheiro' then (select coalesce(sum(change_amount), 0) from sales) else 0 end as net
          from pays group by method) x), '[]'::json),
    'by_machine', coalesce((select json_agg(x order by x.gross desc) from (
        select machine, sum(amount) as gross, sum(fee) as fee, sum(amount) - sum(fee) as net, count(*) as payments
          from pays where machine <> '' group by machine) x), '[]'::json),
    -- entradas por categoria (o que entrou de fato no período)
    'income_by_category', coalesce((select json_agg(x order by x.total desc) from (
        select coalesce(nullif(category, ''), 'Sem categoria') as category, sum(amount) as total, count(*) as n
          from paid where type = 'receivable' group by 1) x), '[]'::json),
    'expenses_by_category', coalesce((select json_agg(x order by x.total desc) from (
        select coalesce(nullif(category, ''), 'Sem categoria') as category, sum(amount) as total, count(*) as n
          from paid where type = 'payable' and coalesce(category, '') not in ('Taxas de cartão', 'Custos de OS') and purchase_id is null group by 1) x), '[]'::json),
    'by_day', coalesce((select json_agg(d order by d.day) from (
        select gs::date as day,
               coalesce((select sum(amount) from paid where type = 'receivable' and (paid_at at time zone 'America/Sao_Paulo')::date = gs::date), 0) as gross,
               coalesce((select sum((p->>'fee')::numeric) from sales s, jsonb_array_elements(s.payments) p
                          where p ? 'fee' and (s.created_at at time zone 'America/Sao_Paulo')::date = gs::date), 0) as fees,
               coalesce((select sum(round(si.unit_cost * (si.qty - si.returned_qty), 2)) from public.sale_items si join sales s on s.id = si.sale_id
                          where (s.created_at at time zone 'America/Sao_Paulo')::date = gs::date), 0) as cogs,
               coalesce((select sum(amount) from paid where type = 'payable' and coalesce(category, '') not in ('Taxas de cartão', 'Custos de OS') and purchase_id is null
                          and (paid_at at time zone 'America/Sao_Paulo')::date = gs::date), 0)
             + coalesce((select sum(amount) from public.financial_entries where tenant_id = p_tenant and type = 'payable' and category = 'Custos de OS' and due_date = gs::date), 0) as expenses
          from generate_series(p_from, p_to, interval '1 day') gs) d), '[]'::json),
    -- produtos que mais deram lucro (preço − custo) e os com margem negativa
    'top_profit', coalesce((select json_agg(x) from (
        select max(si.description) as description, sum(si.qty - si.returned_qty) as qty,
               sum(round(si.total / nullif(si.qty, 0) * (si.qty - si.returned_qty), 2)) as revenue,
               sum(round(si.unit_cost * (si.qty - si.returned_qty), 2)) as cost,
               sum(round(si.total / nullif(si.qty, 0) * (si.qty - si.returned_qty), 2) - round(si.unit_cost * (si.qty - si.returned_qty), 2)) as profit
          from public.sale_items si join sales s on s.id = si.sale_id
         group by coalesce(si.product_id::text, si.description) having sum(si.qty - si.returned_qty) > 0
         order by 5 desc limit 10) x), '[]'::json),
    'no_cost_items', (select count(distinct coalesce(si.product_id::text, si.description)) from public.sale_items si join sales s on s.id = si.sale_id where coalesce(si.unit_cost, 0) = 0)
  ) into r;
  return r;
end $$
language plpgsql stable security definer set search_path = '';
revoke all on function public.finance_result(uuid, date, date) from public, anon;
grant execute on function public.finance_result(uuid, date, date) to authenticated;
