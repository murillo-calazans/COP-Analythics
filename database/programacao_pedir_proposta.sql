-- ============================================================================
-- Pré-agendamento: botão "Gerar proposta agora" (02/12/2026)
-- O site chama pedir_proposta(dia): cria/marca a linha do dia com status 'gerar'; o bot (agendador, 20 s)
-- põe o proposta.js na fila do robô ('gerando') e o robô publica a proposta nova ('revisao').
-- Não deixa refazer um dia já aprovado/agendando/gravado no IXC. Também consta no fim de database/schema.sql.
-- ============================================================================
alter table programacao_propostas drop constraint if exists programacao_propostas_status_check;
alter table programacao_propostas add constraint programacao_propostas_status_check
    check (status in ('revisao','aprovada','na_fila','executando','feita','recalcular','recalculando','erro','gerar','gerando'));

create or replace function pedir_proposta(p_dia date)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare st text;
begin
    if not exists (select 1 from public.perfis p where p.id = auth.uid() and p.papel in ('admin','editor')) then
        raise exception 'Só administradores e editores podem gerar a proposta.';
    end if;
    if p_dia <= current_date or p_dia > current_date + 7 then
        raise exception 'Dia inválido para a proposta.';
    end if;
    select status into st from public.programacao_propostas where dia = p_dia;
    if st in ('aprovada','na_fila','executando','feita') then
        raise exception 'A programação deste dia já foi aprovada/gravada no IXC.';
    end if;
    insert into public.programacao_propostas (dia, proposta, status, pedido_por, pedido_em, atualizado_em)
    values (p_dia, '{}'::jsonb, 'gerar', auth.jwt() ->> 'email', now(), now())
    on conflict (dia) do update set status = 'gerar', pedido_por = excluded.pedido_por, pedido_em = now(), atualizado_em = now();
end;
$$;
revoke all on function pedir_proposta(date) from public, anon;
grant execute on function pedir_proposta(date) to authenticated;
