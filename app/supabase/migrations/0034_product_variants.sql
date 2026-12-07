-- =====================================================================
-- 0034: variações de produto (tamanho, cor, voltagem…) com nome, preço,
-- código de barras e estoque próprios. Cada variação é um produto ligado ao
-- produto "pai"; assim estoque, caixa, etiquetas e relatórios funcionam por variação.
-- =====================================================================
alter table public.products add column if not exists parent_id uuid;
alter table public.products add column if not exists variant_label text check (variant_label is null or length(trim(variant_label)) between 1 and 60);
do $$ begin
  alter table public.products add constraint products_parent_fk foreign key (tenant_id, parent_id) references public.products(tenant_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
create index if not exists products_parent_idx on public.products (tenant_id, parent_id) where parent_id is not null;

-- salva as variações de um produto de uma vez: cria, atualiza e desativa as que saíram da lista
create or replace function public.save_product_variants(p_parent uuid, p_variants jsonb)
returns json
as $$
declare par public.products; v jsonb; ch public.products; v_label text; v_ids uuid[] := '{}'; n int := 0; v_name text;
begin
  select * into par from public.products where id = p_parent;
  if par.id is null then raise exception 'Produto não encontrado' using errcode = 'P0002'; end if;
  if not public.can_edit(par.tenant_id, 'stock') then raise exception 'Sem permissão no estoque' using errcode = '42501'; end if;
  if par.parent_id is not null then raise exception 'Uma variação não pode ter variações' using errcode = '22023'; end if;
  if jsonb_typeof(coalesce(p_variants, '[]'::jsonb)) <> 'array' then raise exception 'Lista de variações inválida' using errcode = '22023'; end if;
  if jsonb_array_length(p_variants) > 200 then raise exception 'No máximo 200 variações por produto' using errcode = '22023'; end if;

  for v in select * from jsonb_array_elements(p_variants) loop
    n := n + 1;
    v_label := nullif(trim(v->>'label'), '');
    if v_label is null then raise exception 'A variação % está sem nome (ex.: P, M, G, Azul)', n using errcode = '22023'; end if;
    if exists (select 1 from jsonb_array_elements(p_variants) x where lower(trim(x->>'label')) = lower(v_label) and x is distinct from v) then
      raise exception 'A variação "%" aparece duas vezes', v_label using errcode = '22023';
    end if;
    v_name := left(par.name || ' - ' || v_label, 200);
    if nullif(v->>'id', '') is not null then
      update public.products set
        name = v_name, variant_label = left(v_label, 60),
        price = greatest(0, coalesce((v->>'price')::numeric, par.price)),
        cost = greatest(0, coalesce((v->>'cost')::numeric, par.cost)),
        barcode = nullif(trim(v->>'barcode'), ''), sku = nullif(trim(v->>'sku'), ''),
        min_stock = greatest(0, coalesce((v->>'min_stock')::numeric, par.min_stock)),
        category = par.category, brand = par.brand, unit = par.unit, active = coalesce((v->>'active')::boolean, true), updated_at = now()
       where tenant_id = par.tenant_id and id = (v->>'id')::uuid and parent_id = par.id
       returning * into ch;
      if ch.id is null then raise exception 'Variação não encontrada' using errcode = 'P0002'; end if;
    else
      insert into public.products (tenant_id, name, variant_label, parent_id, price, cost, barcode, sku, category, brand, unit, min_stock, attributes, description, active)
      values (par.tenant_id, v_name, left(v_label, 60), par.id,
              greatest(0, coalesce((v->>'price')::numeric, par.price)), greatest(0, coalesce((v->>'cost')::numeric, par.cost)),
              nullif(trim(v->>'barcode'), ''), nullif(trim(v->>'sku'), ''), par.category, par.brand, par.unit,
              greatest(0, coalesce((v->>'min_stock')::numeric, par.min_stock)), par.attributes, par.description, true)
      returning * into ch;
      if coalesce((v->>'stock')::numeric, 0) <> 0 then
        perform public.apply_stock_move(par.tenant_id, ch.id, 'adjust', (v->>'stock')::numeric, null, 'Saldo inicial', null);
      end if;
    end if;
    v_ids := v_ids || ch.id;
  end loop;

  -- variações que saíram da lista: desativa (não apaga, para não perder vendas e histórico)
  update public.products set active = false, updated_at = now()
   where tenant_id = par.tenant_id and parent_id = par.id and not (id = any(v_ids)) and active;
  return json_build_object('variants', (select coalesce(json_agg(row_to_json(p) order by p.created_at), '[]'::json) from public.products p where p.parent_id = par.id));
exception
  when unique_violation then raise exception 'Código de barras ou SKU já usado em outro produto' using errcode = '23505';
end $$
language plpgsql security definer set search_path = '';
revoke all on function public.save_product_variants(uuid, jsonb) from public, anon;
grant execute on function public.save_product_variants(uuid, jsonb) to authenticated;

-- renomear o produto pai renomeia as variações ("Camiseta - P" segue o novo nome)
create or replace function public.sync_variant_names()
returns trigger
as $$
begin
  if new.parent_id is null and (old.name is distinct from new.name or old.category is distinct from new.category or old.brand is distinct from new.brand) then
    update public.products set name = left(new.name || ' - ' || variant_label, 200), category = new.category, brand = new.brand, updated_at = now()
     where tenant_id = new.tenant_id and parent_id = new.id;
  end if;
  return new;
end $$
language plpgsql security definer set search_path = '';
revoke all on function public.sync_variant_names() from public, anon, authenticated;
drop trigger if exists products_sync_variant_names on public.products;
create trigger products_sync_variant_names after update of name, category, brand on public.products
  for each row execute function public.sync_variant_names();
