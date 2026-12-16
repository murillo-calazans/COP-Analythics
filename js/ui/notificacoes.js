let notifCache = null;

const NOTIF_CSS = `
.notif-painel{
    position: fixed; z-index: 9990; bottom: 70px; right: 16px;
    width: 360px; max-width: calc(100vw - 32px); max-height: 70vh; overflow-y: auto;
    background: var(--cor-superficie, #fff); color: var(--cor-texto);
    border: 1px solid var(--cor-borda); border-radius: 14px;
    box-shadow: 0 16px 48px rgba(2,6,23,.25);
    opacity: 0; transform: translateY(6px); pointer-events: none; transition: opacity .15s, transform .15s;
}
.notif-painel.aberto{ opacity: 1; transform: none; pointer-events: auto; }
.notif-topo{ display: flex; align-items: center; justify-content: space-between; padding: 14px 16px; border-bottom: 1px solid var(--cor-borda); }
.notif-topo h3{ margin: 0; font-size: 15px; }
.notif-ativar{ border: 1px solid var(--cor-primaria, #2563eb); background: transparent; color: var(--cor-primaria, #2563eb); font-size: 12px; font-weight: 600; padding: 5px 10px; border-radius: 999px; cursor: pointer; }
.notif-ativar:hover{ background: rgba(37,99,235,.08); }
.notif-ativar:disabled{ border-color: var(--cor-borda); color: var(--cor-texto-suave); cursor: default; }
.notif-grupo-titulo{ display: flex; align-items: center; gap: 8px; padding: 12px 16px 6px; font-size: 13px; font-weight: 700; color: var(--cor-texto); }
.notif-grupo-titulo .escala-pilula{ margin-left: auto; }
.notif-novas{ background: #dc2626; color: #fff; font-size: 11px; font-weight: 700; padding: 1px 7px; border-radius: 999px; }
.notif-vazio{ padding: 22px 16px; text-align: center; color: var(--cor-texto-suave); font-size: 13.5px; }
.notif-lista{ list-style: none; margin: 0; padding: 0 8px; }
.notif-os{ padding: 9px 8px; border-radius: 8px; cursor: pointer; }
.notif-os:hover{ background: var(--cor-fundo-suave, rgba(0,0,0,.04)); }
.notif-os-topo{ display: flex; align-items: center; gap: 8px; }
.notif-os-cliente{ font-size: 13.5px; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.notif-os-sub{ font-size: 12px; color: var(--cor-texto-suave); margin-top: 1px; }
.notif-vertodas{ width: calc(100% - 16px); margin: 4px 8px 10px; padding: 7px; border: 1px dashed var(--cor-borda); border-radius: 8px; background: transparent; color: var(--cor-primaria, #2563eb); font-size: 12.5px; cursor: pointer; }
.notif-vertodas:hover{ background: var(--cor-fundo-suave, rgba(0,0,0,.04)); }
.notif-rodape{ padding: 10px 16px; border-top: 1px solid var(--cor-borda); font-size: 11.5px; color: var(--cor-texto-suave); }
html[data-tema="dark"] .notif-painel{ background: var(--cor-superficie, #0f172a); }
/* 30/11: engrenagem dourada no canto inferior direito — espelho da engrenagem das abas (css/menuroda.css .abas-canto).
   Fechada: um quarto da engrenagem com o sino (selo = comerciais + tarefas). Mouse em cima: abre Comerciais e Tarefas. */
#btnNotificacoes{ display: none !important; }
.notif-canto{
    --D:210px;
    position:fixed; right:0; bottom:0; z-index:41;
    width:calc(var(--D)/2 + 12px); height:calc(var(--D)/2 + 12px); overflow:hidden;
    transition:width .45s cubic-bezier(.3,.8,.2,1),height .45s cubic-bezier(.3,.8,.2,1);
}
body.nao-autenticado .notif-canto{ display:none !important; }
/* 02/12: a engrenagem cobria botões do fim da página (Salvar da Programação terceiras) — folga no fim de toda seção
   e rodapés fixos (Pré-agendamento) com espaço à direita */
body:not(.nao-autenticado) section.secao.ativa::after{ content:""; display:block; height:130px; }
body:not(.nao-autenticado) .pa-rodape{ padding-right:130px !important; }
.notif-canto:hover,.notif-canto.aberta,.notif-canto:focus-within{ --D:440px; }
.nc-gw{ position:absolute; right:calc(var(--D)/-2); bottom:calc(var(--D)/-2); width:var(--D); height:var(--D); transition:all .45s cubic-bezier(.3,.8,.2,1); }
.nc-gb{ display:block; width:100%; height:100%; filter:drop-shadow(0 10px 22px #0c163066); animation:nc-giro 35s linear infinite; }
@keyframes nc-giro{ to{ transform:rotate(360deg); } }
.nc-no{
    --b:66px;
    position:absolute; width:var(--b); height:var(--b);
    right:calc(var(--D)*.212 - var(--b)/2); bottom:calc(var(--D)*.212 - var(--b)/2);
    border-radius:50%; border:1.5px solid #ffffff55; background:#0c1630e6; color:#dbe5fb; cursor:pointer;
    display:flex; flex-direction:column; align-items:center; justify-content:center; gap:1px; text-align:center; padding:4px;
    font-family:inherit; font-weight:700; font-size:9.5px; line-height:1.1;
    box-shadow:0 6px 14px #0c163055; opacity:0; pointer-events:none; scale:.4;
    transition:right .45s cubic-bezier(.3,.8,.2,1),bottom .45s cubic-bezier(.3,.8,.2,1),opacity .3s,scale .3s,background .2s,color .2s;
}
.nc-no b{ font-size:17px; line-height:1; }
.nc-no small{ font-size:9px; font-weight:600; opacity:.9; }
.nc-no.nc-sino{ opacity:1; scale:1; pointer-events:auto; background:#fff; color:#0c1630; border-color:#fff; box-shadow:0 0 0 5px #ffffff55; font-size:24px; }
.nc-total{ position:absolute; top:-3px; left:-3px; min-width:22px; height:22px; padding:0 6px; border-radius:999px; background:#F5B335; color:#0c1630; font-size:11px; font-weight:800; display:flex; align-items:center; justify-content:center; border:2px solid #fff; }
.nc-total.alerta{ background:#dc2626; color:#fff; }
.nc-total[hidden]{ display:none; }
.notif-canto:hover .nc-no,.notif-canto.aberta .nc-no,.notif-canto:focus-within .nc-no{
    right:calc(var(--D)*var(--cx) - var(--b)/2); bottom:calc(var(--D)*var(--cy) - var(--b)/2);
    opacity:1; scale:1; pointer-events:auto; transition-delay:calc(var(--j)*35ms);
}
.nc-no:not(.nc-sino):hover,.nc-no:not(.nc-sino):focus-visible{ background:#1b3577; color:#fff; scale:1.08; outline:none; }
.nc-no:focus-visible{ outline:2px solid #fff; outline-offset:3px; }
.nc-no.alerta{ border-color:#f87171; box-shadow:0 0 0 4px #dc262666; }
.nc-no.zero b{ opacity:.6; }
.nc-novo{ position:absolute; top:3px; right:9px; width:10px; height:10px; border-radius:50%; background:#dc2626; border:1.5px solid #fff; }
@media (prefers-reduced-motion:reduce){ .nc-gb{ animation:none !important; } .notif-canto,.nc-gw,.nc-no{ transition:none !important; } }
.notif-tarefa{ padding: 9px 8px; border-radius: 8px; cursor: pointer; }
.notif-tarefa:hover{ background: var(--cor-fundo-suave, rgba(0,0,0,.04)); }
.notif-tarefa .tt{ font-size: 13.5px; font-weight: 600; }
.notif-tarefa .ts{ font-size: 12px; color: var(--cor-texto-suave); margin-top: 1px; }
.notif-tarefa .ts .atras{ color: #dc2626; font-weight: 700; }
/* painel: topo marinho como o cabeçalho */
.notif-painel .notif-topo{ background:#0c1630; color:#fff; border-radius:14px 14px 0 0; border-bottom-color:#0c1630; }
.notif-painel .notif-topo h3::before{ content:"🔔 "; }
.notif-painel .notif-ativar{ border-color:#F5B335; color:#F5B335; }
`;

