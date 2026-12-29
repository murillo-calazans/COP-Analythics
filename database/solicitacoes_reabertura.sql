-- ============================================================================
-- Solicitações IXC — novo tipo REABERTURA (29/12/2026)
-- Murillo: "nas solicitações do analytics, colocar 'REABERTURA'".
-- Rodar UMA vez no SQL Editor do Supabase, ANTES de publicar o site novo (js/ui/solicitacoesixc.js).
-- Pode rodar de novo sem estragar nada. Não apaga nem altera nenhuma solicitação existente.
--
-- O que faz:
--   1) tarefas_ixc aceita tipo = 'reabertura';
--   2) coluna nova `motivo` (categoria da reabertura) — só usada pela reabertura;
--   3) reabertura exige OS + motivo + descrição (obs com 5+ letras);
--   4) ixc_solicitar ganha o parâmetro p_motivo (opcional; os outros tipos continuam iguais);
--   5) ixc_solicitacoes devolve também o motivo (para a tela e para o robô).
--
-- Motivos (o site manda o código; a regra de data vem de reabertura_data_regra):
--   refazer        Refazer serviço (não executado / problema voltou)  → data final = novo fechamento
--   diagnostico    Acerto de diagnóstico                               → data final = novo fechamento
--   nao_concluida  OS não concluída / finalizada por engano            → data final = novo fechamento
--   fluxo          Acerto de fluxo (próxima tarefa errada)             → MANTER a data do técnico
--   texto_fotos    Correção de texto, fotos ou anexos                  → MANTER a data do técnico
--   outro          Outro (descrever)                                   → o executor pergunta
-- ============================================================================

-- 1) tipo: troca o check (o nome automático é tarefas_ixc_tipo_check; o DO acha qualquer nome)
do $$
declare c text;
begin
    for c in select conname from pg_constraint
              where conrelid = 'public.tarefas_ixc'::regclass and contype = 'c'
                and pg_get_constraintdef(oid) ilike '%tipo%transferencia_equipamento%'
                and pg_get_constraintdef(oid) not ilike '%<>%'
    loop
        execute format('alter table tarefas_ixc drop constraint %I', c);
    end loop;
end $$;
alter table tarefas_ixc add constraint tarefas_ixc_tipo_check
    check (tipo in ('auditoria','conferencia','transferencia_equipamento','reabertura'));

-- 2) motivo
alter table tarefas_ixc add column if not exists motivo text;
alter table tarefas_ixc drop constraint if exists tarefas_ixc_motivo_check;
alter table tarefas_ixc add constraint tarefas_ixc_motivo_check
    check (motivo is null or motivo in ('refazer','diagnostico','nao_concluida','fluxo','texto_fotos','outro'));

-- 3) reabertura: OS (já garantido por tarefas_ixc_os_obrigatoria) + motivo + descrição
alter table tarefas_ixc drop constraint if exists tarefas_ixc_reab;
alter table tarefas_ixc add constraint tarefas_ixc_reab check (tipo <> 'reabertura'
    or (motivo is not null and length(trim(coalesce(obs,''))) >= 5));

