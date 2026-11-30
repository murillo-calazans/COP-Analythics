// ==========================================================
// Edge Function: prioridade-receber   (26/11/2026)
// ==========================================================
// Integração Comercial × COP — pedidos de prioridade de agendamento.
//
// Duas entradas:
// - POST do Database Webhook do sistema comercial (tabela pedidos_prioridade_cop,
//   eventos INSERT e UPDATE), com o cabeçalho x-integracao-chave = CHAVE_ENTRADA.
//   INSERT grava o pedido (o mesmo id repetido é ignorado); UPDATE com
//   status 'cancelado' cancela o pedido aqui.
// - POST ?acao=retorno com x-integracao-chave = CHAVE_ENTRADA (chamado pelo
//   pg_cron a cada minuto): devolve ao comercial (cop-retorno deles) cada pedido
//   com retorno_pendente, até 10 tentativas.
//
// Deploy: Supabase -> Edge Functions -> New function (nome "prioridade-receber")
// -> cole este arquivo -> DESLIGUE "Verify JWT" (o webhook do comercial não manda
// token do nosso Supabase; quem protege é a chave) -> Deploy.
// Secrets (Edge Functions -> Manage secrets):
//   CHAVE_ENTRADA     chave comercial -> COP (32+ caracteres; a mesma vai no webhook deles e no cron)
//   CHAVE_SAIDA       chave COP -> comercial (eles conferem no cop-retorno)
//   RETORNO_URL       endereço do cop-retorno do comercial (vazio = retorno desligado)
//   SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY já existem por padrão.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CHAVE_ENTRADA = (Deno.env.get("CHAVE_ENTRADA") ?? "").trim().replace(/^["']|["']$/g, "");   // tolera espaço/quebra de linha/aspas coladas no painel
const CHAVE_SAIDA = (Deno.env.get("CHAVE_SAIDA") ?? "").trim().replace(/^["']|["']$/g, "");
const RETORNO_URL = (Deno.env.get("RETORNO_URL") ?? "").trim();
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const resp = (status: number, corpo: unknown) =>
    new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });

// comparação em tempo constante (não vaza o tamanho do prefixo certo)
function chaveOk(recebida: string | null): boolean {
    if (!CHAVE_ENTRADA || !recebida || recebida.length !== CHAVE_ENTRADA.length) return false;
    let d = 0;
    for (let i = 0; i < recebida.length; i++) d |= recebida.charCodeAt(i) ^ CHAVE_ENTRADA.charCodeAt(i);
    return d === 0;
}

const txt = (v: unknown, max = 200) => (v === null || v === undefined || String(v).trim() === "") ? null : String(v).trim().slice(0, max);

// 30/11: aceita o formato do comercial com folga (campos com nomes alternativos, tipo/motivo em texto livre);
// o registro inteiro fica em "bruto". Obrigatórios: id (uuid), cliente, cidade e OS/contrato/cliente IXC.
const pega = (r: Record<string, unknown>, ...ks: string[]) => { for (const k of ks) { const v = txt(r[k], 500); if (v) return v; } return null; };
const dataIso = (v: string | null) => { if (!v) return null; const m = v.match(/^(\d{4}-\d{2}-\d{2})/) || v.match(/^(\d{2})\/(\d{2})\/(\d{4})/); return !m ? null : m.length === 2 ? m[1] : `${m[3]}-${m[2]}-${m[1]}`; };

// motivos da tela do comercial ("Por que é prioridade"): venha código ou texto, a tarefa mostra o nome legível
const SEM_ACENTO = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
function nomeMotivo(v: string | null): string | null {
    if (!v) return null;
    const s = SEM_ACENTO(v);
    if (/risco|desist/.test(s)) return "Venda em risco (cliente ameaça desistir)";
    if (/cto|potencia/.test(s)) return "O.S. com origem de CTO cheia / sem potência";
    if (/^outro/.test(s)) return "Outros";
    return v;
}

