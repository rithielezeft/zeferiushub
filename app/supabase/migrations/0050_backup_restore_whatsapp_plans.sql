-- 0050: restaurar backup, WhatsApp só nos planos Negócios e Empresarial, descrições dos planos

-- ---------------------------------------------------------------- WhatsApp por plano
create or replace function public.wa_allowed(p_tenant uuid)
returns boolean
as $$
  select exists (select 1 from public.tenants t where t.id = p_tenant and t.plan in ('negocios', 'empresarial'))
$$ language sql stable security definer set search_path = '';
grant execute on function public.wa_allowed(uuid) to authenticated;

create or replace function public.wa_integration_guard()
returns trigger
as $$
begin
  if new.provider = 'whatsapp' and new.enabled and not public.wa_allowed(new.tenant_id) then
    raise exception 'A conexão com o WhatsApp faz parte dos planos Negócios e Empresarial' using errcode = '42501';
  end if;
  return new;
end $$ language plpgsql set search_path = '';
drop trigger if exists tenant_integrations_wa_guard on public.tenant_integrations;
create trigger tenant_integrations_wa_guard before insert or update on public.tenant_integrations
  for each row execute function public.wa_integration_guard();

create or replace function public.wa_send(p_tenant uuid, p_phone text, p_text text, p_template text default null, p_params jsonb default '[]'::jsonb)
returns json
as $$
declare v_to text := public.wa_phone(p_phone); o public.whatsapp_outbox;
begin
  if not public.can_edit(p_tenant, 'clients') and not public.can_edit(p_tenant, 'orders') then raise exception 'Sem permissão' using errcode = '42501'; end if;
  if not public.wa_allowed(p_tenant) then
    raise exception 'A conexão com o WhatsApp faz parte dos planos Negócios e Empresarial' using errcode = '42501';
  end if;
  if v_to is null then raise exception 'Telefone inválido' using errcode = '22023'; end if;
  if not exists (select 1 from public.tenant_integrations where tenant_id = p_tenant and provider = 'whatsapp' and enabled and api_key is not null) then
    raise exception 'Conecte o WhatsApp em Empresa → Integrações' using errcode = 'P0001';
  end if;
  if coalesce(trim(p_template), '') = '' and coalesce(trim(p_text), '') = '' then raise exception 'Mensagem vazia' using errcode = '22023'; end if;
  insert into public.whatsapp_outbox (tenant_id, kind, to_phone, template, params, text_body)
  values (p_tenant, case when p_template = 'hello_world' then 'test' else 'manual' end, v_to, nullif(trim(p_template), ''), coalesce(p_params, '[]'::jsonb), nullif(trim(p_text), ''))
  returning * into o;
  return row_to_json(o);
end $$ language plpgsql security definer set search_path = '';

create or replace function public.wa_enqueue_auto(p_tenant uuid, p_kind text, p_phone text, p_params jsonb, p_ref_table text, p_ref_id uuid)
returns void
as $$
declare i public.tenant_integrations; v_to text := public.wa_phone(p_phone); v_tpl text;
begin
  -- restauração de backup não dispara mensagens; planos sem WhatsApp também não
  if coalesce(current_setting('zh.restoring', true), '') = '1' then return; end if;
  if v_to is null or not public.wa_allowed(p_tenant) then return; end if;
  select * into i from public.tenant_integrations where tenant_id = p_tenant and provider = 'whatsapp' and enabled and api_key is not null;
  if i.tenant_id is null or coalesce((i.settings->'automations'->>p_kind)::boolean, false) is not true then return; end if;
  v_tpl := nullif(i.settings->'templates'->>p_kind, '');
  if v_tpl is null then return; end if;
  insert into public.whatsapp_outbox (tenant_id, kind, to_phone, template, params, ref_table, ref_id, created_by)
  values (p_tenant, p_kind, v_to, v_tpl, p_params, p_ref_table, p_ref_id, null)
  on conflict do nothing;
end $$ language plpgsql security definer set search_path = '';

create or replace function public.webhook_emit(p_tenant uuid, p_event text, p_data jsonb)
returns void
as $$
begin
  if coalesce(current_setting('zh.restoring', true), '') = '1' then return; end if;
  insert into public.webhook_deliveries (tenant_id, endpoint_id, event, payload)
  select p_tenant, w.id, p_event, jsonb_build_object('event', p_event, 'created_at', now(), 'data', p_data)
    from public.webhook_endpoints w
   where w.tenant_id = p_tenant and w.enabled and p_event = any(w.events);
end $$ language plpgsql security definer set search_path = '';

