-- 0006_cron_free_trials.sql — roda a verificação do plano grátis a cada hora (minuto 15)
create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname = 'enforce-free-trials';
select cron.schedule('enforce-free-trials', '15 * * * *', $job$select public.enforce_free_trials()$job$);
