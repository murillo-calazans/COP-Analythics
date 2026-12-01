-- Tarefas finalizadas só para quem designa (30/11/2026) — complemento de tarefas_gestores.sql e pedidos_prioridade.sql
-- Concluídas e canceladas: só admin + quem está em "Quem pode designar" (tarefas_eh_gestor) veem.
-- O colaborador vê só as próprias em aberto e os pedidos do comercial sem responsável.
-- As respostas aos pedidos do comercial também ficam só com quem designa. Rodar uma vez no SQL Editor.

drop policy if exists "ver tarefas" on tarefas;
create policy "ver tarefas" on tarefas for select to authenticated
    using (tarefas_eh_gestor()
           or (status in ('pendente','andamento')
               and (responsavel_id = auth.uid()
                    or (responsavel_id is null and exists (select 1 from perfis where id = auth.uid())))));

drop policy if exists "leitura autenticada" on pedidos_prioridade;
drop policy if exists "ver pedidos" on pedidos_prioridade;
create policy "ver pedidos" on pedidos_prioridade for select to authenticated using (tarefas_eh_gestor());
