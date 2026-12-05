-- Migration: apagar_backups_20261010
-- Apaga as 5 cópias de segurança feitas à mão a 10/10/2026, antes da mudança
-- de "equipes" para "agendas". Motivo: RGPD (minimização e apagamento) —
-- guardam dados pessoais de clientes e marcações que a eliminação de conta
-- não apaga.
--
-- Verificado a 05/12/2026:
--   - todas as linhas existem nas tabelas atuais com o mesmo id
--     (agendamentos 292/292, clientes 218/218, agendas 6/6,
--     agenda_membros 6/6, agenda_convites 1/1);
--   - nada depende delas: sem chaves estrangeiras, views, funções,
--     gatilhos nem políticas; nenhuma referência no código nem no git.
--
-- Só apaga estas 5 tabelas. Não toca nas tabelas atuais nem em dados de
-- ninguém fora delas. Sem CASCADE: se algo dependesse delas, o Postgres
-- recusava e nada era apagado (tudo numa transação).
--
-- ATENÇÃO: não se desfaz. Depois disto, só os backups automáticos do
-- Supabase têm uma cópia, até expirarem.

begin;

drop table public._backup_agendamentos_20261010;
drop table public._backup_clientes_20261010;
drop table public._backup_equipes_20261010;
drop table public._backup_equipe_membros_20261010;
drop table public._backup_equipe_convites_20261010;

commit;
