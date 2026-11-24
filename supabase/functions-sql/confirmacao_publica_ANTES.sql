-- Cópia das funções como estavam em produção a 24/11/2026, antes de
-- supabase_migration_fix_confirmacao_publica.sql. Correr isto desfaz a
-- migration (volta a deixar a página de confirmação como estava).

begin;

drop function if exists public.confirmar_presenca(uuid, text);

create function public.confirmar_presenca(p_token uuid, p_status text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if p_status not in ('confirmado', 'recusado') then
    raise exception 'status invalido';
  end if;

  update agendamentos
  set confirmacao_status = p_status
  where confirmacao_token = p_token;
end;
$function$;

grant execute on function public.confirmar_presenca(uuid, text) to public, anon, authenticated, service_role;

drop function if exists public.obter_agendamento_por_token(uuid);

create function public.obter_agendamento_por_token(p_token uuid)
returns table(data date, hora text, procedimento text, local text, confirmacao_status text)
language sql
security definer
set search_path to 'public'
as $function$
  select
    a.data,
    to_char(a.hora, 'HH24:MI') as hora,  -- coluna é time; sem isto o Postgres recusa
    a.procedimento,
    a.ponto_atendimento as local,
    a.confirmacao_status
  from agendamentos a
  where a.confirmacao_token = p_token;
$function$;

grant execute on function public.obter_agendamento_por_token(uuid) to public, anon, authenticated, service_role;

-- agendar_emails_pos_atendimento: voltar a correr a secção 3 de
-- supabase_migration_emails_pos_atendimento.sql (versão de 18/11).

commit;
