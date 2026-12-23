-- ============================================================================
-- Pré-agendamento: barra de progresso do Recalcular / Gerar proposta agora (22/12/2026)
-- O robô (programacao\proposta.js → site.js progresso) grava a etapa em que está: { pct 0–100, txt, em }.
-- Só o robô escreve (service key); o site só lê (já tem select na tabela). Não mexe em atualizado_em.
-- Sem esta coluna o site e o robô seguem funcionando (barra só pelo tempo). Também consta no fim de database/schema.sql.
-- ============================================================================
alter table public.programacao_propostas add column if not exists progresso jsonb;
notify pgrst, 'reload schema';
