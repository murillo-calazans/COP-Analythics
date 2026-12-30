const MODULO_DA_SECAO = {
    "inicio": "inicio",
    "acompanhamento-cop": "cop",
    "operacao-hoje": "cop",
    "tarefas": "cop",
    "escala-cop": "cop",    // 16/12: Meu COP + Escala do COP (escala-cop.html num iframe, dados no banco: cop_*)
    "folha-ponto": "cop",   // 06/12: folha-ponto.html num iframe — só admin e colaboradores do COP marcados (folha_ponto_colaboradores)
    "clientes-cto": "clientes",
    "alertas": "clientes",
    "ctos-lacres": "clientes",
    "enderecos": "clientes",
    "agenda-agendadas": "agendador",   // 1ª aba "Ordens" (relatórios)
    "agenda-hoje": "agendador",        // 2ª aba "Agenda"
    "agenda-preagendamento": "agendador", // 3ª aba "Pré-agendamento" das terceiras (30/11)
    "agenda-roteiro": "agendador",       // 4ª aba "Roteiro interno" — equipe interna por cidade (30/12; substitui o Pré-agend. interno)
    "escala-hoje": "escala",
    "escala-contatos": "escala",
    "escala-capacidade": "escala",
    "escala-terceiras": "escala",
    "usuarios": "admin",
    "configuracoes": "admin"
};

const SECOES_SEMPRE_LIBERADAS = ["inicio", "usuarios", "configuracoes"];

function podeVerSecao(nome) {
    if (SECOES_SEMPRE_LIBERADAS.includes(nome)) return true;
    if (nome === "folha-ponto") return (typeof ehAdmin === "function" && ehAdmin()) || APP.folhaPontoColab === true;
    const abas = APP.usuario?.abasVisiveis;
    if (!abas || (typeof ehAdmin === "function" && ehAdmin())) return true;
    // OS agendadas saiu de dentro da Agenda do dia (23/11): quem vê a agenda vê as agendadas
    if (nome === "agenda-agendadas") return abas.includes("agenda-hoje");
    if (nome === "escala-terceiras") return abas.includes("escala-capacidade");
    // 25/11: todo atendente vê o Acompanhamento COP (o conteúdo já vem filtrado pelo grupo do login)
    if (nome === "acompanhamento-cop" || nome === "operacao-hoje" || nome === "tarefas" || nome === "escala-cop") return true;
    // 01/12: todos veem o Pré-agendamento; só admin/editor alteram (tela + RLS de programacao_propostas)
    if (nome === "agenda-preagendamento" || nome === "agenda-roteiro") return true;
    return abas.includes(nome);
}

function primeiraSecaoLiberada(modulo) {
    return Object.keys(MODULO_DA_SECAO).find(s => MODULO_DA_SECAO[s] === modulo && podeVerSecao(s)) ?? null;
}

function registrarNavegacao() {
    const botoes = document.querySelectorAll("[data-secao]");
    botoes.forEach(botao => {
        botao.addEventListener("click", () => mostrarSecao(botao.dataset.secao));
    });

    window.addEventListener("hashchange", abrirSecaoDoEndereco);
    atualizarMenuDoModulo("inicio");

    const logo = document.querySelector("header .logo");
    if (logo) {
        logo.style.cursor = "pointer";
        logo.title = "Início";
        logo.addEventListener("click", () => mostrarSecao("inicio"));
    }
}

function secaoAtiva() {
    return document.querySelector("section.secao.ativa")?.id.replace("secao-", "") ?? "inicio";
}

function renderizarSecaoAtiva() {
    mostrarSecao(secaoAtiva());
}

function abrirSecaoDoEndereco() {
    const nome = decodeURIComponent(location.hash.slice(1));
    if (nome && MODULO_DA_SECAO[nome] && !document.getElementById(`secao-${nome}`)?.classList.contains("ativa")) {
        mostrarSecao(nome);
    }
}

function atualizarMenuDoModulo(nome) {
    const modulo = MODULO_DA_SECAO[nome] || "inicio";

    const abas = document.querySelectorAll("nav.menu [data-secao]");
    const doModulo = [...abas].filter(b => MODULO_DA_SECAO[b.dataset.secao] === modulo && podeVerSecao(b.dataset.secao));
    abas.forEach(b => { b.hidden = doModulo.length < 2 || !doModulo.includes(b); });

    if (typeof marcarModuloAtivoMenuLateral === "function") marcarModuloAtivoMenuLateral(modulo);
}

