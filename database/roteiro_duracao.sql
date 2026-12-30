-- ============================================================================
-- Roteiro interno — duração da agenda (30/12/2026)
-- Murillo: "1 h para manutenção geral e 2 h para LOS" — quem calcula o fim é o ROBÔ (LOS = assunto 14/27 ou prioridade Crítica).
-- Antes: o gatilho punha fim = ini + 1 h nas linhas do roteiro, e o robô dá preferência ao fim do pedido (LOS ficaria com 1 h).
-- Agora: nas linhas com origem 'roteiro' o fim fica VAZIO; o robô aplica 1 h / 2 h. O Em aberto continua igual (manhã/tarde).
--
-- Rodar DEPOIS de database/roteiro_interno.sql (pode rodar de novo sem estragar nada). Só troca a função do gatilho.
-- ============================================================================
create or replace function agenda_pedidos_antes() returns trigger
language plpgsql set search_path = public as $$
begin
    if new.origem = 'roteiro' and new.ini is not null then
        new.fim := null;   -- o robô calcula: 1 h manutenção, 2 h LOS
        new.periodo := case when new.ini < time '12:00' then 'manha' else 'tarde' end;
    else
        new.ini := case new.periodo when 'manha' then time '08:00' else time '13:00' end;
        new.fim := case new.periodo when 'manha' then time '12:00' else time '18:00' end;
    end if;
    new.setor_nome := case new.setor_id when 4 then 'TÉCNICO MANUTENÇÃO' when 7 then 'TÉCNICO INSTALAÇÃO' when 34 then 'RECOLHIMENTO INTERNO'
                                        when 73 then 'CONECT VELOZ' when 61 then 'TECHNOMAIS' when 59 then 'TÉCNICO INFRAESTRUTURA AMO'
                                        when 52 then 'CONTROLE DE OPERAÇÕES' end;
    if tg_op = 'INSERT' and new.dia < (now() at time zone 'America/Sao_Paulo')::date then
        raise exception 'A data do agendamento não pode ser no passado.';
    end if;
    new.atualizado_em := now();
    return new;
end $$;

notify pgrst, 'reload schema';

-- Conferir (não pode aparecer "interval '1 hour'"):  select pg_get_functiondef('agenda_pedidos_antes()'::regprocedure);
-- Desfazer: rodar de novo o trecho "gatilho" de database/roteiro_interno.sql (volta a pôr ini + 1 h).
