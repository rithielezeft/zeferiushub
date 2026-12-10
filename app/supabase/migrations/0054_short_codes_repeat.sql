-- Etiquetas antigas: o sistema anterior repetia códigos curtos (001 em dois produtos).
-- Código curto (até 7 caracteres) pode repetir; código de barras de verdade (8+) continua único.
drop index if exists public.products_barcode_uq;
create unique index products_barcode_uq on public.products (tenant_id, barcode)
  where barcode is not null and length(barcode) >= 8;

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
       and (length(c.code) < 8 or (
             (select count(*) from c c2 where c2.code = c.code) = 1
             and not exists (select 1 from public.products p where p.tenant_id = p_tenant and p.barcode = c.code and p.id <> c.id)))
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

-- produtos já importados sem código por causa da repetição: volta o código da etiqueta
update public.products p
   set barcode = trim(p.attributes->>'Código no arquivo'),
       attributes = p.attributes - 'Código no arquivo',
       updated_at = now()
 where p.barcode is null
   and p.attributes ? 'Código no arquivo'
   and trim(p.attributes->>'Código no arquivo') ~ '^[0-9A-Za-z.\-]{1,7}$';

-- importação: código curto repetido não junta produtos diferentes; reconhece pelo id do sistema anterior
create or replace function public.import_products_v2(p_tenant uuid, p_rows jsonb, p_update boolean default true, p_gen_codes boolean default false)
returns json
as $$
declare
  r jsonb; i int := 0; ins int := 0; upd int := 0; skipped jsonb := '[]'::jsonb; notes jsonb := '[]'::jsonb;
  refs jsonb := '{}'::jsonb; v_id uuid; v_parent uuid; v_cur numeric; v_name text; v_label text; v_size text; v_bar text; v_sku text;
  v_qty numeric; v_price numeric; v_cost numeric; v_min numeric; v_exp date; v_sup uuid; v_attrs jsonb; v_is_parent boolean; v_par_name text; v_created uuid[] := '{}';
  num_re constant text := '^-?[0-9]+(\.[0-9]+)?$';
