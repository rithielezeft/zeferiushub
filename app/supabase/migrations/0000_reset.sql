-- Rode SOMENTE se a 0001 falhou no meio e agora reclama de "already exists".
-- Apaga tudo o que a 0001 cria (projeto novo, sem dados importantes).
drop trigger if exists on_auth_user_created on auth.users;
drop table if exists public.financial_entries, public.appointments, public.service_orders,
  public.quote_items, public.quotes, public.clients, public.memberships, public.tenants, public.profiles cascade;
drop function if exists public.operations_summary(uuid), public.create_tenant(text, text),
  public.handle_new_user(), public.set_tenant_number(),
  public.has_role(uuid, public.member_role[]), public.is_member(uuid), public.is_platform_admin() cascade;
drop type if exists public.member_role, public.tenant_status, public.tenant_plan,
  public.quote_status, public.order_status, public.finance_type cascade;
