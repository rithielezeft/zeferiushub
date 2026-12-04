-- 0003_modules.sql — Orçamentos com itens, link público, OS com assinatura, financeiro restrito

-- ---------------------------------------------------------------------
-- Colunas novas
-- ---------------------------------------------------------------------
alter table public.quotes add column if not exists discount numeric(12,2) not null default 0 check (discount >= 0);
alter table public.quotes add column if not exists sent_at timestamptz;
alter table public.quotes add column if not exists rejected_at timestamptz;
alter table public.quotes add column if not exists customer_note text;

alter table public.service_orders add column if not exists amount numeric(12,2) check (amount >= 0);
alter table public.service_orders add column if not exists materials text;
alter table public.service_orders add column if not exists signature text;
alter table public.service_orders add column if not exists signed_by text;
alter table public.service_orders add column if not exists signed_at timestamptz;

alter table public.financial_entries add column if not exists category text;

alter table public.tenants add column if not exists email text;
alter table public.tenants add column if not exists address text;

grant update (name, document, phone, email, address) on public.tenants to authenticated;

-- ---------------------------------------------------------------------
-- Financeiro: só dono e administradores
-- ---------------------------------------------------------------------
drop policy if exists financial_entries_select on public.financial_entries;
drop policy if exists financial_entries_insert on public.financial_entries;
drop policy if exists financial_entries_update on public.financial_entries;
create policy financial_entries_select on public.financial_entries for select to authenticated
  using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));
create policy financial_entries_insert on public.financial_entries for insert to authenticated
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));
create policy financial_entries_update on public.financial_entries for update to authenticated
  using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]))
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));

-- ---------------------------------------------------------------------
-- Salvar orçamento + itens numa transação (total calculado no banco)
-- ---------------------------------------------------------------------
create or replace function public.save_quote(p_quote jsonb, p_items jsonb)
returns uuid
as $$
declare
  v_id       uuid := nullif(p_quote->>'id', '')::uuid;
  v_tenant   uuid := (p_quote->>'tenant_id')::uuid;
  v_discount numeric := greatest(coalesce(nullif(p_quote->>'discount', '')::numeric, 0), 0);
  v_subtotal numeric;
begin
  if auth.uid() is null or not public.is_member(v_tenant) then
    raise exception 'Sem permissão para esta empresa' using errcode = '42501';
  end if;
  if coalesce(trim(p_quote->>'title'), '') = '' then
    raise exception 'Informe o título do orçamento' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then
    raise exception 'Adicione pelo menos um item' using errcode = '22023';
  end if;

  select coalesce(sum(round((i->>'quantity')::numeric * (i->>'unit_price')::numeric, 2)), 0)
    into v_subtotal from jsonb_array_elements(p_items) i;

  if v_id is null then
    insert into public.quotes (tenant_id, client_id, title, valid_until, notes, discount, total, created_by)
    values (v_tenant, (p_quote->>'client_id')::uuid, trim(p_quote->>'title'),
            nullif(p_quote->>'valid_until', '')::date, nullif(trim(p_quote->>'notes'), ''),
            v_discount, greatest(v_subtotal - v_discount, 0), auth.uid())
    returning id into v_id;
  else
    update public.quotes
       set client_id = (p_quote->>'client_id')::uuid,
           title = trim(p_quote->>'title'),
           valid_until = nullif(p_quote->>'valid_until', '')::date,
           notes = nullif(trim(p_quote->>'notes'), ''),
           discount = v_discount,
           total = greatest(v_subtotal - v_discount, 0)
     where id = v_id and tenant_id = v_tenant and status <> 'approved';
    if not found then
      raise exception 'Orçamento não encontrado ou já aprovado' using errcode = 'P0002';
    end if;
    delete from public.quote_items where quote_id = v_id and tenant_id = v_tenant;
  end if;

  insert into public.quote_items (tenant_id, quote_id, description, quantity, unit_price, position)
  select v_tenant, v_id, trim(i->>'description'), (i->>'quantity')::numeric, (i->>'unit_price')::numeric, t.ord::int
    from jsonb_array_elements(p_items) with ordinality as t(i, ord)
   where coalesce(trim(i->>'description'), '') <> '';

  return v_id;
end $$
language plpgsql security definer set search_path = '';

