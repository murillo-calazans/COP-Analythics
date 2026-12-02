let agendaBacklogCache = null;
let agendaBacklogCarregando = false;
let backlogCidade = "";
let backlogGrupo = "";   // 25/11: filtro de assunto pelo grupo (js/config/assuntosequivalentes.js)

const BACKLOG_DIAS_ANTIGA = 3;
const BACKLOG_TETO = 600;

// 02/12/2026 (usuário): backlog = TUDO que não está finalizado, com o status de AGORA.
// Antes a referência era 0h de hoje: OS abertas hoje ficavam fora e quem saiu em deslocamento/execução hoje
// aparecia como "Agendada"; OS com diagnóstico preenchido (sem finalizar) também saíam.
function montarBacklog(linhas, hoje = new Date()) {
    const rows = linhas.map(l => l.dados);
    const capturadoEm = linhas.reduce((max, l) => (l.capturado_em && (!max || l.capturado_em > max) ? l.capturado_em : max), null);
    if (!rows.length || typeof Motor === "undefined") return { total: 0, agendadas: 0, antigas: 0, itens: [], grupos: [], capturadoEm, eventosPorOs: {}, osInfo: {} };

    const limiteAntiga = Date.now() - BACKLOG_DIAS_ANTIGA * 86400000;

    const agDate = {}, aberturaDate = {}, eventosPorOs = {}, osInfo = {};
    for (const r of rows) {
        const id = String(r["ID OS"] || "");
        if (!id) continue;
        const ag = ixcDataBR(r.AGENDAMENTO); if (ag) agDate[id] = ag;
        const ab = ixcDataBR(r["DATA/HORA ABERTURA"]); if (ab && (!aberturaDate[id] || ab < aberturaDate[id])) aberturaDate[id] = ab;
        (eventosPorOs[id] = eventosPorOs[id] || []).push({ data: ixcDataBR(r.DATA), evento: r.EVENTO, status: r.STATUS, msg: r.MENSAGEM });
        if (!osInfo[id]) osInfo[id] = { cliente: r.CLIENTE, assunto: r.ASSUNTO, bairro: r.BAIRRO, cidade: r.CIDADE };
    }

    const { os } = Motor.montarOS(rows, hoje, { ...Motor.PADRAO_PARAMS, manterComDiagnostico: true });
    const itens = os
        .filter(o => o.campo && ixcNorm(o.status) !== "finalizada")
        .map(o => {
            const id = String(o.id);
            const abertura = aberturaDate[id] || null;

            const assumida = ixcNorm(o.status) === "assumida";
            return {
                id: o.id, cliente: o.cliente, cidade: o.cidade, bairro: o.bairro, assunto: o.assunto, status: o.status,
                bairroOriginal: osInfo[id]?.bairro ?? o.bairro ?? "",
                agendada: !assumida && !!agDate[id], agendamento: assumida ? null : (agDate[id] || null), abertura,
                antiga: abertura ? abertura.getTime() < limiteAntiga : false,
                reagendamentos: assumida ? 0 : (o.reagendamentos || 0), assumida
            };
        });

    const contaCidade = new Map();
    for (const i of itens) { const c = i.cidade || "—"; contaCidade.set(c, (contaCidade.get(c) || 0) + 1); }
    const cidades = [...contaCidade.entries()]
        .map(([cidade, n]) => ({ cidade, n }))
        .sort((a, b) => b.n - a.n || a.cidade.localeCompare(b.cidade, "pt-BR"));

    return {
        total: itens.length,
        agendadas: itens.filter(i => i.agendada).length,
        antigas: itens.filter(i => i.antiga).length,
        itens, cidades, capturadoEm, eventosPorOs, osInfo
    };
}

// 24/11: TODAS as OS em aberto (qualquer status, qualquer assunto), uma por OS, status = última movimentação.
// O montarBacklog acima continua só com as de campo (roteiro) — painel, histórico e aba Ordens dependem dele.
let agendaTodasCache = null;
const TODAS_SETORES_FORA = new Set(["TECNICO INFRAESTRUTURA AMO"]);
const TODAS_STATUS = [
    { id: "agendada", rotulo: "Agendadas", st: ["agendada"], cor: "#16a34a" },
    { id: "aguardando", rotulo: "Aguardando agendamento", st: ["aguardando agendamento"], cor: "#d97706" },
    { id: "aberta", rotulo: "Abertas (sem andamento)", st: ["aberta"], cor: "#0891b2" },
    { id: "encaminhada", rotulo: "Encaminhadas", st: ["encaminhada"], cor: "#db2777" },
    { id: "campo", rotulo: "Em campo agora", st: ["deslocamento", "execucao"], cor: "#2563eb" },
    { id: "assumida", rotulo: "Assumidas", st: ["assumida"], cor: "#7c3aed" }
];