// 30/11: reagendadas saíram do quadro (o usuário não quer); ficam comerciais em aberto + minhas tarefas em aberto
const NOTIF_GRUPOS = [
    { id: "comerciais",  rotulo: "Comerciais em aberto", icone: "🏢", dica: "OS de clientes comerciais (PJ) ainda em aberto" },
    { id: "tarefas",     rotulo: "Minhas tarefas em aberto", icone: "📋", dica: "Tarefas designadas para você (Gestão do COP › Tarefas)" }
];
const NOTIF_PREVIA = 6;
const NOTIF_TETO = 300;

async function calcularNotificacoes() {
    const linhas = typeof buscarOsPendentesCacheado === "function" ? await buscarOsPendentesCacheado() : [];
    const parse = typeof ixcDataBR === "function" ? ixcDataBR : () => null;
    const norm = typeof ixcNorm === "function" ? ixcNorm : (t => String(t || "").toLowerCase());

    const hoje = hojeMeiaNoite();
    const amanha = hoje.getTime() + 86400000;
    const ehHoje = d => d && d.getTime() >= hoje.getTime() && d.getTime() < amanha;

    const os = new Map();
    const eventosPorOs = {}, osInfo = {};
    for (const l of linhas) {
        const d = l.dados || {};
        const id = String(d["ID OS"] || "");
        if (!id) continue;
        (eventosPorOs[id] = eventosPorOs[id] || []).push({ data: parse(d.DATA), evento: d.EVENTO, status: d.STATUS, msg: d.MENSAGEM });
        if (!osInfo[id]) osInfo[id] = { cliente: d.CLIENTE, assunto: d.ASSUNTO, bairro: d.BAIRRO, cidade: d.CIDADE };
        if (!os.has(id)) os.set(id, { id, cliente: d.CLIENTE, assunto: d.ASSUNTO, cidade: d.CIDADE, bairro: d.BAIRRO, statusData: null, statusUlt: null, reagHoje: false, abertura: parse(d["DATA/HORA ABERTURA"]) });
        const o = os.get(id);
        const dataEv = parse(d.DATA);
        if (dataEv && (!o.statusData || dataEv > o.statusData)) { o.statusData = dataEv; o.statusUlt = d.STATUS; }
        if (+d.EVENTO === 10 && ehHoje(dataEv)) o.reagHoje = true;
    }

    const reagendadas = [], comerciais = [];
    for (const o of os.values()) {
        if (norm(o.statusUlt) === "finalizada") continue;
        if (o.reagHoje) reagendadas.push(o);
        if (/comercial/.test(norm(o.assunto))) comerciais.push(o);
    }
    reagendadas.sort((a, b) => (b.statusData || 0) - (a.statusData || 0));
    comerciais.sort((a, b) => (a.abertura || 0) - (b.abertura || 0));

    return { reagendadas, comerciais, total: reagendadas.length + comerciais.length, eventosPorOs, osInfo };
}