function validar(r: Record<string, unknown>): { erro?: string; linha?: Record<string, unknown> } {
    if (!r || typeof r !== "object") return { erro: "record ausente" };
    if (!UUID.test(String(r.id ?? ""))) return { erro: "id precisa ser uuid" };
    const linha = {
        id: String(r.id),
        criado_em: pega(r, "criado_em", "created_at") ?? new Date().toISOString(),
        solicitante_nome: pega(r, "solicitante_nome", "vendedor_nome", "solicitante"),
        solicitante_email: pega(r, "solicitante_email", "vendedor_email"),
        id_cliente_ixc: pega(r, "id_cliente_ixc", "cliente_ixc", "id_cliente"),
        contrato_ixc: pega(r, "contrato_ixc", "contrato", "id_contrato"),
        os_ixc: pega(r, "os_ixc", "os", "id_os"),
        cliente_nome: pega(r, "cliente_nome", "cliente", "nome_cliente"),
        cidade: pega(r, "cidade"),
        bairro: pega(r, "bairro"),
        pedido: pega(r, "pedido", "necessidade", "tipo_pedido", "o_que_precisa", "acao"),
        tipo: pega(r, "tipo", "tipo_os"),
        motivo: nomeMotivo(pega(r, "motivo", "motivo_prioridade", "por_que")),
        observacao: txt(r.observacao ?? r.recado ?? r.mensagem ?? r.explicacao ?? r.detalhe, 500),
        data_desejada: dataIso(pega(r, "data_desejada", "antecipar_para", "data_pedida")),
        agendada_ixc: dataIso(pega(r, "agendada_ixc", "data_agendada_ixc", "agendada_para")),
        bruto: r,
    };
    for (const k of ["cliente_nome", "cidade"] as const)
        if (!linha[k]) return { erro: `${k} é obrigatório` };
    if (!linha.id_cliente_ixc && !linha.contrato_ixc && !linha.os_ixc) return { erro: "informe os_ixc, contrato_ixc ou id_cliente_ixc" };
    return { linha };
}

async function receber(corpo: Record<string, unknown>) {
    const tipo = String(corpo.type ?? "").toUpperCase();
    const r = (corpo.record ?? {}) as Record<string, unknown>;
    if (tipo === "INSERT") {
        const { erro, linha } = validar(r);
        if (erro) return resp(400, { ok: false, erro });
        const { error } = await db.from("pedidos_prioridade").upsert(linha!, { onConflict: "id", ignoreDuplicates: true });
        if (error) return resp(500, { ok: false, erro: error.message });
        return resp(200, { ok: true, status: "recebido" });
    }
    if (tipo === "UPDATE") {
        if (!UUID.test(String(r.id ?? ""))) return resp(400, { ok: false, erro: "id precisa ser uuid" });
        if (String(r.status ?? "") !== "cancelado") return resp(200, { ok: true, ignorado: "só o cancelamento é tratado" });
        const { error } = await db.from("pedidos_prioridade").update({ status: "cancelado" })
            .eq("id", String(r.id)).in("status", ["recebido", "agendado"]);
        if (error) return resp(500, { ok: false, erro: error.message });
        return resp(200, { ok: true, status: "cancelado" });
    }
    return resp(200, { ok: true, ignorado: `evento ${tipo || "?"}` });
}

async function devolver() {
    if (!RETORNO_URL || !CHAVE_SAIDA) return resp(200, { ok: true, retorno: "desligado (RETORNO_URL/CHAVE_SAIDA vazios)" });
    const { data, error } = await db.from("pedidos_prioridade")
        .select("id,status,data_agendada,periodo,motivo_recusa,os_ixc,respondido_por,respondido_em,retorno_tentativas")
        .eq("retorno_pendente", true).lt("retorno_tentativas", 10).limit(50);
    if (error) return resp(500, { ok: false, erro: error.message });
    let ok = 0, falhas = 0;
    for (const p of data ?? []) {
        const { retorno_tentativas, respondido_em, ...resto } = p;
        // só o que o cop-retorno deles aceita, sem campos vazios: { id, status, data_agendada?, periodo?, motivo_recusa?, os_ixc?, respondido_por? }
        const corpo = Object.fromEntries(Object.entries(resto).filter(([, v]) => v !== null && v !== undefined && v !== ""));
        let erro: string | null = null;
        try {
            const r = await fetch(RETORNO_URL, { method: "POST", headers: { "Content-Type": "application/json", "x-integracao-chave": CHAVE_SAIDA }, body: JSON.stringify(corpo) });
            if (!r.ok) erro = `HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`;
        } catch (e) { erro = String(e).slice(0, 200); }
        // update direto pela service key: o gatilho só remarca retorno se a resposta mudar
        await db.from("pedidos_prioridade").update(erro
            ? { retorno_tentativas: retorno_tentativas + 1, retorno_erro: erro }
            : { retorno_pendente: false, retorno_erro: null }).eq("id", p.id);
        erro ? falhas++ : ok++;
    }
    return resp(200, { ok: true, enviados: ok, falhas });
}

Deno.serve(async (req) => {
    if (req.method !== "POST") return resp(405, { ok: false, erro: "use POST" });
    if (!chaveOk(req.headers.get("x-integracao-chave"))) return resp(401, { ok: false, erro: "chave inválida" });
    const acao = new URL(req.url).searchParams.get("acao");
    if (acao === "retorno") return devolver();
    let corpo: Record<string, unknown>;
    try { corpo = await req.json(); } catch { return resp(400, { ok: false, erro: "JSON inválido" }); }
    return receber(corpo);
});