function mostrarSecao(nome) {

    if (nome === "configuracoes" && typeof ehAdmin === "function" && !ehAdmin()) {
        return mostrarSecao("inicio");
    }

    if (!podeVerSecao(nome)) {
        return mostrarSecao(primeiraSecaoLiberada(MODULO_DA_SECAO[nome]) ?? "inicio");
    }

    const moduloFiltro = MODULO_DA_SECAO[nome] || "ordens";
    if (APP.moduloFiltroAtual && APP.moduloFiltroAtual !== moduloFiltro) {
        APP.filtrosGlobais = {
            dataInicio: inicioMesAtual(), dataFim: fimDeHoje(),
            assuntos: [], cidades: [], bairros: [], operadores: [], setores: [], diagnosticosOcultos: []
        };
        if (typeof atualizarBadgeFiltroGlobal === "function") atualizarBadgeFiltroGlobal();
        if (typeof renderizarFiltrosAtivos === "function") renderizarFiltrosAtivos();
    }
    APP.moduloFiltroAtual = moduloFiltro;

    document.querySelectorAll("section.secao").forEach(secao => {
        secao.classList.toggle("ativa", secao.id === `secao-${nome}`);
    });

    document.querySelectorAll("[data-secao]").forEach(botao => {
        botao.classList.toggle("ativo", botao.dataset.secao === nome);
    });

    atualizarMenuDoModulo(nome);
    if (location.hash.slice(1) !== nome) history.replaceState(null, "", nome === "inicio" ? location.pathname : `#${nome}`);

    if (nome === "inicio") renderizarInicio();
    if (nome === "alertas") renderizarAlertas();
    if (nome === "ctos-lacres") renderizarCtosLacres();
    if (nome === "clientes-cto") renderizarClientesCto();
    if (nome === "enderecos") renderizarEnderecos();
    if (nome === "escala-hoje") renderizarEscalaHoje();
    if (nome === "escala-contatos" && typeof renderizarEscalaContatos === "function") renderizarEscalaContatos();
    if (nome === "escala-capacidade" && typeof renderizarEscalaCapacidade === "function") renderizarEscalaCapacidade();
    if (nome === "escala-terceiras" && typeof renderizarEscalaTerceiras === "function") renderizarEscalaTerceiras();
    if (nome === "acompanhamento-cop" && typeof renderizarAcompanhamentoCop === "function") renderizarAcompanhamentoCop();
    if (nome === "operacao-hoje" && typeof renderizarOperacaoHoje === "function") renderizarOperacaoHoje();
    if (nome === "tarefas" && typeof renderizarTarefas === "function") renderizarTarefas();
    if (nome === "folha-ponto") abrirFolhaPonto();
    if (nome === "escala-cop") abrirEscalaCop();
    if (nome === "agenda-agendadas" && typeof carregarAgendaAgendadas === "function") carregarAgendaAgendadas();
    if (nome === "agenda-preagendamento" && typeof renderizarPreAgendamento === "function") renderizarPreAgendamento();
    if (nome === "agenda-roteiro" && typeof renderizarRoteiroInterno === "function") renderizarRoteiroInterno();
    if (nome === "agenda-hoje") {
        const sub = document.getElementById("agendaHojeData");
        if (sub) sub.textContent = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long" });
        if (typeof ativarAbaAgenda === "function") ativarAbaAgenda("agendadas");
    }

    if (typeof renderizarInfografico === "function") renderizarInfografico(nome);
    if (nome === "usuarios") renderizarAdminUsuarios();
    if (nome === "configuracoes") {
        if (typeof renderizarAcessoUsuarios === "function") renderizarAcessoUsuarios();
    }
}

// ---------- Folha de ponto (06/12/2026) ----------
// A tela é a folha-ponto.html (mesmo login, mesma origem) dentro de um iframe; ela avisa a altura por postMessage.
// A aba só aparece para o admin e para quem está marcado em folha_ponto_colaboradores (1 consulta pequena ao entrar).
async function verificarFolhaPonto() {
    APP.folhaPontoColab = false;
    if (!APP.usuario || (typeof ehAdmin === "function" && ehAdmin())) { atualizarMenuDoModulo(secaoAtiva()); return; }
    try {
        const { data, error } = await supabaseClient.from("folha_ponto_colaboradores")
            .select("ativo").eq("usuario", APP.usuario.id).maybeSingle();
        APP.folhaPontoColab = !error && !!(data && data.ativo);
    } catch { APP.folhaPontoColab = false; }
    atualizarMenuDoModulo(secaoAtiva());
}

function abrirFolhaPonto() {
    const f = document.getElementById("folhaPontoFrame");
    if (!f) return;
    if (!f.getAttribute("src")) f.setAttribute("src", "folha-ponto.html?v=1");
    else try { f.contentWindow.location.reload(); } catch { f.setAttribute("src", "folha-ponto.html?v=1"); }
}

window.addEventListener("message", e => {
    if (e.origin !== location.origin || !e.data || typeof e.data.folhaPontoAltura !== "number") return;
    const f = document.getElementById("folhaPontoFrame");
    if (f) f.style.height = `${Math.max(400, Math.min(e.data.folhaPontoAltura + 24, 20000))}px`;
});

// ---------- Meu COP / Escala do COP (16/12/2026) ----------
// Murillo: "deixar a edição de escala parecida com as da equipe técnica". A tela é a escala-cop.html (mesmo login, mesma
// origem) num iframe; lê as tabelas cop_* (só logado; admin/editor gravam) e avisa a altura por postMessage.
function abrirEscalaCop() {
    const f = document.getElementById("escalaCopFrame");
    if (!f) return;
    if (!f.getAttribute("src")) f.setAttribute("src", "escala-cop.html?v=2");
}
window.addEventListener("message", e => {
    if (e.origin !== location.origin || !e.data || typeof e.data.escalaCopAltura !== "number") return;
    const f = document.getElementById("escalaCopFrame");
    if (f) f.style.height = `${Math.max(400, Math.min(e.data.escalaCopAltura + 24, 20000))}px`;
});
