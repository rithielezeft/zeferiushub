-- =====================================================================
-- 0036: caixa fechada e variações completas
--  * products.pack_qty: no produto comum vendido em caixa/pacote/fardo,
--    quantas unidades vêm na caixa fechada; na variação, quantas peças
--    dela vêm na caixa do produto principal (o código do principal traz a caixa toda)
--  * products.variant_size: tamanho da variação (separado do nome)
--  * products.name_custom: a variação tem nome próprio (não segue o do principal)
--  * save_product_variants: tamanho, nome próprio, alerta (mínimo), qtd. na caixa
--    e ajuste do estoque das variações já salvas direto na edição
--  * receive_pack: entrada de caixas fechadas (soma em cada variação)
-- =====================================================================
alter table public.products add column if not exists pack_qty numeric(12,3) check (pack_qty is null or (pack_qty >= 0 and pack_qty <= 100000));
alter table public.products add column if not exists variant_size text check (variant_size is null or length(trim(variant_size)) between 1 and 20);
alter table public.products add column if not exists name_custom boolean not null default false;
-- a tela edita pack_qty direto (as colunas da variação só mudam pela função)
grant update (pack_qty) on public.products to authenticated;

create or replace function public.variant_name(p_parent text, p_label text, p_size text)
returns text
as $$ select left(p_parent || ' - ' || p_label || coalesce(' ' || nullif(trim(p_size), ''), ''), 200) $$
language sql immutable set search_path = '';

create or replace function public.save_product_variants(p_parent uuid, p_variants jsonb)
returns json
as $$
declare par public.products; v jsonb; ch public.products; v_label text; v_size text; v_custom text; v_ids uuid[] := '{}'; n int := 0;
        v_name text; v_unit text; v_target numeric; v_delta numeric;
begin
  select * into par from public.products where id = p_parent;
  if par.id is null then raise exception 'Produto não encontrado' using errcode = 'P0002'; end if;
  if not public.can_edit(par.tenant_id, 'stock') then raise exception 'Sem permissão no estoque' using errcode = '42501'; end if;
  if par.parent_id is not null then raise exception 'Uma variação não pode ter variações' using errcode = '22023'; end if;
  if jsonb_typeof(coalesce(p_variants, '[]'::jsonb)) <> 'array' then raise exception 'Lista de variações inválida' using errcode = '22023'; end if;
  if jsonb_array_length(p_variants) > 200 then raise exception 'No máximo 200 variações por produto' using errcode = '22023'; end if;
  -- caixa/pacote com variações: as variações são peças (un)
  v_unit := case when par.unit in ('cx', 'pct', 'fardo', 'kit', 'dz') then 'un' else par.unit end;

  for v in select * from jsonb_array_elements(p_variants) loop
    n := n + 1;
    v_label := nullif(trim(v->>'label'), '');
    v_size := left(nullif(trim(v->>'size'), ''), 20);
    v_custom := left(nullif(trim(v->>'name'), ''), 200);
    if v_label is null then raise exception 'A variação % está sem nome (ex.: P, M, G, Azul)', n using errcode = '22023'; end if;
    if exists (select 1 from jsonb_array_elements(p_variants) x
                where lower(trim(x->>'label')) = lower(v_label) and lower(coalesce(trim(x->>'size'), '')) = lower(coalesce(v_size, '')) and x is distinct from v) then
      raise exception 'A variação "%" aparece duas vezes', v_label || coalesce(' ' || v_size, '') using errcode = '22023';
    end if;
    v_name := coalesce(v_custom, public.variant_name(par.name, v_label, v_size));
    if nullif(v->>'id', '') is not null then
      update public.products set
        name = v_name, name_custom = v_custom is not null and v_custom <> public.variant_name(par.name, v_label, v_size),
        variant_label = left(v_label, 60), variant_size = v_size,
        price = greatest(0, coalesce((v->>'price')::numeric, par.price)),
        cost = greatest(0, coalesce((v->>'cost')::numeric, par.cost)),
        barcode = nullif(trim(v->>'barcode'), ''), sku = nullif(trim(v->>'sku'), ''),
        min_stock = greatest(0, coalesce((v->>'min_stock')::numeric, min_stock)),
        pack_qty = nullif(greatest(0, coalesce((v->>'pack_qty')::numeric, 0)), 0),
        category = par.category, brand = par.brand, unit = v_unit, active = coalesce((v->>'active')::boolean, true), updated_at = now()
       where tenant_id = par.tenant_id and id = (v->>'id')::uuid and parent_id = par.id
       returning * into ch;
      if ch.id is null then raise exception 'Variação não encontrada' using errcode = 'P0002'; end if;
      -- estoque informado na edição: ajusta para o saldo exato (fica no histórico)
      if nullif(v->>'stock', '') is not null then
        v_target := (v->>'stock')::numeric;
        if v_target < -1000000 or v_target > 1000000 then raise exception 'Quantidade inválida' using errcode = '22023'; end if;
        v_delta := v_target - ch.stock_qty;
        if v_delta <> 0 then perform public.apply_stock_move(par.tenant_id, ch.id, 'adjust', v_delta, null, 'Ajuste na edição do produto', null); end if;
      end if;
    else
      insert into public.products (tenant_id, name, name_custom, variant_label, variant_size, parent_id, price, cost, barcode, sku, category, brand, unit, min_stock, pack_qty, attributes, description, active)
      values (par.tenant_id, v_name, v_custom is not null and v_custom <> public.variant_name(par.name, v_label, v_size), left(v_label, 60), v_size, par.id,
              greatest(0, coalesce((v->>'price')::numeric, par.price)), greatest(0, coalesce((v->>'cost')::numeric, par.cost)),
              nullif(trim(v->>'barcode'), ''), nullif(trim(v->>'sku'), ''), par.category, par.brand, v_unit,
              greatest(0, coalesce((v->>'min_stock')::numeric, par.min_stock)), nullif(greatest(0, coalesce((v->>'pack_qty')::numeric, 0)), 0),
              par.attributes, par.description, true)
      returning * into ch;
      if coalesce((v->>'stock')::numeric, 0) <> 0 then
        perform public.apply_stock_move(par.tenant_id, ch.id, 'adjust', (v->>'stock')::numeric, null, 'Saldo inicial', null);
      end if;
    end if;
    v_ids := v_ids || ch.id;
  end loop;

  update public.products set active = false, updated_at = now()
   where tenant_id = par.tenant_id and parent_id = par.id and not (id = any(v_ids)) and active;
  return json_build_object('variants', (select coalesce(json_agg(row_to_json(p) order by p.created_at), '[]'::json) from public.products p where p.parent_id = par.id));
