-- Operação hoje (tarefa 98, 10/12/2026): OBS + justificativa de produtividade por técnico por dia.
-- Uma linha por técnico por dia (data + chave_tecnico) — é a linha da planilha diária.
-- chave_tecnico = ID IXC do técnico (cadastro dos grupos do COP) ou "nome:<nome sem acento>" quando não há ID.
-- Os números (agenda, finalizadas, ...) são uma foto do momento em que a justificativa foi salva.
-- Colar no SQL Editor do Supabase e rodar uma vez. Pode rodar de novo sem estragar nada.

create table if not exists obs_tecnico_dia (
    data                  date        not null,
    chave_tecnico         text        not null,
    id_tecnico            text,
    nome                  text        not null,
    grupo                 text,
    cidade                text,
    justificativa         text        not null check (length(trim(justificativa)) > 0),
    justificativa_detalhe text,
    obs                   text,
    agenda                integer,
    finalizadas           integer,
    nao_feitas            integer,
    atrasadas             integer,
    pendentes             integer,
    capacidade            numeric,
    produtiva_pct         integer,
    geral_pct             integer,
    autor                 text,
    autor_email           text,
    criado_em             timestamptz not null default now(),
    atualizado_em         timestamptz not null default now(),
    primary key (data, chave_tecnico)
);

-- mesma regra das anotações das OS (os_anotacoes): qualquer login do site lê, cria e edita;
-- apagar só admin ou editor
alter table obs_tecnico_dia enable row level security;

drop policy if exists "obs_tecnico_dia_select" on obs_tecnico_dia;
create policy "obs_tecnico_dia_select" on obs_tecnico_dia for select to authenticated
    using (exists (select 1 from perfis where id = auth.uid()));
drop policy if exists "obs_tecnico_dia_insert" on obs_tecnico_dia;
create policy "obs_tecnico_dia_insert" on obs_tecnico_dia for insert to authenticated
    with check (exists (select 1 from perfis where id = auth.uid()));
drop policy if exists "obs_tecnico_dia_update" on obs_tecnico_dia;
create policy "obs_tecnico_dia_update" on obs_tecnico_dia for update to authenticated
    using (exists (select 1 from perfis where id = auth.uid()))
    with check (exists (select 1 from perfis where id = auth.uid()));
drop policy if exists "obs_tecnico_dia_delete" on obs_tecnico_dia;
create policy "obs_tecnico_dia_delete" on obs_tecnico_dia for delete to authenticated
    using (exists (select 1 from perfis where id = auth.uid() and papel in ('admin', 'editor')));

-- avisa o PostgREST da tabela nova (senão o site leva alguns minutos para enxergar)
notify pgrst, 'reload schema';
