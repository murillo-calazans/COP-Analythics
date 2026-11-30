-- ============================================================================
-- Pedidos de prioridade do sistema comercial → Tarefas do COP (26/11 e 30/11/2026)
-- O Supabase do comercial manda cada pedido (Database Webhook) para a Edge Function
-- prioridade-receber, que grava em pedidos_prioridade (service key). Cada pedido novo
-- vira uma TAREFA em aberto, sem responsável, com a cidade: quem clicar em "Em andamento"
-- assume; admin e quem pode designar (tarefas_gestores) também podem designar.
-- Ao concluir, o colaborador responde Agendado (data + período) ou Recusado (motivo):
-- a resposta volta ao comercial (cop-retorno deles) pelo pg_cron a cada minuto.
-- Rodar DEPOIS de database/tarefas.sql e database/tarefas_gestores.sql.
-- A linha do cron leva a CHAVE_ENTRADA: use a cópia já preenchida em
-- C:\cop-robo\pedidos_prioridade_RODAR.sql (não vai para o git).
-- ============================================================================
create table if not exists pedidos_prioridade (
    id                uuid primary key,                -- o mesmo id do pedido no comercial
    criado_em         timestamptz not null default now(),
    recebido_em       timestamptz not null default now(),
    solicitante_nome  text,
    solicitante_email text,
    id_cliente_ixc    text,
    contrato_ixc      text,
    os_ixc            text,
    cliente_nome      text not null,
    cidade            text not null,
    bairro            text,
    pedido            text,                            -- o que o vendedor precisa: hoje / antecipar (texto do comercial)
    tipo              text,                            -- instalação, transferência, reparo… (texto livre)
    motivo            text,                            -- por que é prioridade (texto livre)
    observacao        text check (char_length(observacao) <= 500),
    data_desejada     date,
    agendada_ixc      date,                            -- data que estava no IXC quando o vendedor pediu
    bruto             jsonb,                           -- o registro inteiro que o comercial mandou
    status            text not null default 'recebido'
                      check (status in ('recebido','agendado','recusado','concluido','cancelado')),
    data_agendada     date,
    periodo           text check (periodo in ('manha','tarde')),
    motivo_recusa     text,
    respondido_por    text,
    respondido_em     timestamptz,
    ixc_info          jsonb,
    retorno_pendente  boolean not null default false,
    retorno_tentativas int not null default 0,
    retorno_erro      text,
    atualizado_em     timestamptz not null default now(),
    check (coalesce(id_cliente_ixc, contrato_ixc, os_ixc) is not null),
    check (status <> 'recusado' or motivo_recusa is not null),
    check (status <> 'agendado' or data_agendada is not null)
);
create index if not exists pedidos_prioridade_status on pedidos_prioridade (status);
create index if not exists pedidos_prioridade_criado on pedidos_prioridade (criado_em desc);

-- toda resposta do COP marca o pedido para retorno ao comercial
create or replace function pedidos_prioridade_marcar_retorno() returns trigger
language plpgsql as $$
begin
    new.atualizado_em := now();
    if new.status is distinct from old.status or new.data_agendada is distinct from old.data_agendada
       or new.periodo is distinct from old.periodo or new.motivo_recusa is distinct from old.motivo_recusa
       or new.os_ixc is distinct from old.os_ixc then
        if new.status <> 'cancelado' then          -- cancelamento vem do próprio comercial
            new.retorno_pendente := true; new.retorno_tentativas := 0; new.retorno_erro := null;
        end if;
    end if;
    return new;
end $$;
drop trigger if exists pedidos_prioridade_retorno on pedidos_prioridade;
create trigger pedidos_prioridade_retorno before update on pedidos_prioridade
    for each row execute function pedidos_prioridade_marcar_retorno();

alter table pedidos_prioridade enable row level security;
drop policy if exists "leitura autenticada" on pedidos_prioridade;
create policy "leitura autenticada" on pedidos_prioridade for select to authenticated
    using (exists (select 1 from perfis where id = auth.uid()));
drop policy if exists "responder pedido" on pedidos_prioridade;
-- resposta só pela função tarefa_responder_comercial (abaixo)
revoke insert, update, delete on pedidos_prioridade from authenticated, anon;
grant select on pedidos_prioridade to authenticated;

-- ---------------------------------------------------------------------------
-- Tarefas: pedido do comercial = tarefa sem responsável, com cidade e vínculo ao pedido
-- ---------------------------------------------------------------------------
alter table tarefas alter column responsavel_id drop not null;
alter table tarefas add column if not exists origem    text not null default 'interno';
alter table tarefas add column if not exists cidade    text;
alter table tarefas add column if not exists pedido_id uuid unique references pedidos_prioridade(id) on delete set null;
alter table tarefas add column if not exists dados     jsonb;     -- detalhes do pedido para a tela

