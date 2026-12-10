-- 0053: trazer dados de outro sistema (exportação do SMB Store): fornecedores, clientes, caixas, vendas e contas.
-- Os produtos usam o importador de produtos (import_products_v2). Vendas entram como histórico: não mexem no estoque.

create table if not exists public.import_links (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  kind      text not null,
  old_id    text not null,
  new_id    uuid not null,
  batch     uuid not null,
  created   boolean not null default true,   -- false = ligado a um registro que já existia
  primary key (tenant_id, kind, old_id)
);
create index if not exists import_links_batch_idx on public.import_links (tenant_id, batch);
alter table public.import_links enable row level security;
drop policy if exists import_links_read on public.import_links;
create policy import_links_read on public.import_links for select using (public.is_member(tenant_id));

create or replace function public.smb_ts(p text)
returns timestamptz
as $$
declare t text := trim(coalesce(p, ''));
begin
  if t = '' then return null; end if;
  if t ~ '^\d{2}/\d{2}/\d{4}' then
    return (to_timestamp(t, case when length(t) > 10 then 'DD/MM/YYYY HH24:MI:SS' else 'DD/MM/YYYY' end)::timestamp) at time zone 'America/Sao_Paulo';
  end if;
  return (t::timestamp) at time zone 'America/Sao_Paulo';
exception when others then return null;
end $$ language plpgsql stable set search_path = '';

