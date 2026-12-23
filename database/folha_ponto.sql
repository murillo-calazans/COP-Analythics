-- ============================================================================
-- Folha de ponto (06/12/2026) — OK do Murillo em 06/12. Janela: folha do mês liberada no dia 22, vence dia 05 do mês seguinte.
-- Atestado é só para ver (não assina).
-- Tela: folha-ponto.html + js/ui/folhaponto.js
--
-- Os PDFs (folha do mês e atestados) NÃO vêm para o banco: ficam no OneDrive do Murillo,
--   ...\01 - GESTÃO\03 - ESPELHO DE PONTO\<Colaborador>\<AAAA>\MM - <Colaborador> COP.pdf  (+ atestados)   [23/12: pasta do Murillo, por colaborador e ano]
-- No banco fica só o que é leve:
--   folha_ponto_colaboradores  quem do COP assina (o admin marca pela tela) + link da pasta dele no OneDrive
--   folha_ponto_arquivos       índice dos arquivos que o robô achou na pasta (nome, tipo, hash) — sem o arquivo
--   folha_ponto_assinaturas    "Li e concordo": quem, mês, arquivo + hash, data/hora do servidor, navegador, IP
--   folha_ponto_gestor         23/12: assinatura do gestor (Murillo) depois do colaborador; férias = só o gestor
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
    colaborador_id bigint references cop_colaboradores(id) on delete set null,   -- 23/12: quem é na Escala do COP (férias)
    criado_em     timestamptz not null default now(),
    atualizado_em timestamptz not null default now()
);

alter table folha_ponto_colaboradores add column if not exists colaborador_id bigint references cop_colaboradores(id) on delete set null;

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


-- ============================================================================
-- 23/12/2026 — ASSINATURA DO GESTOR. Murillo: "Ao final eu tenho que assinar todos para poder mandar para o RH
-- assinado por mim. Os que estão de férias somente eu assino."
--   * o admin assina cada folha DEPOIS do colaborador (motivo colaborador_assinou), e a folha precisa ser a mesma
--     que o colaborador assinou (mesmo hash);
--   * férias no período da folha (21 do mês anterior a 20 do mês, metade dos dias ou mais, pela Escala do COP:
--     cop_ferias) = só o gestor assina (motivo ferias);
--   * outro caso sem assinatura do colaborador (desligado, afastado) = motivo dispensado + observação obrigatória;
--   * colaborador "Pedir de novo" (apaga a assinatura dele) = apaga também a do gestor daquele mês;
--   * o robô grava o comprovante na pasta do mês e, com todas assinadas pelo gestor, o pacote do RH.
-- ============================================================================
create table if not exists folha_ponto_gestor (
    id             bigint generated always as identity primary key,
    usuario        uuid not null references folha_ponto_colaboradores(usuario) on delete cascade,   -- o colaborador
    competencia    text not null check (competencia ~ '^\d{4}-(0[1-9]|1[0-2])$'),
    gestor         uuid not null default auth.uid() references auth.users(id),
    gestor_nome    text,
    motivo         text not null default 'colaborador_assinou' check (motivo in ('colaborador_assinou','ferias','dispensado')),
    observacao     text check (observacao is null or char_length(observacao) <= 300),
    arquivo_nome   text,
    arquivo_sha256 text check (arquivo_sha256 is null or arquivo_sha256 ~ '^[0-9a-f]{64}$'),
    texto_aceite   text not null check (char_length(texto_aceite) <= 500),
    assinado_em    timestamptz not null default now(),
    user_agent     text check (user_agent is null or char_length(user_agent) <= 400),
    ip             text,
    exportado_em   timestamptz,
    unique (usuario, competencia)
);

-- dias de férias (Escala do COP) dentro do período da folha: 21 do mês anterior até 20 do mês
create or replace function folha_ponto_dias_ferias(p_usuario uuid, p_comp text) returns int
language sql stable security definer set search_path = public as $$
    with per as (
        select (make_date(split_part(p_comp,'-',1)::int, split_part(p_comp,'-',2)::int, 21) - interval '1 month')::date as ini,
               make_date(split_part(p_comp,'-',1)::int, split_part(p_comp,'-',2)::int, 20) as fim)
    select coalesce(sum(greatest(0, least(f.fim, per.fim) - greatest(f.inicio, per.ini) + 1)), 0)::int
    from per
    join folha_ponto_colaboradores c on c.usuario = p_usuario
    join cop_ferias f on f.colaborador_id = c.colaborador_id
