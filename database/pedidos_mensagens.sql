-- ============================================================================
-- Conversa do pedido COP × Comercial (02/12/2026) — complemento de pedidos_prioridade.sql
-- Enquanto o pedido de prioridade está em aberto, o COP e o vendedor trocam mensagens
-- sem fechar o pedido. Fluxo:
--   COP escreve no card da tarefa  -> pedido_mensagem_enviar()  -> envio_pendente
--   pg_cron (1 min)                -> prioridade-receber?acao=retorno -> POST no cop-mensagem do comercial
--   vendedor escreve no sistema dele -> Database Webhook deles -> prioridade-receber -> origem 'comercial'
-- Rodar DEPOIS de pedidos_prioridade.sql e tarefas_finalizadas.sql.
-- A linha do cron leva a CHAVE_ENTRADA: use a cópia já preenchida em
-- C:\cop-robo\pedidos_mensagens_RODAR.sql (não vai para o git).
-- ============================================================================

create table if not exists pedidos_mensagens (
    id               uuid primary key default gen_random_uuid(),   -- mensagem do comercial: o mesmo id de lá
    pedido_id        uuid not null references pedidos_prioridade(id) on delete cascade,
    origem           text not null check (origem in ('cop','comercial')),
    autor_nome       text,
    autor_id         uuid,                                          -- login do COP que escreveu
    texto            text not null check (char_length(texto) between 1 and 1000),
    criado_em        timestamptz not null default now(),
    lida_em          timestamptz,                                   -- mensagem do comercial lida no COP
    envio_pendente   boolean not null default false,                -- mensagem do COP ainda não entregue ao comercial
    envio_tentativas int not null default 0,
    envio_erro       text,
    enviada_em       timestamptz
);
create index if not exists pedidos_mensagens_pedido on pedidos_mensagens (pedido_id, criado_em);
create index if not exists pedidos_mensagens_pend on pedidos_mensagens (envio_pendente) where envio_pendente;
create index if not exists pedidos_mensagens_nao_lidas on pedidos_mensagens (pedido_id) where origem = 'comercial' and lida_em is null;

alter table pedidos_mensagens enable row level security;
-- vê a conversa quem vê a tarefa do pedido (a política de tarefas vale dentro do exists)
drop policy if exists "ver mensagens" on pedidos_mensagens;
create policy "ver mensagens" on pedidos_mensagens for select to authenticated
    using (exists (select 1 from tarefas t where t.pedido_id = pedidos_mensagens.pedido_id));
revoke insert, update, delete on pedidos_mensagens from authenticated, anon;
grant select on pedidos_mensagens to authenticated;

-- COP escreve para o vendedor (pedido em aberto; quem está com a tarefa ou quem designa)
create or replace function pedido_mensagem_enviar(p_tarefa bigint, p_texto text)
returns pedidos_mensagens
language plpgsql
security definer
set search_path = public, auth
as $$
declare
    t tarefas%rowtype;
    st text;
    meu_nome text;
    m pedidos_mensagens%rowtype;
begin
    if nullif(trim(coalesce(p_texto, '')), '') is null then raise exception 'Escreva a mensagem.'; end if;
    select * into t from tarefas where id = p_tarefa;
    if not found or t.pedido_id is null then raise exception 'Pedido do comercial não encontrado.'; end if;
    if t.responsavel_id is null then raise exception 'Assuma o pedido antes de conversar com o vendedor.'; end if;
    if not (t.responsavel_id = auth.uid() or tarefas_eh_gestor()) then raise exception 'Este pedido está com outra pessoa.'; end if;
    select status into st from pedidos_prioridade where id = t.pedido_id;
    if st is distinct from 'recebido' then raise exception 'O pedido já foi respondido ou cancelado — a conversa está encerrada.'; end if;
    select coalesce(nullif(trim(p.nome), ''), split_part(u.email::text, '@', 1)) into meu_nome
        from auth.users u left join perfis p on p.id = u.id where u.id = auth.uid();
    insert into pedidos_mensagens (pedido_id, origem, autor_nome, autor_id, texto, envio_pendente)
        values (t.pedido_id, 'cop', meu_nome, auth.uid(), left(trim(p_texto), 1000), true)
        returning * into m;
    update tarefas set atualizado_em = now() where id = p_tarefa;
    return m;
end
$$;
grant execute on function pedido_mensagem_enviar(bigint, text) to authenticated;

-- marca como lidas as mensagens do vendedor (quem está com a tarefa ou quem designa)
create or replace function pedido_mensagens_lidas(p_tarefa bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare t tarefas%rowtype;
begin
    select * into t from tarefas where id = p_tarefa;
    if not found or t.pedido_id is null then return; end if;
    if not (t.responsavel_id = auth.uid() or tarefas_eh_gestor()) then return; end if;
    update pedidos_mensagens set lida_em = now()
        where pedido_id = t.pedido_id and origem = 'comercial' and lida_em is null;
end
$$;
grant execute on function pedido_mensagens_lidas(bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- Cron: o mesmo prioridade-retorno passa a rodar também quando há mensagem do COP para entregar
-- (troque TROQUE_PELA_CHAVE_ENTRADA pela CHAVE_ENTRADA — a cópia RODAR já vem preenchida)
-- ---------------------------------------------------------------------------
select cron.unschedule('prioridade-retorno') where exists (select 1 from cron.job where jobname = 'prioridade-retorno');
select cron.schedule('prioridade-retorno', '* * * * *', $$
    select net.http_post(
        url     := 'https://tdeyuiicayhcxsikzotj.supabase.co/functions/v1/prioridade-receber?acao=retorno',
        headers := '{"Content-Type": "application/json", "x-integracao-chave": "TROQUE_PELA_CHAVE_ENTRADA"}'::jsonb,
        body    := '{}'::jsonb
    )
    where exists (select 1 from pedidos_prioridade where retorno_pendente and retorno_tentativas < 10)
       or exists (select 1 from pedidos_mensagens where envio_pendente and envio_tentativas < 10);
$$);