function montarTodasAbertas(linhas) {
    const limiteAntiga = Date.now() - BACKLOG_DIAS_ANTIGA * 86400000;
    const porOs = new Map(), eventosPorOs = {}, osInfo = {};
    for (const l of linhas) {
        const r = l.dados || l;
        const id = String(r["ID OS"] || "").trim();
        if (!id) continue;
        const quando = ixcDataBR(r.DATA);
        (eventosPorOs[id] = eventosPorOs[id] || []).push({ data: quando, evento: r.EVENTO, status: r.STATUS, msg: r.MENSAGEM });
        if (!osInfo[id]) osInfo[id] = { cliente: r.CLIENTE, assunto: r.ASSUNTO, bairro: r.BAIRRO, cidade: r.CIDADE };
        let o = porOs.get(id);
        if (!o) porOs.set(id, o = { id, cliente: r.CLIENTE, cidade: String(r.CIDADE || "").trim(), bairro: r.BAIRRO, assunto: r.ASSUNTO,
            setor: String(r.SETOR || "").trim(), status: "", ultima: null, agendamento: null, abertura: null });
        if (!o.setor && r.SETOR) o.setor = String(r.SETOR).trim();
        const ag = ixcDataBR(r.AGENDAMENTO); if (ag) o.agendamento = ag;
        const ab = ixcDataBR(r["DATA/HORA ABERTURA"]); if (ab && (!o.abertura || ab < o.abertura)) o.abertura = ab;
        if (!o.ultima || (quando && quando >= o.ultima)) { o.ultima = quando || o.ultima; o.status = String(r.STATUS || "").trim(); }
    }
    const itens = [...porOs.values()]
        .filter(o => ixcNorm(o.status) !== "finalizada" && !TODAS_SETORES_FORA.has(ixcNorm(o.setor).toUpperCase()))
        .map(o => {
            const st = ixcNorm(o.status);
            const grupo = TODAS_STATUS.find(g => g.st.includes(st));
            return { ...o, grupo: grupo ? grupo.id : "outros", agendada: st === "agendada" && !!o.agendamento,
                antiga: o.abertura ? o.abertura.getTime() < limiteAntiga : false };
        });
    const contaCidade = new Map();
    for (const i of itens) { const c = i.cidade || "—"; contaCidade.set(c, (contaCidade.get(c) || 0) + 1); }
    const cidades = [...contaCidade.entries()].map(([cidade, n]) => ({ cidade, n }))
        .sort((a, b) => b.n - a.n || a.cidade.localeCompare(b.cidade, "pt-BR"));
    return { itens, cidades, eventosPorOs, osInfo };
}

function htmlTodasAbertas(itens, sufixo) {
    const porGrupo = id => itens.filter(i => i.grupo === id);
    const outros = porGrupo("outros");
    const cartoesStatus = [...TODAS_STATUS, ...(outros.length ? [{ id: "outros", rotulo: "Outros status", cor: "#64748b" }] : [])];
    const setores = new Map();
    for (const i of itens) { const s = i.setor || "Sem setor"; setores.set(s, (setores.get(s) || 0) + 1); }
    const listaSetores = [...setores.entries()].sort((a, b) => b[1] - a[1]);
    const antigas = itens.filter(i => i.antiga).length;
    return `
        <div class="todas-abertas">
          <div class="kpi-row">
            <button type="button" class="stat-tile stat-tile-link backlog-tile todas-total" data-todas="total" style="border-left:3px solid #2563eb">
              <div class="stat-label">Total de OS em aberto${sufixo}</div>
              <div class="stat-valor">${itens.length.toLocaleString("pt-BR")}</div>
            </button>
            <button type="button" class="stat-tile stat-tile-link backlog-tile" data-todas="antigas" style="border-left:3px solid #dc2626">
              <div class="stat-label">Abertas há +${BACKLOG_DIAS_ANTIGA} dias</div>
              <div class="stat-valor">${antigas.toLocaleString("pt-BR")}</div>
            </button>
          </div>
          <div class="indicadores-secao-titulo">Por status${sufixo}</div>
          <div class="cop-assuntos">${cartoesStatus.map(g => `
            <button type="button" class="cop-assunto-card" data-todas="st:${g.id}" style="border-left:3px solid ${g.cor}">
              <span class="cop-assunto-nome">${escaparHtml(g.rotulo)}</span>
              <span class="cop-assunto-num">${porGrupo(g.id).length.toLocaleString("pt-BR")}</span>
              <span class="cop-assunto-sub">${itens.length ? Math.round(porGrupo(g.id).length * 100 / itens.length) : 0}% do total</span>
            </button>`).join("")}</div>
          <div class="indicadores-secao-titulo">Por setor${sufixo}</div>
          <div class="cop-assuntos">${listaSetores.map(([s, n], k) => `
            <button type="button" class="cop-assunto-card" data-todas="setor:${k}">
              <span class="cop-assunto-nome">${escaparHtml(backlogAssuntoCurto(s))}</span>
              <span class="cop-assunto-num">${n.toLocaleString("pt-BR")}</span>
              <span class="cop-assunto-sub">${porGrupoSetor(itens, s)}</span>
            </button>`).join("")}</div>
        </div>`;
}

function porGrupoSetor(itens, setor) {
    const d = itens.filter(i => (i.setor || "Sem setor") === setor);
    const ag = d.filter(i => i.grupo === "agendada").length, sem = d.filter(i => i.grupo === "aguardando" || i.grupo === "aberta").length;
    return `${ag} agendadas · ${sem} sem agenda`;
}

function ligarTodasAbertas(alvo, itens, sufixo) {
    const setores = new Map();
    for (const i of itens) { const s = i.setor || "Sem setor"; setores.set(s, (setores.get(s) || 0) + 1); }
    const listaSetores = [...setores.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s);
    const sub = "Todas as OS em aberto (qualquer status)";
    alvo.querySelectorAll("[data-todas]").forEach(b => b.addEventListener("click", () => {
        const v = b.dataset.todas;
        const ordenar = l => l.slice().sort((x, y) => (x.abertura || 0) - (y.abertura || 0));
        if (v === "total") return abrirPopupBacklog("OS em aberto" + sufixo, ordenar(itens), sub, agendaTodasCache);
        if (v === "antigas") return abrirPopupBacklog(`Abertas há +${BACKLOG_DIAS_ANTIGA} dias` + sufixo, ordenar(itens.filter(i => i.antiga)), sub, agendaTodasCache);
        if (v.startsWith("st:")) {
            const id = v.slice(3), g = TODAS_STATUS.find(x => x.id === id);
            return abrirPopupBacklog((g ? g.rotulo : "Outros status") + sufixo, ordenar(itens.filter(i => i.grupo === id)), sub, agendaTodasCache);
        }
        if (v.startsWith("setor:")) {
            const s = listaSetores[+v.slice(6)];
            return abrirPopupBacklog(backlogAssuntoCurto(s) + sufixo, ordenar(itens.filter(i => (i.setor || "Sem setor") === s)), sub, agendaTodasCache);
        }
    }));
}