function notifLinhaOs(o) {
    const assunto = typeof ixcAssuntoCurto === "function" ? ixcAssuntoCurto(o.assunto) : (o.assunto || "—");
    return `
      <li class="notif-os" data-notif-os="${escaparHtml(String(o.id))}" title="Ver a ordem completa">
        <div class="notif-os-topo"><span class="notif-os-cliente">#${escaparHtml(String(o.id))} · ${escaparHtml(o.cliente || "—")}</span></div>
        <div class="notif-os-sub">${escaparHtml(o.cidade || "—")} · ${escaparHtml(assunto)}</div>
      </li>`;
}

function conteudoGrupoNotif(grupo, oss, novas = 0) {
    if (!oss.length) return "";
    const previa = oss.slice(0, NOTIF_PREVIA);
    const resto = oss.length - previa.length;
    const selo = novas > 0 ? ` <span class="notif-novas">${novas.toLocaleString("pt-BR")} nova${novas > 1 ? "s" : ""}</span>` : "";
    return `
      <div class="notif-grupo-titulo">${grupo.icone} ${grupo.rotulo} <span class="escala-pilula">${oss.length.toLocaleString("pt-BR")}</span>${selo}</div>
      <ul class="notif-lista">${previa.map(notifLinhaOs).join("")}</ul>
      ${resto > 0 ? `<button type="button" class="notif-vertodas" data-notif-vertodas="${grupo.id}">ver todas as ${oss.length.toLocaleString("pt-BR")}</button>` : ""}`;
}