$$;
revoke all on function folha_ponto_dias_ferias(uuid, text) from public, anon;
grant execute on function folha_ponto_dias_ferias(uuid, text) to authenticated;

create or replace function folha_ponto_gestor_carimbo() returns trigger
language plpgsql security definer set search_path = public as $$
declare h json; arq record; ass record; dias int; total int; nome text;
begin
    select coalesce(nullif(trim(p.nome), ''), u.email) into nome
        from perfis p join auth.users u on u.id = p.id where p.id = auth.uid() and p.papel = 'admin';
    if not found then raise exception 'Só o gestor (admin) assina como gestor.'; end if;
    new.gestor := auth.uid(); new.gestor_nome := nome;
    new.assinado_em := now(); new.exportado_em := null;
    select nome_arquivo, sha256 into arq from folha_ponto_arquivos
        where usuario = new.usuario and competencia = new.competencia and tipo = 'folha'
        order by visto_em desc limit 1;
    if not found then raise exception 'A folha de % ainda não está na pasta do colaborador.', new.competencia; end if;
    new.arquivo_nome := arq.nome_arquivo; new.arquivo_sha256 := arq.sha256;
    select * into ass from folha_ponto_assinaturas where usuario = new.usuario and competencia = new.competencia;
    if found then
        if ass.arquivo_sha256 is distinct from arq.sha256 then
            raise exception 'A folha mudou depois que o colaborador assinou — use "Pedir de novo" para ele assinar a nova.';
        end if;
        new.motivo := 'colaborador_assinou'; new.observacao := null;
    else
        dias := folha_ponto_dias_ferias(new.usuario, new.competencia);
        total := (make_date(split_part(new.competencia,'-',1)::int, split_part(new.competencia,'-',2)::int, 20)
                  - (make_date(split_part(new.competencia,'-',1)::int, split_part(new.competencia,'-',2)::int, 21) - interval '1 month')::date + 1);
        if dias * 2 >= total then new.motivo := 'ferias';
        elsif new.motivo = 'dispensado' and coalesce(trim(new.observacao), '') <> '' then null;
        else raise exception 'O colaborador ainda não assinou a folha de %.', new.competencia;
        end if;
    end if;
    begin
        h := current_setting('request.headers', true)::json;
        new.ip := split_part(coalesce(h->>'cf-connecting-ip', h->>'x-forwarded-for', h->>'x-real-ip', ''), ',', 1);
    exception when others then new.ip := null;
    end;
    return new;
end $$;
drop trigger if exists folha_ponto_gestor_carimbo on folha_ponto_gestor;
create trigger folha_ponto_gestor_carimbo before insert on folha_ponto_gestor
    for each row execute function folha_ponto_gestor_carimbo();

-- "Pedir de novo" ao colaborador derruba a assinatura do gestor que dependia dela
create or replace function folha_ponto_assinatura_apagada() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    delete from folha_ponto_gestor where usuario = old.usuario and competencia = old.competencia and motivo = 'colaborador_assinou';
    return old;
end $$;
drop trigger if exists folha_ponto_assinatura_apagada on folha_ponto_assinaturas;
create trigger folha_ponto_assinatura_apagada after delete on folha_ponto_assinaturas
    for each row execute function folha_ponto_assinatura_apagada();

alter table folha_ponto_gestor enable row level security;
drop policy if exists "ver o seu ou admin" on folha_ponto_gestor;
drop policy if exists "admin assina"       on folha_ponto_gestor;
drop policy if exists "admin desfaz"       on folha_ponto_gestor;
create policy "ver o seu ou admin" on folha_ponto_gestor for select to authenticated
    using (usuario = auth.uid() or exists (select 1 from perfis where id = auth.uid() and papel = 'admin'));
create policy "admin assina" on folha_ponto_gestor for insert to authenticated
    with check (exists (select 1 from perfis where id = auth.uid() and papel = 'admin'));
create policy "admin desfaz" on folha_ponto_gestor for delete to authenticated
    using (exists (select 1 from perfis where id = auth.uid() and papel = 'admin'));
revoke all on folha_ponto_gestor from anon;
grant select, insert, delete on folha_ponto_gestor to authenticated;