create or replace function public.import_smb(p_tenant uuid, p_batch uuid, p_kind text, p_rows jsonb)
returns json
as $$
declare
  r jsonb; it jsonb; p jsonb; v_id uuid; v_old text; v_ins int := 0; v_skip int := 0; v_err int := 0; v_msgs text[] := '{}';
  v_doc text; v_sale public.sales; v_session uuid; v_client uuid; v_prod uuid; v_bar text; v_ts timestamptz; v_cancel timestamptz;
  v_amt numeric; v_method text; v_qty numeric; v_price numeric; v_total numeric; v_disc numeric;
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then
    raise exception 'Apenas o dono ou administradores da empresa podem importar' using errcode = '42501';
  end if;
  if p_kind not in ('suppliers', 'clients', 'sessions', 'sales', 'bills') then raise exception 'Tipo inválido' using errcode = '22023'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then raise exception 'Envie até 500 linhas por vez' using errcode = '22023'; end if;
  perform set_config('zh.restoring', '1', true); -- sem WhatsApp e sem webhooks

  for r in select value from jsonb_array_elements(p_rows) loop
    v_old := nullif(trim(r->>'old_id'), '');
    if v_old is not null and exists (select 1 from public.import_links where tenant_id = p_tenant and kind = p_kind and old_id = v_old) then
      v_skip := v_skip + 1; continue;
    end if;
    begin
      v_id := null;
      if p_kind = 'suppliers' then
        v_doc := nullif(regexp_replace(coalesce(r->>'document', ''), '\D', '', 'g'), '');
        select id into v_id from public.suppliers where tenant_id = p_tenant
           and ((v_doc is not null and regexp_replace(coalesce(document, ''), '\D', '', 'g') = v_doc) or lower(trim(name)) = lower(trim(r->>'name'))) limit 1;
        if v_id is not null then
          if v_old is not null then insert into public.import_links values (p_tenant, p_kind, v_old, v_id, p_batch, false); end if;
          v_skip := v_skip + 1; continue;
        end if;
        insert into public.suppliers (tenant_id, name, document, phone, email, contact_name, notes)
        values (p_tenant, left(trim(r->>'name'), 160), v_doc, nullif(left(trim(r->>'phone'), 40), ''), nullif(left(trim(r->>'email'), 160), ''),
                nullif(left(trim(r->>'contact'), 120), ''), nullif(left(trim(r->>'notes'), 2000), ''))
        returning id into v_id;

      elsif p_kind = 'clients' then
        v_doc := nullif(regexp_replace(coalesce(r->>'document', ''), '\D', '', 'g'), '');
        select id into v_id from public.clients where tenant_id = p_tenant
           and ((v_doc is not null and regexp_replace(coalesce(document, ''), '\D', '', 'g') = v_doc)
             or (lower(trim(name)) = lower(trim(r->>'name')) and coalesce(regexp_replace(phone, '\D', '', 'g'), '') = coalesce(regexp_replace(r->>'phone', '\D', '', 'g'), ''))) limit 1;
        if v_id is not null then
          if v_old is not null then insert into public.import_links values (p_tenant, p_kind, v_old, v_id, p_batch, false); end if;
          v_skip := v_skip + 1; continue;
        end if;
        insert into public.clients (tenant_id, name, document, phone, phone2, email, zip_code, street, street_number, district, city, state, complement, notes, birth_date, trade_name)
        values (p_tenant, left(trim(r->>'name'), 200), v_doc, nullif(left(trim(r->>'phone'), 40), ''), nullif(left(trim(r->>'phone2'), 40), ''),
                nullif(left(trim(r->>'email'), 160), ''), nullif(left(regexp_replace(coalesce(r->>'zip', ''), '\D', '', 'g'), 8), ''),
                nullif(left(trim(r->>'street'), 200), ''), nullif(left(trim(r->>'number'), 20), ''), nullif(left(trim(r->>'district'), 100), ''),
                nullif(left(trim(r->>'city'), 100), ''), nullif(upper(left(trim(r->>'state'), 2)), ''), nullif(left(trim(r->>'complement'), 120), ''),
                nullif(left(trim(r->>'notes'), 2000), ''), (nullif(r->>'birth', ''))::date, nullif(left(trim(r->>'trade_name'), 200), ''))
        returning id into v_id;

      elsif p_kind = 'sessions' then
        v_ts := public.smb_ts(r->>'opened_at');
        if v_ts is null then v_skip := v_skip + 1; continue; end if;
        insert into public.cash_sessions (tenant_id, status, opened_at, opening_amount, closed_at, closed_by, counted_amount, expected_amount, notes)
        values (p_tenant, 'closed', v_ts, greatest(0, coalesce((r->>'opening')::numeric, 0)), coalesce(public.smb_ts(r->>'closed_at'), v_ts), auth.uid(),
                (r->>'closing')::numeric, (r->>'closing')::numeric, left(coalesce(r->>'notes', 'Caixa importado do sistema anterior'), 300))
        returning id into v_id;

      elsif p_kind = 'sales' then
        v_ts := coalesce(public.smb_ts(r->>'created_at'), now());
        v_cancel := public.smb_ts(r->>'cancelled_at');
        select new_id into v_session from public.import_links where tenant_id = p_tenant and kind = 'sessions' and old_id = r->>'session_old';
        select new_id into v_client from public.import_links where tenant_id = p_tenant and kind = 'clients' and old_id = r->>'client_old';
        v_total := round(coalesce((r->>'total')::numeric, 0), 2); v_disc := round(greatest(0, coalesce((r->>'discount')::numeric, 0)), 2);
        insert into public.sales (tenant_id, session_id, client_id, subtotal, discount, total, payments, change_amount, status, notes, cancelled_at, cancel_reason, created_at)
        values (p_tenant, v_session, v_client, v_total + v_disc, v_disc, greatest(0, v_total),
                coalesce((select jsonb_agg(jsonb_build_object('method', x->>'method', 'amount', round((x->>'amount')::numeric, 2), 'label', x->>'label'))
                            from jsonb_array_elements(coalesce(r->'payments', '[]'::jsonb)) x), '[]'::jsonb),
                0, case when v_cancel is not null then 'cancelled' else 'completed' end,
                left('Venda ' || coalesce(r->>'code', v_old, '') || ' do sistema anterior', 300), v_cancel,
                case when v_cancel is not null then 'Cancelada no sistema anterior' end, v_ts)
        returning * into v_sale;
        v_id := v_sale.id;
        for it in select value from jsonb_array_elements(coalesce(r->'items', '[]'::jsonb)) loop
          v_prod := null; v_bar := nullif(trim(it->>'barcode'), '');
          -- o produto importado guarda o id do sistema anterior nas informações
          if nullif(it->>'old_product', '') is not null then
            select id into v_prod from public.products where tenant_id = p_tenant and attributes->>'ID no sistema anterior' = it->>'old_product' limit 1;
          end if;
          if v_prod is null and v_bar is not null then
            select id into v_prod from public.products where tenant_id = p_tenant and barcode = v_bar
               and (select count(*) from public.products p2 where p2.tenant_id = p_tenant and p2.barcode = v_bar) = 1;
          end if;
          if v_prod is null then
            select id into v_prod from public.products where tenant_id = p_tenant
               and regexp_replace(lower(name), '\s+', ' ', 'g') = regexp_replace(lower(trim(it->>'name')), '\s+', ' ', 'g') order by created_at limit 1;
          end if;
          v_qty := greatest(0.001, coalesce((it->>'qty')::numeric, 1));
          v_price := round(greatest(0, coalesce((it->>'price')::numeric, 0)), 2);
          insert into public.sale_items (tenant_id, sale_id, product_id, description, qty, unit_price, unit_cost, discount, total, returned_qty)
          values (p_tenant, v_id, v_prod, left(coalesce(nullif(trim(it->>'name'), ''), 'Item'), 300), v_qty, v_price, round(greatest(0, coalesce((it->>'cost')::numeric, 0)), 2),
                  round(greatest(0, coalesce((it->>'discount')::numeric, 0)), 2), round(coalesce((it->>'total')::numeric, v_qty * v_price), 2),
                  case when coalesce((it->>'returned')::boolean, false) then v_qty else 0 end);
        end loop;
        -- recebimentos da venda no financeiro (como a venda pelo caixa faz); fiado e vale ficam de fora:
        -- o fiado vem nas contas a receber do sistema anterior, com o que foi pago
        if v_cancel is null then
          for p in select value from jsonb_array_elements(coalesce(r->'payments', '[]'::jsonb)) loop
            v_method := p->>'method'; v_amt := round(coalesce((p->>'amount')::numeric, 0), 2);
            continue when v_amt <= 0 or v_method in ('vale', 'fiado');
            insert into public.financial_entries (tenant_id, type, description, amount, due_date, paid_at, client_id, category, sale_id, import_batch)
            values (p_tenant, 'receivable', format('Venda nº %s (%s)', v_sale.number, coalesce(nullif(p->>'label', ''), v_method)), v_amt,
                    (v_ts at time zone 'America/Sao_Paulo')::date, v_ts, v_client, 'Vendas PDV', v_id, p_batch);
          end loop;
        end if;

      elsif p_kind = 'bills' then
        v_amt := round(abs(coalesce((r->>'amount')::numeric, 0)), 2);
        if v_amt <= 0 or public.smb_ts(r->>'due') is null then v_skip := v_skip + 1; continue; end if;
        insert into public.financial_entries (tenant_id, type, description, amount, due_date, paid_at, category, import_batch)
        values (p_tenant, case when r->>'type' = 'receivable' then 'receivable' else 'payable' end::public.finance_type,
                left(coalesce(nullif(trim(r->>'description'), ''), 'Conta'), 300), v_amt, (public.smb_ts(r->>'due') at time zone 'America/Sao_Paulo')::date,
                public.smb_ts(r->>'paid_at'), left(coalesce(nullif(trim(r->>'category'), ''), 'Contas (sistema anterior)'), 80), p_batch)
        returning id into v_id;
      end if;

      if v_old is not null then insert into public.import_links values (p_tenant, p_kind, v_old, v_id, p_batch, true); end if;
      v_ins := v_ins + 1;
    exception when others then
      v_err := v_err + 1;
      if coalesce(array_length(v_msgs, 1), 0) < 3 then v_msgs := v_msgs || (coalesce(v_old, '?') || ': ' || sqlerrm); end if;
    end;
  end loop;
  perform set_config('zh.restoring', '', true);
  return json_build_object('inserted', v_ins, 'skipped', v_skip, 'errors', v_err, 'messages', to_jsonb(v_msgs));
