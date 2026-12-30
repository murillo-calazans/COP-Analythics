-- ============================================================================
-- Roteiro Interno (30/12/2026) — Gestão de Ordens › "Roteiro interno" (substitui o "Pré-agend. interno")
-- Murillo: "Preciso daquela aba de roteirização pronta". Ata: Escritório\Reuniões\2026-12-21-roteiro-interno.md
-- Contrato: previas\roteiro-interno\CONTRATO-roteiro.md
--
-- Rodar UMA vez no SQL Editor do Supabase (pode rodar de novo sem estragar nada), DEPOIS de:
--   solicitacoes_auditoria.sql (tarefas_eh_cop, ixc_config) · agenda_pedidos.sql · agenda_pedidos_os_nova.sql
-- O robô (proposta) grava com a service key. O site edita; o OK (admin ou Murillo) passa pela função roteiro_aprovar,
-- que reserva as OS e cria linhas JÁ CONFIRMADAS em agenda_pedidos (origem 'roteiro') para o mesmo robô executar.
-- ============================================================================

-- ---------- helpers ----------
create or replace function roteiro_pode_editar() returns boolean
language sql stable security definer set search_path = public as $$
    select exists (select 1 from perfis where id = auth.uid() and papel in ('admin','editor'));
$$;
create or replace function roteiro_pode_aprovar() returns boolean
language sql stable security definer set search_path = public as $$
    select exists (select 1 from perfis where id = auth.uid() and papel = 'admin')
        or (auth.uid() is not null and auth.uid() = (select aprovador_id from ixc_config where id = 1));
$$;
grant execute on function roteiro_pode_editar() to authenticated;
grant execute on function roteiro_pode_aprovar() to authenticated;

-- ---------- 1. configuração do técnico por cidade ----------
create table if not exists roteiro_tecnico_cfg (
    id            bigint generated always as identity primary key,
    cidade        text not null check (cidade ~ '^[a-z0-9-]{2,40}$'),
    tecnico_id    int,
    tecnico_nome  text check (tecnico_nome is null or length(tecnico_nome) <= 120),
    escala_nome   text not null check (length(trim(escala_nome)) between 2 and 120),
    bairros       jsonb check (bairros is null or jsonb_typeof(bairros) = 'array'),
    bairros_hist  jsonb check (bairros_hist is null or jsonb_typeof(bairros_hist) = 'array'),
    sub_areas     text[],
    max_os        int not null default 6 check (max_os between 1 and 20),
    setores       int[] not null default '{4,7,34}',
    ativo         boolean not null default true,
    atualizado_por text,
    atualizado_em timestamptz not null default now(),
    unique (cidade, escala_nome)
);

-- ---------- 2. roteiro de uma cidade num dia ----------
create table if not exists roteiro_dia (
    id                bigint generated always as identity primary key,
    dia               date not null,
    cidade            text not null check (cidade ~ '^[a-z0-9-]{2,40}$'),
    status            text not null default 'gerar'
                      check (status in ('gerar','gerando','rascunho','aprovado','executando','feito','erro')),
    versao            int  not null default 0,
    tecnicos          jsonb,
    capacidades       jsonb,
    resumo            jsonb,
    gerado_em         timestamptz,
    pedido_por        text,
    pedido_em         timestamptz,
    editando_por      text,
    editando_em       timestamptz,
    aprovado_por      uuid references auth.users(id),
    aprovado_por_nome text,
    aprovado_em       timestamptz,
    lote              uuid,
    progresso         jsonb,
    resultado         jsonb,
    criado_em         timestamptz not null default now(),
    atualizado_em     timestamptz not null default now(),
    unique (dia, cidade)
);

