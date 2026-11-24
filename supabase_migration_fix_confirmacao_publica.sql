-- Migration: fix_confirmacao_publica
-- Corrige a página pública de confirmação (/confirmacao/:token), que hoje dá
-- sempre erro, e faz com que "Não vou" também trave os emails depois do
-- atendimento (cuidados, avaliação e retoque).
--
-- O problema (funções atuais em produção):
--   1. confirmar_presenca espera p_status, mas o site chama com p_resposta,
--      por isso a chamada falha sempre.
--   2. Só aceita 'confirmado'/'recusado'; a página envia 'confirmado',
--      'talvez' ou 'cancelado'.
--   3. Não devolve nada; o site espera true/false.
--   4. obter_agendamento_por_token não devolve o nome da cliente nem o local
--      com o nome que o site usa, por isso a página mostra a cliente em
--      branco e o local sempre como "Gabinete".
--
-- O que muda:
--   - As duas funções são substituídas. Como muda o nome do parâmetro e o
--     formato da resposta, o Postgres obriga a apagar e recriar cada função
--     (DROP FUNCTION + CREATE). Só se apagam as funções, nunca dados.
--   - agendar_emails_pos_atendimento passa a ignorar também as marcações em
--     que a cliente respondeu "Não vou" ('cancelado'), além de 'recusado'.
--
-- Não altera nem apaga dados de ninguém: não há UPDATE nem DELETE nesta
-- migration. (A confirmar_presenca grava a resposta da cliente quando ela
-- carrega no botão — é para isso que a página existe.) Não toca em tabelas,
-- colunas nem políticas RLS.
--
-- Para desfazer: supabase/functions-sql/confirmacao_publica_ANTES.sql

begin;

-- 1. confirmar_presenca: aceita as 3 respostas da página e devolve true se
--    encontrou a marcação.
drop function if exists public.confirmar_presenca(uuid, text);

create function public.confirmar_presenca(p_token uuid, p_resposta text)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if p_resposta not in ('confirmado', 'talvez', 'cancelado') then
    raise exception 'resposta invalida';
  end if;

  update agendamentos
  set confirmacao_status = p_resposta
  where confirmacao_token = p_token;

  return found;
end;
$$;

revoke all on function public.confirmar_presenca(uuid, text) from public;
grant execute on function public.confirmar_presenca(uuid, text) to anon, authenticated, service_role;

-- 2. obter_agendamento_por_token: devolve os campos que a página usa.
drop function if exists public.obter_agendamento_por_token(uuid);

create function public.obter_agendamento_por_token(p_token uuid)
returns table(
  id uuid,
  cliente text,
  procedimento text,
  data date,
  hora text,
  ponto_atendimento text,
  status_confirmacao text
)
language sql
security definer
set search_path to 'public'
as $$
  select
    a.id,
    a.cliente,
    a.procedimento,
    a.data,
    to_char(a.hora, 'HH24:MI') as hora,  -- coluna é time; a página espera "14:30"
    a.ponto_atendimento,
    a.confirmacao_status as status_confirmacao
  from agendamentos a
  where a.confirmacao_token = p_token;
$$;

revoke all on function public.obter_agendamento_por_token(uuid) from public;
grant execute on function public.obter_agendamento_por_token(uuid) to anon, authenticated, service_role;

-- 3. Emails depois do atendimento: "Não vou" ('cancelado') também trava.
--    Igual à versão aplicada a 18/11, só muda a linha marcada com <<<.
create or replace function public.agendar_emails_pos_atendimento()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_criados integer;
begin
  with base as (
    select
      a.id,
      a.usuario_id,
      a.data,
      a.retoque_dias,
      coalesce(nullif(trim(a.email_cliente), ''), nullif(trim(c.email), '')) as email,
      (
        a.data + case
          when a.hora_fim ~ '^\d{1,2}:\d{2}' then a.hora_fim::time
          else a.hora
        end
      ) at time zone 'Europe/Lisbon' as fim
    from public.agendamentos a
    left join public.clientes c on c.id = a.cliente_id
    where a.data between current_date - 3 and current_date
      and a.faltou is not true
      and coalesce(a.confirmacao_status, '') not in ('recusado', 'cancelado')  -- <<<
      and coalesce(c.aceita_lembretes, true)
  ),
  terminadas as (
    select * from base
    where email like '%_@_%' and fim <= now()
  ),
  modelos as (
    select usuario_id, tipo, espera_horas, espera_dias, hora_envio
    from public.modelos_mensagem
    where ativo and tipo in ('email_cuidados', 'email_avaliacao', 'email_retoque')
  ),
  novos as (
    select
      t.id as agendamento_id,
      t.usuario_id,
      t.email,
      m.tipo,
      case m.tipo
        when 'email_cuidados' then
          t.fim + make_interval(hours => coalesce(m.espera_horas, 2))
        when 'email_avaliacao' then
          ((t.data + coalesce(m.espera_dias, 1)) + coalesce(m.hora_envio, time '10:00')) at time zone 'Europe/Lisbon'
        when 'email_retoque' then
          ((t.data + t.retoque_dias) + coalesce(m.hora_envio, time '10:00')) at time zone 'Europe/Lisbon'
      end as data_disparo
    from terminadas t
    join modelos m on m.usuario_id = t.usuario_id
    where m.tipo <> 'email_retoque' or coalesce(t.retoque_dias, 0) > 0
  )
  insert into public.fila_notificacoes
    (agendamento_id, usuario_id, tipo_destino, canal, antecedencia, data_disparo, status, destino, tipo)
  select agendamento_id, usuario_id, 'cliente', 'email', 'depois', data_disparo, 'pendente', email, tipo
  from novos
  where data_disparo > now() - interval '30 minutes'
  on conflict do nothing;

  get diagnostics v_criados = row_count;
  return v_criados;
end;
$$;

commit;
