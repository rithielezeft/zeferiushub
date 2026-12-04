-- 0015_cron_plans_bills.sql — rotinas diárias (pg_cron): mensalidades dos clientes e planos vencidos.
select cron.schedule('subscription-bills', '20 9 * * *', $$select public.generate_all_subscription_bills()$$);
select cron.schedule('enforce-paid-plans', '35 9 * * *', $$select public.enforce_paid_plans()$$);