-- ---------- 3. cada OS do roteiro ----------
create table if not exists roteiro_item (
    id                 bigint generated always as identity primary key,
    roteiro_id         bigint not null references roteiro_dia(id) on delete cascade,
    os_id              text not null check (os_id ~ '^[0-9]{1,10}$'),
    sub_area           text,
    bairro             text,
    cliente            text check (cliente is null or length(cliente) <= 160),
    assunto            text check (assunto is null or length(assunto) <= 160),
    id_assunto         int,
    tipo               text check (tipo is null or tipo in ('M','I','R')),
    setor_id           int,
    abertura           timestamptz,
    prio_rank          int,
    prio_rotulo        text,
    pediu_cliente      date,
    ja_agendada        boolean not null default false,
    agenda_atual       timestamptz,
    tecnico_atual_id   int,
    tecnico_atual_nome text,
    terceira           text,
    aviso              text,
    prop_acao          text,
    prop_tecnico_id    int,
    prop_hora          time,
    acao               text not null default 'nova'
                       check (acao in ('nova','manter','trocar','retirar','nao','fora')),
    tecnico_id         int,
    tecnico_nome       text,
    hora               time check (hora is null or (hora >= time '07:00' and hora <= time '18:00')),
    motivo_fora        text,
    obs                text check (obs is null or length(obs) <= 200),
    origem             text not null default 'robo' check (origem in ('robo','manual')),
    editado_por        text,
    editado_em         timestamptz,
    pedido_id          bigint,
    status_exec        text check (status_exec is null or status_exec in ('reservada','enviado','feito','pulado','erro','ja_reservada')),
    resultado          text,
    criado_em          timestamptz not null default now(),
    unique (roteiro_id, os_id)
);
create index if not exists roteiro_item_roteiro on roteiro_item (roteiro_id);

-- ---------- 4. reserva única por OS e dia ----------
create table if not exists roteiro_reserva (
    id          bigint generated always as identity primary key,
    os_id       text not null check (os_id ~ '^[0-9]{1,10}$'),
    dia         date not null,
    dono        text not null check (dono in ('interno','terceira')),
    origem      text not null,
    tecnico_id  int,
    roteiro_id  bigint references roteiro_dia(id) on delete set null,
    ativa       boolean not null default true,
    criado_em   timestamptz not null default now(),
    criado_por  text,
    liberada_em timestamptz,
    motivo      text
);
create unique index if not exists roteiro_reserva_uma on roteiro_reserva (os_id, dia) where ativa;

-- ---------- 5. agenda_pedidos: colunas do roteiro ----------
alter table agenda_pedidos add column if not exists origem text not null default 'em_aberto';
alter table agenda_pedidos add column if not exists acao text;
alter table agenda_pedidos add column if not exists tecnico_id int;
alter table agenda_pedidos add column if not exists roteiro_item_id bigint;
alter table agenda_pedidos drop constraint if exists agenda_pedidos_origem_check;
alter table agenda_pedidos add constraint agenda_pedidos_origem_check check (origem in ('em_aberto','roteiro'));
alter table agenda_pedidos drop constraint if exists agenda_pedidos_acao_check;
alter table agenda_pedidos add constraint agenda_pedidos_acao_check check (acao is null or acao in ('agendar','trocar','retirar'));
-- setor 34 RECOLHIMENTO INTERNO (o roteiro agenda no próprio setor)
alter table agenda_pedidos drop constraint if exists agenda_pedidos_setor_id_check;
alter table agenda_pedidos add constraint agenda_pedidos_setor_id_check check (setor_id in (4, 7, 34, 52, 59, 61, 73));

-- gatilho: a hora do roteiro vale e o fim fica vazio para o robô (o Em aberto continua com manhã/tarde)
create or replace function agenda_pedidos_antes() returns trigger
language plpgsql set search_path = public as $$
begin
    if new.origem = 'roteiro' and new.ini is not null then
        new.fim := null;   -- 30/12 (roteiro_duracao.sql): o robô calcula — 1 h manutenção, 2 h LOS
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

-- o site (Em aberto) não pode inserir linha de roteiro por fora da função
drop policy if exists "agenda_pedidos_insert" on agenda_pedidos;
create policy "agenda_pedidos_insert" on agenda_pedidos for insert to authenticated
    with check (tarefas_eh_cop() and criado_por = auth.uid() and status = 'fila' and lote is null
                and confirmado_por is null and resultado is null and origem = 'em_aberto' and roteiro_item_id is null);