-- 4) ixc_solicitar com p_motivo (troca a função: a antiga tinha 7 parâmetros)
drop function if exists ixc_solicitar(text, text, text, text, text, text, text);
create or replace function ixc_solicitar(p_tipo text, p_cliente_id text, p_cliente_nome text,
                                         p_os_id text default null, p_equipamento text default null,
                                         p_almox_destino text default null, p_obs text default null,
                                         p_motivo text default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare
    v_aprov uuid; v_id bigint; v_nome text; v_rot text;
begin
    if not tarefas_eh_cop() then raise exception 'Só colaboradores do COP podem solicitar.'; end if;
    select aprovador_id into v_aprov from ixc_config where id = 1;
    if v_aprov is null then raise exception 'Falta configurar quem aprova (ixc_config).'; end if;
    v_rot := case p_tipo when 'auditoria' then 'Auditoria' when 'conferencia' then 'Conferência de equipamentos'
                         when 'transferencia_equipamento' then 'Transferência de equipamento'
                         when 'reabertura' then 'Reabertura de OS' end;
    if v_rot is null then raise exception 'Tipo inválido.'; end if;
    p_cliente_id    := trim(coalesce(p_cliente_id, ''));
    p_cliente_nome  := upper(trim(coalesce(p_cliente_nome, '')));
    p_os_id         := nullif(trim(coalesce(p_os_id, '')), '');
    p_equipamento   := case when p_tipo in ('conferencia','transferencia_equipamento') then nullif(upper(trim(coalesce(p_equipamento, ''))), '') end;
    p_almox_destino := case when p_tipo = 'transferencia_equipamento' then nullif(trim(coalesce(p_almox_destino, '')), '') end;
    p_obs           := nullif(left(trim(coalesce(p_obs, '')), 500), '');
    p_motivo        := case when p_tipo = 'reabertura' then nullif(lower(trim(coalesce(p_motivo, ''))), '') end;
    if p_cliente_id !~ '^[0-9]{1,9}$' then raise exception 'ID do cliente: só números.'; end if;
    if length(p_cliente_nome) < 2 then raise exception 'Informe o nome do cliente.'; end if;
    if p_os_id is not null and p_os_id !~ '^[0-9]{1,10}$' then raise exception 'ID da OS: só números.'; end if;
    if p_tipo <> 'auditoria' and p_os_id is null then raise exception 'Informe o ID da OS.'; end if;
    if p_tipo = 'transferencia_equipamento' and p_equipamento is null then raise exception 'Informe o patrimônio ou SN/MAC do equipamento.'; end if;
    if p_tipo = 'transferencia_equipamento' and length(coalesce(p_obs, '')) < 5 then raise exception 'Informe o motivo da transferência.'; end if;
    if p_tipo = 'reabertura' and p_motivo is null then raise exception 'Escolha o motivo da reabertura.'; end if;
    if p_tipo = 'reabertura' and p_motivo not in ('refazer','diagnostico','nao_concluida','fluxo','texto_fotos','outro') then
        raise exception 'Motivo de reabertura inválido.'; end if;
    if p_tipo = 'reabertura' and length(coalesce(p_obs, '')) < 5 then raise exception 'Descreva o que precisa ser feito na OS reaberta.'; end if;
    -- reabertura: um pedido em aberto por OS (o mesmo cliente pode ter 2 OS para reabrir)
    if p_tipo = 'reabertura' then
        if exists (select 1 from tarefas_ixc where tipo = 'reabertura' and os_id = p_os_id
                   and status in ('recebido','em_analise','aguardando_ok','confirmado','executando')) then
            raise exception 'Já existe reabertura em aberto para a OS %.', p_os_id;
        end if;
    elsif exists (select 1 from tarefas_ixc where cliente_id = p_cliente_id and tipo = p_tipo
               and status in ('recebido','em_analise','aguardando_ok','confirmado','executando')) then
        raise exception 'Já existe % em aberto para o cliente %.', lower(v_rot), p_cliente_id;
    end if;
    select coalesce(nullif(trim(nome), ''), 'sem nome') into v_nome from perfis where id = auth.uid();
    insert into tarefas (titulo, descricao, prioridade, prazo, responsavel_id, responsavel_nome,
                         criado_por, criado_por_nome, origem, dados)
    values (left(v_rot || case when p_tipo = 'reabertura' then ' ' || p_os_id else '' end
                 || ' — ' || p_cliente_id || ' ' || p_cliente_nome, 200), p_obs, 'normal', null,
            v_aprov, (select nome from perfis where id = v_aprov), auth.uid(), v_nome, 'ixc',
            jsonb_build_object('tipo', p_tipo, 'cliente_id', p_cliente_id, 'os_id', p_os_id, 'motivo', p_motivo))
    returning id into v_id;
    insert into tarefas_ixc (tarefa_id, tipo, cliente_id, cliente_nome, os_id, equipamento, almox_destino, obs, motivo, solicitante_id)
    values (v_id, p_tipo, p_cliente_id, p_cliente_nome, p_os_id, p_equipamento, p_almox_destino, p_obs, p_motivo, auth.uid());
    return v_id;
end $$;
grant execute on function ixc_solicitar(text, text, text, text, text, text, text, text) to authenticated;

-- O índice único (cliente_id, tipo) bloquearia 2 reaberturas do mesmo cliente: passa a valer só para os outros tipos,
-- e a reabertura ganha o seu, por OS.
drop index if exists tarefas_ixc_um_aberto;
create unique index if not exists tarefas_ixc_um_aberto on tarefas_ixc (cliente_id, tipo)
    where tipo <> 'reabertura' and status in ('recebido','em_analise','aguardando_ok','confirmado','executando');
create unique index if not exists tarefas_ixc_reab_um_aberto on tarefas_ixc (os_id)
    where tipo = 'reabertura' and status in ('recebido','em_analise','aguardando_ok','confirmado','executando');

-- 5) lista com o motivo (muda o formato da resposta → precisa drop)
drop function if exists ixc_solicitacoes(timestamptz);
create or replace function ixc_solicitacoes(p_desde timestamptz default now() - interval '90 days')
returns table (tarefa_id bigint, tipo text, cliente_id text, cliente_nome text, os_id text, equipamento text,
               almox_destino text, obs text, status text, solicitante_nome text, criado_em timestamptz,
               atualizado_em timestamptz, codigo_ok text, valido_ate timestamptz, canal_ok text, os_criada text,
               erro text, fechado_obs text, analise jsonb, previa_hash text, minha boolean, motivo text)
