-- 0004_plan_gratis.sql — novo valor de plano (precisa ficar numa migração separada)
alter type public.tenant_plan add value if not exists 'gratis' before 'inicial';
