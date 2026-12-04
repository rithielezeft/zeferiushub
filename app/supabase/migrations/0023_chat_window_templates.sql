-- 0023 — Chat: janela de 24h do WhatsApp e envio de modelo aprovado

-- Texto livre só dentro de 24h da última mensagem do cliente (regra da Meta); fora disso, modelo aprovado
create or replace function public.chat_send(p_conv uuid, p_body text, p_internal boolean default false)
returns json
as $$
declare c public.conversations := public.chat_get(p_conv, true); m public.chat_messages; v_wa boolean;
begin
  if coalesce(trim(p_body), '') = '' then raise exception 'Mensagem vazia' using errcode = '22023'; end if;
  if c.status = 'closed' and not p_internal then raise exception 'Atendimento encerrado. Reabra para responder.' using errcode = '22023'; end if;
  v_wa := not p_internal and c.channel = 'whatsapp' and c.contact_phone is not null;
  if v_wa and not exists (select 1 from public.tenant_integrations where tenant_id = c.tenant_id and provider = 'whatsapp' and enabled and api_key is not null) then
    raise exception 'Conecte o WhatsApp em Empresa → Integrações para responder pelo chat' using errcode = 'P0001';
  end if;
  if v_wa and (c.last_inbound_at is null or c.last_inbound_at < now() - interval '24 hours') then
    raise exception 'Passaram 24h da última mensagem do cliente: pelo WhatsApp só dá para enviar um modelo aprovado agora.' using errcode = 'P0001', hint = 'template';
  end if;
  insert into public.chat_messages (tenant_id, conversation_id, direction, body, status)
  values (c.tenant_id, c.id, case when p_internal then 'internal' else 'out' end, left(trim(p_body), 4096), case when v_wa then 'pending' else 'sent' end)
  returning * into m;
  if v_wa then
    insert into public.whatsapp_outbox (tenant_id, kind, to_phone, text_body, ref_table, ref_id)
    values (c.tenant_id, 'manual', c.contact_phone, m.body, 'chat_messages', m.id);
  end if;
  update public.conversations
     set last_message = case when p_internal then last_message else left(m.body, 200) end,
         last_message_at = case when p_internal then last_message_at else now() end,
         assigned_to = coalesce(assigned_to, auth.uid()),
         status = case when status in ('waiting', 'automation') and not p_internal then 'active' else status end,
         accepted_at = coalesce(accepted_at, case when not p_internal then now() end),
         unread = 0
   where id = c.id;
  return row_to_json(m);
end $$
language plpgsql security definer set search_path = '';

-- Modelo aprovado na Meta (abre ou retoma a conversa fora da janela de 24h)
create or replace function public.chat_send_template(p_conv uuid, p_template text, p_params text[] default '{}', p_preview text default null)
returns json
as $$
declare c public.conversations := public.chat_get(p_conv, true); m public.chat_messages;
begin
  if c.channel <> 'whatsapp' or c.contact_phone is null then raise exception 'Este atendimento não é pelo WhatsApp' using errcode = '22023'; end if;
  if coalesce(p_template, '') !~ '^[a-z0-9_]{1,250}$' then raise exception 'Nome do modelo inválido (use o nome exato aprovado na Meta)' using errcode = '22023'; end if;
  if not exists (select 1 from public.tenant_integrations where tenant_id = c.tenant_id and provider = 'whatsapp' and enabled and api_key is not null) then
    raise exception 'Conecte o WhatsApp em Empresa → Integrações' using errcode = 'P0001';
  end if;
  insert into public.chat_messages (tenant_id, conversation_id, direction, body, status)
  values (c.tenant_id, c.id, 'out', left(coalesce(nullif(trim(p_preview), ''), '[modelo ' || p_template || '] ' || array_to_string(p_params, ' · ')), 4096), 'pending')
  returning * into m;
  insert into public.whatsapp_outbox (tenant_id, kind, to_phone, template, params, ref_table, ref_id)
  values (c.tenant_id, 'manual', c.contact_phone, p_template, to_jsonb(coalesce(p_params, '{}')), 'chat_messages', m.id);
  update public.conversations
     set last_message = left(m.body, 200), last_message_at = now(), assigned_to = coalesce(assigned_to, auth.uid()),
         status = case when status = 'closed' then 'active' when status in ('waiting', 'automation') then 'active' else status end,
         closed_at = null, accepted_at = coalesce(accepted_at, now())
   where id = c.id;
  return row_to_json(m);
end $$
language plpgsql security definer set search_path = '';

-- a fila do chat usa ref_id da mensagem: um reenvio manual pode repetir o mesmo destino
drop index if exists public.whatsapp_outbox_once;
create unique index if not exists whatsapp_outbox_once on public.whatsapp_outbox (tenant_id, kind, ref_id) where ref_id is not null and kind not in ('manual', 'test');

revoke all on function public.chat_send_template(uuid, text, text[], text) from public, anon;
grant execute on function public.chat_send_template(uuid, text, text[], text) to authenticated;
