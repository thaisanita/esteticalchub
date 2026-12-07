create schema if not exists privado;
revoke all on schema privado from public, anon;
grant usage on schema privado to authenticated;

create table privado.contador_envios (
  usuario_id uuid not null,
  dia        date not null,
  total      integer not null default 0,
  primary key (usuario_id, dia)
);
revoke all on privado.contador_envios from public, anon, authenticated;

insert into privado.contador_envios (usuario_id, dia, total)
select usuario_id, (now() at time zone 'Europe/Lisbon')::date, count(*)
from public.fila_notificacoes
where (created_at at time zone 'Europe/Lisbon')::date = (now() at time zone 'Europe/Lisbon')::date
group by usuario_id;

create or replace function privado.registar_envio()
returns integer language plpgsql security definer set search_path = '' as $$
declare v integer;
begin
  insert into privado.contador_envios (usuario_id, dia, total)
  values (auth.uid(), (now() at time zone 'Europe/Lisbon')::date, 1)
  on conflict (usuario_id, dia)
  do update set total = privado.contador_envios.total + 1
  returning total into v;
  return v;
end $$;
revoke all on function privado.registar_envio() from public, anon;
grant execute on function privado.registar_envio() to authenticated;

create or replace function public.proteger_fila_notificacoes()
returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.usuario_id is distinct from auth.uid() then
      raise exception 'usuario_id inválido';
    end if;
    if not exists (select 1 from public.agendamentos a where a.id = new.agendamento_id) then
      raise exception 'Marcação não encontrada';
    end if;
    if (select count(*) from public.fila_notificacoes f
        where f.agendamento_id = new.agendamento_id and f.status = 'pendente') >= 6 then
      raise exception 'Limite de mensagens para esta marcação atingido';
    end if;
    if privado.registar_envio() > 100 then
      raise exception 'Limite diário de mensagens atingido';
    end if;
    new.status := 'pendente'; new.tentativas := 0;
    new.enviado_em := null; new.provider_id := null; new.ultimo_erro := null;
    return new;
  end if;

  if old.status <> 'pendente' then raise exception 'Esta mensagem já foi processada'; end if;
  if new.status not in ('pendente', 'cancelado') then raise exception 'Estado inválido'; end if;
  if new.agendamento_id is distinct from old.agendamento_id
     or new.usuario_id  is distinct from old.usuario_id
     or new.tentativas  is distinct from old.tentativas
     or new.enviado_em  is distinct from old.enviado_em
     or new.provider_id is distinct from old.provider_id then
    raise exception 'Campo não editável';
  end if;
  return new;
end $$;
