-- ============================================================================
-- Agenda do dia › Em aberto — fila de agendamento (30/12/2026)
-- Murillo: "conseguir agendar uma por uma, olhando as que estão em aberto ... olha o bairro e já joga para agendamento".
-- Decisões dele: só ELE confirma o envio ao robô; destino = setor da lista; período manhã/tarde.
-- Contrato com o robô: previas\em-aberto-agendar\CONTRATO-agenda_pedidos.md
--
-- Rodar UMA vez no SQL Editor do Supabase (pode rodar de novo sem estragar nada), DEPOIS de solicitacoes_auditoria.sql
-- (usa tarefas_eh_cop() e ixc_config.aprovador_id) e DEPOIS de o robô saber tratar o comando 'agenda:<lote>'.
-- ============================================================================

create table if not exists agenda_pedidos (
    id              bigint generated always as identity primary key,
    os_id           text not null check (os_id ~ '^[0-9]{1,10}$'),
    cliente         text check (cliente is null or length(cliente) <= 160),
    cidade          text check (cidade is null or length(cidade) <= 80),
    bairro          text check (bairro is null or length(bairro) <= 120),
    assunto         text check (assunto is null or length(assunto) <= 160),
    setor_atual     text check (setor_atual is null or length(setor_atual) <= 80),
    agenda_atual    timestamptz,
    dia             date not null,
    periodo         text not null check (periodo in ('manha','tarde')),
    ini             time,
    fim             time,
    setor_id        int  not null check (setor_id in (4, 7, 52, 59, 61, 73)),
    setor_nome      text not null,
    tecnico         text check (tecnico is null or length(tecnico) <= 80),
    mensagem        text not null check (length(trim(mensagem)) between 3 and 500),
    prioridade      boolean not null default false,
    ciente_terceira boolean not null default false,
    status          text not null default 'fila'
                    check (status in ('fila','confirmado','executando','feito','pulado','erro','cancelado')),
    lote            uuid,
    confirmado_por  uuid references auth.users(id),
    confirmado_em   timestamptz,
    resultado       text,
    executado_em    timestamptz,
    criado_por      uuid not null default auth.uid() references auth.users(id),
    criado_por_nome text,
    criado_em       timestamptz not null default now(),
    atualizado_em   timestamptz not null default now()
);
create index if not exists agenda_pedidos_status on agenda_pedidos (status, criado_em);
create index if not exists agenda_pedidos_lote on agenda_pedidos (lote) where lote is not null;
create unique index if not exists agenda_pedidos_um_aberto on agenda_pedidos (os_id)
    where status in ('fila','confirmado','executando');

-- ini/fim pelo período; nome do setor sempre o oficial; dia não pode ser no passado
create or replace function agenda_pedidos_antes() returns trigger
language plpgsql set search_path = public as $$
begin
    new.ini := case new.periodo when 'manha' then time '08:00' else time '13:00' end;
    new.fim := case new.periodo when 'manha' then time '12:00' else time '18:00' end;
    new.setor_nome := case new.setor_id when 4 then 'TÉCNICO MANUTENÇÃO' when 7 then 'TÉCNICO INSTALAÇÃO' when 73 then 'CONECT VELOZ'
                                        when 61 then 'TECHNOMAIS' when 59 then 'TÉCNICO INFRAESTRUTURA AMO' when 52 then 'CONTROLE DE OPERAÇÕES' end;
    if tg_op = 'INSERT' and new.dia < (now() at time zone 'America/Sao_Paulo')::date then
        raise exception 'A data do agendamento não pode ser no passado.';
    end if;
    new.atualizado_em := now();
    return new;
end $$;
drop trigger if exists agenda_pedidos_antes on agenda_pedidos;
create trigger agenda_pedidos_antes before insert or update on agenda_pedidos
    for each row execute function agenda_pedidos_antes();

-- RLS: colaborador do COP põe na fila e vê; tira da fila (cancelado) o que é dele (o Murillo tira qualquer um).
-- Confirmar/enviar SÓ pela função agenda_confirmar (Murillo). O robô usa a service key (passa por cima do RLS).
alter table agenda_pedidos enable row level security;
revoke all on agenda_pedidos from anon;

drop policy if exists "agenda_pedidos_select" on agenda_pedidos;
create policy "agenda_pedidos_select" on agenda_pedidos for select to authenticated using (tarefas_eh_cop());

drop policy if exists "agenda_pedidos_insert" on agenda_pedidos;
create policy "agenda_pedidos_insert" on agenda_pedidos for insert to authenticated
    with check (tarefas_eh_cop() and criado_por = auth.uid() and status = 'fila' and lote is null
                and confirmado_por is null and resultado is null);

-- update pelo site: só tirar da fila (fila → cancelado)
drop policy if exists "agenda_pedidos_update" on agenda_pedidos;
create policy "agenda_pedidos_update" on agenda_pedidos for update to authenticated
    using (status = 'fila' and (criado_por = auth.uid() or auth.uid() = (select aprovador_id from ixc_config where id = 1)))
    with check (status = 'cancelado' and lote is null and confirmado_por is null);

-- Confirmar e enviar ao robô: SÓ o Murillo (aprovador). Marca o lote e avisa o robô (robo_comandos 'agenda:<lote>').
create or replace function agenda_confirmar(p_ids bigint[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_lote uuid := gen_random_uuid(); v_n int; v_nome text;
begin
    if auth.uid() is distinct from (select aprovador_id from ixc_config where id = 1) then
        raise exception 'Só o Murillo confirma o envio ao robô.';
    end if;
    update agenda_pedidos set status = 'confirmado', lote = v_lote, confirmado_por = auth.uid(), confirmado_em = now()
     where id = any(p_ids) and status = 'fila';
    get diagnostics v_n = row_count;
    if v_n = 0 then raise exception 'Nada na fila para confirmar.'; end if;
    select coalesce(nullif(trim(nome), ''), 'Murillo') into v_nome from perfis where id = auth.uid();
    insert into robo_comandos (tipo, solicitado_por) values ('agenda:' || v_lote, v_nome);
    return jsonb_build_object('lote', v_lote, 'n', v_n);
end $$;
revoke all on function agenda_confirmar(bigint[]) from public, anon;
grant execute on function agenda_confirmar(bigint[]) to authenticated;

-- O site mostra o botão de confirmar só para quem é o aprovador (reaproveita ixc_meu_acesso().aprovador).

notify pgrst, 'reload schema';

-- Conferir:  select status, count(*) from agenda_pedidos group by 1;
-- Desfazer:  drop table agenda_pedidos cascade; drop function agenda_confirmar(bigint[]); drop function agenda_pedidos_antes();
