-- ============================================================================
-- Tarefas (28/12/2026) — rodar UMA vez no SQL Editor do Supabase, depois de tarefas.sql,
-- tarefas_gestores.sql, pedidos_prioridade.sql e tarefas_finalizadas.sql.
-- Tela: js/ui/solicitacoesixc.js + js/ui/tarefas.js.
--
-- PARTE A — Solicitações IXC: auditoria / conferência de equipamentos / transferência de equipamento
-- PARTE B — Colaboradores do COP passam a VER as tarefas concluídas (só leitura)
-- ============================================================================
--
-- PARTE A. Pedido do Murillo: botão "Solicitar auditoria / conferência" ao lado de "+ Nova tarefa"; todos os
-- colaboradores do COP pedem; tudo vai para ele (admin também vê); sem prazo e sem prioridade; quem faz é ele
-- (à mão) ou o executor; quem pede vê a análise completa. Tipos:
--   auditoria                 → abre OS de auditoria (497 / setor 52 / colab 197) — OS opcional
--   conferencia               → NUNCA avulsa: audita a OS em que o equipamento foi retirado e refaz o fechamento
--                               com a próxima tarefa de conferência — OS OBRIGATÓRIA
--   transferencia_equipamento → Estoque › Transferência entre almoxarifados (ex.: ID 187745) — OS que gerou o
--                               movimento + equipamento (patrimônio ou SN/MAC) + motivo OBRIGATÓRIOS; destino opcional
--
-- Modelo: a solicitação É uma tarefa (tarefas.origem = 'ixc', responsável = Murillo) + tabela gêmea PROTEGIDA
-- tarefas_ixc (análise, hash da prévia, confirmação). O site não lê nem grava tarefas_ixc direto: tudo passa
-- pelas funções abaixo, que usam auth.uid() do banco (nunca o que o navegador diz).
--
-- OK para executar no IXC (fase 2: robô + Escritório MC + bot): vale o primeiro destes canais, só do Murillo —
-- site ("Confirmar alteração", só o login dele), Escritório MC (Aprovar) ou WhatsApp ("OK A75"). A aprovação no
-- Escritório MC é a fonte única (pendente → aprovada uma vez; depois "usada").
-- Fase 1 (agora): pedir, acompanhar e o Murillo fechar à mão ("Alteração já realizada" / "Não fazer").
-- ============================================================================

-- ---------------------------------------------------------------------------
-- A1. Quem aprova (uma linha). Só muda pelo SQL Editor; o site não tem acesso à tabela.
-- ---------------------------------------------------------------------------
create table if not exists ixc_config (
    id             int primary key default 1 check (id = 1),
    aprovador_id   uuid not null references auth.users(id),
    validade_horas int  not null default 24 check (validade_horas between 1 and 168),
    atualizado_em  timestamptz not null default now()
);
alter table ixc_config enable row level security;
revoke all on ixc_config from authenticated, anon;

-- Semente: o perfil admin cujo nome começa com "Murillo". Se não houver exatamente 1, NADA é inserido —
-- então troque o WHERE por  p.id = (select id from auth.users where email = '<e-mail dele>')  e rode de novo.
insert into ixc_config (id, aprovador_id)
select 1, p.id from perfis p
 where p.papel = 'admin' and p.nome ilike 'murillo%'
   and (select count(*) from perfis where papel = 'admin' and nome ilike 'murillo%') = 1
on conflict (id) do nothing;
-- conferir:  select c.*, p.nome from ixc_config c join perfis p on p.id = c.aprovador_id;

