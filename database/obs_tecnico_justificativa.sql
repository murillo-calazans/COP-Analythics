-- Operação hoje (21/12/2026): VÁRIAS justificativas por técnico no mesmo dia.
-- Murillo: "não dá para justificar duas vezes" (ex.: quebrou o carro 11h–13h e depois passou mal às 15h).
--
-- O que este SQL faz (pode rodar de novo sem estragar nada):
--   1) cria a tabela obs_tecnico_justificativa — uma linha por justificativa (motivo, início, fim, detalhe, observação, quem lançou);
--   2) copia as justificativas que já existem em obs_tecnico_dia para a tabela nova (uma por técnico/dia, sem horário) —
--      obs_tecnico_dia NÃO é apagada nem alterada na estrutura;
--   3) cria um gatilho que mantém obs_tecnico_dia como RESUMO do dia (motivos juntos, detalhe com os horários, observações),
--      para a planilha diária do robô (C:\cop-robo\producao-diaria.js) continuar igual, sem mexer no robô;
--   4) RLS: qualquer login do site lê e lança (igual à obs_tecnico_dia); editar/remover: quem lançou, ou admin/editor.
--
-- Colar no SQL Editor do Supabase e rodar uma vez ANTES de publicar o site novo.

create table if not exists obs_tecnico_justificativa (
    id             bigint generated always as identity primary key,
    data           date        not null,
    chave_tecnico  text        not null,           -- mesma chave da obs_tecnico_dia (ID IXC ou "nome:<nome>")
    id_tecnico     text,
    nome           text        not null,
    grupo          text,
    cidade         text,
    motivo         text        not null check (length(trim(motivo)) > 0),
    detalhe        text,
    inicio         time,                           -- vazio = sem horário (dia todo / geral)
    fim            time,                           -- vazio com início preenchido = "até agora"
    obs            text,
    autor          text,
    autor_email    text,
    autor_id       uuid        default auth.uid(),
    criado_em      timestamptz not null default now(),
    atualizado_em  timestamptz not null default now(),
    check (fim is null or inicio is null or fim >= inicio)
);
create index if not exists obs_tecnico_justificativa_dia on obs_tecnico_justificativa (data, chave_tecnico);

-- 2) migração: cada linha atual de obs_tecnico_dia vira 1 justificativa (só se o técnico/dia ainda não tiver nenhuma na tabela nova)
insert into obs_tecnico_justificativa (data, chave_tecnico, id_tecnico, nome, grupo, cidade, motivo, detalhe, obs,
                                       autor, autor_email, autor_id, criado_em, atualizado_em)
select o.data, o.chave_tecnico, o.id_tecnico, o.nome, o.grupo, o.cidade, o.justificativa, o.justificativa_detalhe, o.obs,
       o.autor, o.autor_email, (select u.id from auth.users u where lower(u.email) = lower(o.autor_email) limit 1),
       o.criado_em, o.atualizado_em
from obs_tecnico_dia o
where not exists (select 1 from obs_tecnico_justificativa j where j.data = o.data and j.chave_tecnico = o.chave_tecnico);

-- 3) resumo do dia em obs_tecnico_dia (lido pela planilha do robô e por quem ainda não atualizou a página)
create or replace function obs_tecnico_justificativa_resumo() returns trigger
language plpgsql security definer set search_path = public as $$
declare
    k_data date := coalesce(new.data, old.data);
    k_chave text := coalesce(new.chave_tecnico, old.chave_tecnico);
    r record;
begin
    select string_agg(distinct j.motivo, ' + ') as motivos,
           string_agg(j.motivo
                || case when j.inicio is null then '' else ' ' || to_char(j.inicio, 'HH24:MI') || '–' || coalesce(to_char(j.fim, 'HH24:MI'), 'até agora') end
                || case when coalesce(trim(j.detalhe), '') = '' then '' else ': ' || trim(j.detalhe) end, '; ' order by j.inicio nulls first, j.criado_em) as detalhe,
           string_agg(nullif(trim(j.obs), ''), ' | ' order by j.inicio nulls first, j.criado_em) as obs,
           (array_agg(j.autor order by j.atualizado_em desc))[1] as autor,
           (array_agg(j.autor_email order by j.atualizado_em desc))[1] as autor_email,
           (array_agg(j.id_tecnico order by j.atualizado_em desc))[1] as id_tecnico,
           (array_agg(j.nome order by j.atualizado_em desc))[1] as nome,
           (array_agg(j.grupo order by j.atualizado_em desc))[1] as grupo,
           (array_agg(j.cidade order by j.atualizado_em desc))[1] as cidade,
           max(j.atualizado_em) as atualizado_em,
           count(*) as n
      into r
      from obs_tecnico_justificativa j where j.data = k_data and j.chave_tecnico = k_chave;
    if r.n = 0 then
        delete from obs_tecnico_dia where data = k_data and chave_tecnico = k_chave;
    else
        insert into obs_tecnico_dia (data, chave_tecnico, id_tecnico, nome, grupo, cidade, justificativa, justificativa_detalhe, obs,
                                     autor, autor_email, atualizado_em)
        values (k_data, k_chave, r.id_tecnico, r.nome, r.grupo, r.cidade, r.motivos, r.detalhe, r.obs, r.autor, r.autor_email, r.atualizado_em)
        on conflict (data, chave_tecnico) do update set
            id_tecnico = excluded.id_tecnico, nome = excluded.nome, grupo = excluded.grupo, cidade = excluded.cidade,
            justificativa = excluded.justificativa, justificativa_detalhe = excluded.justificativa_detalhe, obs = excluded.obs,
            autor = excluded.autor, autor_email = excluded.autor_email, atualizado_em = excluded.atualizado_em;
    end if;
    return null;
end $$;

drop trigger if exists obs_tecnico_justificativa_resumo on obs_tecnico_justificativa;
create trigger obs_tecnico_justificativa_resumo after insert or update or delete on obs_tecnico_justificativa
    for each row execute function obs_tecnico_justificativa_resumo();

-- 4) RLS
alter table obs_tecnico_justificativa enable row level security;

drop policy if exists "obs_tecnico_justificativa_select" on obs_tecnico_justificativa;
create policy "obs_tecnico_justificativa_select" on obs_tecnico_justificativa for select to authenticated
    using (exists (select 1 from perfis where id = auth.uid()));
drop policy if exists "obs_tecnico_justificativa_insert" on obs_tecnico_justificativa;
create policy "obs_tecnico_justificativa_insert" on obs_tecnico_justificativa for insert to authenticated
    with check (exists (select 1 from perfis where id = auth.uid()) and autor_id = auth.uid());
drop policy if exists "obs_tecnico_justificativa_update" on obs_tecnico_justificativa;
create policy "obs_tecnico_justificativa_update" on obs_tecnico_justificativa for update to authenticated
    using (autor_id = auth.uid() or exists (select 1 from perfis where id = auth.uid() and papel in ('admin', 'editor')))
    with check (exists (select 1 from perfis where id = auth.uid()));
drop policy if exists "obs_tecnico_justificativa_delete" on obs_tecnico_justificativa;
create policy "obs_tecnico_justificativa_delete" on obs_tecnico_justificativa for delete to authenticated
    using (autor_id = auth.uid() or exists (select 1 from perfis where id = auth.uid() and papel in ('admin', 'editor')));

notify pgrst, 'reload schema';

-- Para desfazer (se precisar): drop table obs_tecnico_justificativa cascade;  drop function obs_tecnico_justificativa_resumo();
-- obs_tecnico_dia continua com o último resumo gravado.