-- ---------- 6. versão sobe a cada edição no rascunho ----------
create or replace function roteiro_item_versao() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_rid bigint := coalesce(new.roteiro_id, old.roteiro_id);
begin
    update roteiro_dia set versao = versao + 1, atualizado_em = now()
     where id = v_rid and status = 'rascunho';
    return null;
end $$;
drop trigger if exists roteiro_item_versao on roteiro_item;
create trigger roteiro_item_versao after insert or delete or update of acao, tecnico_id, tecnico_nome, hora, obs, pediu_cliente
    on roteiro_item for each row execute function roteiro_item_versao();

-- ---------- 7. RLS ----------
alter table roteiro_tecnico_cfg enable row level security;
alter table roteiro_dia         enable row level security;
alter table roteiro_item        enable row level security;
alter table roteiro_reserva     enable row level security;
revoke all on roteiro_tecnico_cfg, roteiro_dia, roteiro_item, roteiro_reserva from anon;

drop policy if exists "rcfg_select" on roteiro_tecnico_cfg;
create policy "rcfg_select" on roteiro_tecnico_cfg for select to authenticated using (tarefas_eh_cop());
drop policy if exists "rcfg_insert" on roteiro_tecnico_cfg;
create policy "rcfg_insert" on roteiro_tecnico_cfg for insert to authenticated with check (roteiro_pode_editar());
drop policy if exists "rcfg_update" on roteiro_tecnico_cfg;
create policy "rcfg_update" on roteiro_tecnico_cfg for update to authenticated using (roteiro_pode_editar()) with check (roteiro_pode_editar());
revoke insert, update, delete on roteiro_tecnico_cfg from authenticated;
grant select on roteiro_tecnico_cfg to authenticated;
grant insert (cidade, tecnico_id, tecnico_nome, escala_nome, bairros, sub_areas, max_os, setores, ativo, atualizado_por, atualizado_em)
    on roteiro_tecnico_cfg to authenticated;
grant update (tecnico_id, tecnico_nome, bairros, sub_areas, max_os, setores, ativo, atualizado_por, atualizado_em)
    on roteiro_tecnico_cfg to authenticated;

drop policy if exists "rdia_select" on roteiro_dia;
create policy "rdia_select" on roteiro_dia for select to authenticated using (tarefas_eh_cop());
drop policy if exists "rdia_update" on roteiro_dia;
create policy "rdia_update" on roteiro_dia for update to authenticated
    using (roteiro_pode_editar() and status = 'rascunho') with check (status = 'rascunho');
revoke insert, update, delete on roteiro_dia from authenticated;
grant select on roteiro_dia to authenticated;
grant update (capacidades, editando_por, editando_em) on roteiro_dia to authenticated;

drop policy if exists "ritem_select" on roteiro_item;
create policy "ritem_select" on roteiro_item for select to authenticated using (tarefas_eh_cop());
drop policy if exists "ritem_update" on roteiro_item;
create policy "ritem_update" on roteiro_item for update to authenticated
    using (roteiro_pode_editar() and exists (select 1 from roteiro_dia d where d.id = roteiro_id and d.status = 'rascunho'))
    with check (exists (select 1 from roteiro_dia d where d.id = roteiro_id and d.status = 'rascunho'));
drop policy if exists "ritem_insert" on roteiro_item;
create policy "ritem_insert" on roteiro_item for insert to authenticated
    with check (roteiro_pode_editar() and origem = 'manual' and pedido_id is null and status_exec is null
                and exists (select 1 from roteiro_dia d where d.id = roteiro_id and d.status = 'rascunho'));
drop policy if exists "ritem_delete" on roteiro_item;
create policy "ritem_delete" on roteiro_item for delete to authenticated
    using (roteiro_pode_editar() and origem = 'manual'
           and exists (select 1 from roteiro_dia d where d.id = roteiro_id and d.status = 'rascunho'));
revoke insert, update, delete on roteiro_item from authenticated;
grant select, delete on roteiro_item to authenticated;
grant insert (roteiro_id, os_id, bairro, sub_area, acao, tecnico_id, tecnico_nome, hora, obs, origem, motivo_fora, editado_por, editado_em)
    on roteiro_item to authenticated;