-- todo mundo vê as tarefas sem responsável (para poder assumir)
drop policy if exists "ver tarefas" on tarefas;
create policy "ver tarefas" on tarefas for select to authenticated
    using (responsavel_id = auth.uid() or tarefas_eh_gestor()
           or (responsavel_id is null and exists (select 1 from perfis where id = auth.uid())));

-- mudar status: a própria, a sem responsável (assume) ou qualquer uma se for gestor.
-- Tarefa do comercial não conclui por aqui: precisa da resposta (tarefa_responder_comercial).
create or replace function tarefa_mudar_status(p_id bigint, p_status text, p_retorno text default null)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
    t tarefas%rowtype;
    meu_nome text;
begin
    if p_status not in ('pendente','andamento','concluida') then
        raise exception 'Status inválido.';
    end if;
    select * into t from tarefas where id = p_id for update;
    if not found or not (t.responsavel_id = auth.uid() or t.responsavel_id is null or tarefas_eh_gestor()) then
        raise exception 'Tarefa não encontrada ou não é sua.';
    end if;
    if t.origem = 'comercial' and p_status = 'concluida' then
        raise exception 'Pedido do comercial: responda Agendado ou Recusado para concluir.';
    end if;
    select coalesce(nullif(trim(p.nome), ''), split_part(u.email::text, '@', 1)) into meu_nome
        from auth.users u left join perfis p on p.id = u.id where u.id = auth.uid();
    update tarefas set
        status          = p_status,
        retorno         = coalesce(nullif(trim(p_retorno), ''), retorno),
        -- quem coloca em andamento uma tarefa sem responsável vira o responsável
        responsavel_id  = case when responsavel_id is null and p_status in ('andamento','concluida') then auth.uid() else responsavel_id end,
        responsavel_nome= case when responsavel_id is null and p_status in ('andamento','concluida') then meu_nome else responsavel_nome end,
        iniciado_em     = case when p_status in ('andamento','concluida') then coalesce(iniciado_em, now()) else iniciado_em end,
        concluido_em    = case when p_status = 'concluida' then now() else null end,
        atualizado_em   = now()
    where id = p_id;
end
$$;
grant execute on function tarefa_mudar_status(bigint, text, text) to authenticated;

-- resposta ao pedido do comercial: conclui a tarefa e marca o pedido (o retorno vai pelo cron)
create or replace function tarefa_responder_comercial(p_id bigint, p_status text, p_data date default null,
    p_periodo text default null, p_motivo text default null, p_os text default null, p_retorno text default null)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
    t tarefas%rowtype;
    meu_nome text;
    resumo text;
begin
    select * into t from tarefas where id = p_id for update;
    if not found or t.pedido_id is null then raise exception 'Tarefa do comercial não encontrada.'; end if;
    if not (t.responsavel_id = auth.uid() or t.responsavel_id is null or tarefas_eh_gestor()) then
        raise exception 'Esta tarefa não é sua.';
    end if;
    if p_status not in ('agendado','recusado') then raise exception 'Responda agendado ou recusado.'; end if;
    if p_status = 'agendado' and p_data is null then raise exception 'Informe a data agendada.'; end if;
    if p_status = 'agendado' and p_periodo is not null and p_periodo not in ('manha','tarde') then raise exception 'Período: manhã ou tarde.'; end if;
    if p_status = 'recusado' and nullif(trim(p_motivo), '') is null then raise exception 'Informe o motivo da recusa.'; end if;
    select coalesce(nullif(trim(p.nome), ''), split_part(u.email::text, '@', 1)) into meu_nome
        from auth.users u left join perfis p on p.id = u.id where u.id = auth.uid();

    update pedidos_prioridade set
        status = p_status,
        data_agendada = case when p_status = 'agendado' then p_data else null end,
        periodo = case when p_status = 'agendado' then p_periodo else null end,
        motivo_recusa = case when p_status = 'recusado' then left(trim(p_motivo), 300) else null end,
        os_ixc = coalesce(nullif(trim(p_os), ''), os_ixc),
        respondido_por = meu_nome, respondido_em = now()
    where id = t.pedido_id and status in ('recebido','agendado','recusado');
    if not found then raise exception 'O pedido foi cancelado pelo comercial.'; end if;

    resumo := case when p_status = 'agendado'
        then 'Agendado para ' || to_char(p_data, 'DD/MM') || coalesce(' (' || case p_periodo when 'manha' then 'manhã' else 'tarde' end || ')', '')
        else 'Recusado: ' || trim(p_motivo) end;
    update tarefas set
        status = 'concluida',
        retorno = left(resumo || coalesce(' — ' || nullif(trim(p_retorno), ''), ''), 500),
        responsavel_id = coalesce(responsavel_id, auth.uid()),
        responsavel_nome = coalesce(responsavel_nome, meu_nome),
        iniciado_em = coalesce(iniciado_em, now()), concluido_em = now(), atualizado_em = now()
    where id = p_id;
