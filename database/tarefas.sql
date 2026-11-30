-- Tarefas dos colaboradores (30/11/2026) — COP > Tarefas (js/ui/tarefas.js)
-- Admin e editor criam/designam tarefas; cada colaborador vê só as suas e marca
-- "em andamento" ou "concluída" (com um comentário de retorno). Rodar uma vez no SQL Editor do Supabase.

create table if not exists tarefas (
    id               bigint generated always as identity primary key,
    titulo           text not null check (length(trim(titulo)) > 0),
    descricao        text,
    prioridade       text not null default 'normal' check (prioridade in ('baixa','normal','alta')),
    prazo            date,
    responsavel_id   uuid not null references auth.users(id) on delete cascade,
    responsavel_nome text,
    criado_por       uuid default auth.uid() references auth.users(id) on delete set null,
    criado_por_nome  text,
    status           text not null default 'pendente' check (status in ('pendente','andamento','concluida','cancelada')),
    retorno          text,                 -- comentário do colaborador
    iniciado_em      timestamptz,
    concluido_em     timestamptz,
    criado_em        timestamptz not null default now(),
    atualizado_em    timestamptz not null default now()
);
create index if not exists tarefas_responsavel on tarefas (responsavel_id, status);
create index if not exists tarefas_status on tarefas (status, prazo);

alter table tarefas enable row level security;

-- admin/editor veem todas; o colaborador só as dele
drop policy if exists "ver tarefas" on tarefas;
create policy "ver tarefas" on tarefas for select to authenticated
    using (responsavel_id = auth.uid()
           or exists (select 1 from perfis where id = auth.uid() and papel in ('admin','editor')));
drop policy if exists "criar tarefas" on tarefas;
create policy "criar tarefas" on tarefas for insert to authenticated
    with check (exists (select 1 from perfis where id = auth.uid() and papel in ('admin','editor')));
drop policy if exists "editar tarefas" on tarefas;
create policy "editar tarefas" on tarefas for update to authenticated
    using (exists (select 1 from perfis where id = auth.uid() and papel in ('admin','editor')))
    with check (exists (select 1 from perfis where id = auth.uid() and papel in ('admin','editor')));
drop policy if exists "excluir tarefas" on tarefas;
create policy "excluir tarefas" on tarefas for delete to authenticated
    using (exists (select 1 from perfis where id = auth.uid() and papel in ('admin','editor')));

grant select, insert, update, delete on tarefas to authenticated;

-- O colaborador muda só o andamento da PRÓPRIA tarefa (status + retorno), por esta função.
create or replace function tarefa_mudar_status(p_id bigint, p_status text, p_retorno text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    if p_status not in ('pendente','andamento','concluida') then
        raise exception 'Status inválido.';
    end if;
    update tarefas t set
        status        = p_status,
        retorno       = coalesce(nullif(trim(p_retorno), ''), t.retorno),
        iniciado_em   = case when p_status in ('andamento','concluida') then coalesce(t.iniciado_em, now()) else t.iniciado_em end,
        concluido_em  = case when p_status = 'concluida' then now() else null end,
        atualizado_em = now()
    where t.id = p_id
      and (t.responsavel_id = auth.uid()
           or exists (select 1 from perfis where id = auth.uid() and papel in ('admin','editor')));
    if not found then
        raise exception 'Tarefa não encontrada ou não é sua.';
    end if;
end
$$;
grant execute on function tarefa_mudar_status(bigint, text, text) to authenticated;

-- Lista de pessoas para designar (só admin/editor): quem tem perfil no site.
create or replace function tarefas_pessoas()
returns table (id uuid, nome text, email text, papel text)
language plpgsql
security definer
set search_path = public, auth
as $$
#variable_conflict use_column
begin
    if not exists (select 1 from public.perfis p where p.id = auth.uid() and p.papel in ('admin','editor')) then
        raise exception 'Só admin ou editor designam tarefas.';
    end if;
    return query
        select u.id, coalesce(nullif(trim(p.nome), ''), split_part(u.email::text, '@', 1)), u.email::text, p.papel
        from public.perfis p join auth.users u on u.id = p.id
        order by lower(coalesce(nullif(trim(p.nome), ''), u.email::text));
end
$$;
grant execute on function tarefas_pessoas() to authenticated;
