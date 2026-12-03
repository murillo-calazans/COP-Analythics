-- ============================================================================
-- Minha agenda (03/12/2026) — Tarefas > aba "Minha agenda" (js/ui/minhaagenda.js)
-- Lista pessoal de pendências de cada usuário. PARTICULAR: cada um só vê, cria, edita
-- e apaga as próprias linhas (nem o admin enxerga as dos outros).
-- Rodar uma vez no SQL Editor do Supabase.
-- ============================================================================

create table if not exists agenda_pessoal (
    id            bigint generated always as identity primary key,
    dono          uuid not null default auth.uid() references auth.users(id) on delete cascade,
    titulo        text not null check (char_length(trim(titulo)) between 1 and 300),
    nota          text check (nota is null or char_length(nota) <= 2000),
    dia           date,                      -- vazio = sem data
    hora          time,                      -- opcional (lembrete no navegador nessa hora)
    prioridade    text not null default 'normal' check (prioridade in ('normal','alta')),
    feito_em      timestamptz,               -- preenchido = feito
    criado_em     timestamptz not null default now(),
    atualizado_em timestamptz not null default now()
);
create index if not exists agenda_pessoal_dono on agenda_pessoal (dono, feito_em, dia);

alter table agenda_pessoal enable row level security;
drop policy if exists "só o dono" on agenda_pessoal;
create policy "só o dono" on agenda_pessoal for all to authenticated
    using (dono = auth.uid()) with check (dono = auth.uid());
revoke all on agenda_pessoal from anon;
grant select, insert, update, delete on agenda_pessoal to authenticated;
