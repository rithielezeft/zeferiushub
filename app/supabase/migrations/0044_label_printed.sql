-- =====================================================================
-- 0044: etiquetas — guarda quando a etiqueta do produto foi impressa
-- (filtro "Sem etiqueta" na página de Etiquetas)
-- =====================================================================
alter table public.products add column if not exists label_printed_at timestamptz;

create or replace function public.mark_labels_printed(p_tenant uuid, p_ids uuid[])
returns json
as $$
declare n int;
begin
  if not public.can_view(p_tenant, 'stock') then raise exception 'Sem acesso ao estoque' using errcode = '42501'; end if;
  if coalesce(array_length(p_ids, 1), 0) > 5000 then raise exception 'Produtos demais' using errcode = '22023'; end if;
  update public.products set label_printed_at = now() where tenant_id = p_tenant and id = any(coalesce(p_ids, '{}'));
  get diagnostics n = row_count;
  return json_build_object('count', n);
end $$ language plpgsql security definer set search_path = '';
revoke all on function public.mark_labels_printed(uuid, uuid[]) from public, anon;
grant execute on function public.mark_labels_printed(uuid, uuid[]) to authenticated;