end
$$;
grant execute on function tarefa_responder_comercial(bigint, text, date, text, text, text, text) to authenticated;

-- pedido novo → tarefa em aberto (sem responsável), com cidade e os detalhes
create or replace function pedidos_prioridade_criar_tarefa() returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    o_que text := case
        when lower(coalesce(new.pedido, '')) like '%hoje%' then 'Agendar hoje'
        when lower(coalesce(new.pedido, '')) like '%antecip%' then 'Antecipar agendamento'
        else 'Prioridade do comercial' end;
begin
    insert into tarefas (titulo, descricao, prioridade, prazo, responsavel_id, responsavel_nome, criado_por, criado_por_nome,
                         status, origem, cidade, pedido_id, dados)
    values (
        o_que || ' — ' || new.cliente_nome,
        concat_ws(E'\n',
            'Cliente: ' || new.cliente_nome,
            'OS: ' || new.os_ixc, 'Contrato: ' || new.contrato_ixc, 'Cliente IXC: ' || new.id_cliente_ixc,
            'Local: ' || new.cidade || coalesce(' / ' || new.bairro, ''),
            'Agenda no IXC: ' || to_char(new.agendada_ixc, 'DD/MM/YYYY'),
            'Quer para: ' || to_char(new.data_desejada, 'DD/MM/YYYY'),
            'Motivo: ' || new.motivo, 'Tipo: ' || new.tipo,
            'Recado: ' || new.observacao),
        'alta', coalesce(new.data_desejada, current_date), null, null, null,
        'Comercial · ' || coalesce(new.solicitante_nome, 'sem nome'),
        'pendente', 'comercial', new.cidade, new.id,
        jsonb_build_object('pedido', new.pedido, 'os', new.os_ixc, 'contrato', new.contrato_ixc, 'cliente', new.cliente_nome,
            'bairro', new.bairro, 'motivo', new.motivo, 'tipo', new.tipo, 'recado', new.observacao,
            'data_desejada', new.data_desejada, 'agendada_ixc', new.agendada_ixc,
            'solicitante', new.solicitante_nome, 'solicitante_email', new.solicitante_email)
    )
    on conflict (pedido_id) do nothing;
    return new;
end $$;
drop trigger if exists pedidos_prioridade_tarefa on pedidos_prioridade;
create trigger pedidos_prioridade_tarefa after insert on pedidos_prioridade
    for each row execute function pedidos_prioridade_criar_tarefa();

-- comercial cancelou → tarefa cancelada
create or replace function pedidos_prioridade_cancelar_tarefa() returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if new.status = 'cancelado' and old.status is distinct from 'cancelado' then
        update tarefas set status = 'cancelada', retorno = coalesce(retorno || ' — ', '') || 'Cancelado pelo comercial', atualizado_em = now()
        where pedido_id = new.id and status in ('pendente','andamento');
    end if;
    return new;
end $$;
drop trigger if exists pedidos_prioridade_cancelamento on pedidos_prioridade;
create trigger pedidos_prioridade_cancelamento after update on pedidos_prioridade
    for each row execute function pedidos_prioridade_cancelar_tarefa();

-- ---------------------------------------------------------------------------
-- Retorno ao comercial: a cada minuto, só se houver resposta pendente
-- (troque TROQUE_PELA_CHAVE_ENTRADA pela CHAVE_ENTRADA — a cópia RODAR já vem preenchida)
-- ---------------------------------------------------------------------------
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule('prioridade-retorno') where exists (select 1 from cron.job where jobname = 'prioridade-retorno');
select cron.schedule('prioridade-retorno', '* * * * *', $$
    select net.http_post(
        url     := 'https://tdeyuiicayhcxsikzotj.supabase.co/functions/v1/prioridade-receber?acao=retorno',
        headers := '{"Content-Type": "application/json", "x-integracao-chave": "TROQUE_PELA_CHAVE_ENTRADA"}'::jsonb,
        body    := '{}'::jsonb
    )
    where exists (select 1 from pedidos_prioridade where retorno_pendente and retorno_tentativas < 10);
$$);