const backlogTemGrupos = () => typeof grupoDoAssunto === "function";
const backlogGrupoDe = a => backlogTemGrupos() ? grupoDoAssunto(a) : assuntoUnificado(a);

function recorteBacklog(model) {
    // rompimento, VoIP e portabilidade não contam nas OS de campo (25/11)
    const foraRel = typeof assuntoForaDoRelatorioCampo === "function" ? assuntoForaDoRelatorioCampo : () => false;
    const daCidade = model.itens.filter(i => !foraRel(i.assunto) && (!backlogCidade || (i.cidade || "—") === backlogCidade));
    const opGrupos = new Map();
    for (const i of daCidade) { const g = backlogGrupoDe(i.assunto); opGrupos.set(g, (opGrupos.get(g) || 0) + 1); }
    if (backlogGrupo && !opGrupos.has(backlogGrupo)) backlogGrupo = "";
    const itens = backlogGrupo ? daCidade.filter(i => backlogGrupoDe(i.assunto) === backlogGrupo) : daCidade;
    // sem filtro: um cartão por grupo; com grupo escolhido: um cartão por assunto do grupo
    // (com grupo escolhido o assunto vem como no IXC, sem juntar terceirizado com o comum)
    const assuntoIxc = a => String(a || "—").normalize("NFC").replace(/\s*\(\d+\)/g, "").replace(/\s+/g, " ").trim().toUpperCase() || "—";
    const chave = !backlogTemGrupos() ? assuntoUnificado : backlogGrupo ? assuntoIxc : backlogGrupoDe;
    const porAssunto = new Map();
    for (const i of itens) {
        const k = chave(i.assunto);
        if (!porAssunto.has(k)) porAssunto.set(k, { assunto: k, oss: [] });
        porAssunto.get(k).oss.push(i);
    }
    const grupos = [...porAssunto.values()].map(g => ({
        assunto: g.assunto,
        total: g.oss.length,
        maisAntiga: g.oss.reduce((m, o) => (o.abertura && (!m || o.abertura < m)) ? o.abertura : m, null),
        oss: g.oss.sort((a, b) => (a.abertura || 0) - (b.abertura || 0))
    })).sort((a, b) => b.total - a.total);
    return {
        itens, grupos, totalCidade: daCidade.length,
        opGrupos: [...opGrupos].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "pt-BR")),
        total: itens.length,
        agendadas: itens.filter(i => i.agendada).length,
        antigas: itens.filter(i => i.antiga).length,
        reagendadas: itens.filter(i => i.reagendamentos > 0).length,
        assumidas: itens.filter(i => i.assumida).length
    };
}

function backlogHaDias(data) {
    if (!data) return "—";
    const dias = Math.floor((Date.now() - data.getTime()) / 86400000);
    if (dias <= 0) return "hoje";
    return `há ${dias} ${dias === 1 ? "dia" : "dias"}`;
}

function assuntoUnificado(a) {
    return String(a || "—")
        .replace(/\s*\(\d+\)/g, "")
        .replace(/\s*[-–]\s*terceiriza\w*\b/gi, "")
        .replace(/\s+terceiriza\w*\b/gi, "")
        .replace(/\s{2,}/g, " ")
        .trim()
        .toUpperCase() || "—";
}

