-- ============================================================================
-- Pré-agendamento das terceiras (30/11/2026)
-- O robô (C:\cop-robo\programacao) grava aqui a proposta do dia seguinte (16h30) com o service key.
-- O site (Gestão de Ordens > Pré-agendamento) mostra a lista por terceira/área; quem é admin/editor
-- escolhe Manter/Retirar, ajusta hora e vagas e clica "Começar agendamento" (status 'aprovada')
-- ou "Recalcular" (status 'recalcular'). O bot lê esses pedidos a cada 20 s e o robô grava no IXC;
-- no fim o robô devolve status 'feita' + resultado (✅/❌ por OS e mensagens dos grupos).
-- Também consta no fim de database/schema.sql.
-- ============================================================================
create table if not exists programacao_propostas (
    dia           date primary key,                 -- dia da programação (alvo)
    proposta      jsonb not null,                   -- proposta do robô (terceiras > áreas > itens, fora, alertas)
    status        text not null default 'revisao'
                  check (status in ('revisao','aprovada','na_fila','executando','feita','recalcular','recalculando','erro')),
    escolhas      jsonb,                            -- { itens: { "<id>": { manter, hora } }, adicionadas: [ { id, terceira, area, hora } ] }
    capacidades   jsonb,                            -- { "<nome da área>": vagas } p/ recalcular
    resultado     jsonb,                            -- { ok, total, porOs: { "<id>": "ok" | erro }, grupos: [texto], contato: [linha] }
    pedido_por    text,
    pedido_em     timestamptz,
    atualizado_em timestamptz not null default now()
);

alter table programacao_propostas enable row level security;
drop policy if exists "leitura autenticada" on programacao_propostas;
create policy "leitura autenticada" on programacao_propostas for select to authenticated
    using (exists (select 1 from perfis where id = auth.uid()));
drop policy if exists "aprovar ou recalcular" on programacao_propostas;
create policy "aprovar ou recalcular" on programacao_propostas for update to authenticated
    using (exists (select 1 from perfis where id = auth.uid() and papel in ('admin','editor')))
    with check (exists (select 1 from perfis where id = auth.uid() and papel in ('admin','editor'))
                and status in ('aprovada','recalcular'));
-- o site só escreve as escolhas e o pedido; a proposta/resultado é só do robô (service key)
revoke insert, update, delete on programacao_propostas from authenticated, anon;
grant select on programacao_propostas to authenticated;
grant update (status, escolhas, capacidades, pedido_por, pedido_em, atualizado_em) on programacao_propostas to authenticated;
