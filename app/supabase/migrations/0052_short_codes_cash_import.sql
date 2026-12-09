-- 0052: códigos curtos de etiqueta (1, 2, 100…), como gerar o código dos próximos produtos, e importar o caixa de outro sistema

-- ---------------------------------------------------------------- códigos curtos
alter table public.products drop constraint if exists products_barcode_check;
alter table public.products add constraint products_barcode_check check (barcode is null or barcode ~ '^[0-9A-Za-z.\-]{1,48}$');

-- como o código dos novos produtos é criado: manual (digita/bipa), ean (código grande automático), seq (continua 1, 2, 3…)
alter table public.tenants add column if not exists code_mode text not null default 'manual';
alter table public.tenants drop constraint if exists tenants_code_mode_check;
alter table public.tenants add constraint tenants_code_mode_check check (code_mode in ('manual', 'ean', 'seq'));

create or replace function public.set_code_mode(p_tenant uuid, p_mode text)
returns void
as $$
begin
  if not public.can_edit(p_tenant, 'stock') and not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then
    raise exception 'Sem permissão' using errcode = '42501';
  end if;
  if p_mode not in ('manual', 'ean', 'seq') then raise exception 'Opção inválida' using errcode = '22023'; end if;
  update public.tenants set code_mode = p_mode where id = p_tenant;
end $$ language plpgsql security definer set search_path = '';
grant execute on function public.set_code_mode(uuid, text) to authenticated;

-- próximo número da sequência curta da empresa (maior código só com números, até 9 dígitos, + 1)
create or replace function public.next_short_code(p_tenant uuid)
returns text
as $$
declare v bigint;
begin
  if not public.is_member(p_tenant) then raise exception 'Sem permissão' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('short_code' || p_tenant::text));
  select coalesce(max(barcode::bigint), 0) + 1 into v from public.products where tenant_id = p_tenant and barcode ~ '^[0-9]{1,9}$';
  while exists (select 1 from public.products where tenant_id = p_tenant and barcode = v::text) loop v := v + 1; end loop;
  return v::text;
end $$ language plpgsql security definer set search_path = '';
grant execute on function public.next_short_code(uuid) to authenticated;

-- ---------------------------------------------------------------- importar caixa
alter table public.financial_entries add column if not exists import_key text;
alter table public.financial_entries add column if not exists import_batch uuid;
create unique index if not exists financial_entries_import_key_idx on public.financial_entries (tenant_id, import_key) where import_key is not null;

-- Linhas: { date: 'AAAA-MM-DD', description, amount (>0), type: 'receivable'|'payable', category?, key }
-- Entram como lançamentos já pagos. A mesma linha importada duas vezes (mesma chave) não duplica.
create or replace function public.import_cash(p_tenant uuid, p_batch uuid, p_rows jsonb)
returns json
as $$
declare r jsonb; v_ins int := 0; v_skip int := 0; v_err int := 0; v_n int; v_date date; v_amount numeric; v_msgs text[] := '{}';
begin
  if not public.can_edit(p_tenant, 'finance') then raise exception 'Sem permissão para lançar no financeiro' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 1000 then raise exception 'Envie até 1000 linhas por vez' using errcode = '22023'; end if;
  for r in select value from jsonb_array_elements(p_rows) loop
    begin
      v_date := (r->>'date')::date;
      v_amount := round(abs((r->>'amount')::numeric), 2);
      if v_date is null or v_amount is null or v_amount <= 0 then v_skip := v_skip + 1; continue; end if;
      insert into public.financial_entries (tenant_id, type, description, amount, due_date, paid_at, category, import_key, import_batch, created_by)
      values (p_tenant, case when r->>'type' = 'payable' then 'payable' else 'receivable' end::public.finance_type,
              left(coalesce(nullif(trim(r->>'description'), ''), 'Movimento de caixa'), 300), v_amount, v_date, (v_date + time '12:00') at time zone 'America/Sao_Paulo',
              left(coalesce(nullif(trim(r->>'category'), ''), 'Caixa (importado)'), 80), left(r->>'key', 200), p_batch, auth.uid())
      on conflict (tenant_id, import_key) where import_key is not null do nothing;
      get diagnostics v_n = row_count;
      if v_n > 0 then v_ins := v_ins + 1; else v_skip := v_skip + 1; end if;
    exception when others then
      v_err := v_err + 1;
      if coalesce(array_length(v_msgs, 1), 0) < 3 then v_msgs := v_msgs || sqlerrm; end if;
    end;
  end loop;
  return json_build_object('inserted', v_ins, 'skipped', v_skip, 'errors', v_err, 'messages', to_jsonb(v_msgs));
end $$ language plpgsql security definer set search_path = '';
revoke all on function public.import_cash(uuid, uuid, jsonb) from public, anon;
grant execute on function public.import_cash(uuid, uuid, jsonb) to authenticated;

create or replace function public.undo_cash_import(p_tenant uuid, p_batch uuid)
returns int
as $$
declare v int;
begin
  if not public.can_edit(p_tenant, 'finance') then raise exception 'Sem permissão' using errcode = '42501'; end if;
  delete from public.financial_entries where tenant_id = p_tenant and import_batch = p_batch;
  get diagnostics v = row_count;
  return v;
end $$ language plpgsql security definer set search_path = '';
grant execute on function public.undo_cash_import(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------- usar o código do arquivo (produtos já importados)
-- Produtos importados antes guardaram o código curto em "Código no arquivo" e ganharam um código grande.
-- Isto passa o código do arquivo para o código de barras (o que está na etiqueta antiga). Código repetido fica como está.
create or replace function public.use_file_codes(p_tenant uuid, p_ids uuid[] default null)
returns json
as $$
declare v_upd int; v_dup int;
begin
  if not public.can_edit(p_tenant, 'stock') then raise exception 'Sem permissão' using errcode = '42501'; end if;
  with c as (
    select id, barcode as old, regexp_replace(trim(attributes->>'Código no arquivo'), '[^0-9A-Za-z.\-]', '', 'g') as code
      from public.products
     where tenant_id = p_tenant and attributes ? 'Código no arquivo' and (p_ids is null or id = any(p_ids))
  ), ok as (
    select c.* from c
     where c.code ~ '^[0-9A-Za-z.\-]{1,48}$'
       and (select count(*) from c c2 where c2.code = c.code) = 1
       and not exists (select 1 from public.products p where p.tenant_id = p_tenant and p.barcode = c.code and p.id <> c.id)
  ), u as (
    update public.products p
       set barcode = ok.code,
           attributes = (p.attributes - 'Código no arquivo') || case when ok.old is not null then jsonb_build_object('Código gerado antes', ok.old) else '{}'::jsonb end,
           updated_at = now()
      from ok where p.id = ok.id
    returning p.id
  )
  select (select count(*) from u), (select count(*) from c) - (select count(*) from u) into v_upd, v_dup;
  return json_build_object('updated', v_upd, 'kept', v_dup);
end $$ language plpgsql security definer set search_path = '';
grant execute on function public.use_file_codes(uuid, uuid[]) to authenticated;
