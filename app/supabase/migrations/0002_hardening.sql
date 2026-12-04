-- 0002_hardening.sql — ajustes apontados pelo verificador do Supabase

-- Funções de gatilho não devem ser chamáveis via /rest/v1/rpc
revoke execute on function public.handle_new_user()   from authenticated, anon, public;
revoke execute on function public.set_tenant_number() from authenticated, anon, public;

-- Políticas de profiles: avaliar auth.uid() uma vez por consulta, não por linha
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated using (
  id = (select auth.uid())
  or (select public.is_platform_admin())
  or exists (
    select 1 from public.memberships mine
    join public.memberships theirs on theirs.tenant_id = mine.tenant_id
    where mine.user_id = (select auth.uid()) and theirs.user_id = profiles.id
  )
);

drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Índices para as chaves estrangeiras (consultas por cliente, OS, responsável)
create index if not exists quotes_tenant_client_idx           on public.quotes (tenant_id, client_id);
create index if not exists quote_items_tenant_quote_idx       on public.quote_items (tenant_id, quote_id);
create index if not exists service_orders_tenant_client_idx   on public.service_orders (tenant_id, client_id);
create index if not exists service_orders_tenant_quote_idx    on public.service_orders (tenant_id, quote_id);
create index if not exists service_orders_assigned_idx        on public.service_orders (assigned_to);
create index if not exists appointments_tenant_client_idx     on public.appointments (tenant_id, client_id);
create index if not exists appointments_tenant_order_idx      on public.appointments (tenant_id, order_id);
create index if not exists appointments_assigned_idx          on public.appointments (assigned_to);
create index if not exists financial_tenant_client_idx        on public.financial_entries (tenant_id, client_id);
create index if not exists financial_tenant_order_idx         on public.financial_entries (tenant_id, order_id);
drop index if exists public.quote_items_quote_idx;  -- coberto pelo índice composto acima