async function renderizarNotificacoes() {
    criarDockNotif();

    try {
        notifCache = await calcularNotificacoes();
    } catch (e) {
        console.warn("Notificações:", e);
        return;
    }

    notifProcessar(notifCache);

    const painel = document.getElementById("notifPainel");
    if (painel && painel.classList.contains("aberto")) preencherPainelNotif();
}

const NOTIF_VISTOS_CHAVE = "cop_notif_vistos";

function carregarVistos() { try { return JSON.parse(localStorage.getItem(NOTIF_VISTOS_CHAVE)) || {}; } catch { return {}; } }
function salvarVistos(v) { try { localStorage.setItem(NOTIF_VISTOS_CHAVE, JSON.stringify(v)); } catch {} }

function diaIsoHoje() { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; }

function atualizarBadgeNotif(n) {
    notifNovasCom = n;
    atualizarDockNotif();
}
let notifNovasCom = 0;
const notifTarefas = () => (typeof window.tarefasMinhasAbertas === "function" ? window.tarefasMinhasAbertas() : []);

// engrenagem dourada (mesmo desenho da do menu: gradiente dourado, miolo marinho)
function nfEngrenagem(dentes) {
    const pts = [], passo = 360 / dentes, rad = g => g * Math.PI / 180, pt = (r, g) => `${(r * Math.cos(rad(g))).toFixed(1)},${(r * Math.sin(rad(g))).toFixed(1)}`;
    for (let k = 0; k < dentes; k++) {
        const a = k * passo, w = passo / 4;
        pts.push(pt(96, a - w * 1.35), pt(118, a - w * .8), pt(118, a + w * .8), pt(96, a + w * 1.35));
    }
    return `<svg class="nc-gb" viewBox="-120 -120 240 240" aria-hidden="true"><defs><linearGradient id="ncGrad" gradientUnits="userSpaceOnUse" x1="-120" y1="-120" x2="120" y2="120"><stop offset="0" stop-color="#ffd47a"/><stop offset="1" stop-color="#c98a12"/></linearGradient></defs><polygon points="${pts.join(" ")}" fill="url(#ncGrad)" stroke="#ffffff55" stroke-width="2" stroke-linejoin="round"/><circle r="80" fill="none" stroke="#ffffff40" stroke-width="2" stroke-dasharray="3 7"/><circle r="34" fill="#0c1630" stroke="#ffffff55" stroke-width="3"/><circle r="12" fill="#F5B335"/></svg>`;
}
const notifTemHover = () => window.matchMedia && window.matchMedia("(hover: hover)").matches;

