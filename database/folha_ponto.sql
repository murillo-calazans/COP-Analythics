-- ============================================================================
-- Folha de ponto (06/12/2026) — OK do Murillo em 06/12. Janela: folha do mês liberada no dia 22, vence dia 05 do mês seguinte.
-- Atestado é só para ver (não assina).
-- Tela: folha-ponto.html + js/ui/folhaponto.js
--
-- Os PDFs (folha do mês e atestados) NÃO vêm para o banco: ficam no OneDrive do Murillo,
--   <Folhas de ponto>\<Nome do colaborador>\<AAAA>\<MM - Mês>\  (folha + atestados)
-- No banco fica só o que é leve:
--   folha_ponto_colaboradores  quem do COP assina (o admin marca pela tela) + link da pasta dele no OneDrive
--   folha_ponto_arquivos       índice dos arquivos que o robô achou na pasta (nome, tipo, hash) — sem o arquivo
--   folha_ponto_assinaturas    "Li e concordo": quem, mês, arquivo + hash, data/hora do servidor, navegador, IP
-- Cada colaborador só vê as próprias linhas; o admin vê todas. Ninguém altera nem apaga assinatura
-- (só o admin apaga, para pedir uma assinatura de novo quando a folha for trocada).
-- Rodar uma vez no SQL Editor do Supabase.
-- ============================================================================

-- ---------- quem assina (só colaboradores do COP) ----------
create table if not exists folha_ponto_colaboradores (
    usuario       uuid primary key references auth.users(id) on delete cascade,
    nome          text not null check (char_length(trim(nome)) between 2 and 120),
    pasta         text,              -- nome da pasta no OneDrive (igual ao que o robô procura), ex.: "Leticia Barroso"
    link_pasta    text check (link_pasta is null or link_pasta ~* '^https://'),   -- link de compartilhamento da pasta (só com ele)
    ativo         boolean not null default true,
    criado_em     timestamptz not null default now(),
    atualizado_em timestamptz not null default now()
);

-- ---------- índice dos arquivos (o robô grava com a service key) ----------
create table if not exists folha_ponto_arquivos (
    id            bigint generated always as identity primary key,
    usuario       uuid not null references folha_ponto_colaboradores(usuario) on delete cascade,
    competencia   text not null check (competencia ~ '^\d{4}-(0[1-9]|1[0-2])$'),   -- AAAA-MM
    tipo          text not null check (tipo in ('folha','atestado','outro')),
    nome_arquivo  text not null check (char_length(nome_arquivo) <= 255),
    sha256        text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
    tamanho       bigint,
    modificado_em timestamptz,
    visto_em      timestamptz not null default now(),
    unique (usuario, competencia, nome_arquivo)
);
create index if not exists folha_ponto_arquivos_comp on folha_ponto_arquivos (competencia, usuario);

-- ---------- assinaturas ----------
create table if not exists folha_ponto_assinaturas (
    id             bigint generated always as identity primary key,
    usuario        uuid not null default auth.uid() references folha_ponto_colaboradores(usuario) on delete cascade,
    competencia    text not null check (competencia ~ '^\d{4}-(0[1-9]|1[0-2])$'),
    arquivo_nome   text,
    arquivo_sha256 text check (arquivo_sha256 is null or arquivo_sha256 ~ '^[0-9a-f]{64}$'),
    texto_aceite   text not null check (char_length(texto_aceite) <= 500),
    assinado_em    timestamptz not null default now(),
    user_agent     text check (user_agent is null or char_length(user_agent) <= 400),
    ip             text,
    exportado_em   timestamptz,      -- o robô preenche quando grava o comprovante na pasta do OneDrive
    unique (usuario, competencia)
);

