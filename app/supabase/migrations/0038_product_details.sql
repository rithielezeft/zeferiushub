-- =====================================================================
-- 0038: cadastro de produto completo
--  * fornecedor, localização no estoque, data de validade
--  * favorito: aparece como atalho na frente de caixa
-- =====================================================================
alter table public.products add column if not exists supplier_id uuid;
alter table public.products add column if not exists location text check (location is null or length(location) <= 255);
alter table public.products add column if not exists expires_at date;
alter table public.products add column if not exists favorite boolean not null default false;
do $$ begin
  alter table public.products add constraint products_supplier_fk foreign key (tenant_id, supplier_id) references public.suppliers(tenant_id, id) on delete set null (supplier_id);
exception when duplicate_object then null; end $$;
create index if not exists products_supplier_idx on public.products (tenant_id, supplier_id) where supplier_id is not null;
create index if not exists products_favorite_idx on public.products (tenant_id) where favorite;
grant update (supplier_id, location, expires_at, favorite) on public.products to authenticated;