function criarDockNotif() {
    let dock = document.getElementById("notifDock");
    if (dock) return dock;
    dock = document.createElement("nav");
    dock.id = "notifDock";
    dock.className = "notif-canto";
    dock.setAttribute("aria-label", "Notificações");
    // posições em leque (20° e 70°), como as abas da engrenagem da esquerda; o sino fica no meio (45°)
    const p = g => `--cx:${(Math.cos(g * Math.PI / 180) * .40).toFixed(4)};--cy:${(Math.sin(g * Math.PI / 180) * .40).toFixed(4)}`;
    dock.innerHTML = `<div class="nc-gw">${nfEngrenagem(6)}</div>
        <button type="button" class="nc-no nc-sino" data-nc="painel" style="--cx:.212;--cy:.212;--j:0" title="Notificações" aria-haspopup="true" aria-expanded="false">🔔<span class="nc-total" hidden></span></button>
        <button type="button" class="nc-no" data-nc="comerciais" style="${p(20)};--j:1" title="Comerciais em aberto — ver todas"><b data-nc-n="com">0</b><small>Comerciais</small></button>
        <button type="button" class="nc-no" data-nc="tarefas" style="${p(70)};--j:2" title="Minhas tarefas em aberto — abrir Tarefas"><b data-nc-n="tar">0</b><small>Tarefas</small></button>`;
    document.body.appendChild(dock);
    // toque (sem mouse): o 1º toque abre o leque, como a engrenagem da esquerda
    dock.addEventListener("click", e => { if (!notifTemHover() && !dock.classList.contains("aberta")) { dock.classList.add("aberta"); e.stopPropagation(); e.preventDefault(); } }, true);
    document.addEventListener("click", e => { if (!dock.contains(e.target)) dock.classList.remove("aberta"); });
    dock.querySelectorAll("[data-nc]").forEach(b => b.addEventListener("click", e => {
        e.stopPropagation();
        const qual = b.dataset.nc;
        dock.classList.remove("aberta");
        if (qual === "painel") alternarPainelNotif();
        else if (qual === "comerciais") { fecharPainelNotif(); if (notifCache) { marcarSinoVisto(notifCache); abrirPopupNotif("comerciais"); } }
        else { fecharPainelNotif(); if (typeof mostrarSecao === "function") mostrarSecao("tarefas"); }
        b.blur();
    }));
    atualizarDockNotif();
    posicionarDockNotif();
    return dock;
}

function atualizarDockNotif() {
    const dock = document.getElementById("notifDock");
    if (!dock) return;
    const com = notifCache ? notifCache.comerciais.length : 0;
    const tars = notifTarefas(), atras = tars.filter(t => typeof window.tarefaAtrasada === "function" && window.tarefaAtrasada(t)).length;
    const total = com + tars.length;
    const selo = dock.querySelector(".nc-total");
    selo.hidden = !total;
    selo.textContent = total > 99 ? "99+" : total;
    selo.classList.toggle("alerta", atras > 0);
    selo.title = `${com} comerciais em aberto · ${tars.length} tarefa(s) sua(s) em aberto${atras ? ` (${atras} atrasada${atras > 1 ? "s" : ""})` : ""}`;
    const bCom = dock.querySelector('[data-nc="comerciais"]'), bTar = dock.querySelector('[data-nc="tarefas"]');
    bCom.querySelector("b").textContent = com > 999 ? "999+" : com.toLocaleString("pt-BR");
    bCom.classList.toggle("zero", !com);
    bCom.querySelector(".nc-novo")?.remove();
    if (notifNovasCom > 0) bCom.insertAdjacentHTML("beforeend", `<span class="nc-novo" title="${notifNovasCom} nova(s)"></span>`);
    bTar.querySelector("b").textContent = tars.length;
    bTar.classList.toggle("zero", !tars.length);
    bTar.classList.toggle("alerta", atras > 0);
    bTar.title = `Minhas tarefas em aberto${atras ? ` — ${atras} atrasada${atras > 1 ? "s" : ""}` : ""} — abrir Tarefas`;
    dock.setAttribute("aria-label", `Notificações: ${com} comerciais em aberto, ${tars.length} tarefas em aberto`);
}

// sobe se o botão de filtro do celular (.filtro-flutuante) estiver no canto direito
function posicionarDockNotif() {
    const dock = document.getElementById("notifDock");
    if (!dock) return;
    let baixo = 0;
    document.querySelectorAll(".filtro-flutuante").forEach(el => {
        const cs = getComputedStyle(el);
        if (el.hidden || cs.display === "none" || cs.visibility === "hidden" || cs.position !== "fixed") return;
        const r = el.getBoundingClientRect();
        if (r.height && r.right >= window.innerWidth - 40) baixo = Math.max(baixo, Math.round(window.innerHeight - r.top) + 6);
    });
    if (dock.style.bottom !== `${baixo}px`) dock.style.bottom = `${baixo}px`;
}

