-- Código não repete: bloqueia código novo repetido (os repetidos que vieram do sistema
-- anterior continuam até a loja arrumar, com aviso urgente no sistema).
create or replace function public.products_code_guard()
returns trigger as $$
declare v_other text;
begin
  if new.barcode is not null and (tg_op = 'INSERT' or new.barcode is distinct from old.barcode) then
    select name into v_other from public.products
     where tenant_id = new.tenant_id and barcode = new.barcode and id <> new.id limit 1;
    if v_other is not null then
      raise exception 'O código % já é do produto "%". Use outro código.', new.barcode, v_other using errcode = '23505';
    end if;
  end if;
  return new;
end $$ language plpgsql set search_path = '';
drop trigger if exists products_code_guard on public.products;
create trigger products_code_guard before insert or update of barcode on public.products
  for each row execute function public.products_code_guard();

-- "Usar códigos antigos": só aplica código que não está em outro produto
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

-- Arrumar código repetido: o produto ganha um código novo (pelo modo da empresa) e entra em "Sem etiqueta"
create or replace function public.fix_dup_code(p_tenant uuid, p_id uuid)
returns text
as $$
declare v_old text; v_new text; v_mode text;
begin
  if not public.can_edit(p_tenant, 'stock') then raise exception 'Sem permissão' using errcode = '42501'; end if;
  select coalesce(barcode, attributes->>'Código no arquivo') into v_old from public.products where id = p_id and tenant_id = p_tenant;
  if not found then raise exception 'Produto não encontrado' using errcode = 'P0002'; end if;
  select code_mode into v_mode from public.tenants where id = p_tenant;
  v_new := case when v_mode = 'seq' or (v_old is not null and length(v_old) < 8) then public.next_short_code(p_tenant) else public.next_barcode(p_tenant) end;
  update public.products
     set barcode = v_new,
         attributes = (coalesce(attributes, '{}'::jsonb) - 'Código no arquivo') || case when v_old is not null then jsonb_build_object('Código antigo (repetido)', v_old) else '{}'::jsonb end,
         label_printed_at = null, updated_at = now()
   where id = p_id and tenant_id = p_tenant;
  return v_new;
end $$ language plpgsql security definer set search_path = '';
revoke all on function public.fix_dup_code(uuid, uuid) from public, anon;
grant execute on function public.fix_dup_code(uuid, uuid) to authenticated;
