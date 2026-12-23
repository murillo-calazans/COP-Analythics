// Gestão de Ordens > Pré-agendamento (30/11/2026): programação do dia seguinte das terceiras (Technomais / Conect Veloz).
// O robô (C:\cop-robo\programacao) grava a proposta às 16h30 na tabela programacao_propostas (database/programacao_propostas.sql).
// Aqui: lista por terceira > área, Manter/Retirar, hora, vagas (Recalcular), + OS e "Começar agendamento"
// (status 'aprovada'). O bot lê o pedido em até ~20 s e o robô grava no IXC; no fim volta 'feita' + resultado.
// Reparo pós-instalação: bloco próprio, NÃO ocupa vaga. Escrever: admin/editor (RLS). Sem realtime: confere o
// status a cada 15 s enquanto a aba está aberta (só 2 colunas, para não gastar egress).
// 22/12 (Murillo: "quando coloco para recalcular proposta, demora muito, tem como colocar uma barra de progresso?"):
// barra em 3 etapas (pedido → fila do robô → robô calculando) para Recalcular e Gerar proposta agora. O robô grava a etapa
// na coluna progresso (database/programacao_progresso.sql) sem mexer em atualizado_em; enquanto espera, confere a cada
// 10 s só status/atualizado_em/progresso e a barra anda sozinha entre as conferências. Sem a coluna: barra pelo tempo.
// 23/12 (v11, Murillo: "não quero nada perdido na agenda"): seção "➡️ Não cabem" por terceira (reagendarCop tipo semVaga, Manter/Retirar),
// "✋ Sem nova data – COP combina" (naoCabem sem reagendar), avisos do robô, excedente da área, botão com a contagem e, depois do OK,
// a lista de contato (reagendadasSemVaga / naoReagendadas / semDataContato). Sem esses campos (robô antigo) a tela fica como antes.
// 23/12 (v12, Murillo: "já travar as vagas de dois dias para frente pensando nas ordens que não serão feitas"; aprovação 60 do robô):
// bloco "🔒 Vagas travadas" (P.travas: dia, terceira, area, n, taxa, programadas, capacidade, ocupadas, livres, reagendadas), selo na
// área (a.reagSemVaga), chip na já marcada (i.reagSemVaga = "dd/mm") e Retirar = D+2 ou o próximo dia com vaga (i.retiradaPara).
(function () {
    "use strict";

    const TABELA = "programacao_propostas";
    const SEC = "secao-agenda-preagendamento";
    const HORAS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
    const DIAS = ["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SÁB"];
    const STATUS = {
        revisao: ["Aguardando revisão", ""], aprovada: ["Pedido enviado – aguardando o robô", "vai"], na_fila: ["Na fila do robô", "vai"],
        executando: ["Robô agendando no IXC…", "vai"], feita: ["Gravado no IXC", "ok"], recalcular: ["Recalculando – aguardando o robô", "vai"],
        recalculando: ["Robô recalculando a proposta…", "vai"], erro: ["Erro – ver com o COP", "erro"],
        gerar: ["Pedido enviado – aguardando o robô", "vai"], gerando: ["Robô montando a proposta…", "vai"]
    };
    const estado = { linhas: [], dia: null, reg: null, aba: 0, escolhas: null, caps: {}, abertos: new Set(), editando: new Set(), aviso: null, timer: null, carregando: false, semProg: false, relogio: null };
    // 22/12: barra de progresso do Recalcular / Gerar proposta agora
    const ESPERA = ["recalcular", "recalculando", "gerar", "gerando"];
    const emEspera = r => !!r && ESPERA.includes(r.status);
    const PASSOS = [5, 25, 45, 70, 82, 90, 97, 100];   // etapas que o robô grava (proposta.js)
    const mmss = ms => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
    function calcProg(r) {
        const agora = Date.now(), t0 = r.pedido_em ? new Date(r.pedido_em).getTime() : agora;
        const p = r.progresso && r.progresso.em && new Date(r.progresso.em).getTime() >= t0 - 20000 ? r.progresso : null;
        const anda = (base, teto, desde, tipico) => base + (teto - base) * (1 - Math.exp(-Math.max(0, agora - desde) / (tipico * 1000)));
        if (p) {   // etapa 3: o robô está calculando (etapa real gravada por ele)
            const prox = PASSOS.find(x => x > p.pct) || 100;
            const robo = anda(p.pct, prox - 1, new Date(p.em).getTime(), 8);
            return { etapa: 3, pct: 50 + robo / 2, txt: p.txt || "Robô calculando", decorrido: agora - t0 };
        }
        if (r.status === "recalcular" || r.status === "gerar")   // etapa 1: o bot confere os pedidos a cada 40 s
            return { etapa: 1, pct: anda(2, 12, t0, 30), txt: "Pedido enviado – esperando o robô pegar (ele confere a cada 40 s)", decorrido: agora - t0 };
        const t1 = r.atualizado_em ? Math.max(t0, new Date(r.atualizado_em).getTime()) : t0;   // etapa 2: na fila do robô
        return { etapa: 2, pct: anda(12, 48, t1, 90), txt: "Na fila do robô – ele termina a coleta do IXC que está fazendo e já começa", decorrido: agora - t0 };
    }
    function htmlProgresso(r) {
        if (!emEspera(r)) return "";
        const g = calcProg(r), nomes = ["Pedido enviado", "Na fila do robô", "Calculando", "Pronto"];
        const demora = g.decorrido > 10 * 60000 ? `<div class="pa-prog-al">⚠️ Está demorando mais que o normal – o robô pode estar ocupado ou o IXC lento. A barra continua sozinha; se passar de 20 min, avise o COP.</div>` : "";
        return `<div class="pa-prog" id="paProg" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(g.pct)}" aria-label="Progresso do recálculo">
            <div class="pa-prog-top"><b>${r.status.startsWith("rec") ? "Recalculando a proposta" : "Montando a proposta"}</b><span class="pa-prog-pct">${Math.round(g.pct)}%</span></div>
            <div class="pa-prog-trilho"><i style="width:${g.pct.toFixed(1)}%"></i></div>
            <div class="pa-prog-txt">${esc(g.txt)}</div>
            <div class="pa-prog-passos">${nomes.map((n, k) => `<span class="${k + 1 < g.etapa ? "feito" : k + 1 === g.etapa ? "agora" : ""}">${k + 1 < g.etapa ? "✓ " : ""}${n}</span>`).join("")}
                <span class="pa-prog-tempo">${mmss(g.decorrido)} · costuma levar 1 a 5 min</span></div>${demora}</div>`;
    }
    // só a barra (sem redesenhar a tela) – 1x/s enquanto espera
    function tiqueBarra() {
        const el = $("paProg");
        if (!el || !emEspera(estado.reg)) { clearInterval(estado.relogio); estado.relogio = null; return; }
        el.outerHTML = htmlProgresso(estado.reg);
    }
    function ligarRelogio() { if (emEspera(estado.reg) && !estado.relogio) estado.relogio = setInterval(tiqueBarra, 1000); }
    const $ = id => document.getElementById(id);
    const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const hh = h => String(Math.floor(h)).padStart(2, "0") + "h" + (h % 1 ? "30" : "");
    const podeEditar = () => typeof podeEditarOperacao === "function" ? podeEditarOperacao() : (typeof ehAdmin === "function" && ehAdmin());
    const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    // 02/12: botão "Gerar proposta agora" — próximo dia útil (amanhã; domingo pula p/ segunda), igual ao robô (comum.js diaAlvo)
    const proximoDiaISO = () => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + 1); if (d.getDay() === 0) d.setDate(d.getDate() + 1);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    const rotuloDia = iso => `${DIAS[new Date(iso + "T12:00").getDay()]} ${iso.slice(8)}/${iso.slice(5, 7)}`;
    function htmlBotaoGerar() {
        if (!podeEditar()) return "";
        const alvo = proximoDiaISO(), l = estado.linhas.find(x => x.dia === alvo);
        if (l && !["revisao", "erro", "gerar", "gerando"].includes(l.status)) return "";
        if (estado.confirmar === "gerar") return `<span class="pa-sub">Refazer a proposta de ${rotuloDia(alvo)}? As escolhas feitas aqui se perdem.</span>
            <button class="pa-btn" data-acao="gerar-ok">Sim, gerar de novo</button><button class="pa-btn" data-acao="nao">Não</button>`;
        return `<button class="pa-btn" data-acao="gerar">${l ? "↻ Gerar de novo" : "⚡ Gerar proposta agora"} (${rotuloDia(alvo)})</button>`;
    }
    async function gerarProposta() {
        estado.confirmar = null;
        const alvo = proximoDiaISO();
        const { error } = await supabaseClient.rpc("pedir_proposta", { p_dia: alvo });
        if (error) { estado.aviso = { texto: "Não consegui pedir a proposta: " + (error.message || error), erro: true }; return desenhar(); }
        estado.dia = alvo;
        estado.aviso = null;   // 22/12: a barra de progresso explica o andamento
        await recarregar(); vigiar();
    }
    // 21/12: "Retirar" numa já marcada = o robô reagenda para D+2 (mesma terceira, filial da área). Domingo pula, igual ao robô (comum.js diaAlvo).
    const diaD2 = iso => { const d = new Date(iso + "T12:00"); for (let k = 0; k < 2; k++) { d.setDate(d.getDate() + 1); if (d.getDay() === 0) d.setDate(d.getDate() + 1); } return d; };
    const rotuloD2 = iso => { const d = diaD2(iso); return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`; };
    // resultado do robô para a já marcada retirada (resultado.porOs: "ok" = reagendada; texto = motivo da falha)
    const resJa = i => (i.ja && estado.reg?.resultado?.porOs?.[i.id]) || "";
    const chaveCap = (t, a) => `${t.nome}|${a.nome}`;
    const ehPos = i => !!(i.pos || /REPARO P[OÓ]S/i.test(i.assunto || ""));
    // 23/12 (Murillo: "não quero nada perdido na agenda... caso esteja perdido, reagende para outro dia com uma mensagem informando
    // que não tinham vagas disponíveis"): o robô manda em t.reagendarCop (tipo "semVaga") as OS que não cabem no dia, já com o dia
    // com vaga; P.naoCabem traz todas (acao "reagendar" | "contato") com fones e histórico; P.avisos e P.textoNaoCabem (texto pronto).
    // Proposta antiga (sem esses campos) continua igual.
    const svDe = t => (t.reagendarCop || []).filter(r => r.tipo === "semVaga");
    const diaCurto = br => { const m = /^(\d\d)\/(\d\d)\/(\d{4})/.exec(String(br || "")); if (!m) return String(br || "").slice(0, 5);
        return `${DIAS[new Date(`${m[3]}-${m[2]}-${m[1]}T12:00`).getDay()]} ${m[1]}/${m[2]}`; };
    // vai ser reagendada com o OK: não feita, não tirada no site, não resolvida numa execução anterior
    const svVai = r => !r.feito && estado.reg?.resultado?.porOs?.[r.id] !== "ok" && estado.escolhas.itens[r.id]?.manter !== false;
    const svConta = P => (P.terceiras || []).reduce((s, t) => s + svDe(t).filter(svVai).length, 0);
    const semAst = s => String(s ?? "").replace(/\*/g, "");
    // 23/12 (v12): vagas travadas no próximo dia útil — só as com trava (n) ou reagendadas para lá
    function htmlTravas(P) {
        const tv = (Array.isArray(P.travas) ? P.travas : []).filter(x => x && (Number(x.n) > 0 || Number(x.reagendadas) > 0));
        if (!tv.length) return "";
        const varias = new Set(tv.map(x => x.terceira)).size > 1;
        const lin = x => {
            const d = /^\d{4}-\d\d-\d\d/.test(String(x.dia || "")) ? `${DIAS[new Date(x.dia + "T12:00").getDay()]} ${x.dia.slice(8, 10)}/${x.dia.slice(5, 7)}` : esc(x.dia || "");
            const partes = [`<b>${Number(x.n) || 0} travada${Number(x.n) === 1 ? "" : "s"}</b> p/ sobras${x.taxa != null ? ` (${esc(x.taxa)}% de ${esc(x.programadas ?? "?")})` : ""}`];
            if (Number(x.reagendadas) > 0) partes.push(`${x.reagendadas} reagendada${x.reagendadas === 1 ? "" : "s"}`);
            return `<div>${d} · ${varias ? esc(x.terceira) + " – " : ""}${esc(x.area)}: ${partes.join(" + ")}`
                + `${x.capacidade != null ? ` · ocupadas ${x.ocupadas ?? "?"}/${esc(x.capacidade)}` : ""}${x.livres != null ? ` · livres ${esc(x.livres)}` : ""}</div>`;
        };
        return `<div class="pa-travas"><div class="pa-travas-cab">🔒 Vagas travadas <span class="pa-sub">– guardadas para o que não for feito em ${esc(String(P.alvoBR || "").slice(0, 5))} e para as reagendadas</span></div>${tv.map(lin).join("")}</div>`;
    }
    const paraRetirada = i => i.retiradaPara ? esc(String(i.retiradaPara).slice(0, 5)) : `${rotuloD2(estado.reg.dia)} ou o próximo dia com vaga`;

    const CSS = `
#${SEC} .pa-topo{ display:flex; flex-wrap:wrap; align-items:center; gap:10px 14px; margin-bottom:14px; }
#${SEC} .pa-sub{ color:var(--cor-texto-suave); font-size:12.5px; }
#${SEC} .pa-status{ font-size:12.5px; font-weight:600; padding:5px 12px; border-radius:99px; background:#eff6ff; border:1px solid #bfdbfe; color:var(--cor-primaria); }
#${SEC} .pa-status.ok{ background:#f0fdf4; border-color:#bbf7d0; color:#16a34a; }
#${SEC} .pa-status.vai{ background:#fffbeb; border-color:#fde68a; color:#b45309; }
#${SEC} .pa-status.erro{ background:#fef2f2; border-color:#fecaca; color:#dc2626; }
html[data-tema="dark"] #${SEC} .pa-status{ background:rgba(59,130,246,.1); border-color:rgba(59,130,246,.3); }
html[data-tema="dark"] #${SEC} .pa-status.ok{ background:rgba(34,197,94,.1); border-color:rgba(34,197,94,.3); color:#4ade80; }
html[data-tema="dark"] #${SEC} .pa-status.vai{ background:rgba(245,158,11,.1); border-color:rgba(245,158,11,.3); color:#fbbf24; }
html[data-tema="dark"] #${SEC} .pa-status.erro{ background:rgba(239,68,68,.1); border-color:rgba(239,68,68,.3); color:#f87171; }
#${SEC} select, #${SEC} input{ font:inherit; color:var(--cor-texto); background:var(--cor-fundo-card); border:1px solid var(--cor-borda); border-radius:8px; padding:6px 8px; }
#${SEC} .pa-btn{ display:inline-flex; align-items:center; gap:6px; padding:7px 12px; border-radius:9px; cursor:pointer; border:1px solid var(--cor-borda);
    background:var(--cor-fundo-card); color:var(--cor-texto); font:inherit; font-size:13px; font-weight:600; white-space:nowrap; }
#${SEC} .pa-btn:hover{ border-color:var(--cor-primaria); }
#${SEC} .pa-btn.prim{ background:var(--cor-primaria); border-color:var(--cor-primaria); color:#fff; }
#${SEC} .pa-btn:disabled{ opacity:.5; cursor:not-allowed; }
#${SEC} .pa-aviso{ margin-bottom:12px; padding:9px 12px; border-radius:10px; font-size:13px; background:#dcfce7; color:#15803d; }
#${SEC} .pa-aviso.erro{ background:#fee2e2; color:#b91c1c; }
html[data-tema="dark"] #${SEC} .pa-aviso{ background:#14391f; color:#86efac; }
html[data-tema="dark"] #${SEC} .pa-aviso.erro{ background:#4a2020; color:#fca5a5; }
#${SEC} .pa-abas{ display:flex; gap:4px; border-bottom:1px solid var(--cor-borda); margin-bottom:14px; }
#${SEC} .pa-aba{ background:none; border:0; border-bottom:3px solid transparent; padding:9px 16px; font:inherit; font-weight:600; color:var(--cor-texto-suave); cursor:pointer; }
#${SEC} .pa-aba.ativa{ color:var(--cor-primaria); border-bottom-color:var(--cor-primaria); }
#${SEC} .pa-aba .n{ font-size:11.5px; background:var(--cor-fundo-elevado); border:1px solid var(--cor-borda); border-radius:99px; padding:1px 8px; margin-left:6px; }
#${SEC} .pa-add{ display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-bottom:14px; }
#${SEC} .pa-add input{ width:150px; }
#${SEC} .pa-card{ background:var(--cor-fundo-card); border:1px solid var(--cor-borda); border-radius:12px; margin-bottom:16px; overflow:hidden; }
#${SEC} .pa-card-cab{ display:flex; align-items:center; gap:12px; padding:12px 16px; border-bottom:1px solid var(--cor-borda); flex-wrap:wrap; }
#${SEC} .pa-card-cab h3{ margin:0; font-size:16px; }
#${SEC} .pa-vagas{ display:flex; align-items:center; gap:8px; font-size:13px; color:var(--cor-texto-suave); }
#${SEC} .pa-vagas input{ width:58px; text-align:center; font-weight:700; padding:4px 6px; }
#${SEC} .pa-barra{ width:130px; height:8px; background:var(--cor-fundo-elevado); border:1px solid var(--cor-borda); border-radius:99px; overflow:hidden; }
#${SEC} .pa-barra i{ display:block; height:100%; background:var(--cor-primaria); }
#${SEC} .pa-barra.cheia i{ background:#d97706; } #${SEC} .pa-barra.estourou i{ background:#dc2626; }
#${SEC} .pa-uso{ font-weight:700; color:var(--cor-texto); font-variant-numeric:tabular-nums; }
#${SEC} .pa-alerta-t{ font-size:12px; color:#d97706; font-weight:600; }
#${SEC} .pa-secao{ padding:4px 16px 6px; font-size:11.5px; font-weight:700; letter-spacing:.04em; text-transform:uppercase; color:var(--cor-texto-suave); margin-top:10px; }
#${SEC} .pa-secao.pos{ color:#dc2626; }
#${SEC} .pa-linha{ display:grid; grid-template-columns:70px 82px minmax(110px,1.1fr) minmax(140px,1.5fr) minmax(150px,2fr) 180px; gap:10px; align-items:center; padding:8px 16px; border-top:1px solid var(--cor-borda); font-size:13.5px; }
#${SEC} .pa-linha.ja{ background:var(--cor-fundo-elevado); color:var(--cor-texto-suave); }
#${SEC} .pa-linha.ret{ background:rgba(220,38,38,.06); } #${SEC} .pa-linha.ret .pa-os, #${SEC} .pa-linha.ret .pa-bairro{ text-decoration:line-through; color:var(--cor-texto-suave); }
#${SEC} .pa-os{ font-weight:700; cursor:pointer; color:var(--cor-primaria); background:none; border:0; padding:0; text-align:left; font:inherit; font-weight:700; }
#${SEC} .pa-bairro{ font-weight:600; }
#${SEC} .pa-cli{ font-size:12.5px; color:var(--cor-texto-suave); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
#${SEC} .pa-chips{ display:flex; gap:5px; flex-wrap:wrap; }
#${SEC} .pa-chip{ font-size:11.5px; padding:2px 8px; border-radius:99px; background:var(--cor-fundo-elevado); border:1px solid var(--cor-borda); }
#${SEC} .pa-chip.pos{ color:#dc2626; border-color:rgba(220,38,38,.35); font-weight:600; }
#${SEC} .pa-chip.pediu{ color:#16a34a; border-color:rgba(22,163,74,.35); font-weight:600; }
#${SEC} .pa-chip.nm{ color:#d97706; border-color:rgba(217,119,6,.35); font-weight:600; }
#${SEC} .pa-ed-btn{ border:1px solid var(--cor-borda); background:var(--cor-fundo-card); border-radius:8px; padding:3px 7px; cursor:pointer; font-size:13px; margin-left:4px; }
#${SEC} .pa-ed-btn.on{ border-color:var(--cor-primaria); background:#eff6ff; }
#${SEC} .pa-ed{ grid-column:1/-1; display:flex; flex-wrap:wrap; gap:8px; align-items:center; padding:6px 0 2px; }
#${SEC} .pa-ed input{ flex:1; min-width:220px; padding:6px 10px; border:1px solid var(--cor-borda); border-radius:8px; background:var(--cor-fundo); color:var(--cor-texto); font:inherit; font-size:13px; }
#${SEC} .pa-ed select{ padding:6px 10px; border:1px solid var(--cor-borda); border-radius:8px; background:var(--cor-fundo); color:var(--cor-texto); font:inherit; font-size:13px; }
#${SEC} .pa-chip.cop{ color:#0c1630; background:#fde68a; border-color:#F5B335; font-weight:600; }
#${SEC} .pa-chip.troca{ color:#fff; background:#0891b2; border-color:#0891b2; font-weight:700; }
#${SEC} .pa-linha.trocada{ background:rgba(8,145,178,.07); }
#${SEC} .pa-chip.adi{ color:#fff; background:#7c3aed; border-color:#7c3aed; font-weight:700; }
#${SEC} .pa-chip.atr{ color:#dc2626; border-color:rgba(220,38,38,.35); }
#${SEC} .pa-chip.d2{ color:#fff; background:#dc2626; border-color:#dc2626; font-weight:700; }
#${SEC} .pa-chip.transf{ color:#0f766e; border-color:rgba(15,118,110,.4); background:#f0fdfa; font-weight:600; }
#${SEC} .pa-chip.volta{ color:var(--cor-primaria); border-color:rgba(37,99,235,.35); font-weight:600; }
#${SEC} .pa-tog{ display:inline-flex; border:1px solid var(--cor-borda); border-radius:8px; overflow:hidden; justify-self:end; }
#${SEC} .pa-tog button{ border:0; background:var(--cor-fundo-card); padding:6px 11px; cursor:pointer; font:inherit; font-weight:600; font-size:12.5px; color:var(--cor-texto-suave); }
#${SEC} .pa-tog button.on.m{ background:#16a34a; color:#fff; } #${SEC} .pa-tog button.on.r{ background:#dc2626; color:#fff; }
#${SEC} .pa-res{ justify-self:end; font-size:12.5px; font-weight:700; white-space:nowrap; }
#${SEC} .pa-res.ok{ color:#16a34a; } #${SEC} .pa-res.erro{ color:#dc2626; white-space:normal; text-align:right; } #${SEC} .pa-res.cinza{ color:var(--cor-texto-suave); }
#${SEC} .pa-msgs{ grid-column:1/-1; background:var(--cor-fundo-elevado); border:1px solid var(--cor-borda); border-radius:8px; padding:8px 12px; font-size:12.5px; }
#${SEC} .pa-msgs div+div{ margin-top:6px; padding-top:6px; border-top:1px dashed var(--cor-borda); }
#${SEC} .pa-msgs b{ color:var(--cor-texto-suave); font-weight:600; margin-right:6px; }
#${SEC} details.pa-fora{ border-top:1px solid var(--cor-borda); }
#${SEC} details.pa-fora summary{ padding:9px 16px; cursor:pointer; color:var(--cor-texto-suave); font-size:13px; font-weight:600; }
#${SEC} .pa-fora-l{ display:flex; gap:10px; align-items:center; padding:5px 16px 5px 30px; font-size:13px; }
#${SEC} .pa-fora-l .mot{ color:var(--cor-texto-suave); flex:1; }
#${SEC} .pa-alertas{ background:var(--cor-fundo-card); border:1px solid rgba(217,119,6,.4); border-radius:12px; margin-bottom:16px; overflow:hidden; }
#${SEC} .pa-alertas h4{ margin:0; padding:10px 16px; background:rgba(217,119,6,.08); color:#d97706; font-size:14px; }
#${SEC} .pa-al{ padding:6px 16px; border-top:1px solid var(--cor-borda); font-size:13px; }
#${SEC} .pa-al .q{ color:var(--cor-texto-suave); }
#${SEC} .pa-rodape{ position:sticky; bottom:0; background:var(--cor-fundo-card); border:1px solid var(--cor-borda); border-radius:12px; box-shadow:0 -4px 16px rgba(15,23,42,.08);
    padding:10px 16px; display:flex; gap:14px; align-items:center; flex-wrap:wrap; margin-top:8px; z-index:3; }
