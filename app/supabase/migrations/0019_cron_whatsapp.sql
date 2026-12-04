-- Lembretes de agendamento no WhatsApp (09:00 de Brasília = 12:00 UTC) — já aplicado junto da 0017 no Supabase
select cron.schedule('whatsapp-reminders', '0 12 * * *', $$select public.wa_enqueue_reminders()$$);