function dispararAviso(titulo, corpo, tag) {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    try {
        const n = new Notification(titulo, { body: corpo, tag, icon: "img/logo.png", renotify: true });
        n.onclick = () => { window.focus(); abrirPainelNotif(); n.close(); };
    } catch (e) {  }
}

function notifNovos(cache) {
    const v = carregarVistos();
    const reag = v.reag || {}, com = v.com || {};
    return {
        reag: [],
        com: cache.comerciais.filter(o => !com[o.id])
    };
}

function notifProcessar(cache) {
    const v = carregarVistos();
    if (v.dia !== diaIsoHoje()) { v.dia = diaIsoHoje(); v.reag = {}; }
    v.reag = v.reag || {}; v.com = v.com || {};

    if (!v.popped) v.popped = { ...v.com };

    if (!v.baselineFeito) {
        cache.reagendadas.forEach(o => v.reag[o.id] = 1);
        cache.comerciais.forEach(o => { v.com[o.id] = 1; v.popped[o.id] = 1; });
        v.baselineFeito = true;
        salvarVistos(v);
        atualizarBadgeNotif(0);
        return;
    }

    const novos = notifNovos(cache);
    atualizarBadgeNotif(novos.com.length);

    const popar = cache.comerciais.filter(o => !v.popped[o.id]);
    if (popar.length && ("Notification" in window) && Notification.permission === "granted") {
        if (popar.length === 1) { const o = popar[0]; dispararAviso("Ordem comercial em aberto", `#${o.id} · ${o.cliente || ""}`, `com-${o.id}`); }
        else dispararAviso(`${popar.length} ordens comerciais em aberto`, "Novas OS comerciais — confira no COP", "com-multi");
    }
    popar.forEach(o => v.popped[o.id] = 1);
    salvarVistos(v);
}

function marcarSinoVisto(cache) {
    if (!cache) return;
    const v = carregarVistos();
    v.reag = v.reag || {}; v.com = v.com || {};
    cache.reagendadas.forEach(o => v.reag[o.id] = 1);
    cache.comerciais.forEach(o => v.com[o.id] = 1);
    salvarVistos(v);
    atualizarBadgeNotif(0);
}

let notifUltimoCap = null, notifConferidoEm = 0;
async function notifChecarNovidade() {
    if (typeof supabaseClient === "undefined") return;
    if (document.hidden) return;            // 04/12 (cota de log): aba escondida não consulta; confere ao voltar
    notifConferidoEm = Date.now();
    try {
        const { data } = await supabaseClient.from("os_pendentes").select("capturado_em").order("capturado_em", { ascending: false }).limit(1);
        const cap = data && data[0] && data[0].capturado_em;
        if (cap && cap !== notifUltimoCap) {
            notifUltimoCap = cap;
            if (typeof invalidarCacheOsPendentes === "function") invalidarCacheOsPendentes();
            await renderizarNotificacoes();
        }
    } catch (e) {  }
}

function atualizarBotaoAtivarNotif() {
    const b = document.getElementById("notifAtivar");
    if (!b) return;
    const estado = ("Notification" in window) ? Notification.permission : "unsupported";
    b.hidden = estado === "granted" || estado === "unsupported";
    b.textContent = estado === "denied" ? "Avisos bloqueados no navegador" : "Ativar avisos no navegador";
    b.disabled = estado === "denied";
}