grant update (acao, tecnico_id, tecnico_nome, hora, obs, pediu_cliente, editado_por, editado_em) on roteiro_item to authenticated;

drop policy if exists "rres_select" on roteiro_reserva;
create policy "rres_select" on roteiro_reserva for select to authenticated using (tarefas_eh_cop());
revoke insert, update, delete on roteiro_reserva from authenticated;
grant select on roteiro_reserva to authenticated;

-- ---------- 8. pedir proposta (Gerar de novo / Recalcular) ----------
create or replace function roteiro_pedir(p_dia date, p_cidade text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_st text; v_nome text;
begin
    if not roteiro_pode_editar() then raise exception 'Só administradores e editores podem pedir a proposta.'; end if;
    if p_dia < (now() at time zone 'America/Sao_Paulo')::date or p_dia > (now() at time zone 'America/Sao_Paulo')::date + 7 then
        raise exception 'Dia inválido para o roteiro.';
    end if;
    if p_cidade !~ '^[a-z0-9-]{2,40}$' then raise exception 'Cidade inválida.'; end if;
    select id, status into v_id, v_st from roteiro_dia where dia = p_dia and cidade = p_cidade;
    if v_st in ('aprovado','executando','feito') then raise exception 'Este roteiro já foi aprovado/gravado no IXC.'; end if;
    select coalesce(nullif(trim(nome), ''), auth.jwt() ->> 'email') into v_nome from perfis where id = auth.uid();
    insert into roteiro_dia (dia, cidade, status, pedido_por, pedido_em)
    values (p_dia, p_cidade, 'gerar', v_nome, now())
    on conflict (dia, cidade) do update set status = 'gerar', pedido_por = excluded.pedido_por, pedido_em = now(), atualizado_em = now()
    returning id into v_id;
    return v_id;
end $$;
revoke all on function roteiro_pedir(date, text) from public, anon;
grant execute on function roteiro_pedir(date, text) to authenticated;

-- ---------- 9. aprovar = reservar + mandar para o robô ----------
-- Só agendar / trocar / retirar (decisão do Murillo 21/12). Manter só reserva (não mexe no IXC).
create or replace function roteiro_aprovar(p_roteiro_id bigint, p_versao int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    r roteiro_dia%rowtype; it record; v_lote uuid := gen_random_uuid(); v_nome text; v_cidade_nome text;
    v_dia date; v_ini time; v_msg text; v_pid bigint; v_dono text;
    n_env int := 0; n_res int := 0; n_conf int := 0;
begin
    if not roteiro_pode_aprovar() then raise exception 'Só o roteirista (perfil administrador) ou o Murillo aprovam o roteiro.'; end if;
    -- fase 2: só depois que o robô agenda-pedidos aceitar origem 'roteiro' (o Murillo liga com o update do fim deste arquivo)
    if not coalesce((select (valor ->> 'execucao_ligada')::boolean from configuracoes_app where chave = 'roteiro_interno'), false) then
        raise exception 'A execução do roteiro no IXC ainda não foi ligada (fase 2). O roteiro fica salvo como rascunho.';
    end if;
    select * into r from roteiro_dia where id = p_roteiro_id for update;
    if not found then raise exception 'Roteiro não encontrado.'; end if;
    if r.status <> 'rascunho' then raise exception 'Este roteiro não está em revisão (status %).', r.status; end if;
    if r.versao <> p_versao then raise exception 'O roteiro mudou desde que você abriu (versão % → %). Recarregue e confira.', p_versao, r.versao; end if;
    if r.dia < (now() at time zone 'America/Sao_Paulo')::date then raise exception 'Roteiro de dia que já passou.'; end if;
    select coalesce(nullif(trim(nome), ''), auth.jwt() ->> 'email') into v_nome from perfis where id = auth.uid();
    v_cidade_nome := coalesce((select c ->> 'nome' from configuracoes_app, jsonb_array_elements(valor -> 'cidades') c
                                where chave = 'roteiro_interno' and c ->> 'id' = r.cidade limit 1), r.cidade);

    for it in select * from roteiro_item where roteiro_id = r.id and acao in ('nova','manter','trocar','retirar') order by hora nulls last, id loop
        -- dia da reserva/agenda
        v_dia := r.dia;
        if it.acao = 'retirar' then
            v_dia := r.dia + 2;
            if extract(dow from v_dia) = 0 then v_dia := v_dia + 1; end if;
        end if;
        -- reserva única (interno) — o primeiro que aprova fica com a OS
        select dono into v_dono from roteiro_reserva where os_id = it.os_id and dia = r.dia and ativa;
        if v_dono is not null and not exists (select 1 from roteiro_reserva where os_id = it.os_id and dia = r.dia and ativa and roteiro_id = r.id) then
            update roteiro_item set status_exec = 'ja_reservada', resultado = 'OS já reservada (' || v_dono || ') para ' || to_char(r.dia, 'DD/MM') where id = it.id;
            n_conf := n_conf + 1; continue;
        end if;
        if it.acao in ('nova','trocar','retirar') and exists (select 1 from agenda_pedidos where os_id = it.os_id and status in ('fila','confirmado','executando')) then
            update roteiro_item set status_exec = 'ja_reservada', resultado = 'já há pedido aberto no Em aberto' where id = it.id;
            n_conf := n_conf + 1; continue;
        end if;
        if it.acao <> 'retirar' and v_dono is null then
            insert into roteiro_reserva (os_id, dia, dono, origem, tecnico_id, roteiro_id, criado_por)
            values (it.os_id, r.dia, 'interno', 'roteiro:' || r.cidade, it.tecnico_id, r.id, v_nome);
        end if;
        if it.acao = 'manter' then
            update roteiro_item set status_exec = 'reservada' where id = it.id; n_res := n_res + 1; continue;
        end if;
        -- linha para o robô (já confirmada)
        if it.acao = 'retirar' then
            v_ini := coalesce((it.agenda_atual at time zone 'America/Sao_Paulo')::time, it.hora, time '08:00');
            if v_ini < time '07:00' or v_ini > time '17:00' then v_ini := time '08:00'; end if;
            v_msg := 'RETIRADO DO ROTEIRO PELO COP - REAGENDADO PARA ' || to_char(v_dia, 'DD/MM')
                     || coalesce(' - ' || nullif(trim(it.obs), ''), '') || '. FAZER CONTATO ANTES DE IR';
        else
            if it.hora is null or (it.tecnico_id is null and nullif(trim(it.tecnico_nome), '') is null) then
                update roteiro_item set status_exec = 'erro', resultado = 'sem técnico ou sem hora' where id = it.id;
                delete from roteiro_reserva where os_id = it.os_id and dia = r.dia and roteiro_id = r.id;
                continue;
            end if;
            v_ini := it.hora;
            v_msg := 'ROTEIRO INTERNO ' || to_char(v_dia, 'DD/MM') || ' ' || to_char(v_ini, 'HH24:MI') || ' - ' || upper(coalesce(it.tecnico_nome, ''))
                     || coalesce(' - ' || nullif(trim(it.obs), ''), '') || '. FAZER CONTATO ANTES DE IR';
        end if;
        insert into agenda_pedidos (os_id, cliente, cidade, bairro, assunto, setor_atual, agenda_atual, dia, periodo, ini, setor_id, setor_nome,
                                    tecnico, tecnico_id, mensagem, prioridade, ciente_terceira, status, lote, confirmado_por, confirmado_em,
                                    criado_por, criado_por_nome, origem, acao, roteiro_item_id)
        values (it.os_id, it.cliente, v_cidade_nome, it.bairro, it.assunto, null, it.agenda_atual, v_dia,
                case when v_ini < time '12:00' then 'manha' else 'tarde' end, v_ini, coalesce(it.setor_id, 4), '',
                case when it.acao = 'retirar' then null else it.tecnico_nome end,
                case when it.acao = 'retirar' then null else it.tecnico_id end,
                left(v_msg, 500), false, (it.terceira is not null and it.acao <> 'retirar'),
                'confirmado', v_lote, auth.uid(), now(), auth.uid(), v_nome, 'roteiro',
                case it.acao when 'nova' then 'agendar' else it.acao end, it.id)
        returning id into v_pid;
        update roteiro_item set pedido_id = v_pid, status_exec = 'enviado', resultado = null where id = it.id;
        n_env := n_env + 1;
    end loop;

    update roteiro_dia set status = case when n_env > 0 then 'aprovado' else 'feito' end, lote = v_lote,
           aprovado_por = auth.uid(), aprovado_por_nome = v_nome, aprovado_em = now(), atualizado_em = now(),
           resultado = jsonb_build_object('enviado', n_env, 'reservada', n_res, 'ja_reservada', n_conf, 'feito', 0, 'pulado', 0, 'erro', 0)
     where id = r.id;
    return jsonb_build_object('lote', v_lote, 'enviados', n_env, 'mantidas', n_res, 'conflitos', n_conf);
end $$;
revoke all on function roteiro_aprovar(bigint, int) from public, anon;
grant execute on function roteiro_aprovar(bigint, int) to authenticated;

-- ---------- 10. retorno do robô → roteiro ----------
create or replace function roteiro_retorno() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_rid bigint; v_dia date;
begin
    if new.origem <> 'roteiro' or new.roteiro_item_id is null or new.status is not distinct from old.status then return new; end if;
    update roteiro_item set status_exec = case when new.status in ('executando','confirmado','fila') then 'enviado' when new.status = 'cancelado' then 'erro' else new.status end,
                            resultado = new.resultado
     where id = new.roteiro_item_id
     returning roteiro_id into v_rid;
    if v_rid is null then return new; end if;
    select dia into v_dia from roteiro_dia where id = v_rid;
    if new.status in ('pulado','erro','cancelado') then
        update roteiro_reserva set ativa = false, liberada_em = now(), motivo = 'pedido ' || new.status
         where roteiro_id = v_rid and os_id = new.os_id and dia = v_dia and ativa;
    end if;
    update roteiro_dia d set
        status = case when exists (select 1 from agenda_pedidos p where p.lote = d.lote and p.status in ('confirmado','executando'))
                      then 'executando' else 'feito' end,
        resultado = coalesce(d.resultado, '{}'::jsonb) || jsonb_build_object(
            'feito',  (select count(*) from agenda_pedidos p where p.lote = d.lote and p.status = 'feito'),
            'pulado', (select count(*) from agenda_pedidos p where p.lote = d.lote and p.status = 'pulado'),
            'erro',   (select count(*) from agenda_pedidos p where p.lote = d.lote and p.status in ('erro','cancelado'))),
        atualizado_em = now()
     where d.id = v_rid and d.status in ('aprovado','executando');
    return new;
end $$;
drop trigger if exists roteiro_retorno on agenda_pedidos;
create trigger roteiro_retorno after update of status on agenda_pedidos
    for each row execute function roteiro_retorno();

notify pgrst, 'reload schema';

-- FASE 2 (ligar a execução no IXC) — rodar SÓ quando o operador-robo avisar que o agenda-pedidos aceita origem 'roteiro':
--   insert into configuracoes_app (chave, valor) values ('roteiro_interno', '{"execucao_ligada": true}')
--   on conflict (chave) do update set valor = configuracoes_app.valor || '{"execucao_ligada": true}', atualizado_em = now();
-- Desligar: o mesmo com false.

-- Conferir:
--   select cidade, dia, status, versao, resumo from roteiro_dia order by dia desc, cidade;
--   select origem, status, count(*) from agenda_pedidos group by 1, 2;
-- Desfazer (só se nada foi aprovado ainda):
--   drop trigger roteiro_retorno on agenda_pedidos; drop function roteiro_retorno(); drop function roteiro_aprovar(bigint,int);
--   drop function roteiro_pedir(date,text); drop table roteiro_reserva, roteiro_item, roteiro_dia, roteiro_tecnico_cfg cascade;
--   alter table agenda_pedidos drop column origem, drop column acao, drop column tecnico_id, drop column roteiro_item_id;
--   (e rodar de novo o trecho do gatilho/insert de agenda_pedidos.sql)