exception
  when unique_violation then raise exception 'Código de barras ou SKU já usado em outro produto' using errcode = '23505';
end $$
language plpgsql security definer set search_path = '';
revoke all on function public.save_product_variants(uuid, jsonb) from public, anon;
grant execute on function public.save_product_variants(uuid, jsonb) to authenticated;

-- renomear o principal renomeia as variações (menos as de nome próprio)
create or replace function public.sync_variant_names()
returns trigger
as $$
begin
  if new.parent_id is null and (old.name is distinct from new.name or old.category is distinct from new.category or old.brand is distinct from new.brand) then
    update public.products set
        name = case when name_custom then name else public.variant_name(new.name, variant_label, variant_size) end,
        category = new.category, brand = new.brand, updated_at = now()
     where tenant_id = new.tenant_id and parent_id = new.id;
  end if;
  return new;
end $$
language plpgsql security definer set search_path = '';
revoke all on function public.sync_variant_names() from public, anon, authenticated;

-- entrada de caixas fechadas: cada variação recebe (caixas × qtd. dela na caixa)
create or replace function public.receive_pack(p_parent uuid, p_boxes numeric, p_reason text default null)
returns json
as $$
declare par public.products; ch record; n int := 0; v_total numeric := 0;
begin
  select * into par from public.products where id = p_parent;
  if par.id is null then raise exception 'Produto não encontrado' using errcode = 'P0002'; end if;
  if not public.can_edit(par.tenant_id, 'stock') then raise exception 'Sem permissão no estoque' using errcode = '42501'; end if;
  if p_boxes is null or p_boxes <= 0 or p_boxes > 10000 or p_boxes <> trunc(p_boxes) then raise exception 'Informe quantas caixas fechadas (número inteiro)' using errcode = '22023'; end if;
  for ch in select id, pack_qty from public.products where tenant_id = par.tenant_id and parent_id = par.id and active and coalesce(pack_qty, 0) > 0 loop
    perform public.apply_stock_move(par.tenant_id, ch.id, 'in', ch.pack_qty * p_boxes, null,
      coalesce(nullif(trim(p_reason), ''), format('Entrada de %s caixa(s) fechada(s)', p_boxes)), null);
    n := n + 1; v_total := v_total + ch.pack_qty * p_boxes;
  end loop;
  if n = 0 then raise exception 'Informe quantas peças de cada variação vêm na caixa' using errcode = '22023'; end if;
  return json_build_object('variants', n, 'units', v_total);
end $$
language plpgsql security definer set search_path = '';
revoke all on function public.receive_pack(uuid, numeric, text) from public, anon;
grant execute on function public.receive_pack(uuid, numeric, text) to authenticated;