function backlogAssuntoCurto(a) {
    const s = String(a || "").replace(/\s*\(\d+\)/g, "").trim();
    return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

function backlogCidadeCurta(c) {
    const s = String(c || "—").trim();
    return s.length > 16 ? s.slice(0, 15) + "…" : s;
}

function graficoCidades(cidades) {
    const dados = (cidades || []).slice(0, 15);
    if (!dados.length) return "";

    const W = 820, H = 300, mL = 46, mR = 12, mT = 20, mB = 96;
    const pw = W - mL - mR, ph = H - mT - mB;
    const max = Math.max(...dados.map(d => d.n)) || 1;
    const passo = pw / dados.length;
    const larg = Math.max(10, Math.min(46, passo - 10));
    const base = mT + ph;
    const y = v => mT + ph - (v / max) * ph;

    const ticks = 4;
    const grid = Array.from({ length: ticks + 1 }, (_, k) => {
        const v = Math.round(max * k / ticks);
        const gy = y(v);
        return `<line x1="${mL}" y1="${gy.toFixed(1)}" x2="${W - mR}" y2="${gy.toFixed(1)}" class="graf-grid"/>` +
            `<text x="${mL - 7}" y="${(gy + 3.5).toFixed(1)}" class="graf-ytick" text-anchor="end">${v}</text>`;
    }).join("");

    const colunas = dados.map((d, i) => {
        const cx = mL + passo * i + passo / 2;
        const topo = y(d.n);
        const alt = Math.max(0, base - topo);
        return `
          <g class="graf-col">
            <rect x="${(cx - larg / 2).toFixed(1)}" y="${topo.toFixed(1)}" width="${larg.toFixed(1)}" height="${alt.toFixed(1)}" rx="4" class="graf-barra"><title>${escaparHtml(d.cidade)}: ${d.n} em aberto</title></rect>
            <text x="${cx.toFixed(1)}" y="${(topo - 5).toFixed(1)}" class="graf-valor" text-anchor="middle">${d.n}</text>
            <text x="${cx.toFixed(1)}" y="${H - mB + 16}" class="graf-xtick" text-anchor="end" transform="rotate(-35 ${cx.toFixed(1)} ${H - mB + 16})">${escaparHtml(backlogCidadeCurta(d.cidade))}</text>
          </g>`;
    }).join("");

    return `
        <div class="indicadores-secao-titulo">Cidades com OS em aberto</div>
        <div class="graf-wrap">
          <svg viewBox="0 0 ${W} ${H}" class="graf-svg" role="img" aria-label="OS de campo em aberto por cidade (top ${dados.length})">
            ${grid}
            ${colunas}
          </svg>
        </div>`;
}

const BACKLOG_CARTOES = [
    { id: "total", rotulo: "Total em aberto", filtro: () => true, cor: "#2563eb" },
    { id: "agendadas", rotulo: "Agendadas", filtro: i => i.agendada, cor: "#16a34a" },
    { id: "reagendadas", rotulo: "Reagendadas", filtro: i => i.reagendamentos > 0, cor: "#d97706" },
    { id: "assumidas", rotulo: "Assumidas", filtro: i => i.assumida, cor: "#7c3aed" },
    { id: "antigas", rotulo: `+${BACKLOG_DIAS_ANTIGA} dias em aberto`, filtro: i => i.antiga, cor: "#dc2626" }
];

function desenharBacklog(model) {
    const alvo = document.getElementById("agendaAbertoConteudo");
    if (!alvo) return;

    if (!model || !model.total) {
        alvo.innerHTML = `<div class="ixc-vazio"><p>Nenhuma OS de campo em aberto${model && model.capturadoEm ? "" : ", ou a tabela ainda não foi populada pelo robô"}.</p></div>`;
        return;
    }

    const todas = agendaTodasCache;
    const cidadesSel = todas ? todas.cidades : model.cidades;
    if (backlogCidade && !cidadesSel.some(c => c.cidade === backlogCidade)) backlogCidade = "";

    const rec = recorteBacklog(model);
    const sufixo = backlogCidade ? ` · ${escaparHtml(backlogCidade)}` : "";

    const opcoes = `<option value="">Todas as cidades (${(todas ? todas.itens.length : model.total).toLocaleString("pt-BR")})</option>` +
        cidadesSel.map(c => `<option value="${escaparHtml(c.cidade)}"${c.cidade === backlogCidade ? " selected" : ""}>${escaparHtml(c.cidade)} (${c.n.toLocaleString("pt-BR")})</option>`).join("");
    const filtroCidade = `
        <div class="backlog-filtro">
            <label for="backlogCidadeSel">Cidade:</label>
            <select id="backlogCidadeSel" class="backlog-cidade-sel">${opcoes}</select>
            ${backlogCidade ? `<button type="button" class="backlog-limpar" id="backlogLimpar" title="Limpar filtro">✕</button>` : ""}
        </div>`;

    const valor = { total: rec.total, agendadas: rec.agendadas, reagendadas: rec.reagendadas, assumidas: rec.assumidas, antigas: rec.antigas };
    const kpis = BACKLOG_CARTOES.map(c => `
        <button type="button" class="stat-tile stat-tile-link backlog-tile" data-backlog-cartao="${c.id}" style="border-left:3px solid ${c.cor}">
            <div class="stat-label">${c.rotulo}</div>
            <div class="stat-valor">${valor[c.id].toLocaleString("pt-BR")}</div>
        </button>`).join("");

    const ehGrupo = backlogTemGrupos() && !backlogGrupo;
    const nomeCard = a => ehGrupo ? a : backlogAssuntoCurto(a);
    const dicaCard = g => ehGrupo ? [...new Set(g.oss.map(o => backlogAssuntoCurto(o.assunto)))].join(" · ") : g.assunto;
    const sufCampo = sufixo + (backlogGrupo ? ` · ${escaparHtml(backlogGrupo)}` : "");
    const filtroAssunto = rec.opGrupos.length ? `
        <div class="backlog-filtro">
            <label for="backlogGrupoSel">Assunto:</label>
            <select id="backlogGrupoSel" class="backlog-cidade-sel">
                <option value="">Todos os assuntos (${rec.totalCidade.toLocaleString("pt-BR")})</option>
                ${rec.opGrupos.map(([g, n]) => `<option value="${escaparHtml(g)}"${g === backlogGrupo ? " selected" : ""}>${escaparHtml(g)} (${n.toLocaleString("pt-BR")})</option>`).join("")}
            </select>
            ${backlogGrupo ? `<button type="button" class="backlog-limpar" id="backlogGrupoLimpar" title="Limpar filtro">✕</button>` : ""}
        </div>` : "";
    const cards = rec.grupos.map((g, i) => `
        <button type="button" class="cop-assunto-card" data-backlog-assunto="${i}" title="${escaparHtml(dicaCard(g))}">
            <span class="cop-assunto-nome">${escaparHtml(nomeCard(g.assunto))}</span>
            <span class="cop-assunto-num">${g.total.toLocaleString("pt-BR")}</span>
            <span class="cop-assunto-sub">mais antiga ${escaparHtml(backlogHaDias(g.maisAntiga))}</span>
        </button>`).join("");

    const todasItens = todas ? (backlogCidade ? todas.itens.filter(i => (i.cidade || "—") === backlogCidade) : todas.itens) : null;
    alvo.innerHTML = `
        ${filtroCidade}
        ${todasItens ? htmlTodasAbertas(todasItens, sufixo) : ""}
        <h3 class="todas-campo-tit" style="margin:28px 0 4px;padding-top:16px;border-top:1px solid var(--cor-borda)">OS de campo (roteiro dos técnicos)${sufCampo}</h3>
        <p class="resumo-filtro">Só as OS que vão para a rua — sem recolhimento, rompimento, VoIP, portabilidade e os assuntos que não são de campo.</p>
        ${filtroAssunto}
        <div class="kpi-row">${kpis}</div>
        <div class="indicadores-secao-titulo">Em aberto por ${ehGrupo ? "grupo de assunto" : "assunto"}${sufCampo}</div>
        <div class="cop-assuntos">${cards}</div>
        <div class="indicadores-secao-titulo">Bairros em aberto${sufCampo}</div>
        <div id="backlogBairros"><p class="resumo-filtro">Conferindo os bairros com o mapa de regiões…</p></div>
        ${graficoCidades(model.cidades)}`;

    desenharBairrosBacklog(rec.itens, sufCampo);
    if (todasItens) ligarTodasAbertas(alvo, todasItens, sufixo);

    const sel = alvo.querySelector("#backlogCidadeSel");
    if (sel) sel.addEventListener("change", () => { backlogCidade = sel.value; desenharBacklog(model); });
    alvo.querySelector("#backlogLimpar")?.addEventListener("click", () => { backlogCidade = ""; desenharBacklog(model); });
    const selG = alvo.querySelector("#backlogGrupoSel");
    if (selG) selG.addEventListener("change", () => { backlogGrupo = selG.value; desenharBacklog(model); });
    alvo.querySelector("#backlogGrupoLimpar")?.addEventListener("click", () => { backlogGrupo = ""; desenharBacklog(model); });

    alvo.querySelectorAll("[data-backlog-cartao]").forEach(botao =>
        botao.addEventListener("click", () => {
            const c = BACKLOG_CARTOES.find(x => x.id === botao.dataset.backlogCartao);
            abrirPopupBacklog(c.rotulo + sufCampo, rec.itens.filter(c.filtro));
        }));
    alvo.querySelectorAll("[data-backlog-assunto]").forEach(botao =>
        botao.addEventListener("click", () => {
            const g = rec.grupos[+botao.dataset.backlogAssunto];
            abrirPopupBacklog(nomeCard(g.assunto) + sufCampo, g.oss);
        }));
}

let backlogMapaIdx = null;
let backlogSoBairrosEstranhos = false;
let backlogHistorico = null;

const BACKLOG_BAIRRO_COMUM = 5;

async function mapaBairrosBacklog() {
    if (backlogMapaIdx) return backlogMapaIdx;
    if (typeof carregarRegioesMapaCalor === "function") backlogMapaIdx = (await carregarRegioesMapaCalor()).idx;
    return backlogMapaIdx;
}

function chaveGrafiaBairro(nome) {
    return Motor.norm(nome).replace(/\(.*?\)/g, " ")
        .replace(/(^|\s)(jardim|jd|parque|pq|vila|vl|loteamento|lot|condominio|cond|bairro|residencial)\.?(?=\s|$)/g, " ")
        .replace(/(^|\s)(de|da|do|das|dos)(?=\s|$)/g, " ")
        .replace(/[^a-z0-9]/g, "");
}

function historicoBairrosBacklog() {
    const ordens = APP?.dados?.ordens;
    if (!ordens || !ordens.size) return null;
    if (backlogHistorico && backlogHistorico.tamanho === ordens.size) return backlogHistorico.porCidade;
    const porCidade = new Map();
    for (const o of ordens.values()) {
        const nome = String(o.bairroOriginal ?? o.bairro ?? "").trim();
        const chave = chaveGrafiaBairro(nome);
        if (!chave) continue;
        const cidade = Motor.norm(o.cidade);
        if (!porCidade.has(cidade)) porCidade.set(cidade, new Map());
        const bairros = porCidade.get(cidade);
        if (!bairros.has(chave)) bairros.set(chave, { total: 0, grafias: new Map() });
        const b = bairros.get(chave);
        b.total++;
        const g = Motor.norm(nome);
        if (!b.grafias.has(g)) b.grafias.set(g, { nome, n: 0 });
        b.grafias.get(g).n++;
    }
    backlogHistorico = { tamanho: ordens.size, porCidade };
    return porCidade;
}

function situacaoBairroBacklog(hist, idx, cidade, bairro) {
    const nome = String(bairro || "").trim();
    if (!nome) return { tipo: "branco" };
    const chave = chaveGrafiaBairro(nome);
    const daCidade = hist?.get(Motor.norm(cidade))?.get(chave);
    const qtd = daCidade?.total ?? 0;
    const loc = idx ? Motor.localizarNoMapa(idx, cidade, nome, null, null) : null;
    const regiao = loc && loc.lat != null && Motor.norm(loc.regiao.cidade) === Motor.norm(cidade) ? loc.regiao.nome : null;

    if (qtd >= BACKLOG_BAIRRO_COMUM || regiao) {
        const maisUsada = daCidade ? [...daCidade.grafias.values()].sort((a, b) => b.n - a.n)[0] : null;
        const minha = daCidade?.grafias.get(Motor.norm(nome))?.n ?? 0;
        if (maisUsada && Motor.norm(maisUsada.nome) !== Motor.norm(nome) && maisUsada.n >= BACKLOG_BAIRRO_COMUM && minha < maisUsada.n / 5) {
            return { tipo: "variacao", qtd, regiao, comoCostuma: maisUsada.nome };
        }
        return { tipo: "comum", qtd, regiao };
    }
    if (qtd > 0) return { tipo: "raro", qtd, regiao };

    let outra = null;
    for (const [c, bairros] of hist ?? []) {
        if (c === Motor.norm(cidade)) continue;
        const b = bairros.get(chave);
        if (b && b.total >= BACKLOG_BAIRRO_COMUM && (!outra || b.total > outra.qtd)) {
            outra = { cidade: c, qtd: b.total };
        }
    }
    if (outra) return { tipo: "outra-cidade", qtd: 0, cidadeOutra: nomeCidadeHistorico(outra.cidade), qtdOutra: outra.qtd };
    return { tipo: "novo", qtd: 0 };
}

function nomeCidadeHistorico(cidadeNorm) {
    for (const o of APP?.dados?.ordens?.values?.() ?? []) if (Motor.norm(o.cidade) === cidadeNorm) return o.cidade;
    return cidadeNorm;
}

const SITUACAO_BAIRRO_BACKLOG = {
    branco: { rotulo: "Bairro em branco", estranho: true, ordem: 0 },
    "outra-cidade": { rotulo: "Bairro de outra cidade", estranho: true, ordem: 1 },
    novo: { rotulo: "Nunca apareceu", estranho: true, ordem: 2 },
    raro: { rotulo: "Raro na cidade", estranho: true, ordem: 3 },
    variacao: { rotulo: "Escrito diferente", estranho: true, ordem: 4 },
    comum: { rotulo: "Comum", estranho: false, ordem: 9 }
};

async function desenharBairrosBacklog(itens, sufixo) {
    const alvo = document.getElementById("backlogBairros");
    if (!alvo) return;
    let idx = null;
    try { idx = await mapaBairrosBacklog(); } catch (e) { console.warn("Mapa de regiões:", e); }
    if (!document.body.contains(alvo)) return;
    const hist = historicoBairrosBacklog();

    const grupos = new Map();
    for (const o of itens) {
        const cidade = o.cidade || "—";
        const nome = String(o.bairroOriginal ?? "").trim();
        const chave = `${cidade}|${nome}`;
        if (!grupos.has(chave)) grupos.set(chave, { cidade, nome, oss: [] });
        grupos.get(chave).oss.push(o);
    }
    const lista = [...grupos.values()];
    for (const g of lista) g.situacao = situacaoBairroBacklog(hist, idx, g.cidade, g.nome);

    const estranhos = lista.filter(g => SITUACAO_BAIRRO_BACKLOG[g.situacao.tipo].estranho);
    const visiveis = (backlogSoBairrosEstranhos ? estranhos : lista)
        .sort((a, b) => SITUACAO_BAIRRO_BACKLOG[a.situacao.tipo].ordem - SITUACAO_BAIRRO_BACKLOG[b.situacao.tipo].ordem
            || b.oss.length - a.oss.length || a.cidade.localeCompare(b.cidade, "pt-BR") || a.nome.localeCompare(b.nome, "pt-BR"));
    const osEstranhas = estranhos.reduce((s, g) => s + g.oss.length, 0);

    const detalhe = g => {
        const s = g.situacao;
        const partes = [];
        if (s.tipo === "outra-cidade") partes.push(`comum em <strong>${escaparHtml(s.cidadeOutra)}</strong> (${s.qtdOutra} OS)`);
        else if (s.tipo === "variacao") partes.push(`costuma vir como <strong>${escaparHtml(s.comoCostuma)}</strong>`);
        else if (s.tipo !== "branco" && s.tipo !== "novo") partes.push(`${s.qtd.toLocaleString("pt-BR")} OS no histórico`);
        if (s.regiao) partes.push(`região ${escaparHtml(s.regiao)}`);
        return partes.length ? partes.join(" · ") : '<span class="clientes-cto-vazio">—</span>';
    };
    const linhas = visiveis.map((g, i) => {
        const sit = SITUACAO_BAIRRO_BACKLOG[g.situacao.tipo];
        return `
            <tr class="ixc-os-click" data-bk-bairro="${i}" title="Ver as OS deste bairro">
                <td>${escaparHtml(g.cidade)}</td>
                <td><strong>${g.nome ? escaparHtml(g.nome) : '<span class="clientes-cto-vazio">(em branco)</span>'}</strong></td>
                <td>${g.oss.length.toLocaleString("pt-BR")}</td>
                <td>${detalhe(g)}</td>
                <td>${sit.estranho ? `<span class="ctos-status pendente">⚠ ${sit.rotulo}</span>` : `<span class="ctos-status">${sit.rotulo}</span>`}</td>
            </tr>`;
    }).join("");

    alvo.innerHTML = `
        <div class="backlog-filtro">
            <span class="resumo-filtro">${lista.length.toLocaleString("pt-BR")} bairros com OS em aberto · <strong>${estranhos.length.toLocaleString("pt-BR")} fora do normal</strong> (${osEstranhas.toLocaleString("pt-BR")} OS)${hist ? "" : " — histórico de OS ainda não carregado, conferência só pelo mapa de regiões"}</span>
            <label class="backlog-so-estranhos"><input type="checkbox" id="backlogSoEstranhos"${backlogSoBairrosEstranhos ? " checked" : ""}> Só os fora do normal</label>
        </div>
        ${visiveis.length ? `
        <div class="tabela-scroll">
            <table class="tabela-alertas">
                <thead><tr><th>Cidade</th><th>Bairro (como está na OS)</th><th>OS em aberto</th><th>Histórico / mapa</th><th>Situação</th></tr></thead>
                <tbody>${linhas}</tbody>
            </table>
        </div>` : '<p class="alerta-vazio">Nenhum bairro fora do normal.</p>'}`;

    alvo.querySelector("#backlogSoEstranhos")?.addEventListener("change", e => {
        backlogSoBairrosEstranhos = e.target.checked;
        desenharBairrosBacklog(itens, sufixo);
    });
    alvo.querySelectorAll("[data-bk-bairro]").forEach(tr =>
        tr.addEventListener("click", () => {
            const g = visiveis[+tr.dataset.bkBairro];
            abrirPopupBacklog(`${g.nome || "(bairro em branco)"} · ${g.cidade}`, g.oss);
        }));
}

// 26/11 (usuário): alertas tirados das mensagens da OS — "cliente pediu dia tal", "só pode sábado", "só à tarde"…
const _bkTxt = t => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const _bkSistema = m => !m || /^(ordem|o\.s\.?|os) (assumida|aberta|encaminhada|finalizada|executada)|^altera[cç][aã]o de (setor|dados)|^ajuste de setor|^chamado aberto|^agendamento de ordem de servi|^encaixado na agenda|^processo:|^pr[eé] agendamento|iniciou o deslocamento/i.test(String(m).trim());
const _BK_DIAS = { segunda: "segunda", terca: "terça", quarta: "quarta", quinta: "quinta", sexta: "sexta", sabado: "sábado", domingo: "domingo" };
const _BK_PEDIU = /(cliente|titular|responsavel)[^.;]{0,40}(pediu|pede|solicitou|solicita|prefere|preferiu|quer|optou|so pode|pode somente|pode apenas|marcou|remarcou|reagendou)|a pedido d[oa] (cliente|titular)|(conforme|por) solicitacao d[oa] cliente|(solicitou|pediu|prefere|preferiu|optou)[^.;]{0,30}(reagend|remarc|para o dia|pra o dia|para dia|pra dia|para (segunda|terca|quarta|quinta|sexta|sabado|domingo))/;
const _BK_REGRAS = [
    { rot: "Só fim de semana", cls: "alerta", re: /(so|somente|apenas)\s(\S+\s){0,4}(sabado|domingo|fim de semana|final de semana|finais de semana)/ },
    { rot: "Só à tarde", cls: "hora", re: /(so|somente|apenas|prefere|pode|consegue|estara)\s(\S+\s){0,4}(a|na|de|pela|parte da)\s+tarde|(turno|periodo) da tarde/ },
    { rot: "Só de manhã", cls: "hora", re: /(so|somente|apenas|prefere|pode|consegue|estara)\s(\S+\s){0,4}(a|na|de|pela|parte da)\s+manha|(turno|periodo) da manha/ },
    { rot: "Horário pedido", cls: "hora", re: /(pediu|solicitou|prefere|pode|so pode|disponivel|disponibilidade|consegue|estara|confirmad\w*)[^.;]{0,40}((a partir|apos|depois|antes)\s+d[aeo]s?\s+\d{1,2}\s*(h|:|hs|hrs|horas)|(as|para as)\s+\d{1,2}(:\d\d)?\s*(h|hs|hrs|horas))/ },
    { rot: "Só ligação", cls: "contato", re: /(so|somente|apenas)\s(\S+\s){0,3}(por\s)?(ligacao|ligar|telefone|chamada)|nao (tem|usa|possui) (whats|zap|wpp)/ },
    { rot: "Ligar antes", cls: "contato", re: /(ligar|ligacao|contato|avisar)\s(\S+\s){0,3}antes|antes de (ir|sair|chegar|passar)/ },
    { rot: "Urgência", cls: "alerta", re: /urgen|trabalha em casa|home ?office/ },
    { rot: "Cliente ausente", cls: "alerta", re: /cliente (nao interagiu|ausente|nao atendeu|nao respondeu|nao estava)|ninguem (atendeu|no local|em casa)|nao (havia|tinha) ninguem|sem retorno do cliente/ },
    { rot: "Viajando", cls: "alerta", re: /viaj(ando|ou|ara|ar)|em viagem/ },
    { rot: "Vai avisar", cls: "contato", re: /(vai|ira) (avisar|retornar|entrar em contato)|aguardar (o )?(retorno|contato) do cliente/ }
];
function alertasDaOsBacklog(eventos) {
    const achou = new Map();
    const msgs = (eventos || []).filter(e => !_bkSistema(e.msg)).sort((a, b) => (b.data || 0) - (a.data || 0));
    for (const e of msgs) {
        const t = _bkTxt(e.msg);
        // pediu um dia: "dia 28", "dia 28/11", "para sábado"…
        if (!achou.has("pediu") && _BK_PEDIU.test(t)) {
            const d = t.match(/\bdia (\d{1,2})(?:\/(\d{1,2}))?\b/) || t.match(/\b(\d{1,2})\/(\d{1,2})\b/);
            const sem = t.match(/\b(segunda|terca|quarta|quinta|sexta|sabado|domingo)\b/);
            const rot = d ? `Pediu dia ${d[1].padStart(2, "0")}${d[2] ? "/" + d[2].padStart(2, "0") : ""}` : sem ? `Pediu ${_BK_DIAS[sem[1]]}` : null;
            if (rot) achou.set("pediu", { rot, cls: "alerta", fonte: e.msg, data: e.data });
        }
        for (const r of _BK_REGRAS) if (!achou.has(r.rot) && r.re.test(t)) achou.set(r.rot, { ...r, fonte: e.msg, data: e.data });
    }
    return [...achou.values()].slice(0, 4);
}
function htmlAlertasBacklog(eventos) {
    return alertasDaOsBacklog(eventos).map(a => {
        const quando = a.data ? a.data.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }) + " " : "";
        return `<span class="bk-alerta bk-alerta-${a.cls}" title="${escaparHtml(quando + String(a.fonte || "").slice(0, 300))}">⚠ ${escaparHtml(a.rot)}</span>`;
    }).join("");
}
(function estiloAlertasBacklog() {
    if (document.getElementById("estilo-bk-alerta")) return;
    const s = document.createElement("style"); s.id = "estilo-bk-alerta";
    s.textContent = `.bk-alertas{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}
.bk-alerta{display:inline-block;padding:1px 8px;border-radius:999px;font-size:.72rem;font-weight:600;background:#fef3c7;color:#92400e;border:1px solid #fcd34d}
.bk-alerta-hora{background:#e0f2fe;color:#075985;border-color:#7dd3fc}
.bk-alerta-contato{background:#ede9fe;color:#5b21b6;border-color:#c4b5fd}
@media (prefers-color-scheme:dark){.bk-alerta{background:#451a03;color:#fde68a;border-color:#92400e}.bk-alerta-hora{background:#082f49;color:#bae6fd;border-color:#075985}.bk-alerta-contato{background:#2e1065;color:#ddd6fe;border-color:#5b21b6}}`;
    document.head.appendChild(s);
})();