-- ---------------------------------------------------------------------
-- Link público do orçamento (cliente sem login)
-- ---------------------------------------------------------------------
create or replace function public.get_public_quote(p_token uuid)
returns json
as $$
  select json_build_object(
    'quote', json_build_object(
      'number', q.number, 'title', q.title, 'status',
        case when q.status = 'sent' and q.valid_until < current_date then 'expired' else q.status::text end,
      'total', q.total, 'discount', q.discount, 'valid_until', q.valid_until, 'notes', q.notes,
      'created_at', q.created_at, 'approved_at', q.approved_at, 'rejected_at', q.rejected_at),
    'company', json_build_object('name', t.name, 'phone', t.phone, 'email', t.email, 'document', t.document, 'address', t.address),
    'client', json_build_object('name', c.name),
    'items', coalesce((select json_agg(json_build_object('description', i.description, 'quantity', i.quantity, 'unit_price', i.unit_price) order by i.position)
                        from public.quote_items i where i.quote_id = q.id), '[]'::json))
  from public.quotes q
  join public.tenants t on t.id = q.tenant_id
  join public.clients c on c.id = q.client_id and c.tenant_id = q.tenant_id
  where q.public_token = p_token and q.status <> 'draft'
$$
language sql stable security definer set search_path = '';

create or replace function public.respond_public_quote(p_token uuid, p_approve boolean, p_note text default null)
returns text
as $$
declare v_status text;
begin
  update public.quotes
     set status = case when p_approve then 'approved'::public.quote_status else 'rejected'::public.quote_status end,
         approved_at = case when p_approve then now() end,
         rejected_at = case when p_approve then null else now() end,
         customer_note = left(nullif(trim(p_note), ''), 1000)
   where public_token = p_token and status = 'sent'
     and (valid_until is null or valid_until >= current_date)
  returning status::text into v_status;
  if v_status is null then
    raise exception 'Este orçamento não está disponível para resposta' using errcode = 'P0002';
  end if;
  return v_status;
end $$
language plpgsql security definer set search_path = '';

-- ---------------------------------------------------------------------
-- Central de Operações: inclui tarefas de hoje e listas resumidas
-- ---------------------------------------------------------------------
create or replace function public.operations_summary(p_tenant uuid)
returns json
as $$
  select json_build_object(
    'quotes_pending',   (select count(*) from public.quotes q where q.tenant_id = p_tenant and q.status = 'sent'),
    'orders_active',    (select count(*) from public.service_orders o where o.tenant_id = p_tenant and o.status in ('open','scheduled','in_progress')),
    'overdue_receivables', (select count(*) from public.financial_entries f where f.tenant_id = p_tenant and f.type = 'receivable' and f.paid_at is null and f.due_date < current_date),
    'appointments_today', (select count(*) from public.appointments a where a.tenant_id = p_tenant and a.starts_at >= date_trunc('day', now()) and a.starts_at < date_trunc('day', now()) + interval '1 day')
                        + (select count(*) from public.service_orders o where o.tenant_id = p_tenant and o.status not in ('done','cancelled') and o.scheduled_at >= date_trunc('day', now()) and o.scheduled_at < date_trunc('day', now()) + interval '1 day'),
    'revenue_month',    (select coalesce(sum(f.amount), 0) from public.financial_entries f where f.tenant_id = p_tenant and f.type = 'receivable' and f.paid_at >= date_trunc('month', now())),
    'clients_total',    (select count(*) from public.clients c where c.tenant_id = p_tenant),
    'quotes_approved_month', (select count(*) from public.quotes q where q.tenant_id = p_tenant and q.approved_at >= date_trunc('month', now()))
  )
$$
language sql stable security invoker set search_path = '';

-- ---------------------------------------------------------------------
-- Permissões das funções novas
-- ---------------------------------------------------------------------
revoke all on function public.save_quote(jsonb, jsonb) from public, anon;
grant execute on function public.save_quote(jsonb, jsonb) to authenticated;
revoke all on function public.get_public_quote(uuid) from public;
grant execute on function public.get_public_quote(uuid) to anon, authenticated;
revoke all on function public.respond_public_quote(uuid, boolean, text) from public;
grant execute on function public.respond_public_quote(uuid, boolean, text) to anon, authenticated;
revoke all on function public.operations_summary(uuid) from public, anon;
grant execute on function public.operations_summary(uuid) to authenticated;
