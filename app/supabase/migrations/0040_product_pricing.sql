-- =====================================================================
-- 0040: guarda a formação de preço do produto (lucro desejado, impostos,
-- taxa do cartão, outras despesas) para comparar com o preço praticado
-- =====================================================================
alter table public.products add column if not exists pricing jsonb check (pricing is null or jsonb_typeof(pricing) = 'object');
grant update (pricing) on public.products to authenticated;
