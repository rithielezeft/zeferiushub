-- =====================================================================
-- 0049: período grátis = 15 dias do plano Profissional completo
--       Empresarial: proteção contra exclusão automática
-- =====================================================================
alter table public.tenants alter column trial_ends_at set default (now() + interval '15 days');

-- empresa nova: plano Profissional em teste por 15 dias
create or replace function public.create_tenant(p_name text, p_document text default null, p_segment text default 'geral')
returns uuid
as $$
declare v_id uuid; v_admin boolean := public.is_platform_admin();
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  insert into public.tenants (name, document, created_by, protected, segment, plan, status, trial_ends_at)
  values (trim(p_name), nullif(trim(p_document), ''), auth.uid(), v_admin, coalesce(nullif(p_segment, ''), 'geral'),
          'profissional', 'trial', now() + interval '15 days')
  returning id into v_id;
  insert into public.memberships (tenant_id, user_id, role) values (v_id, auth.uid(), 'owner');
  return v_id;
end $$
language plpgsql security definer set search_path = '';
revoke all on function public.create_tenant(text, text, text) from public, anon;
grant execute on function public.create_tenant(text, text, text) to authenticated;

-- fim do período grátis (plano grátis ou teste sem pagamento): bloqueia; 4 dias depois, exclui
create or replace function public.enforce_free_trials()
returns json
as $$
declare v_blocked int; v_deleted int; v_users int;
begin
  update public.tenants
     set status = 'suspended'
   where not protected and status = 'trial' and plan_paid_until is null
     and trial_ends_at is not null and trial_ends_at <= now();
  get diagnostics v_blocked = row_count;

  delete from public.tenants
   where not protected and plan_paid_until is null and trial_ends_at is not null
     and (plan = 'gratis' or status in ('trial', 'suspended'))
     and trial_ends_at + interval '4 days' <= now();
  get diagnostics v_deleted = row_count;

  delete from auth.users u
   where u.created_at + interval '7 days' <= now()
     and not exists (select 1 from public.memberships m where m.user_id = u.id)
     and not exists (select 1 from public.profiles p where p.id = u.id and p.is_platform_admin);
  get diagnostics v_users = row_count;

  return json_build_object('blocked', v_blocked, 'deleted_tenants', v_deleted, 'deleted_users', v_users);
end $$
language plpgsql security definer set search_path = '';
revoke all on function public.enforce_free_trials() from public, anon, authenticated;

-- quem está hoje no período grátis ganha o Profissional até completar 15 dias de conta
update public.tenants
   set plan = 'profissional',
       trial_ends_at = greatest(coalesce(trial_ends_at, now()), created_at + interval '15 days'),
       status = 'trial'
 where plan = 'gratis' and not protected and plan_paid_until is null
   and status in ('trial', 'suspended')
   and created_at + interval '15 days' > now();

-- Empresarial: empresa protegida contra exclusão automática (bloqueio/limpeza de contas)
create or replace function public.protect_enterprise()
returns trigger
as $$
begin
  if new.plan = 'empresarial' then new.protected := true; end if;
  return new;
end $$ language plpgsql set search_path = '';
drop trigger if exists tenants_protect_enterprise on public.tenants;
create trigger tenants_protect_enterprise before insert or update of plan, protected on public.tenants
  for each row execute function public.protect_enterprise();
update public.tenants set protected = true where plan = 'empresarial' and not protected;

-- o que o Empresarial ganha aparece na página de planos
update public.platform_plans
   set features = features || array['Proteção contra exclusão da conta']
 where plan = 'empresarial' and not ('Proteção contra exclusão da conta' = any(features));
update public.platform_plans
   set features = features || array['Prioridade nos pedidos de sugestão']
 where plan = 'empresarial' and not ('Prioridade nos pedidos de sugestão' = any(features));
update public.platform_plans
   set features = features || array['Teste grátis de 15 dias']
 where plan = 'profissional' and not ('Teste grátis de 15 dias' = any(features));
