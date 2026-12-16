-- =====================================================================
-- Escala do COP no banco (16/12/2026) — PRÉVIA, NÃO RODADO
-- Murillo: "como vou jogar tudo no banco de dados, pode tirar esses links da planilha,
--           e deixar a edição de escala parecida com as da equipe técnica"
--
-- Regra do dia (a mesma da aba ESCALA da planilha, já em uso desde 16/12):
--   * seg–sex que não é feriado, SEM linha em cop_escala_dia  = trabalha no horário padrão do colaborador
--   * sáb, dom e feriado,        SEM linha em cop_escala_dia  = não trabalha
--   * férias (cop_ferias) valem sozinhas quando o dia não tem linha
--   * linha em cop_escala_dia = exceção do dia: folga, férias, atestado, outro, ou trabalha com horário próprio
--   * antes de 16/12/2026 (6x1) só existem os plantões de fim de semana/feriado: as telas mostram esses meses como histórico
-- Por isso o banco guarda pouco: ~100 linhas por mês (folgas de dia útil + plantões de fim de semana).
--
-- Permissões (iguais às de escala_tecnicos_dados): lê quem tem perfil; grava admin ou editor.
-- Ligação com o login: cop_colaboradores.perfil_id -> perfis.id (o "Meu COP" mostra o que é da pessoa logada).
-- Rodar uma vez no SQL Editor do Supabase. Pode rodar de novo sem estragar (if not exists / drop policy if exists).
-- =====================================================================

create table if not exists cop_colaboradores (
    id            bigint generated always as identity primary key,
    nome          text not null unique,                  -- "João Carlos"
    apelido       text,                                  -- como aparecia nas escalas antigas ("Rafael O.")
    perfil_id     uuid unique references perfis(id) on delete set null,   -- login do colaborador (null = sem login)
    cargo         text,
    entrada       time,                                  -- horário padrão de segunda a sexta
    saida         time,
    almoco        time,                                  -- início do almoço (1 h)
    aniversario   date,                                  -- só dia/mês importam
    ordem         integer not null default 0,            -- ordem nas grades
    na_escala     boolean not null default true,         -- entra na grade do 5x2 (estagiárias: false — só na lista da equipe)
    ativo         boolean not null default true,         -- saiu do COP = false (some das telas, histórico fica)
    atualizado_em timestamptz not null default now()
);

create table if not exists cop_escala_dia (
    data           date not null,
    colaborador_id bigint not null references cop_colaboradores(id) on delete cascade,
    situacao       text not null check (situacao in ('trabalha', 'folga', 'ferias', 'atestado', 'outro')),
    entrada        time,                                 -- só quando situacao = 'trabalha' (vazio = horário padrão)
    saida          time,
    almoco         time,
    texto          text,                                 -- situacao = 'outro' (ex.: "curso", "banco de horas")
    atualizado_em  timestamptz not null default now(),
    atualizado_por uuid default auth.uid(),
    primary key (data, colaborador_id)
);
create index if not exists cop_escala_dia_colab on cop_escala_dia (colaborador_id, data);

create table if not exists cop_dias (                    -- feriado e observação do dia ("Natal - a confirmar")
    data       date primary key,
    feriado    text,
    observacao text
);

create table if not exists cop_ferias (
    id             bigint generated always as identity primary key,
    colaborador_id bigint not null references cop_colaboradores(id) on delete cascade,
    inicio         date not null,
    fim            date not null,
    observacao     text,
    check (fim >= inicio)
);
create index if not exists cop_ferias_colab on cop_ferias (colaborador_id, inicio);

create table if not exists cop_avisos (                  -- avisos do Portal (opcional; mesma ideia da aba AVISOS)
    id        bigint generated always as identity primary key,
    texto     text not null,
    ativo     boolean not null default true,
    criado_em timestamptz not null default now()
);

-- ---------- RLS ----------
alter table cop_colaboradores enable row level security;
alter table cop_escala_dia    enable row level security;
alter table cop_dias          enable row level security;
alter table cop_ferias        enable row level security;
alter table cop_avisos        enable row level security;

do $$
declare t text;
begin
    foreach t in array array['cop_colaboradores', 'cop_escala_dia', 'cop_dias', 'cop_ferias', 'cop_avisos'] loop
        execute format('drop policy if exists "leitura autenticada" on %I', t);
        execute format('create policy "leitura autenticada" on %I for select to authenticated
                        using (exists (select 1 from perfis where id = auth.uid()))', t);
        execute format('drop policy if exists "escrita admin ou editor" on %I', t);
        execute format('create policy "escrita admin ou editor" on %I for insert to authenticated
                        with check (exists (select 1 from perfis where id = auth.uid() and papel in (''admin'', ''editor'')))', t);
        execute format('drop policy if exists "atualizacao admin ou editor" on %I', t);
        execute format('create policy "atualizacao admin ou editor" on %I for update to authenticated
                        using (exists (select 1 from perfis where id = auth.uid() and papel in (''admin'', ''editor'')))', t);
        execute format('drop policy if exists "exclusao admin ou editor" on %I', t);
        execute format('create policy "exclusao admin ou editor" on %I for delete to authenticated
                        using (exists (select 1 from perfis where id = auth.uid() and papel in (''admin'', ''editor'')))', t);
    end loop;
end $$;
-- Sem acesso para "anon": a escala só aparece para quem entra no COP Analytics.
