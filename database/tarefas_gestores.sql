-- Quem pode designar/cancelar/excluir tarefas (30/11/2026) — complemento de database/tarefas.sql
-- Antes: qualquer admin ou editor. Agora: só admin + quem estiver em tarefas_gestores
-- (o admin marca pelo site em Gestão do COP › Tarefas › "Quem pode designar"). Rodar uma vez no SQL Editor.

create table if not exists tarefas_gestores (
    user_id   uuid primary key references auth.users(id) on delete cascade,
    criado_em timestamptz not null default now()
);
alter table tarefas_gestores enable row level security;
drop policy if exists "ver gestores" on tarefas_gestores;
create policy "ver gestores" on tarefas_gestores for select to authenticated using (true);
drop policy if exists "admin marca gestores" on tarefas_gestores;
create policy "admin marca gestores" on tarefas_gestores for insert to authenticated
    with check (exists (select 1 from perfis where id = auth.uid() and papel = 'admin'));
drop policy if exists "admin desmarca gestores" on tarefas_gestores;
create policy "admin desmarca gestores" on tarefas_gestores for delete to authenticated
    using (exists (select 1 from perfis where id = auth.uid() and papel = 'admin'));
grant select, insert, delete on tarefas_gestores to authenticated;

-- gestor de tarefas = admin ou marcado na lista
create or replace function tarefas_eh_gestor()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (select 1 from perfis where id = auth.uid() and papel = 'admin')
        or exists (select 1 from tarefas_gestores where user_id = auth.uid());
$$;
grant execute on function tarefas_eh_gestor() to authenticated;

-- políticas da tabela tarefas: só gestor vê todas, cria, edita, cancela e exclui
drop policy if exists "ver tarefas" on tarefas;
create policy "ver tarefas" on tarefas for select to authenticated
    using (responsavel_id = auth.uid() or tarefas_eh_gestor());
drop policy if exists "criar tarefas" on tarefas;
create policy "criar tarefas" on tarefas for insert to authenticated with check (tarefas_eh_gestor());
drop policy if exists "editar tarefas" on tarefas;
create policy "editar tarefas" on tarefas for update to authenticated using (tarefas_eh_gestor()) with check (tarefas_eh_gestor());
drop policy if exists "excluir tarefas" on tarefas;
create policy "excluir tarefas" on tarefas for delete to authenticated using (tarefas_eh_gestor());

-- o colaborador muda só a própria tarefa; gestor muda qualquer uma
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
      and (t.responsavel_id = auth.uid() or tarefas_eh_gestor());
    if not found then
        raise exception 'Tarefa não encontrada ou não é sua.';
    end if;
end
$$;

-- lista de pessoas para designar: só gestor
create or replace function tarefas_pessoas()
returns table (id uuid, nome text, email text, papel text)
language plpgsql
security definer
set search_path = public, auth
as $$
#variable_conflict use_column
begin
    if not tarefas_eh_gestor() then
        raise exception 'Só quem tem permissão designa tarefas.';
    end if;
    return query
        select u.id, coalesce(nullif(trim(p.nome), ''), split_part(u.email::text, '@', 1)), u.email::text, p.papel
        from public.perfis p join auth.users u on u.id = p.id
        order by lower(coalesce(nullif(trim(p.nome), ''), u.email::text));
end
$$;