function preencherPainelNotif() {
    const painel = document.getElementById("notifPainel");
    if (!painel || !notifCache) return;
    const corpo = painel.querySelector(".notif-corpo");
    const novos = notifNovos(notifCache);
    const com = conteudoGrupoNotif(NOTIF_GRUPOS[0], notifCache.comerciais, novos.com.length);
    const tars = notifTarefas();
    const atrasadaT = t => typeof window.tarefaAtrasada === "function" && window.tarefaAtrasada(t);
    const dBR = iso => iso ? iso.slice(0, 10).split("-").reverse().slice(0, 2).join("/") : "";
    const tar = tars.length ? `
      <div class="notif-grupo-titulo">${NOTIF_GRUPOS[1].icone} ${NOTIF_GRUPOS[1].rotulo} <span class="escala-pilula">${tars.length}</span></div>
      <ul class="notif-lista">${tars.slice(0, NOTIF_PREVIA).map(t => `
        <li class="notif-tarefa" data-notif-tarefa title="Abrir minhas tarefas">
          <div class="tt">${escaparHtml(t.titulo)}</div>
          <div class="ts">${t.status === "andamento" ? "Em andamento" : "Pendente"}${t.prazo ? ` · <span class="${atrasadaT(t) ? "atras" : ""}">prazo ${dBR(t.prazo)}${atrasadaT(t) ? " (atrasada)" : ""}</span>` : ""}${t.prioridade === "alta" ? " · prioridade alta" : ""} · de ${escaparHtml(t.criado_por_nome || "—")}</div>
        </li>`).join("")}</ul>
      ${tars.length > NOTIF_PREVIA ? `<button type="button" class="notif-vertodas" data-notif-tarefa>ver todas as ${tars.length}</button>` : ""}` : "";
    corpo.innerHTML = (com + tar) || `<p class="notif-vazio">Nada pendente por aqui. 🎉</p>`;
    corpo.querySelectorAll("[data-notif-tarefa]").forEach(el =>
        el.addEventListener("click", () => { fecharPainelNotif(); if (typeof mostrarSecao === "function") mostrarSecao("tarefas"); }));

    corpo.querySelectorAll("[data-notif-os]").forEach(li =>
        li.addEventListener("click", () => { abrirTimelineIxc(li.dataset.notifOs, notifCache); fecharPainelNotif(); }));
    corpo.querySelectorAll("[data-notif-vertodas]").forEach(b =>
        b.addEventListener("click", () => abrirPopupNotif(b.dataset.notifVertodas)));
}

function posicionarPainelNotif() {
    const dock = document.getElementById("notifDock");
    const painel = document.getElementById("notifPainel");
    if (!dock || !painel) return;
    // acima da engrenagem fechada (105 + 12 px), alinhado à direita
    painel.style.bottom = `${(parseInt(dock.style.bottom, 10) || 0) + 125}px`;
    painel.style.right = "16px";
}

function abrirPainelNotif() {
    let painel = document.getElementById("notifPainel");
    if (!painel) {
        painel = document.createElement("div");
        painel.id = "notifPainel";
        painel.className = "notif-painel";
        painel.innerHTML = `
            <div class="notif-topo"><h3>Notificações</h3><button type="button" class="notif-ativar" id="notifAtivar" hidden>Ativar avisos no navegador</button></div>
            <div class="notif-corpo"></div>
            <div class="notif-rodape">Pop-up do navegador só pras comerciais · comerciais pelos dados do robô, tarefas em Gestão do COP › Tarefas</div>`;
        document.body.appendChild(painel);
        painel.querySelector("#notifAtivar").addEventListener("click", () => {
            if (!("Notification" in window)) return;
            Notification.requestPermission().then(p => {
                atualizarBotaoAtivarNotif();
                if (p === "granted") dispararAviso("Avisos ativados ✅", "Você será avisado quando abrir uma ordem comercial.", "teste");
            });
        });
    }
    atualizarBotaoAtivarNotif();
    preencherPainelNotif();
    marcarSinoVisto(notifCache);
    posicionarPainelNotif();
    requestAnimationFrame(() => painel.classList.add("aberto"));
    document.querySelector("#notifDock .nc-sino")?.setAttribute("aria-expanded", "true");
}

function fecharPainelNotif() {
    const painel = document.getElementById("notifPainel");
    if (painel) painel.classList.remove("aberto");
    document.querySelector("#notifDock .nc-sino")?.setAttribute("aria-expanded", "false");
}

function alternarPainelNotif() {
    const painel = document.getElementById("notifPainel");
    if (painel && painel.classList.contains("aberto")) fecharPainelNotif();
    else abrirPainelNotif();
}

