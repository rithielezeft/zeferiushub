-- 0016 — índice da chave estrangeira das mensalidades
create index if not exists financial_entries_tenant_subscription_idx on public.financial_entries (tenant_id, subscription_id);