end $$ language plpgsql security definer set search_path = '';
revoke all on function public.import_smb(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.import_smb(uuid, uuid, text, jsonb) to authenticated;

-- desfaz o que esta importação criou (vendas, caixas, contas, clientes e fornecedores novos)
create or replace function public.undo_smb_import(p_tenant uuid, p_batch uuid)
returns json
as $$
declare v_fin int; v_sales int; v_sess int; v_cli int; v_sup int;
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then raise exception 'Sem permissão' using errcode = '42501'; end if;
  delete from public.financial_entries where tenant_id = p_tenant and import_batch = p_batch; get diagnostics v_fin = row_count;
  delete from public.sales where tenant_id = p_tenant and id in (select new_id from public.import_links where tenant_id = p_tenant and batch = p_batch and kind = 'sales' and created); get diagnostics v_sales = row_count;
  delete from public.cash_sessions where tenant_id = p_tenant and id in (select new_id from public.import_links where tenant_id = p_tenant and batch = p_batch and kind = 'sessions' and created); get diagnostics v_sess = row_count;
  delete from public.clients where tenant_id = p_tenant and id in (select new_id from public.import_links where tenant_id = p_tenant and batch = p_batch and kind = 'clients' and created); get diagnostics v_cli = row_count;
  delete from public.suppliers where tenant_id = p_tenant and id in (select new_id from public.import_links where tenant_id = p_tenant and batch = p_batch and kind = 'suppliers' and created); get diagnostics v_sup = row_count;
  delete from public.import_links where tenant_id = p_tenant and batch = p_batch;
  return json_build_object('finance', v_fin, 'sales', v_sales, 'sessions', v_sess, 'clients', v_cli, 'suppliers', v_sup);
end $$ language plpgsql security definer set search_path = '';
grant execute on function public.undo_smb_import(uuid, uuid) to authenticated;