-- ---------------------------------------------------------------------------
-- A2. Tabela gêmea da tarefa
-- ---------------------------------------------------------------------------
create table if not exists tarefas_ixc (
    tarefa_id        bigint primary key references tarefas(id) on delete cascade,
    tipo             text not null check (tipo in ('auditoria','conferencia','transferencia_equipamento')),
    cliente_id       text not null check (cliente_id ~ '^[0-9]{1,9}$'),
    cliente_nome     text not null check (length(trim(cliente_nome)) between 2 and 120),
    os_id            text check (os_id is null or os_id ~ '^[0-9]{1,10}$'),
    equipamento      text check (equipamento is null or length(equipamento) <= 60),   -- patrimônio ou SN/MAC
    almox_destino    text check (almox_destino is null or length(almox_destino) <= 80),
    obs              text check (obs is null or length(obs) <= 500),
    solicitante_id   uuid not null references auth.users(id),
    status           text not null default 'recebido'
                     check (status in ('recebido','em_analise','aguardando_ok','confirmado','executando',
                                       'executado','feito_manual','recusado','cancelado','erro')),
    -- escrito pelo robô (service key) — fase 2
    analise          jsonb,          -- { resumo, achados:[...], acoes:[...] }
    previa_hash      text,           -- sha256 da prévia (o mesmo guardado no Escritório MC)
    aprovacao_id     integer unique, -- id da aprovação no Escritório MC
    codigo_ok        text,           -- 'A75'
    valido_ate       timestamptz,
    canal_ok         text check (canal_ok is null or canal_ok in ('escritorio','whatsapp','site')),
    os_criada        text,
    erro             text,
    -- escrito SÓ pelas funções abaixo (auth.uid() do banco)
    confirmado_por   uuid references auth.users(id),
    confirmado_em    timestamptz,
    confirmado_hash  text,
    fechado_por      uuid references auth.users(id),
    fechado_obs      text,
    criado_em        timestamptz not null default now(),
    atualizado_em    timestamptz not null default now(),
    constraint tarefas_ixc_os_obrigatoria check (tipo = 'auditoria' or os_id is not null),
    constraint tarefas_ixc_transf check (tipo <> 'transferencia_equipamento'
                                         or (equipamento is not null and length(trim(coalesce(obs,''))) >= 5))
);
create index if not exists tarefas_ixc_status on tarefas_ixc (status, criado_em);
create unique index if not exists tarefas_ixc_um_aberto on tarefas_ixc (cliente_id, tipo)
    where status in ('recebido','em_analise','aguardando_ok','confirmado','executando');
alter table tarefas_ixc enable row level security;
revoke all on tarefas_ixc from authenticated, anon;

-- ---------------------------------------------------------------------------
-- A3. Funções do site
-- ---------------------------------------------------------------------------
-- colaborador do COP = setor CONTROLE DE OPERAÇÕES (ou admin)
create or replace function tarefas_eh_cop()
returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from perfis where id = auth.uid()
                   and (papel = 'admin' or upper(coalesce(setor,'')) like 'CONTROLE DE OPERA%'));
$$;
grant execute on function tarefas_eh_cop() to authenticated;

create or replace function ixc_meu_acesso()
returns jsonb language sql stable security definer set search_path = public as $$
    select jsonb_build_object(
        'cop',         tarefas_eh_cop(),
        'admin',       exists (select 1 from perfis where id = auth.uid() and papel = 'admin'),
        'aprovador',   auth.uid() is not null and auth.uid() = (select aprovador_id from ixc_config where id = 1),
        'configurado', exists (select 1 from ixc_config where id = 1));
$$;
grant execute on function ixc_meu_acesso() to authenticated;