-- data/hora, usuário, IP e o arquivo assinado vêm do servidor (o navegador não consegue mentir):
--  * só assina a folha do mês a partir do dia 22 (horário de Brasília); depois do dia 05 do mês seguinte ainda pode, mas fica "depois do prazo"
--  * nome e hash do arquivo saem do índice que o robô gravou (folha_ponto_arquivos), não do navegador
create or replace function folha_ponto_assinatura_carimbo() returns trigger
language plpgsql security definer set search_path = public as $$
declare h json; arq record; hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
    new.usuario := auth.uid();
    new.assinado_em := now();
    new.exportado_em := null;
    if hoje < make_date(split_part(new.competencia, '-', 1)::int, split_part(new.competencia, '-', 2)::int, 22) then
        raise exception 'A folha de % só fica disponível para assinar a partir do dia 22.', new.competencia;
    end if;
    select nome_arquivo, sha256 into arq from folha_ponto_arquivos
        where usuario = new.usuario and competencia = new.competencia and tipo = 'folha'
        order by visto_em desc limit 1;
    if found then new.arquivo_nome := arq.nome_arquivo; new.arquivo_sha256 := arq.sha256;
    else new.arquivo_nome := null; new.arquivo_sha256 := null;
    end if;
    begin
        h := current_setting('request.headers', true)::json;
        new.ip := split_part(coalesce(h->>'cf-connecting-ip', h->>'x-forwarded-for', h->>'x-real-ip', ''), ',', 1);
    exception when others then new.ip := null;
    end;
    return new;
end $$;
drop trigger if exists folha_ponto_assinatura_carimbo on folha_ponto_assinaturas;
create trigger folha_ponto_assinatura_carimbo before insert on folha_ponto_assinaturas
    for each row execute function folha_ponto_assinatura_carimbo();

-- ---------- RLS ----------
alter table folha_ponto_colaboradores enable row level security;
alter table folha_ponto_arquivos      enable row level security;
alter table folha_ponto_assinaturas   enable row level security;

drop policy if exists "ver o seu ou admin"   on folha_ponto_colaboradores;
drop policy if exists "admin grava"          on folha_ponto_colaboradores;
create policy "ver o seu ou admin" on folha_ponto_colaboradores for select to authenticated
    using (usuario = auth.uid() or exists (select 1 from perfis where id = auth.uid() and papel = 'admin'));
create policy "admin grava" on folha_ponto_colaboradores for all to authenticated
    using (exists (select 1 from perfis where id = auth.uid() and papel = 'admin'))
    with check (exists (select 1 from perfis where id = auth.uid() and papel = 'admin'));

drop policy if exists "ver o seu ou admin" on folha_ponto_arquivos;
create policy "ver o seu ou admin" on folha_ponto_arquivos for select to authenticated
    using (usuario = auth.uid() or exists (select 1 from perfis where id = auth.uid() and papel = 'admin'));
-- (gravação só pelo robô, com a service key — sem política de insert/update para o site)

drop policy if exists "ver o seu ou admin"      on folha_ponto_assinaturas;
drop policy if exists "assina só a própria"     on folha_ponto_assinaturas;
drop policy if exists "admin apaga para refazer" on folha_ponto_assinaturas;
create policy "ver o seu ou admin" on folha_ponto_assinaturas for select to authenticated
    using (usuario = auth.uid() or exists (select 1 from perfis where id = auth.uid() and papel = 'admin'));
create policy "assina só a própria" on folha_ponto_assinaturas for insert to authenticated
    with check (usuario = auth.uid()
        and exists (select 1 from folha_ponto_colaboradores c where c.usuario = auth.uid() and c.ativo));
create policy "admin apaga para refazer" on folha_ponto_assinaturas for delete to authenticated
    using (exists (select 1 from perfis where id = auth.uid() and papel = 'admin'));

revoke all on folha_ponto_colaboradores, folha_ponto_arquivos, folha_ponto_assinaturas from anon;
grant select, insert, update, delete on folha_ponto_colaboradores to authenticated;
grant select on folha_ponto_arquivos to authenticated;
grant select, insert, delete on folha_ponto_assinaturas to authenticated;