#${SEC} .pa-rodape .pa-btn.prim{ margin-left:auto; padding:10px 20px; font-size:14.5px; }
#${SEC} .pa-grupo{ border:1px solid var(--cor-borda); border-radius:10px; margin-top:10px; background:var(--cor-fundo-card); }
#${SEC} .pa-grupo-cab{ display:flex; align-items:center; padding:8px 12px; border-bottom:1px solid var(--cor-borda); font-weight:700; font-size:13px; }
#${SEC} .pa-grupo-cab .pa-btn{ margin-left:auto; padding:3px 10px; font-size:12px; }
#${SEC} .pa-grupo pre{ margin:0; padding:10px 12px; white-space:pre-wrap; font:12.5px/1.5 inherit; font-family:inherit; max-height:320px; overflow:auto; }
#${SEC} .pa-prog{ background:var(--cor-fundo-card); border:1px solid #fde68a; border-radius:12px; padding:12px 16px; margin-bottom:14px; }
#${SEC} .pa-prog-top{ display:flex; align-items:baseline; gap:10px; margin-bottom:8px; font-size:14px; }
#${SEC} .pa-prog-pct{ margin-left:auto; font-weight:700; font-variant-numeric:tabular-nums; color:#b45309; }
#${SEC} .pa-prog-trilho{ height:10px; background:var(--cor-fundo-elevado); border:1px solid var(--cor-borda); border-radius:99px; overflow:hidden; }
#${SEC} .pa-prog-trilho i{ display:block; height:100%; border-radius:99px; transition:width .9s linear;
    background:linear-gradient(90deg,#f59e0b 0%,#fbbf24 50%,#f59e0b 100%); background-size:200% 100%; animation:paProgMove 1.6s linear infinite; }
@keyframes paProgMove{ from{ background-position:200% 0; } to{ background-position:0 0; } }
#${SEC} .pa-prog-txt{ margin-top:8px; font-size:13px; font-weight:600; }
#${SEC} .pa-prog-passos{ display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin-top:8px; font-size:12px; }
#${SEC} .pa-prog-passos span{ padding:2px 9px; border-radius:99px; border:1px solid var(--cor-borda); color:var(--cor-texto-suave); }
#${SEC} .pa-prog-passos span.feito{ color:#16a34a; border-color:rgba(22,163,74,.35); }
#${SEC} .pa-prog-passos span.agora{ color:#b45309; border-color:#f59e0b; background:#fffbeb; font-weight:700; }
#${SEC} .pa-prog-passos .pa-prog-tempo{ border:0; margin-left:auto; padding:0; font-variant-numeric:tabular-nums; }
#${SEC} .pa-prog-al{ margin-top:8px; font-size:12.5px; color:#b45309; }
html[data-tema="dark"] #${SEC} .pa-prog{ border-color:rgba(245,158,11,.35); }
html[data-tema="dark"] #${SEC} .pa-prog-passos span.agora{ background:rgba(245,158,11,.12); color:#fbbf24; }
html[data-tema="dark"] #${SEC} .pa-prog-pct, html[data-tema="dark"] #${SEC} .pa-prog-al{ color:#fbbf24; }
@media (prefers-reduced-motion:reduce){ #${SEC} .pa-prog-trilho i{ animation:none; transition:none; } }
#${SEC} .pa-avisos{ background:#fffbeb; border:1px solid #fde68a; color:#92400e; border-radius:10px; padding:9px 12px; margin-bottom:12px; font-size:13px; }
#${SEC} .pa-avisos div+div{ margin-top:4px; }
#${SEC} .pa-travas{ background:#eff6ff; border:1px solid #bfdbfe; color:#1e3a8a; border-radius:10px; padding:9px 12px; margin-bottom:12px; font-size:13px; }
#${SEC} .pa-travas div+div{ margin-top:3px; } #${SEC} .pa-travas-cab{ font-weight:700; margin-bottom:5px; }
html[data-tema="dark"] #${SEC} .pa-travas{ background:rgba(59,130,246,.1); border-color:rgba(59,130,246,.35); color:#bfdbfe; }
#${SEC} .pa-chip.trav{ color:#1e3a8a; background:#dbeafe; border-color:#93c5fd; font-weight:600; }
#${SEC} .pa-trav{ font-size:12px; font-weight:700; color:#1e3a8a; background:#dbeafe; border:1px solid #93c5fd; border-radius:99px; padding:2px 9px; }
html[data-tema="dark"] #${SEC} .pa-avisos{ background:rgba(245,158,11,.1); border-color:rgba(245,158,11,.35); color:#fcd34d; }
#${SEC} .pa-sv{ background:var(--cor-fundo-card); border:1px solid rgba(8,145,178,.45); border-radius:12px; margin-bottom:16px; overflow:hidden; }
#${SEC} .pa-sv h4{ margin:0; padding:10px 16px; background:rgba(8,145,178,.08); color:#0e7490; font-size:14px; }
#${SEC} .pa-sv h4 .pa-sub{ font-weight:400; margin-left:6px; }
#${SEC} .pa-sv.ct{ border-color:rgba(217,119,6,.4); } #${SEC} .pa-sv.ct h4{ background:rgba(217,119,6,.08); color:#b45309; }
#${SEC} details.pa-sv > summary{ list-style:none; cursor:pointer; } #${SEC} details.pa-sv > summary::-webkit-details-marker{ display:none; }
html[data-tema="dark"] #${SEC} .pa-sv h4{ color:#67e8f9; } html[data-tema="dark"] #${SEC} .pa-sv.ct h4{ color:#fbbf24; }
#${SEC} .pa-sv-l{ display:grid; grid-template-columns:82px minmax(150px,1.3fr) minmax(150px,1fr) minmax(160px,1.6fr) auto; gap:10px; align-items:center; padding:8px 16px; border-top:1px solid var(--cor-borda); font-size:13.5px; }
#${SEC} .pa-sv-l.ret{ background:rgba(220,38,38,.06); } #${SEC} .pa-sv-l.ret .pa-sv-para{ text-decoration:line-through; color:var(--cor-texto-suave); }
#${SEC} .pa-sv-l b{ font-weight:700; }
#${SEC} .pa-sv-quem{ min-width:0; } #${SEC} .pa-sv-quem .pa-cli{ display:block; }
#${SEC} .pa-sv-para{ font-variant-numeric:tabular-nums; } #${SEC} .pa-sv-para .de{ color:var(--cor-texto-suave); }
#${SEC} .pa-sv-para .nv{ font-weight:700; color:#0e7490; } html[data-tema="dark"] #${SEC} .pa-sv-para .nv{ color:#67e8f9; }
#${SEC} .pa-sv-mot{ font-size:12.5px; color:var(--cor-texto-suave); } #${SEC} .pa-sv-mot .pa-chip{ margin:3px 4px 0 0; display:inline-block; }
#${SEC} .pa-sv-l .pa-tog, #${SEC} .pa-sv-l .pa-res{ justify-self:end; }
#${SEC} .pa-exc{ font-size:12px; font-weight:700; color:#fff; background:#dc2626; border-radius:99px; padding:2px 10px; }
@media (max-width:820px){ #${SEC} .pa-sv-l{ grid-template-columns:1fr auto; } #${SEC} .pa-sv-l > :not(.pa-tog):not(.pa-res):not(:first-child){ grid-column:1/-1; } }
@media (max-width:820px){
  #${SEC} .pa-linha{ grid-template-columns:62px 1fr auto; row-gap:4px; }
  #${SEC} .pa-linha .pa-bairro{ grid-column:2/4; } #${SEC} .pa-linha .pa-cli, #${SEC} .pa-linha .pa-chips{ grid-column:1/-1; }
  #${SEC} .pa-linha .pa-tog, #${SEC} .pa-linha .pa-res{ grid-column:3; grid-row:1; }
  #${SEC} .pa-barra{ width:80px; }
}`;

    // ---------- dados
    async function carregarLista() {
        const { data, error } = await supabaseClient.from(TABELA).select("dia, status, atualizado_em").gte("dia", hojeISO()).order("dia");
        if (error) throw error;
        estado.linhas = data || [];
        // 02/12: proposta nova (dia seguinte) aparece sozinha assim que o robô publica, mesmo com a página aberta
        const futuras = estado.linhas.filter(l => l.dia > hojeISO());
        const novaChegou = futuras.length && estado.dia && estado.dia <= hojeISO();
        if (!estado.dia || novaChegou || !estado.linhas.some(l => l.dia === estado.dia)) {
            const rev = estado.linhas.filter(l => l.status === "revisao");
            estado.dia = (rev[rev.length - 1] || futuras[futuras.length - 1] || estado.linhas[estado.linhas.length - 1] || {}).dia || null;
        }
    }
    async function carregarDia() {
        if (!estado.dia) { estado.reg = null; return; }
        const { data, error } = await supabaseClient.from(TABELA).select("*").eq("dia", estado.dia).maybeSingle();
        if (error) throw error;
        estado.reg = data;
        // escolhas: começa pelo que a proposta já tem (TIRAR do WhatsApp = retirada)
        const it = {}, caps = {};
        for (const t of data?.proposta?.terceiras || []) {
            for (const a of t.areas) {
                caps[chaveCap(t, a)] = a.capacidade;
                for (const i of a.itens) it[i.id] = i.ja ? { manter: true } : { manter: !i.removida || i.feito, hora: i.hora };   // 21/12: já marcada também tem Manter/Retirar
            }
            for (const r of svDe(t)) it[r.id] = { manter: !(r.removida && !r.feito) };   // 23/12: não cabem → Manter = reagenda p/ outro dia
        }
        estado.escolhas = { itens: it, adicionadas: [] };
        estado.caps = caps;
    }
    const editavel = () => podeEditar() && estado.reg && ["revisao", "feita", "erro"].includes(estado.reg.status);

    // ---------- desenho
    function chips(i) {
        const c = [];
        if (i.origem && /volta/.test(i.origem)) c.push(`<span class="pa-chip volta">${esc(i.origem)}</span>`);
        else if (i.origem === "interna") c.push(`<span class="pa-chip">vem do interno</span>`);
        else if (i.origem === "adicionada no site" || i.manual) c.push(`<span class="pa-chip volta">adicionada no site</span>`);
        if (i.transf) c.push(`<span class="pa-chip transf" title="Transferência de endereço: entrou só porque sobrou vaga depois das instalações">transferência · encaixe</span>`);
        for (const o of i.obs || []) {
            if (i.transf && /^transfer[êe]ncia de endere/i.test(o)) continue;   // já vai no chip "transferência · encaixe"
            // 01/12: OS que estava agendada para um dia mais à frente e foi trazida para cá fica em destaque
            if (/^adiantada de/.test(o)) { c.unshift(`<span class="pa-chip adi" title="Estava agendada para ${esc(o.slice(13))} e foi adiantada para este dia">⏩ ${esc(o)}</span>`); continue; }
            const k = /reparo p/.test(o) ? "pos" : /pediu para esse dia|pediu urg/.test(o) ? "pediu" : /não mexeu|sobrou/.test(o) ? "nm" : /^estava para/.test(o) ? "atr" : "";
            c.push(`<span class="pa-chip ${k}">${esc(o)}</span>`);
        }
        return c.join("");
    }
    function ladoDireito(i, k) {
        const res = estado.reg.resultado?.porOs?.[i.id];
        if (i.ja) {   // 21/12: já marcada — padrão Manter; Retirar = robô reagenda p/ D+2
            if (resJa(i) === "ok") return `<span class="pa-res ok">↪ reagendada p/ ${paraRetirada(i)}</span>`;
            if (resJa(i) && !editavel()) return `<span class="pa-res erro">❌ não reagendou: ${esc(resJa(i))}</span>`;
            const ej = estado.escolhas.itens[i.id] || { manter: true };
            if (!editavel()) return `<span class="pa-res cinza" title="${i.reag ? "reagendada hoje" : "já estava marcada"}">${ej.manter ? `✅ já marcada${i.reag ? " · 🔁 hoje" : ""}` : `⏳ reagendar p/ ${paraRetirada(i)}`}</span>`;
            return `<span class="pa-tog"><button class="m ${ej.manter ? "on" : ""}" data-m="${k}">Manter</button><button class="r ${!ej.manter ? "on" : ""}" data-r="${k}" title="O robô reagenda para ${rotuloD2(estado.reg.dia)} (D+2) ou o próximo dia com vaga, mesma terceira, na filial da área">Retirar (D+2)</button></span>`;
        }
        if (i.feito || res === "ok") return `<span class="pa-res ok">✅ agendada</span>`;
        const e = estado.escolhas.itens[i.id] || { manter: true };
        if (res && res !== "ok" && !/retirada no site/.test(res) && !editavel()) return `<span class="pa-res erro">❌ ${esc(res)}</span>`;
        if (!editavel()) return `<span class="pa-res cinza">${e.manter ? "⏳ aguardando" : "— retirada"}</span>`;
        return `${res && res !== "ok" && e.manter ? `<span class="pa-res erro" style="grid-column:1/-1;justify-self:start">❌ última tentativa: ${esc(res)}</span>` : ""}
            <span class="pa-tog"><button class="m ${e.manter ? "on" : ""}" data-m="${k}">Manter</button><button class="r ${!e.manter ? "on" : ""}" data-r="${k}">Retirar</button><button class="pa-ed-btn ${estado.editando.has(String(i.id)) || e.obs || e.para ? "on" : ""}" data-ed="${k}" title="Observação para a OS / agendar com outra terceira">📝</button></span>`;
    }
    function linha(i) {
        const e = estado.escolhas.itens[i.id], ret = !i.feito && resJa(i) !== "ok" && e && !e.manter, k = esc(i.id);
        const hora = i.ja || i.feito || !editavel() ? `<span>${hh(e?.hora ?? i.hora)}</span>`
            : `<select data-h="${k}">${HORAS.map(x => `<option value="${x}" ${x === (e?.hora ?? i.hora) ? "selected" : ""}>${String(x).padStart(2, "0")}h</option>`).join("")}</select>`;
        const tAtual = (estado.reg.proposta.terceiras[estado.aba] || {}).nome;
        const extra = (e?.obs ? `<span class="pa-chip cop" title="Vai na mensagem da OS no IXC e no grupo da terceira">📝 ${esc(e.obs)}</span>` : "")
            + (e?.para && e.para !== tAtual ? `<span class="pa-chip troca">➡️ agendar com a ${esc(e.para)}</span>` : "")
            + (i.ja && e && !e.manter && resJa(i) !== "ok" ? `<span class="pa-chip d2">↪ reagendar p/ ${rotuloD2(estado.reg.dia)} (D+2) ou o próximo dia com vaga</span>` : "")
            + (i.ja && i.reagSemVaga ? `<span class="pa-chip trav" title="Veio para este dia por falta de vaga e ocupa uma vaga travada">🔒 reagendada sem vaga em ${esc(i.reagSemVaga)}</span>` : "");
        let h = `<div class="pa-linha ${i.ja ? "ja" : ""} ${ret ? "ret" : ""} ${e?.para && e.para !== tAtual ? "trocada" : ""}">${hora}
            <button class="pa-os" data-os="${k}" title="ver mensagens">${k}</button>
            <span class="pa-bairro">${esc(i.bairro)}${i.rota ? ` <span class="pa-sub">${esc(i.rota)}</span>` : ""}</span>
            <span class="pa-cli" title="${esc(i.cliente)}">${esc(i.assunto || "")}${i.cliente ? " · " + esc(i.cliente) : ""}</span>
            <span class="pa-chips">${extra}${chips(i)}</span>${ladoDireito(i, k)}`;
        if (estado.editando.has(String(i.id)) && editavel() && !i.ja && !i.feito) {
            const outras = estado.reg.proposta.terceiras.map(t => t.nome).filter(n => n !== tAtual);
            h += `<div class="pa-ed"><input data-obs="${k}" maxlength="200" value="${esc(e?.obs || "")}" placeholder="Observação para a OS (vai na mensagem do agendamento no IXC)">
                <select data-para="${k}" aria-label="Terceira"><option value="">Agendar com a ${esc(tAtual)}</option>${outras.map(n => `<option value="${esc(n)}" ${e?.para === n ? "selected" : ""}>➡️ Agendar com a ${esc(n)}</option>`).join("")}</select></div>`;
        }
        if (estado.abertos.has(String(i.id))) h += `<div class="pa-msgs">${(i.msgs || []).length ? i.msgs.map(m => `<div><b>${esc(m.d)}</b>${esc(m.m)}</div>`).join("") : "Sem mensagens no retrato do robô."}</div>`;
        return h + `</div>`;
    }
    const usadas = (t, a) => a.itens.filter(i => !ehPos(i) && ((i.ja && estado.escolhas.itens[i.id]?.manter !== false && resJa(i) !== "ok") || i.feito || (estado.escolhas.itens[i.id]?.manter !== false && !(estado.escolhas.itens[i.id]?.para && estado.escolhas.itens[i.id].para !== t.nome)))).length
        + estado.escolhas.adicionadas.filter(n => n.terceira === t.nome && n.area === a.nome).length;

    // 23/12: "➡️ Não cabem" da terceira (t.reagendarCop tipo semVaga) — com o OK o robô reagenda p/ o dia com vaga + recado evento 16
    const fonesTxt = x => (x.fones || []).length ? x.fones.join(" / ") : "";
    const estava = de => !de ? "–" : de === "sem data" ? "sem data" : `estava ${de}`;
    function linhaSv(r, nc) {
        const res = estado.reg.resultado?.porOs?.[r.id], e = estado.escolhas.itens[r.id] || { manter: true }, k = esc(r.id);
        const ret = !r.feito && res !== "ok" && e.manter === false, novo = `${diaCurto(r.dataBR)} ${r.hora != null ? hh(r.hora) : ""}`.trim();
        const hist = (nc?.historico || []).map(x => `<span class="pa-chip atr">${esc(x)}</span>`).join("");
        let dir;
        if (r.feito || res === "ok") dir = `<span class="pa-res ok">✅ reagendada p/ ${esc(novo)}</span>`;
        else if (res && !/retirada no site/.test(res) && !editavel()) dir = `<span class="pa-res erro">❌ ${esc(res)}</span>`;
        else if (!editavel()) dir = `<span class="pa-res cinza">${e.manter === false ? "— não reagenda (COP combina)" : `⏳ vai p/ ${esc(novo)}`}</span>`;
        else dir = `<span class="pa-tog"><button class="m ${e.manter !== false ? "on" : ""}" data-m="${k}" title="Com o OK o robô reagenda para ${esc(novo)} com o recado 'sem vagas disponíveis'">Manter</button><button class="r ${e.manter === false ? "on" : ""}" data-r="${k}" title="Não reagenda: vai para a lista de contato do COP">Retirar</button></span>`;
        const fone = fonesTxt(r) || fonesTxt(nc || {});
        return `<div class="pa-sv-l ${ret ? "ret" : ""}"><b>${k}</b>
            <span class="pa-sv-quem"><span class="pa-bairro">${esc(r.bairro || nc?.bairro || "–")}${(r.cidade || nc?.cidade) ? ` <span class="pa-sub">(${esc(r.cidade || nc.cidade)})</span>` : ""}</span>
                <span class="pa-cli" title="${esc(r.cliente || nc?.cliente || "")}">${esc(r.cliente || nc?.cliente || "")}${fone ? " · 📱 " + esc(fone) : ""}</span></span>
            <span class="pa-sv-para"><span class="de">${esc(estava(r.de ?? nc?.de))}</span> → <span class="nv">${esc(novo)}</span></span>
            <span class="pa-sv-mot">${esc(r.motivo || nc?.motivo || "")}${hist ? `<br>${hist}` : ""}</span>${dir}</div>`;
    }
    function htmlSemVaga(t, P) {
        const lista = svDe(t); if (!lista.length) return "";
        const nc = new Map((P.naoCabem || []).map(x => [String(x.id), x])), alvoTxt = String(P.alvoBR || "").slice(0, 5);
        const vai = lista.filter(svVai).length;
        return `<div class="pa-sv"><h4>➡️ Não cabem em ${esc(alvoTxt)} – com o OK vão para outro dia (${lista.length})
            <span class="pa-sub">${vai} p/ reagendar · recado no IXC: "sem vagas disponíveis em ${esc(alvoTxt)}"; depois o COP recebe a lista para o contato</span></h4>
            ${lista.map(r => linhaSv(r, nc.get(String(r.id)))).join("")}</div>`;
    }
    // seção geral: não cabem que NÃO têm nova data (pedido do cliente, fora de rota, sem vaga em 6 dias úteis…) → COP combina
    function htmlSemData(P) {
        if (!Array.isArray(P.naoCabem)) return "";
        const ct = P.naoCabem.filter(x => x.acao !== "reagendar"); if (!ct.length) return "";
        return `<details class="pa-sv ct" open><summary><h4>✋ Sem nova data – COP combina (${ct.length}) <span class="pa-sub">não cabem em ${esc(String(P.alvoBR || "").slice(0, 5))} e não dá para reagendar sozinho – contatar o cliente</span></h4></summary>
            ${ct.map(x => `<div class="pa-sv-l"><b>${esc(x.id)}</b>
                <span class="pa-sv-quem"><span class="pa-bairro">${esc(x.cidade || "–")}${x.bairro ? ` <span class="pa-sub">/ ${esc(x.bairro)}</span>` : ""}</span>
                    <span class="pa-cli" title="${esc(x.cliente || "")}">${esc(x.cliente || "")}${x.terceira ? ` · ${esc(x.terceira)}` : ""}</span></span>
                <span class="pa-sv-para">📱 ${esc(fonesTxt(x) || "sem telefone no IXC")}<br><span class="de">${esc(estava(x.de))}</span></span>
                <span class="pa-sv-mot">${esc(x.motivo || "")}${(x.historico || []).length ? `<br>${x.historico.map(y => `<span class="pa-chip atr">${esc(y)}</span>`).join("")}` : ""}</span><span></span></div>`).join("")}</details>`;
    }
    // resultado depois do OK: listas de contato que o robô devolve (strings no formato do WhatsApp)
    function textoContatoSv(R) {
        const L = [], a = R.reagendadasSemVaga || [], b = R.naoReagendadas || [], c = R.semDataContato || [];
        if (a.length) L.push(`➡️ Reagendadas por falta de vaga (${a.length}) – avisar o cliente da nova data:`, ...a);
        if (b.length) L.push(...(L.length ? [""] : []), `⚠️ Não consegui reagendar (${b.length}) – combinar e agendar:`, ...b);
        if (c.length) L.push(...(L.length ? [""] : []), `✋ Ficaram sem data (${c.length}) – combinar com o cliente:`, ...c);
        return L.join("\n");
    }

    function desenhar() {
        const alvo = $("agendaPreAgendamentoConteudo"); if (!alvo) return;
        let h = estado.aviso ? `<div class="pa-aviso ${estado.aviso.erro ? "erro" : ""}">${esc(estado.aviso.texto)}</div>` : "";
        const r = estado.reg;
        const seletor = estado.linhas.length > 1 ? `<select data-dia>${estado.linhas.map(l => `<option value="${l.dia}" ${l.dia === estado.dia ? "selected" : ""}>${DIAS[new Date(l.dia + "T12:00").getDay()]} ${l.dia.slice(8)}/${l.dia.slice(5, 7)}</option>`).join("")}</select>` : "";
        const gerar = htmlBotaoGerar();
        if (!r) {
            alvo.innerHTML = h + `<p class="pa-sub">Nenhuma proposta para hoje em diante. O robô monta a do dia seguinte às 16h30 (seg–sex).</p>${gerar ? `<div class="pa-topo">${gerar}</div>` : ""}`;
            return;
        }
        const P = r.proposta || {}, [stTxt, stCls] = STATUS[r.status] || [r.status, ""];
        const hm = d => new Date(d).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
        // pedido "Gerar proposta agora" ainda sem proposta montada
        if (!P.terceiras) {
            alvo.innerHTML = h + `<div class="pa-topo">${seletor}<b>Programação de ${rotuloDia(r.dia)}</b>
                <span class="pa-status ${stCls}" style="margin-left:auto">${esc(stTxt)}</span>
                <button class="pa-btn" data-acao="atualizar" title="Recarregar">↻</button></div>
                ${htmlProgresso(r) || `<div class="pa-aviso">⏳ O robô está montando a proposta. Leva alguns minutos — ela aparece aqui sozinha.</div>`}
                ${r.pedido_por ? `<div class="pa-sub" style="margin-bottom:10px">Pedido por ${esc(r.pedido_por)}${r.pedido_em ? " às " + hm(r.pedido_em) : ""} – a proposta aparece aqui sozinha.</div>` : ""}
                ${gerar && r.pedido_em && Date.now() - new Date(r.pedido_em) > 20 * 60000 ? `<div class="pa-topo"><span class="pa-sub">Demorou demais?</span>${gerar}</div>` : ""}`;
            ligarRelogio(); return;
        }
        h += `<div class="pa-topo">${seletor}<b>Programação de ${DIAS[new Date(P.alvoISO + "T12:00").getDay()]} ${esc(P.alvoBR)}</b>
            <span class="pa-sub">proposta das ${hm(P.criadaEm)}${r.pedido_por ? ` · último pedido: ${esc(r.pedido_por)} ${r.pedido_em ? hm(r.pedido_em) : ""}` : ""}</span>
            <span class="pa-status ${stCls}" style="margin-left:auto">${esc(stTxt)}</span>
            ${gerar}
            <button class="pa-btn" data-acao="atualizar" title="Recarregar">↻</button></div>`;
        h += htmlProgresso(r);
        if (estado.dia <= hojeISO() && !estado.linhas.some(l => l.dia > hojeISO()))
            h += `<div class="pa-aviso">📅 Esta é a programação de <b>hoje</b>${r.status === "feita" ? " (já gravada)" : " – não dá mais para começar o agendamento dela"}. A do próximo dia útil ainda não saiu: o robô monta às <b>16h30</b> (seg–sex)${gerar ? " — ou clique em <b>⚡ Gerar proposta agora</b>" : ""}.</div>`;
        if (!podeEditar()) h += `<div class="pa-aviso">Só leitura – quem é admin/editor revisa e começa o agendamento.</div>`;
        // 23/12: avisos do robô (ex.: proposta de um dia anterior não executada)
        if (Array.isArray(P.avisos) && P.avisos.length) h += `<div class="pa-avisos">${P.avisos.map(a => `<div>⚠️ ${esc(a)}</div>`).join("")}</div>`;
        h += htmlTravas(P);   // 23/12 (v12)
        // resultado (mensagens dos grupos e contato)
        if (r.status === "feita" && r.resultado) {
            const R = r.resultado;
            h += `<div class="pa-aviso">✅ ${R.ok} de ${R.total} OS gravadas no IXC às ${new Date(R.em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}${(R.reagendadasSemVaga || []).length ? ` · ${R.reagendadasSemVaga.length} reagendada(s) para outro dia por falta de vaga` : ""}${(R.naoReagendadas || []).length ? ` · ${R.naoReagendadas.length} não reagendou` : ""}.</div>`;
            // 23/12: lista para o contato (as que não cabiam) — o robô também manda no WhatsApp do Murillo
            const tsv = textoContatoSv(R);
            if (tsv) h += `<div class="pa-grupo" style="border-color:rgba(8,145,178,.45)"><div class="pa-grupo-cab">📞 Contato com clientes – não cabiam em ${esc(String(P.alvoBR || "").slice(0, 5))}<button class="pa-btn" data-copiar="sv">Copiar</button></div><pre>${esc(semAst(tsv))}</pre></div>`;
            (R.grupos || []).forEach((g, k) => h += `<div class="pa-grupo"><div class="pa-grupo-cab">Mensagem do grupo ${k + 1}<button class="pa-btn" data-copiar="g${k}">Copiar</button></div><pre>${esc(g)}</pre></div>`);
            const ct = [...(R.contato || []), ...((R.semData || []).length ? ["", "Sem nova data – combinar com o cliente:", ...R.semData] : [])];
            if (ct.length) h += `<div class="pa-grupo"><div class="pa-grupo-cab">📞 COP: contatar clientes (data mudou)<button class="pa-btn" data-copiar="c">Copiar</button></div><pre>${esc(ct.join("\n"))}</pre></div>`;
            h += `<div style="height:14px"></div>`;
        }
        // 23/12: não cabem sem nova data (geral, todas as terceiras) — se o robô mandar só o texto, mostra o texto pronto
        h += htmlSemData(P);
        if (!Array.isArray(P.naoCabem) && P.textoNaoCabem) h += `<div class="pa-grupo" style="margin:0 0 16px"><div class="pa-grupo-cab">🚫 Não cabem em ${esc(String(P.alvoBR || "").slice(0, 5))}</div><pre>${esc(semAst(P.textoNaoCabem))}</pre></div>`;
        // abas
        h += `<div class="pa-abas">${P.terceiras.map((t, k) => {
            const n = t.areas.reduce((s, a) => s + a.itens.filter(i => !i.ja && !i.feito && estado.escolhas.itens[i.id]?.manter !== false).length, 0) + estado.escolhas.adicionadas.filter(x => x.terceira === t.nome).length;
            const sv = svDe(t).filter(svVai).length;
            return `<button class="pa-aba ${k === estado.aba ? "ativa" : ""}" data-aba="${k}">${esc(t.nome)}<span class="n">${n} p/ agendar</span>${sv ? `<span class="n" title="não cabem: com o OK vão para outro dia">➡️ ${sv} p/ outro dia</span>` : ""}</button>`; }).join("")}</div>`;
        const t = P.terceiras[estado.aba] || P.terceiras[0];
        if (editavel()) h += `<div class="pa-add"><input id="paAddId" placeholder="Nº da OS" inputmode="numeric">
            <select id="paAddArea">${t.areas.map(a => `<option>${esc(a.nome)}</option>`).join("")}</select>
            <select id="paAddHora">${HORAS.map(x => `<option value="${x}">${String(x).padStart(2, "0")}h</option>`).join("")}</select>
            <button class="pa-btn" data-acao="add">+ Adicionar OS</button><span class="pa-sub">o robô confere a OS no IXC antes de agendar</span></div>`;
        // alertas
        const cob = (t.cobrar || []), reag = (t.reagendarCop || []).filter(x => x.tipo !== "semVaga"), man = t.contatoManual || [];   // 23/12: semVaga tem seção própria
        if (cob.length || reag.length || man.length) {
            h += `<div class="pa-alertas"><h4>⚠️ Atenção – ${esc(t.nome)}</h4>`;
            for (const x of cob.filter(x => x.mexeu)) h += `<div class="pa-al">👷 <b>${esc(x.id)}</b> ${esc(x.bairro)} <span class="q">– ${esc(x.tecnico)}${x.hora != null ? " · " + hh(x.hora) : ""} · ${x.entra ? "entra nesta lista" : "sem vaga: cobrar o técnico p/ reagendar e avisar o cliente"}</span></div>`;
            for (const x of reag) h += `<div class="pa-al">📌 <b>${esc(x.id)}</b> ${esc(x.bairro)} <span class="q">– terceira não mexeu (${esc(x.filial)}) · o COP reagenda p/ ${esc(String(x.dataBR).slice(0, 5))} ${hh(x.hora)} ao começar o agendamento${x.feito ? " ✅" : ""}</span></div>`;
            for (const x of man.filter(x => !cob.some(c => c.mexeu && String(c.id) === String(x.id)))) h += `<div class="pa-al">📞 <b>${esc(x.id)}</b> ${esc(x.bairro)} <span class="q">– ${esc(x.cliente || "")} · ${esc(x.motivo)}</span></div>`;
            h += `</div>`;
        }
        h += htmlSemVaga(t, P);
        // áreas
        t.areas.forEach(a => {
            const cap = estado.caps[chaveCap(t, a)] ?? a.capacidade, u = usadas(t, a), pct = cap ? Math.min(100, u / cap * 100) : 100;
            const cls = u > cap ? "estourou" : u === cap ? "cheia" : "";
            h += `<section class="pa-card"><div class="pa-card-cab"><h3>${esc(a.nome)}</h3>
                <span class="pa-vagas">vagas <input type="number" min="0" value="${cap}" data-cap="${esc(chaveCap(t, a))}" ${editavel() ? "" : "disabled"}></span>
                <span class="pa-vagas"><span class="pa-barra ${cls}"><i style="width:${pct}%"></i></span><span class="pa-uso">${u}/${cap}</span></span>
                ${u > cap ? `<span class="pa-alerta-t">passou ${u - cap} da capacidade</span>` : u < cap ? `<span class="pa-sub">${cap - u} vaga(s) livre(s)</span>` : ""}
                ${a.excedente > 0 ? `<span class="pa-exc" title="As OS que já estavam marcadas para este dia passam da capacidade da área">⚠️ já marcadas passam ${a.excedente} da capacidade</span>` : ""}
                ${a.reagSemVaga > 0 ? `<span class="pa-trav" title="Já marcadas que vieram de outro dia por falta de vaga">🔒 ${a.reagSemVaga} travada${a.reagSemVaga === 1 ? "" : "s"} (reagendadas sem vaga)</span>` : ""}</div>`;
            // 01/12: encaixe só instalação — o robô avisa quando não há instalação para preencher as vagas
            if (a.rotasInfo) h += `<div class="pa-sub" style="padding:8px 16px 0">🗺️ ${esc(a.rotasInfo)}</div>`;
            if (a.avisoInst) h += `<div class="pa-aviso">⚠️ ${esc(a.avisoInst)}</div>`;
            const pos = a.itens.filter(ehPos), ja = a.itens.filter(i => i.ja && !ehPos(i)), nov = a.itens.filter(i => !i.ja && !ehPos(i));
            const add = estado.escolhas.adicionadas.filter(n => n.terceira === t.nome && n.area === a.nome);
            if (pos.length) { h += `<div class="pa-secao pos">🛠️ Reparo pós-instalação (${pos.length}) – garantia, não ocupa vaga</div>`; pos.forEach(i => h += linha(i)); }
            if (ja.length) { h += `<div class="pa-secao">Já marcadas (${ja.length})${editavel() ? " – padrão Manter; Retirar reagenda para D+2 ou o próximo dia com vaga" : ""}</div>`; ja.forEach(i => h += linha(i)); }
            h += `<div class="pa-secao">Para agendar (${nov.filter(i => i.feito || estado.escolhas.itens[i.id]?.manter !== false).length + add.length} de ${nov.length + add.length})</div>`;
            if (!nov.length && !add.length) h += `<div class="pa-linha" style="display:block;color:var(--cor-texto-suave)">Nenhuma OS nova nesta área.</div>`;
            nov.forEach(i => h += linha(i));
            add.forEach((n, k) => h += `<div class="pa-linha"><span>${hh(n.hora)}</span><span class="pa-os">${esc(n.id)}</span><span class="pa-bairro">${esc(n.bairro || "–")}</span>
                <span class="pa-cli">${esc(n.motivo || "")}</span><span class="pa-chips"><span class="pa-chip volta">adicionada por você</span></span>
                <span class="pa-tog"><button class="r on" data-desfaz="${esc(n.id)}">Desfazer</button></span></div>`);
            if ((a.fora || []).length) {
                h += `<details class="pa-fora"><summary>🚫 Ficaram de fora (${a.fora.length}) – motivo${editavel() ? " e opção de incluir" : ""}</summary>`;
                a.fora.forEach(f => h += `<div class="pa-fora-l"><b>${esc(f.id)}</b> ${esc(f.bairro)} <span class="mot">– ${esc(f.motivo)}${f.cliente ? " · " + esc(f.cliente) : ""}</span>${editavel() && !add.some(n => String(n.id) === String(f.id)) ? `<button class="pa-btn" data-incluir="${esc(a.nome)}|${esc(f.id)}">+ Incluir</button>` : ""}</div>`);
                h += `</details>`;
            }
            h += `</section>`;
        });
        // rodapé
        let m = 0, ret = 0, d2 = 0;
        P.terceiras.forEach(t => t.areas.forEach(a => a.itens.forEach(i => {
            if (i.ja) { if (estado.escolhas.itens[i.id]?.manter === false && resJa(i) !== "ok") d2++; return; }
            if (i.feito) return; estado.escolhas.itens[i.id]?.manter === false ? ret++ : m++; })));
        m += estado.escolhas.adicionadas.length;
        const sv = svConta(P);   // 23/12: não cabem que vão para outro dia com o OK
        const mudouCap = P.terceiras.some(t => t.areas.some(a => (estado.caps[chaveCap(t, a)] ?? a.capacidade) !== a.capacidade));
        h += `<div class="pa-rodape"><span><b style="font-size:16px">${m}</b> para agendar · <b>${ret}</b> retirada(s)${d2 ? ` · <b>${d2}</b> já marcada(s) p/ reagendar em ${rotuloD2(estado.reg.dia)}` : ""}${sv ? ` · <b>${sv}</b> não cabem → outro dia` : ""}</span>
            ${!editavel() ? "" : estado.dia <= hojeISO()
                ? `<span class="pa-sub" style="color:#b91c1c">⛔ Este dia já começou – o IXC recusa agendar em horário que já passou. Use <b>⚡ Gerar proposta agora</b> para o próximo dia útil.</span>`
                : estado.confirmar === "comecar"
                ? `<span class="pa-sub"><b>Confirma?</b> O robô encaminha para a terceira e agenda no IXC as ${m} OS marcadas como Manter${d2 ? ` e reagenda ${d2} já marcada(s) para ${rotuloD2(estado.reg.dia)}` : ""}${sv ? `; e reagenda ${sv} que não cabem para o dia com vaga, com o recado "sem vagas disponíveis" (depois você recebe a lista para o contato)` : ""}.</span>
                   <button class="pa-btn prim" data-acao="comecar-ok">✓ Sim, começar agendamento</button><button class="pa-btn" data-acao="nao">Voltar</button>`
                : estado.confirmar === "recalcular"
                ? `<span class="pa-sub"><b>Confirma?</b> As escolhas desta tela (retiradas, horas, OS adicionadas) se perdem. Costuma levar de 1 a 5 minutos – uma barra mostra o andamento.</span>
                   <button class="pa-btn prim" data-acao="recalcular-ok">✓ Sim, recalcular</button><button class="pa-btn" data-acao="nao">Voltar</button>`
                : `<button class="pa-btn" data-acao="recalcular" ${mudouCap ? "" : "disabled"} title="Refaz a proposta com as vagas novas (as escolhas desta tela se perdem)">↻ Recalcular com as vagas novas</button>
            <button class="pa-btn prim" data-acao="comecar" ${m || d2 || sv ? "" : "disabled"}>▶ Começar agendamento${sv ? ` (agenda ${m} e reagenda ${sv} que não cabem)` : ""}</button>`}</div>`;
        alvo.innerHTML = h;
        ligarRelogio();
    }

    // ---------- ações
    async function gravarPedido(campos, msgOk) {
        const { data: u } = await supabaseClient.auth.getUser();
        const agora = new Date().toISOString();
        const { error } = await supabaseClient.from(TABELA).update({ ...campos, pedido_por: u?.user?.email ?? null, pedido_em: agora, atualizado_em: agora }).eq("dia", estado.dia);
        if (error) { estado.aviso = { texto: "Não consegui enviar: " + (error.message || error), erro: true }; desenhar(); return; }
        estado.aviso = msgOk ? { texto: msgOk } : null;
        // 22/12: recalcular – a proposta é a mesma até o robô devolver; só troca o status aqui (sem baixar a proposta de novo)
        if (campos.status === "recalcular") { Object.assign(estado.reg, campos, { pedido_por: u?.user?.email ?? null, pedido_em: agora, atualizado_em: agora, progresso: null }); desenhar(); vigiar(); return; }
        await recarregar();
    }
    function escolhasParaEnviar() {
        const itens = {};
        for (const t of estado.reg.proposta.terceiras) for (const a of t.areas) for (const i of a.itens) {
            if (i.ja) { const e = estado.escolhas.itens[i.id]; if (e && e.manter === false && resJa(i) !== "ok") itens[i.id] = { manter: false, ja: true }; continue; }
            if (i.feito) continue;
            const e = estado.escolhas.itens[i.id]; if (!e) continue;
            itens[i.id] = { manter: e.manter !== false, ...(e.hora !== i.hora ? { hora: e.hora } : {}),
                ...(e.obs ? { obs: e.obs.trim().slice(0, 200) } : {}), ...(e.para && e.para !== t.nome ? { para: e.para } : {}) };
        }
        // 23/12: não cabem (semVaga) — Manter = reagenda p/ outro dia; Retirar = não reagenda (lista de contato). O robô (site.js) aceita os dois.
        for (const t of estado.reg.proposta.terceiras) for (const r of svDe(t)) {
            if (r.feito || estado.reg.resultado?.porOs?.[r.id] === "ok") continue;
            itens[r.id] = { manter: estado.escolhas.itens[r.id]?.manter !== false };
        }
        return { itens, adicionadas: estado.escolhas.adicionadas };
    }
    async function comecar() {
        if (estado.dia <= hojeISO()) { estado.confirmar = null; estado.aviso = { texto: "Este dia já começou – não dá para agendar no IXC.", erro: true }; desenhar(); return; }
        let m = 0; const porT = estado.reg.proposta.terceiras.map(t => {
            const n = t.areas.reduce((s, a) => s + a.itens.filter(i => !i.ja && !i.feito && estado.escolhas.itens[i.id]?.manter !== false).length, 0) + estado.escolhas.adicionadas.filter(x => x.terceira === t.nome).length;
            m += n; return `${t.nome}: ${n} OS`; });
        estado.confirmar = null;
        const sv = svConta(estado.reg.proposta);
        await gravarPedido({ status: "aprovada", escolhas: escolhasParaEnviar() }, `Pedido enviado: ${m} OS${sv ? ` + ${sv} reagendamento(s) das que não cabem` : ""}. O robô começa em até 1 minuto – esta tela atualiza sozinha.`);
    }
    async function recalcular() {
        estado.confirmar = null;
        await gravarPedido({ status: "recalcular", capacidades: estado.caps, escolhas: null }, null);
    }
    function adicionar() {
        const id = ($("paAddId")?.value || "").trim();
        if (!/^\d{5,8}$/.test(id)) { estado.aviso = { texto: "Digite o número da OS.", erro: true }; return desenhar(); }
        const P = estado.reg.proposta, t = P.terceiras[estado.aba];
        if (P.terceiras.some(x => x.areas.some(a => a.itens.some(i => String(i.id) === id))) || estado.escolhas.adicionadas.some(n => String(n.id) === id)) { estado.aviso = { texto: `${id} já está na lista.`, erro: true }; return desenhar(); }
        estado.escolhas.adicionadas.push({ id, terceira: t.nome, area: $("paAddArea").value, hora: +$("paAddHora").value });
        estado.aviso = { texto: `${id} adicionada em ${$("paAddArea").value}.` }; desenhar();
    }

    async function recarregar() {
        try { await carregarLista(); await carregarDia(); }
        catch (e) { estado.aviso = { texto: "Não consegui ler o pré-agendamento (" + (e.message || e) + ").", erro: true }; }
        desenhar();
    }
    // confere só status/atualizado_em a cada 15 s enquanto a aba está visível; muda → recarrega o dia
    // 22/12: esperando o robô (Recalcular/Gerar) confere a cada 10 s e lê também a coluna progresso; troca de etapa
    // (recalcular → recalculando, progresso) só redesenha – a proposta inteira só é baixada de novo quando o robô devolve.
    async function lerEstadoDia() {
        const cols = estado.semProg ? "status, atualizado_em" : "status, atualizado_em, progresso";
        const { data, error } = await supabaseClient.from(TABELA).select(cols).eq("dia", estado.dia).maybeSingle();
        if (error && !estado.semProg && /progresso/i.test(error.message || "")) { estado.semProg = true; return lerEstadoDia(); }   // coluna ainda não criada
        return data;
    }
    async function conferir() {
        const sec = $(SEC);
        if (!sec || sec.offsetParent === null || document.hidden || !estado.dia) return;
        if (estado.dia <= hojeISO()) {   // olhando a de hoje: troca sozinha quando a do próximo dia útil sair (16h30)
            const { data: nova } = await supabaseClient.from(TABELA).select("dia").gt("dia", hojeISO()).limit(1);
            if (nova?.length) { await recarregar(); return; }
        }
        const data = await lerEstadoDia();
        if (!data || !estado.reg) return;
        const mudou = data.atualizado_em !== estado.reg.atualizado_em || data.status !== estado.reg.status;
        if (mudou && emEspera(estado.reg) && ESPERA.includes(data.status)) {   // só trocou de etapa
            Object.assign(estado.reg, data); return desenhar();
        }
        if (mudou) {
            const antes = estado.reg.status, t0 = estado.reg.pedido_em; await recarregar();
            if (antes !== "feita" && estado.reg?.status === "feita") estado.aviso = null, desenhar();
            if (ESPERA.includes(antes) && estado.reg?.status === "revisao") {
                estado.aviso = { texto: `✅ Proposta ${antes.startsWith("rec") ? "recalculada" : "montada"}${t0 ? ` em ${mmss(Date.now() - new Date(t0))} min` : ""} – confira abaixo.` }; desenhar();
            }
            return;
        }
        if (!estado.semProg && JSON.stringify(data.progresso || null) !== JSON.stringify(estado.reg.progresso || null)) { estado.reg.progresso = data.progresso; tiqueBarra(); }
    }
    function vigiar() {
        clearTimeout(estado.timer);
        const passo = async () => {
            try { await conferir(); } catch {}
            estado.timer = setTimeout(passo, emEspera(estado.reg) ? 10000 : 15000);
        };
        estado.timer = setTimeout(passo, emEspera(estado.reg) ? 10000 : 15000);
    }

    function eventos(alvo) {
        if (alvo.dataset.paLigado) return; alvo.dataset.paLigado = "1";
        alvo.addEventListener("click", async e => {
            const b = e.target.closest("button"); if (!b) return;
            const d = b.dataset;
            if (d.aba !== undefined) { estado.aba = +d.aba; return desenhar(); }
            if (d.m) { estado.escolhas.itens[d.m] = { ...estado.escolhas.itens[d.m], manter: true }; return desenhar(); }
            if (d.r) { estado.escolhas.itens[d.r] = { ...estado.escolhas.itens[d.r], manter: false }; return desenhar(); }
            if (d.ed) { estado.editando.has(d.ed) ? estado.editando.delete(d.ed) : estado.editando.add(d.ed); desenhar(); $(SEC).querySelector(`[data-obs="${d.ed}"]`)?.focus(); return; }
            if (d.os) { estado.abertos.has(d.os) ? estado.abertos.delete(d.os) : estado.abertos.add(d.os); return desenhar(); }
            if (d.desfaz) { estado.escolhas.adicionadas = estado.escolhas.adicionadas.filter(n => String(n.id) !== d.desfaz); return desenhar(); }
            if (d.incluir) {
                const [area, id] = d.incluir.split("|"), t = estado.reg.proposta.terceiras[estado.aba], f = t.areas.find(a => a.nome === area).fora.find(x => String(x.id) === id);
                estado.escolhas.adicionadas.push({ id, terceira: t.nome, area, hora: 8, bairro: f.bairro, motivo: "estava fora: " + f.motivo });
                estado.aviso = { texto: `${id} incluída em ${area} às 08h (o robô usa a filial da área).` }; return desenhar();
            }
            if (d.copiar) {
                const R = estado.reg.resultado || {};
                const txt = d.copiar === "sv" ? textoContatoSv(R) : d.copiar === "c" ? [...(R.contato || []), ...((R.semData || []).length ? ["", "Sem nova data – combinar com o cliente:", ...R.semData] : [])].join("\n") : (R.grupos || [])[+d.copiar.slice(1)];
                try { await navigator.clipboard.writeText(txt || ""); b.textContent = "Copiado ✓"; } catch { b.textContent = "Não deu"; }
                return;
            }
            if (d.acao === "add") return adicionar();
            if (d.acao === "comecar" || d.acao === "recalcular") { if (!editavel()) return; estado.confirmar = d.acao; return desenhar(); }
            if (d.acao === "nao") { estado.confirmar = null; return desenhar(); }
            if (d.acao === "comecar-ok") return editavel() && comecar();
            if (d.acao === "recalcular-ok") return editavel() && recalcular();
            if (d.acao === "atualizar") { estado.aviso = null; return recarregar(); }
            if (d.acao === "gerar") {   // já tem proposta em revisão p/ o dia → confirma (perde as escolhas)
                if (!podeEditar()) return;
                if (estado.linhas.some(l => l.dia === proximoDiaISO() && l.status === "revisao")) { estado.confirmar = "gerar"; return desenhar(); }
                return gerarProposta();
            }
            if (d.acao === "gerar-ok") return podeEditar() && gerarProposta();
        });
        alvo.addEventListener("change", e => {
            const d = e.target.dataset;
            if (d.h) { estado.escolhas.itens[d.h] = { ...estado.escolhas.itens[d.h], hora: +e.target.value }; }
            if (d.obs !== undefined) { estado.escolhas.itens[d.obs] = { ...estado.escolhas.itens[d.obs], obs: e.target.value.slice(0, 200) }; desenhar(); }
            if (d.para !== undefined) { estado.escolhas.itens[d.para] = { ...estado.escolhas.itens[d.para], para: e.target.value || undefined }; desenhar(); }
            if (d.cap !== undefined) { estado.caps[d.cap] = Math.max(0, +e.target.value || 0); desenhar(); }
            if (e.target.matches("[data-dia]")) { estado.dia = e.target.value; estado.aba = 0; recarregar(); }
        });
    }

    async function renderizarPreAgendamento() {
        if (!$("estilo-pa")) { const s = document.createElement("style"); s.id = "estilo-pa"; s.textContent = CSS; document.head.appendChild(s); }
        const alvo = $("agendaPreAgendamentoConteudo"); if (!alvo) return;
        eventos(alvo);
        if (!estado.reg) alvo.innerHTML = `<p class="pa-sub">Carregando…</p>`;
        estado.aviso = null;
        await recarregar();
        vigiar();
    }
    window.renderizarPreAgendamento = renderizarPreAgendamento;
})();