language plpgsql stable security definer set search_path = public as $$
declare v_adm boolean; v_aprov boolean;
begin
    v_adm   := exists (select 1 from perfis where id = auth.uid() and papel = 'admin');
    v_aprov := auth.uid() = (select aprovador_id from ixc_config where id = 1);
    return query
        select x.tarefa_id, x.tipo, x.cliente_id, x.cliente_nome, x.os_id, x.equipamento, x.almox_destino, x.obs,
               x.status, t.criado_por_nome, x.criado_em, x.atualizado_em, x.codigo_ok, x.valido_ate, x.canal_ok,
               x.os_criada, x.erro, x.fechado_obs, x.analise,
               case when v_aprov then x.previa_hash end,
               x.solicitante_id = auth.uid(),
               x.motivo
          from tarefas_ixc x join tarefas t on t.id = x.tarefa_id
         where (v_adm or coalesce(v_aprov, false) or x.solicitante_id = auth.uid())
           and (x.criado_em >= p_desde or x.status in ('recebido','em_analise','aguardando_ok','confirmado','executando'))
         order by x.criado_em desc
         limit 300;
end $$;
grant execute on function ixc_solicitacoes(timestamptz) to authenticated;

notify pgrst, 'reload schema';

-- Conferir:
-- select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'tarefas_ixc'::regclass and contype = 'c';
-- select proname, pg_get_function_identity_arguments(oid) from pg_proc where proname in ('ixc_solicitar','ixc_solicitacoes');
--
-- Desfazer (só se não houver nenhuma reabertura gravada):
--   alter table tarefas_ixc drop constraint tarefas_ixc_reab; alter table tarefas_ixc drop constraint tarefas_ixc_motivo_check;
--   alter table tarefas_ixc drop constraint tarefas_ixc_tipo_check;
--   alter table tarefas_ixc add constraint tarefas_ixc_tipo_check check (tipo in ('auditoria','conferencia','transferencia_equipamento'));
--   e rodar de novo as funções ixc_solicitar / ixc_solicitacoes de database/solicitacoes_auditoria.sql (depois de dropar as novas).