function abrirPopupNotif(grupoId) {
    document.querySelector(".notif-popup-fundo")?.remove();
    const grupo = NOTIF_GRUPOS.find(g => g.id === grupoId);
    const oss = notifCache.comerciais.slice(0, NOTIF_TETO);
    const total = notifCache.comerciais.length;
    const linhas = oss.map(o => {
        const assunto = typeof ixcAssuntoCurto === "function" ? ixcAssuntoCurto(o.assunto) : (o.assunto || "—");
        return `
          <li class="ixc-os ixc-os-click" data-notif-os="${escaparHtml(String(o.id))}" title="Ver a ordem completa">
            <div class="ixc-os-linha"><span class="ixc-os-cliente">#${escaparHtml(String(o.id))} · ${escaparHtml(o.cliente || "—")}</span></div>
            <div class="ixc-os-sub">${escaparHtml(o.cidade || "—")} · ${escaparHtml(assunto)}</div>
          </li>`;
    }).join("");

    const fundo = document.createElement("div");
    fundo.className = "ixc-popup-fundo notif-popup-fundo";
    fundo.innerHTML = `
      <div class="ixc-popup" role="dialog" aria-modal="true" aria-label="${escaparHtml(grupo.rotulo)}">
        <div class="ixc-popup-topo">
          <div><h2>${grupo.icone} ${escaparHtml(grupo.rotulo)} <span class="escala-pilula">${total.toLocaleString("pt-BR")} OS</span></h2><p>${escaparHtml(grupo.dica)}${total > NOTIF_TETO ? ` — mostrando as ${NOTIF_TETO} primeiras` : ""}</p></div>
          <button type="button" class="ixc-popup-fechar" aria-label="Fechar">✕</button>
        </div>
        <div class="ixc-popup-corpo">${oss.length ? `<ul class="ixc-lista">${linhas}</ul>` : '<p class="alerta-vazio">Nenhuma OS aqui agora.</p>'}</div>
      </div>`;
    document.body.appendChild(fundo);
    document.body.classList.add("ixc-popup-aberto");
    const fechar = () => { fundo.remove(); if (!document.querySelector(".ixc-popup-fundo")) document.body.classList.remove("ixc-popup-aberto"); };
    fundo.addEventListener("click", e => { if (e.target === fundo) fechar(); });
    fundo.querySelector(".ixc-popup-fechar").addEventListener("click", fechar);
    fundo.querySelectorAll("[data-notif-os]").forEach(li =>
        li.addEventListener("click", () => abrirTimelineIxc(li.dataset.notifOs, notifCache)));
    fundo.querySelector(".ixc-popup-fechar").focus();
}

function registrarNotificacoes() {
    if (document.getElementById("notifCssTag")) return;
    const estilo = document.createElement("style");
    estilo.id = "notifCssTag";
    estilo.textContent = NOTIF_CSS;
    document.head.appendChild(estilo);

    // o sino do cabeçalho fica escondido (CSS); o quadro do canto nasce no 1º renderizarNotificacoes (após o login)
    document.addEventListener("tarefas-atualizadas", () => {
        if (!document.getElementById("notifDock") && window.APP && APP.usuario) criarDockNotif();
        atualizarDockNotif();
        const painel = document.getElementById("notifPainel");
        if (painel && painel.classList.contains("aberto")) preencherPainelNotif();
    });
    setInterval(posicionarDockNotif, 1500);

    document.addEventListener("click", e => {
        const painel = document.getElementById("notifPainel");
        if (painel && painel.classList.contains("aberto") && !painel.contains(e.target) && e.target.closest("#notifDock") === null) fecharPainelNotif();
    });
    document.addEventListener("keydown", e => { if (e.key === "Escape") fecharPainelNotif(); });
    window.addEventListener("resize", () => { posicionarDockNotif(); posicionarPainelNotif(); });

    setInterval(notifChecarNovidade, 5 * 60 * 1000);
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden && Date.now() - notifConferidoEm >= 5 * 60 * 1000) notifChecarNovidade();
    });
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", registrarNotificacoes);
else registrarNotificacoes();