-- ---------------------------------------------------------------- restaurar backup
-- Recebe as linhas de uma tabela do backup (.zip gerado pelo próprio sistema) e cria só o que não existe.
-- Nunca apaga nem sobrescreve. Não dispara WhatsApp nem webhooks.
create or replace function public.restore_backup(p_tenant uuid, p_table text, p_rows jsonb)
returns json
as $$
declare
  v_allowed text[] := array['clients','client_assets','suppliers','products','service_plans','contracts','client_subscriptions',
    'service_orders','quotes','quote_items','appointments','tickets','purchase_orders','purchase_items','sales','sale_items',
    'payment_charges','financial_entries','stock_movements'];
  v_row jsonb; v_cols text; v_n int; v_taken boolean; v_has_number boolean;
  v_ins int := 0; v_skip int := 0; v_err int := 0; v_msgs text[] := '{}';
begin
  if not public.has_role(p_tenant, array['owner','admin']::public.member_role[]) then
    raise exception 'Apenas o dono ou administradores da empresa podem restaurar backup' using errcode = '42501';
  end if;
  if not (p_table = any(v_allowed)) then raise exception 'Esta parte do backup não pode ser restaurada' using errcode = '22023'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then
    raise exception 'Envie até 500 linhas por vez' using errcode = '22023';
  end if;
  select exists (select 1 from pg_catalog.pg_attribute where attrelid = ('public.' || p_table)::regclass and attname = 'number' and not attisdropped)
    into v_has_number;
  perform set_config('zh.restoring', '1', true);
  for v_row in select value from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(v_row) <> 'object' or coalesce(v_row->>'id', '') = '' then v_skip := v_skip + 1; continue; end if;
    -- número já usado por outro registro da empresa: o sistema gera um novo
    if v_row ? 'number' and v_has_number then
      execute format('select exists (select 1 from public.%I where tenant_id = $1 and number::text = $2 and id::text <> $3)', p_table)
        into v_taken using p_tenant, v_row->>'number', v_row->>'id';
      if v_taken then v_row := v_row - 'number'; end if;
    end if;
    select string_agg(quote_ident(a.attname), ',') into v_cols
      from pg_catalog.pg_attribute a
     where a.attrelid = ('public.' || p_table)::regclass and a.attnum > 0 and not a.attisdropped
       and a.attgenerated = '' and a.attidentity <> 'a' and a.attname <> 'tenant_id' and v_row ? a.attname;
    begin
      execute format('insert into public.%I (tenant_id, %s) select $1, %s from jsonb_populate_record(null::public.%I, $2) on conflict do nothing',
                     p_table, v_cols, v_cols, p_table) using p_tenant, v_row;
      get diagnostics v_n = row_count;
      if v_n > 0 then v_ins := v_ins + 1; else v_skip := v_skip + 1; end if;
    exception when others then
      v_err := v_err + 1;
      if coalesce(array_length(v_msgs, 1), 0) < 3 then v_msgs := v_msgs || sqlerrm; end if;
    end;
  end loop;
  perform set_config('zh.restoring', '', true);
  return json_build_object('inserted', v_ins, 'skipped', v_skip, 'errors', v_err, 'messages', to_jsonb(v_msgs));
end $$ language plpgsql security definer set search_path = '';
revoke all on function public.restore_backup(uuid, text, jsonb) from public, anon;
grant execute on function public.restore_backup(uuid, text, jsonb) to authenticated;

-- ---------------------------------------------------------------- descrições dos planos
update public.platform_plans set who = 'Para profissionais autônomos', features = array[
  '1 usuário',
  'Clientes, ordens de serviço e agenda',
  'Orçamentos em PDF com envio por link',
  'Controle financeiro de contas a pagar e a receber',
  'Backup completo dos seus dados a qualquer momento'
] where plan = 'inicial';

update public.platform_plans set who = 'Para pequenos negócios em crescimento', features = array[
  'Até 3 usuários',
  'Tudo do plano Inicial',
  'Estoque com código de barras e etiquetas',
  'Frente de caixa (PDV) com controle de caixa',
  'Permissões de acesso por setor',
  'App instalável que funciona mesmo sem internet',
  'Teste grátis de 15 dias, sem cartão'
] where plan = 'profissional';

update public.platform_plans set who = 'Para empresas com equipe', features = array[
  'Até 10 usuários',
  'Tudo do plano Profissional',
  'WhatsApp oficial integrado: avisos automáticos, cobranças e atendimento',
  'Vários ramos de atividade e páginas extras na mesma empresa'
] where plan = 'negocios';

update public.platform_plans set who = 'Para operações maiores e integradas', features = array[
  'Até 30 usuários',
  'Tudo do plano Negócios',
  'API, webhooks e conexões com outros sistemas',
  'Proteção contra exclusão da conta',
  'Suporte prioritário',
  'Prioridade nas sugestões de melhorias'
] where plan = 'empresarial';