function abrirPopupBacklog(titulo, oss, subtitulo = "OS de campo em aberto", fonte = agendaBacklogCache) {
    fecharPopupBacklog();
    // 26/11: da mais antiga (abertura) para a mais nova
    const lista = [...oss].sort((a, b) => ((a.abertura ? a.abertura.getTime() : Infinity) - (b.abertura ? b.abertura.getTime() : Infinity)) || String(a.id).localeCompare(String(b.id))).slice(0, BACKLOG_TETO);
    const linhas = lista.map(o => {
        const alertas = htmlAlertasBacklog(fonte?.eventosPorOs?.[String(o.id)]);
        const tagAg = o.fechamento
            ? `<span class="escala-tag">✓ finalizada ${o.fechamento.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}</span>`
            : o.agendada && o.agendamento
            ? `<span class="escala-tag ixc-data">📅 ${o.agendamento.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}</span>`
            : `<span class="escala-tag">sem agendamento</span>`;
        const tagAntiga = o.antiga ? `<span class="escala-tag ixc-data-vencida">${escaparHtml(backlogHaDias(o.abertura))}</span>` : "";
        return `
          <li class="ixc-os ixc-os-click" data-bk-os="${escaparHtml(String(o.id))}" title="Ver a ordem completa">
            <div class="ixc-os-linha"><span class="ixc-os-cliente">#${escaparHtml(String(o.id))} · ${escaparHtml(o.cliente || "—")}</span>${tagAg}</div>
            <div class="ixc-os-sub">${escaparHtml(o.cidade || "—")}${(o.bairroOriginal || o.bairro) ? " · " + escaparHtml(o.bairroOriginal || o.bairro) : ""} · ${escaparHtml(ixcAssuntoCurto ? ixcAssuntoCurto(o.assunto) : (o.assunto || "—"))}${o.abertura ? ` · aberta ${o.abertura.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}` : ""} ${tagAntiga}</div>
            ${alertas ? `<div class="bk-alertas">${alertas}</div>` : ""}
          </li>`;
    }).join("");

    const fundo = document.createElement("div");
    fundo.className = "ixc-popup-fundo backlog-popup-fundo";
    fundo.innerHTML = `
      <div class="ixc-popup" role="dialog" aria-modal="true" aria-label="${escaparHtml(titulo)}">
        <div class="ixc-popup-topo">
          <div><h2>${escaparHtml(titulo)} <span class="escala-pilula">${oss.length.toLocaleString("pt-BR")} OS</span></h2><p>${escaparHtml(subtitulo)}${oss.length > BACKLOG_TETO ? ` — mostrando as ${BACKLOG_TETO} mais antigas` : ""}</p></div>
          <button type="button" class="ixc-popup-fechar" aria-label="Fechar">✕</button>
        </div>
        <div class="ixc-popup-corpo">${lista.length ? `<ul class="ixc-lista">${linhas}</ul>` : '<p class="alerta-vazio">Nenhuma OS aqui.</p>'}</div>
      </div>`;
    // na tela aberta (o relatório "OS de campo em aberto" fica na aba Ordens desde 23/11)
    (document.querySelector("#secao-agenda-agendadas.ativa") || document.getElementById("secao-agenda-hoje") || document.body).appendChild(fundo);
    document.body.classList.add("ixc-popup-aberto");
    fundo.addEventListener("click", e => { if (e.target === fundo) fecharPopupBacklog(); });
    fundo.querySelector(".ixc-popup-fechar").addEventListener("click", fecharPopupBacklog);
    fundo.querySelectorAll("[data-bk-os]").forEach(li =>
        li.addEventListener("click", () => abrirTimelineIxc(li.dataset.bkOs, fonte)));
    fundo.querySelector(".ixc-popup-fechar").focus();
}

function fecharPopupBacklog() {
    document.querySelector(".backlog-popup-fundo")?.remove();
    if (!document.querySelector(".ixc-popup-fundo")) document.body.classList.remove("ixc-popup-aberto");
}

async function renderizarAgendaBacklog(forcar = false) {
    const alvo = document.getElementById("agendaAbertoConteudo");
    if (!alvo || agendaBacklogCarregando) return;
    if (agendaBacklogCache && agendaTodasCache && !forcar) { desenharBacklog(agendaBacklogCache); return; }

    agendaBacklogCarregando = true;
    alvo.innerHTML = `<div class="ixc-vazio"><p>Carregando o que está em aberto…</p></div>`;
    try {
        const linhas = typeof buscarOsPendentesCacheado === "function" ? await buscarOsPendentesCacheado() : [];
        agendaBacklogCache = montarBacklog(linhas);
        agendaTodasCache = montarTodasAbertas(linhas);
        desenharBacklog(agendaBacklogCache);
    } catch (erro) {
        console.error("Backlog em aberto:", erro);
        alvo.innerHTML = `<div class="ixc-vazio"><p>Não consegui carregar. ${escaparHtml(erro.message || "")}</p></div>`;
    } finally {
        agendaBacklogCarregando = false;
    }
}