-- Solicitar: cria a tarefa (responsável = Murillo, sem prazo/prioridade) + a linha gêmea
create or replace function ixc_solicitar(p_tipo text, p_cliente_id text, p_cliente_nome text,
                                         p_os_id text default null, p_equipamento text default null,
                                         p_almox_destino text default null, p_obs text default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare
    v_aprov uuid; v_id bigint; v_nome text; v_rot text;
begin
    if not tarefas_eh_cop() then raise exception 'Só colaboradores do COP podem solicitar.'; end if;
    select aprovador_id into v_aprov from ixc_config where id = 1;
    if v_aprov is null then raise exception 'Falta configurar quem aprova (ixc_config).'; end if;
    v_rot := case p_tipo when 'auditoria' then 'Auditoria' when 'conferencia' then 'Conferência de equipamentos'
                         when 'transferencia_equipamento' then 'Transferência de equipamento' end;
    if v_rot is null then raise exception 'Tipo inválido.'; end if;
    p_cliente_id    := trim(coalesce(p_cliente_id, ''));
    p_cliente_nome  := upper(trim(coalesce(p_cliente_nome, '')));
    p_os_id         := nullif(trim(coalesce(p_os_id, '')), '');
    p_equipamento   := nullif(upper(trim(coalesce(p_equipamento, ''))), '');
    p_almox_destino := nullif(trim(coalesce(p_almox_destino, '')), '');
    p_obs           := nullif(left(trim(coalesce(p_obs, '')), 500), '');
    if p_cliente_id !~ '^[0-9]{1,9}$' then raise exception 'ID do cliente: só números.'; end if;
    if length(p_cliente_nome) < 2 then raise exception 'Informe o nome do cliente.'; end if;
    if p_os_id is not null and p_os_id !~ '^[0-9]{1,10}$' then raise exception 'ID da OS: só números.'; end if;
    if p_tipo <> 'auditoria' and p_os_id is null then raise exception 'Informe o ID da OS.'; end if;
    if p_tipo = 'transferencia_equipamento' and p_equipamento is null then raise exception 'Informe o patrimônio ou SN/MAC do equipamento.'; end if;
    if p_tipo = 'transferencia_equipamento' and length(coalesce(p_obs, '')) < 5 then raise exception 'Informe o motivo da transferência.'; end if;
    if exists (select 1 from tarefas_ixc where cliente_id = p_cliente_id and tipo = p_tipo
               and status in ('recebido','em_analise','aguardando_ok','confirmado','executando')) then
        raise exception 'Já existe % em aberto para o cliente %.', lower(v_rot), p_cliente_id;
    end if;
    select coalesce(nullif(trim(nome), ''), 'sem nome') into v_nome from perfis where id = auth.uid();
    insert into tarefas (titulo, descricao, prioridade, prazo, responsavel_id, responsavel_nome,
                         criado_por, criado_por_nome, origem, dados)
    values (left(v_rot || ' — ' || p_cliente_id || ' ' || p_cliente_nome, 200), p_obs, 'normal', null,
            v_aprov, (select nome from perfis where id = v_aprov), auth.uid(), v_nome, 'ixc',
            jsonb_build_object('tipo', p_tipo, 'cliente_id', p_cliente_id, 'os_id', p_os_id))
    returning id into v_id;
    insert into tarefas_ixc (tarefa_id, tipo, cliente_id, cliente_nome, os_id, equipamento, almox_destino, obs, solicitante_id)
    values (v_id, p_tipo, p_cliente_id, p_cliente_nome, p_os_id, p_equipamento, p_almox_destino, p_obs, auth.uid());
    -- FASE 2 (só depois do robô aprender o comando 'ixc:'; hoje comando desconhecido = rodada completa do robô):
    -- insert into robo_comandos (tipo, solicitado_por) values ('ixc:' || v_id, v_nome);
    return v_id;
end $$;
grant execute on function ixc_solicitar(text, text, text, text, text, text, text) to authenticated;

-- Lista para a tela. Quem pediu vê as suas (com a análise completa); Murillo e admin veem todas.
-- O hash da prévia só vai para o Murillo (é o que o botão "Confirmar alteração" devolve).
create or replace function ixc_solicitacoes(p_desde timestamptz default now() - interval '90 days')
returns table (tarefa_id bigint, tipo text, cliente_id text, cliente_nome text, os_id text, equipamento text,
               almox_destino text, obs text, status text, solicitante_nome text, criado_em timestamptz,
               atualizado_em timestamptz, codigo_ok text, valido_ate timestamptz, canal_ok text, os_criada text,
               erro text, fechado_obs text, analise jsonb, previa_hash text, minha boolean)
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
               x.solicitante_id = auth.uid()
          from tarefas_ixc x join tarefas t on t.id = x.tarefa_id
         where (v_adm or coalesce(v_aprov, false) or x.solicitante_id = auth.uid())
           and (x.criado_em >= p_desde or x.status in ('recebido','em_analise','aguardando_ok','confirmado','executando'))
         order by x.criado_em desc
         limit 300;
end $$;
grant execute on function ixc_solicitacoes(timestamptz) to authenticated;

-- "Confirmar alteração": SÓ o Murillo. Grava quem/quando/hash pelo banco; não executa nada.
-- Fase 2: o robô confere (confirmado_por = aprovador, hash = prévia no disco = aprovação, dentro da validade)
-- e repassa ao Escritório MC como canal 'site', que aprova uma vez só.
create or replace function ixc_confirmar(p_tarefa_id bigint, p_hash text)
returns void language plpgsql security definer set search_path = public as $$
begin
    if auth.uid() is distinct from (select aprovador_id from ixc_config where id = 1) then
        raise exception 'Só o Murillo confirma alteração no IXC.';
    end if;
    update tarefas_ixc set status = 'confirmado', confirmado_por = auth.uid(), confirmado_em = now(),
                           confirmado_hash = p_hash, atualizado_em = now()
     where tarefa_id = p_tarefa_id and status = 'aguardando_ok'
       and previa_hash is not null and previa_hash = p_hash
       and valido_ate > now() and confirmado_por is null;
    if not found then
        raise exception 'Não deu para confirmar: a prévia mudou, venceu ou já foi decidida. Atualize a tela.';
    end if;
end $$;
grant execute on function ixc_confirmar(bigint, text) to authenticated;

-- "Alteração já realizada" (feita à mão) ou "Não fazer": SÓ o Murillo; só fecha (nada no IXC).
create or replace function ixc_fechar(p_tarefa_id bigint, p_como text, p_obs text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_obs text := nullif(left(trim(coalesce(p_obs,'')), 500), '');
begin
    if auth.uid() is distinct from (select aprovador_id from ixc_config where id = 1) then
        raise exception 'Só o Murillo fecha a solicitação.';
    end if;
    if p_como not in ('feito_manual','recusado') then raise exception 'Opção inválida.'; end if;
    update tarefas_ixc set status = p_como, fechado_por = auth.uid(), fechado_obs = v_obs, atualizado_em = now()
     where tarefa_id = p_tarefa_id and status in ('recebido','em_analise','aguardando_ok','erro');
    if not found then raise exception 'Esta solicitação já está em execução ou fechada.'; end if;
    update tarefas set status = case when p_como = 'feito_manual' then 'concluida' else 'cancelada' end,
                       retorno = coalesce(v_obs, case when p_como = 'feito_manual' then 'Alteração já realizada' else 'Não será feita' end),
                       iniciado_em = coalesce(iniciado_em, now()), concluido_em = now(), atualizado_em = now()
     where id = p_tarefa_id;
end $$;
grant execute on function ixc_fechar(bigint, text, text) to authenticated;

-- Cancelar: quem pediu (ou admin), só enquanto 'recebido'
create or replace function ixc_cancelar(p_tarefa_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
    update tarefas_ixc x set status = 'cancelado', fechado_por = auth.uid(), atualizado_em = now()
     where x.tarefa_id = p_tarefa_id and x.status = 'recebido'
       and (x.solicitante_id = auth.uid() or exists (select 1 from perfis where id = auth.uid() and papel = 'admin'));
    if not found then raise exception 'Não dá para cancelar: não é sua ou a análise já começou.'; end if;
    update tarefas set status = 'cancelada', retorno = 'Cancelada por quem pediu', concluido_em = now(), atualizado_em = now()
     where id = p_tarefa_id;
end $$;
grant execute on function ixc_cancelar(bigint) to authenticated;

-- ============================================================================
-- PARTE B — "o pessoal do cop não tem visualização das tarefas finalizadas, pode liberar somente a visualização"
-- Por quê não viam: tarefas_finalizadas.sql (30/11) deixou concluídas/canceladas só para admin + "Quem pode designar".
-- Agora: colaborador do COP VÊ as tarefas CONCLUÍDAS da equipe, só leitura (canceladas continuam só para quem designa).
-- Editar/excluir já são só de quem designa (políticas "editar/excluir tarefas"); a função de status abaixo
-- passa a recusar reabrir/mexer em tarefa concluída por quem não designa.
-- Junto (parte A): quem pediu uma solicitação IXC vê a tarefa dela em qualquer situação.
-- ============================================================================
drop policy if exists "ver tarefas" on tarefas;
create policy "ver tarefas" on tarefas for select to authenticated
    using (tarefas_eh_gestor()
           or (status in ('pendente','andamento')
               and (responsavel_id = auth.uid()
                    or (responsavel_id is null and exists (select 1 from perfis where id = auth.uid()))))
           or (status = 'concluida' and tarefas_eh_cop())
           or (origem = 'ixc' and criado_por = auth.uid()));

-- tarefa_mudar_status = a de pedidos_prioridade.sql + 2 travas:
--   (1) concluída/cancelada só quem designa mexe (os demais só veem);
--   (2) solicitação IXC não muda pelo botão comum (só pelas funções ixc_*).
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
    if t.status in ('concluida','cancelada') and not tarefas_eh_gestor() then
        raise exception 'Tarefa finalizada: só quem designa pode reabrir.';
    end if;
    if t.origem = 'ixc' then
        raise exception 'Solicitação IXC: use os botões da aba Solicitações IXC.';
    end if;
    if t.origem = 'comercial' and p_status = 'concluida' then
        raise exception 'Pedido do comercial: responda Agendado ou Recusado para concluir.';
    end if;
    select coalesce(nullif(trim(p.nome), ''), split_part(u.email::text, '@', 1)) into meu_nome
        from auth.users u left join perfis p on p.id = u.id where u.id = auth.uid();
    update tarefas set
        status          = p_status,
        retorno         = coalesce(nullif(trim(p_retorno), ''), retorno),
        responsavel_id  = case when responsavel_id is null and p_status in ('andamento','concluida') then auth.uid() else responsavel_id end,
        responsavel_nome= case when responsavel_id is null and p_status in ('andamento','concluida') then meu_nome else responsavel_nome end,
        iniciado_em     = case when p_status in ('andamento','concluida') then coalesce(iniciado_em, now()) else iniciado_em end,
        concluido_em    = case when p_status = 'concluida' then now() else null end,
        atualizado_em   = now()
    where id = p_id;
end
$$;
grant execute on function tarefa_mudar_status(bigint, text, text) to authenticated;