begin
  if not public.can_edit(p_tenant, 'stock') then raise exception 'Sem permissão no estoque' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 3000 then raise exception 'Envie até 3000 linhas por vez' using errcode = '22023'; end if;
  -- pais primeiro, depois variações e produtos simples (mantendo a ordem do arquivo)
  for r in select e.value from jsonb_array_elements(p_rows) with ordinality e(value, n)
            order by case when coalesce((e.value->>'is_parent')::boolean, false) then 0 else 1 end, e.n loop
    i := i + 1;
    v_is_parent := coalesce((r->>'is_parent')::boolean, false);
    v_name := left(trim(regexp_replace(coalesce(r->>'name', ''), '\s+', ' ', 'g')), 200);
    v_label := nullif(left(trim(coalesce(r->>'variant_label', '')), 60), '');
    v_size := nullif(left(trim(coalesce(r->>'variant_size', '')), 20), '');
    v_bar := nullif(left(regexp_replace(coalesce(r->>'barcode', ''), '[^0-9A-Za-z.\-]', '', 'g'), 60), '');
    v_sku := nullif(left(trim(coalesce(r->>'sku', '')), 60), '');
    v_price := case when coalesce(r->>'price', '') ~ num_re then round((r->>'price')::numeric, 2) end;
    v_cost := case when coalesce(r->>'cost', '') ~ num_re then round((r->>'cost')::numeric, 2) end;
    v_qty := case when coalesce(r->>'stock_qty', '') ~ num_re then (r->>'stock_qty')::numeric end;
    v_min := case when coalesce(r->>'min_stock', '') ~ num_re then (r->>'min_stock')::numeric end;
    v_exp := case when coalesce(r->>'expires', '') ~ '^\d{4}-\d{2}-\d{2}$' then (r->>'expires')::date end;
    v_attrs := case when jsonb_typeof(r->'extras') = 'object' then r->'extras' else '{}'::jsonb end;
    v_parent := case when nullif(r->>'parent_ref', '') is not null then (refs->>(r->>'parent_ref'))::uuid end;
    if nullif(r->>'parent_ref', '') is not null and v_parent is null then
      skipped := skipped || jsonb_build_object('row', coalesce((r->>'line')::int, i), 'reason', 'Produto pai da grade não foi importado'); continue;
    end if;
    if v_parent is not null and v_label is null then v_label := coalesce(nullif(v_name, ''), v_size, 'Item'); end if;
    if v_name = '' and v_bar is null and v_sku is null and v_label is null then
      skipped := skipped || jsonb_build_object('row', coalesce((r->>'line')::int, i), 'reason', 'Linha sem nome'); continue;
    end if;
    -- fornecedor pelo nome (cria se não existir)
    v_sup := null;
    if nullif(trim(coalesce(r->>'supplier', '')), '') is not null then
      select id into v_sup from public.suppliers where tenant_id = p_tenant and lower(name) = lower(trim(r->>'supplier')) limit 1;
      if v_sup is null then insert into public.suppliers (tenant_id, name) values (p_tenant, left(trim(r->>'supplier'), 160)) returning id into v_sup; end if;
    end if;

    -- já existe? código de barras, SKU; pai pelo nome; variação pelo nome dentro do pai
    v_id := null;
    -- mesmo produto do sistema anterior (coluna id): reconhece primeiro por ele
    if nullif(v_attrs->>'ID no sistema anterior', '') is not null then
      select id into v_id from public.products where tenant_id = p_tenant and attributes->>'ID no sistema anterior' = v_attrs->>'ID no sistema anterior' and not (id = any(v_created)) order by created_at limit 1;
    end if;
    if v_id is null and v_bar is not null and length(v_bar) >= 8 then select id into v_id from public.products where tenant_id = p_tenant and barcode = v_bar; end if;
    -- código curto de etiqueta antiga pode repetir: só vale se for o mesmo produto (mesma grade ou mesmo nome)
    if v_id is null and v_bar is not null and length(v_bar) < 8 then
      select id into v_id from public.products where tenant_id = p_tenant and barcode = v_bar
         and (parent_id = v_parent or (v_parent is null and parent_id is null and lower(name) = lower(v_name))) and not (id = any(v_created)) limit 1;
    end if;
    if v_id is null and v_sku is not null then select id into v_id from public.products where tenant_id = p_tenant and lower(sku) = lower(v_sku) and not (id = any(v_created)) limit 1; end if;
    -- pai com o mesmo nome de um já existente (de antes desta importação): atualiza em vez de duplicar
    if v_id is null and v_is_parent then select id into v_id from public.products where tenant_id = p_tenant and parent_id is null and lower(name) = lower(v_name) and kind = 'product' and not (id = any(v_created)) order by created_at limit 1; end if;
    if v_id is null and v_parent is not null then
      select id into v_id from public.products where tenant_id = p_tenant and parent_id = v_parent and lower(variant_label) = lower(v_label) and coalesce(lower(variant_size), '') = coalesce(lower(v_size), '') limit 1;
      -- duas linhas com o mesmo tamanho na mesma grade deste arquivo: as duas entram ("M" e "M (2)")
      if v_id = any(v_created) then
        v_id := null;
        v_label := left(v_label, 54) || ' (' || (1 + (select count(*) from public.products where tenant_id = p_tenant and parent_id = v_parent and (lower(variant_label) = lower(v_label) or lower(variant_label) like lower(v_label) || ' (%)')))::text || ')';
      end if;
    end if;
    -- código usado por outro produto que não é este: entra sem o código
    -- (um produto solto, sem variações, com o código vira variação desta grade: conserta importações antigas)
    if v_id is not null and v_parent is not null and exists (select 1 from public.products x where x.id = v_id and (
         (x.parent_id is not null and x.parent_id <> v_parent) or x.id = v_parent
         or (x.parent_id is null and exists (select 1 from public.products c where c.tenant_id = p_tenant and c.parent_id = x.id)))) then
      if coalesce(length(v_bar), 99) >= 8 then
        notes := notes || jsonb_build_object('row', coalesce((r->>'line')::int, i), 'reason', 'Código ' || coalesce(v_bar, v_sku) || ' já é de outro produto; entrou sem código');
        v_bar := null; v_sku := null;
      end if;
      v_id := null;
      select id into v_id from public.products where tenant_id = p_tenant and parent_id = v_parent and lower(variant_label) = lower(v_label) and coalesce(lower(variant_size), '') = coalesce(lower(v_size), '') limit 1;
    end if;
    -- produto novo sem código de barras: gera um interno (20…) que não se repete
    if v_id is null and v_bar is null and p_gen_codes then v_bar := public.next_barcode(p_tenant); end if;
    begin
      if v_id is not null then
        if not p_update then
          if v_is_parent then refs := refs || jsonb_build_object(r->>'ref', v_id); end if;
          skipped := skipped || jsonb_build_object('row', coalesce((r->>'line')::int, i), 'reason', 'Já cadastrado: ' || coalesce(nullif(v_name, ''), v_label, v_bar, v_sku)); continue;
        end if;
        update public.products set
          parent_id = coalesce(v_parent, parent_id),
          name = case when v_parent is not null then public.variant_name((select par.name from public.products par where par.id = v_parent), coalesce(v_label, variant_label, 'Item'), coalesce(v_size, variant_size))
                      when parent_id is null then coalesce(nullif(v_name, ''), name) else name end,
          variant_label = case when v_parent is not null then coalesce(v_label, variant_label) when parent_id is not null then coalesce(v_label, variant_label) else variant_label end,
          variant_size = case when v_parent is not null or parent_id is not null then coalesce(v_size, variant_size) else variant_size end,
          category = coalesce(nullif(left(trim(coalesce(r->>'category', '')), 80), ''), category),
          brand = coalesce(nullif(left(trim(coalesce(r->>'brand', '')), 80), ''), brand),
          price = coalesce(v_price, price), cost = coalesce(v_cost, cost), min_stock = coalesce(v_min, min_stock),
          sku = coalesce(v_sku, sku), barcode = coalesce(v_bar, barcode),
          description = coalesce(nullif(left(trim(coalesce(r->>'description', '')), 5000), ''), description),
          location = coalesce(nullif(left(trim(coalesce(r->>'location', '')), 255), ''), location),
          expires_at = coalesce(v_exp, expires_at), supplier_id = coalesce(v_sup, supplier_id),
          attributes = coalesce(attributes, '{}'::jsonb) || v_attrs, updated_at = now()
         where id = v_id;
        select stock_qty into v_cur from public.products where id = v_id;
        if not v_is_parent and v_qty is not null and v_qty <> v_cur then perform public.apply_stock_move(p_tenant, v_id, 'import', v_qty - v_cur, null, 'Importação de planilha', null); end if;
        upd := upd + 1;
      else
        if v_parent is not null then
          select name into v_par_name from public.products where id = v_parent;
          insert into public.products (tenant_id, name, variant_label, variant_size, parent_id, sku, barcode, category, brand, unit, cost, price, min_stock,
                                       description, location, expires_at, supplier_id, attributes)
          select p_tenant, public.variant_name(par.name, v_label, v_size), v_label, v_size, v_parent, v_sku, v_bar, par.category, par.brand,
                 coalesce(nullif(left(trim(coalesce(r->>'unit', '')), 10), ''), par.unit), coalesce(v_cost, par.cost, 0), coalesce(v_price, par.price, 0), coalesce(v_min, 0),
                 nullif(left(trim(coalesce(r->>'description', '')), 5000), ''), coalesce(nullif(left(trim(coalesce(r->>'location', '')), 255), ''), par.location),
                 coalesce(v_exp, par.expires_at), coalesce(v_sup, par.supplier_id), v_attrs
            from public.products par where par.id = v_parent
          returning id into v_id;
        else
          if v_name = '' then skipped := skipped || jsonb_build_object('row', coalesce((r->>'line')::int, i), 'reason', 'Produto novo sem nome'); continue; end if;
          insert into public.products (tenant_id, name, sku, barcode, category, brand, unit, cost, price, min_stock, description, location, expires_at, supplier_id, attributes)
          values (p_tenant, v_name, v_sku, v_bar, nullif(left(trim(coalesce(r->>'category', '')), 80), ''), nullif(left(trim(coalesce(r->>'brand', '')), 80), ''),
                  coalesce(nullif(left(trim(coalesce(r->>'unit', '')), 10), ''), 'un'), coalesce(v_cost, 0), coalesce(v_price, 0), coalesce(v_min, 0),
                  nullif(left(trim(coalesce(r->>'description', '')), 5000), ''), nullif(left(trim(coalesce(r->>'location', '')), 255), ''), v_exp, v_sup, v_attrs)
          returning id into v_id;
        end if;
        if not v_is_parent and coalesce(v_qty, 0) <> 0 then perform public.apply_stock_move(p_tenant, v_id, 'import', v_qty, v_cost, 'Importação de planilha', null); end if;
        ins := ins + 1; v_created := v_created || v_id;
      end if;
      if v_is_parent then refs := refs || jsonb_build_object(r->>'ref', v_id); end if;
    exception when unique_violation then
      -- código de barras/SKU repetido: tenta de novo sem os códigos
      begin
        if v_parent is not null then
          insert into public.products (tenant_id, name, variant_label, variant_size, parent_id, category, brand, unit, cost, price, min_stock, attributes)
          select p_tenant, public.variant_name(par.name, v_label, v_size), v_label, v_size, v_parent, par.category, par.brand, par.unit, coalesce(v_cost, 0), coalesce(v_price, 0), coalesce(v_min, 0), v_attrs
            from public.products par where par.id = v_parent returning id into v_id;
        else
          insert into public.products (tenant_id, name, category, brand, unit, cost, price, min_stock, description, attributes)
          values (p_tenant, v_name, nullif(left(trim(coalesce(r->>'category', '')), 80), ''), nullif(left(trim(coalesce(r->>'brand', '')), 80), ''),
                  coalesce(nullif(left(trim(coalesce(r->>'unit', '')), 10), ''), 'un'), coalesce(v_cost, 0), coalesce(v_price, 0), coalesce(v_min, 0),
                  nullif(left(trim(coalesce(r->>'description', '')), 5000), ''), v_attrs) returning id into v_id;
        end if;
        if not v_is_parent and coalesce(v_qty, 0) <> 0 then perform public.apply_stock_move(p_tenant, v_id, 'import', v_qty, v_cost, 'Importação de planilha', null); end if;
        if v_is_parent then refs := refs || jsonb_build_object(r->>'ref', v_id); end if;
        ins := ins + 1; v_created := v_created || v_id;
        notes := notes || jsonb_build_object('row', coalesce((r->>'line')::int, i), 'reason', 'Código ' || coalesce(v_bar, v_sku) || ' já existe em outro produto; entrou sem código');
      exception when others then
        skipped := skipped || jsonb_build_object('row', coalesce((r->>'line')::int, i), 'reason', left(sqlerrm, 160));
      end;
    when others then
      skipped := skipped || jsonb_build_object('row', coalesce((r->>'line')::int, i), 'reason', left(sqlerrm, 160));
    end;
  end loop;
  return json_build_object('inserted', ins, 'updated', upd, 'skipped', skipped, 'notes', notes);
end $$
language plpgsql security definer set search_path = '';
revoke all on function public.import_products_v2(uuid, jsonb, boolean, boolean) from public, anon;
grant execute on function public.import_products_v2(uuid, jsonb, boolean, boolean) to authenticated;
