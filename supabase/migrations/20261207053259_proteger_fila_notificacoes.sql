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
        where f.usuario_id = auth.uid() and f.created_at > now() - interval '24 hours') >= 100 then
      raise exception 'Limite diário de mensagens atingido';
    end if;
    if (select count(*) from public.fila_notificacoes f
        where f.agendamento_id = new.agendamento_id) >= 6 then
      raise exception 'Limite de mensagens para esta marcação atingido';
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

drop trigger if exists trg_proteger_fila on public.fila_notificacoes;
create trigger trg_proteger_fila
  before insert or update on public.fila_notificacoes
  for each row execute function public.proteger_fila_notificacoes();

revoke all on public.fila_notificacoes from anon;
revoke truncate, trigger, references on public.fila_notificacoes from authenticated;
