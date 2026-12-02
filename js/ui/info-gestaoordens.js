// 02/12: o painel guardava o retrato de quando a página abriu e não atualizava mais.
// Agora reaproveita os dados só por 5 min; depois relê o arquivo do robô (R2) ao abrir/voltar para a aba.
let igoModelo = null, igoModeloEm = 0;
const IGO_VALIDADE_MS = 5 * 60 * 1000;
async function igoBacklog() {
    if (igoModelo && Date.now() - igoModeloEm < IGO_VALIDADE_MS) return igoModelo;
    if (typeof buscarOsPendentesCacheado !== "function" || typeof montarBacklog !== "function") return igoModelo;
    const linhas = await buscarOsPendentesCacheado();
    igoModelo = montarBacklog(linhas);
    igoModeloEm = Date.now();
    if (typeof agendaBacklogCache !== "undefined") agendaBacklogCache = igoModelo;
    return igoModelo;
}

function igoDiasAberta(abertura, hoje) {
    if (!abertura) return null;
    const d0 = new Date(abertura.getFullYear(), abertura.getMonth(), abertura.getDate());
    return Math.max(0, Math.round((hoje.getTime() - d0.getTime()) / 86400000));
}

const IGO_FAIXAS_IDADE = [
    { rotulo: "Hoje", cor: "azul", de: 0, ate: 0 },
    { rotulo: "1 dia", cor: "azul", de: 1, ate: 1 },
    { rotulo: "2 dias", cor: "azul", de: 2, ate: 2 },
    { rotulo: "3 dias", cor: "laranja", de: 3, ate: 3 },
    { rotulo: "4–10 dias", cor: "laranja", de: 4, ate: 10 },
    { rotulo: "+10 dias", cor: "vermelho", de: 11, ate: Infinity }
];

// Situação atual da OS (última movimentação) no gráfico por cidade.
// "Aberta" junta o que ainda não foi agendado nem está em campo: aberta, assumida, encaminhada, análise, aguardando agendamento...
const IGO_SITUACOES = [
    { id: "agendada", rotulo: "Agendada", cor: "azul" },
    { id: "execucao", rotulo: "Execução / deslocamento", cor: "roxo" },
    { id: "aberta", rotulo: "Aberta (assumida, encaminhada, análise…)", cor: "amarelo" }
];

function igoSituacao(o) {
    const st = typeof ixcNorm === "function" ? ixcNorm(o.status) : String(o.status ?? "").toLowerCase();
    if (st === "agendada") return "agendada";
    if (st.includes("execu") || st.includes("desloca")) return "execucao";
    return "aberta";
}

// 26/11: gráfico por cidade pelo PRAZO — mesmas regras da mensagem 8h/18h do PENDENCIAS
// (C:\cop-robo\relatorios\levantamento-b2c\msg-instal-atrasadas.js, cto-atend.js, classe.js).
// Instalação 72h, o resto 48h, contado da abertura da OS. Fora do prazo: CTO nas mensagens → "CTO";
// cliente pediu outra data / ausente → "Pediu outra data"; senão "Atrasada".
const IGO_PRAZO = [
    { id: "prazo", rotulo: "No prazo", cor: "verde" },
    { id: "atr", rotulo: "Atrasada", cor: "vermelho" },
    { id: "ped", rotulo: "Cliente pediu outra data", cor: "amarelo" },
    { id: "cto", rotulo: "Problema de CTO", cor: "roxo" }
];
const IGO_RX_CTO = /\b(ctos?|caixas?|cx|ceo)\b[^.;]{0,60}(cheia|lotad|sem vaga|sem porta|expan|sem potencia|sem sinal|atenuad|limpeza)|(sem vaga|sem porta|porta vaga|sem potencia|cheia|lotad)[^.;]{0,40}\b(ctos?|caixas?|cx)\b|troca de splitter|cto expandida|portas? liberad|limpe[sz]a da cto|lacre: sem potencia|potencia (alta|baixa|ruim)/;
const IGO_RX_PEDIU = /(solicit\w*|pediu|pede|prefere|preferiu|optou)( o| a| uma| um| pelo| para)? (reagend\w*|remarc\w*|outr[oa] (dia|data|horario|periodo)|(para|pra) (o )?(dia|segunda|terca|quarta|quinta|sexta|sabado|domingo|amanha|semana|proxim)|(instalacao|visita|atendimento|agendamento) (para|pra) (o )?(dia|segunda|terca|quarta|quinta|sexta|sabado|amanha|proxim))|a pedido d[oa] (cliente|titular)|(conforme|por) solicitacao d[oa] cliente|(nao|ninguem) (havera|tera|vai ter|estara|vai estar|esta|se encontra|pode receber|podera receber)[^.]{0,40}(local|residencia|casa|receber)|so (se encontra|esta|estara|vai estar|fica|pode)[^.]{0,30}(local|residencia|casa|fim de semana|finais de semana|sabado|domingo|apos|depois|a partir)|(cliente|titular|responsavel)[^.]{0,20}(remarc\w*|reagend\w*|marcou|mudou a data|trocou a data|alterou a data)|remarcad[oa] (pra|para|a pedido)|indisponibilidade|(cliente|titular|responsavel)[^.]{0,30}(viajando|viajou|em viagem|internad|hospital)/;
const IGO_RX_AUSENTE = /cliente (nao interagiu|ausente|nao atendeu|nao respondeu|nao estava)|ninguem (atendeu|no local|em casa)|nao (havia|tinha) ninguem|sem contato com o cliente|sem retorno do cliente|local fechado|portao (fechado|trancado)/;
const igoTxt = t => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

function igoSlaHoras(o) {
    const g = typeof grupoDoAssunto === "function" ? grupoDoAssunto(o.assunto) : o.assunto;
    return /instala/i.test(igoTxt(g)) ? 72 : 48;
}

function igoPrazo(o, eventos, agora) {
    if (!o.abertura || (agora - o.abertura.getTime()) / 3600000 <= igoSlaHoras(o)) return "prazo";
    const txt = (eventos || []).map(e => igoTxt(e.msg)).filter(Boolean);
    if (!txt.some(t => /passagem obstruida|desobstru/.test(t)) && txt.some(t => IGO_RX_CTO.test(t))) return "cto";
    if (txt.some(t => (IGO_RX_PEDIU.test(t) && !/bcop solicitou/.test(t)) || IGO_RX_AUSENTE.test(t))) return "ped";
    return "atr";
}

const IGO_PRIO_GRUPOS = [
    { id: "semAgenda", rotulo: "Sem agendamento", cor: "vermelho" },
    { id: "agendada", rotulo: "Agendadas", cor: "azul" },
    { id: "assumida", rotulo: "Assumidas", cor: "roxo" },
    { id: "desloc", rotulo: "Em deslocamento", cor: "ciano" },
    { id: "exec", rotulo: "Em execução", cor: "laranja" },
    { id: "finalizada", rotulo: "Finalizadas hoje", cor: "verde" }
];

function igoPrioridades(modelo, itens, hoje, passa) {
    const grupos = Object.fromEntries(IGO_PRIO_GRUPOS.map(g => [g.id, []]));
    if (typeof PrioridadeEngine === "undefined") return null;
    const norm = typeof ixcNorm === "function" ? ixcNorm : (t => String(t ?? "").toLowerCase());
    for (const o of itens) {
        const pedidos = PrioridadeEngine.pedidosDaOS(modelo.eventosPorOs?.[String(o.id)]);
        if (!pedidos.length) continue;
        const st = norm(o.status);
        const item = { ...o, pedidos };
        if (st === "deslocamento") grupos.desloc.push(item);
        else if (st.includes("execu")) grupos.exec.push(item);
        else if (o.assumida) grupos.assumida.push(item);
        else if (o.agendada) grupos.agendada.push(item);
        else grupos.semAgenda.push(item);
    }

    const amanha = hoje.getTime() + 86400000;
    for (const ordem of APP?.dados?.ordens?.values?.() ?? []) {
        const df = ordem.dataFechamento;
        if (!df || df.getTime() < hoje.getTime() || df.getTime() >= amanha || norm(ordem.statusAtual) !== "finalizada" || !passa(ordem)) continue;
        const pedidos = PrioridadeEngine.pedidosDaOS(ordem.movimentacoes);
        if (pedidos.length) grupos.finalizada.push({ id: ordem.id, cliente: ordem.cliente, cidade: ordem.cidade, bairro: ordem.bairro, assunto: ordem.assunto, hora: df, pedidos, fechada: true });
    }
    const todos = Object.values(grupos).flat();
    return { grupos, total: todos.length, insistentes: todos.filter(i => i.pedidos.length >= 2).length };
}

const IGO_SITUACAO_PILULA = {
    branco: { txt: "Em branco", cor: "vermelho" },
    "outra-cidade": { txt: "Outra cidade", cor: "vermelho" },
    novo: { txt: "Nunca apareceu", cor: "laranja" },
    raro: { txt: "Raro", cor: "cinza" },
    variacao: { txt: "Escrito diferente", cor: "roxo" }
};

function igoDetalheBairro(s) {
    const partes = [];
    if (s.tipo === "outra-cidade") partes.push(`comum em ${s.cidadeOutra} (${IG.fmt(s.qtdOutra)} OS)`);
    else if (s.tipo === "variacao") partes.push(`costuma vir como ${s.comoCostuma}`);
    else if (s.tipo === "raro") partes.push(`${IG.fmt(s.qtd)} OS no histórico`);
    if (s.regiao) partes.push(`região ${s.regiao}`);
    return partes.join(" · ") || "—";
}

async function igoCartaoBairros(itens) {
    if (typeof situacaoBairroBacklog !== "function" || typeof historicoBairrosBacklog !== "function") return null;
    const hist = historicoBairrosBacklog();
    let idx = null;
    try { idx = typeof mapaBairrosBacklog === "function" ? await mapaBairrosBacklog() : null; } catch { idx = null; }
    const base = { titulo: "Bairros fora do normal", cor: "roxo", icone: "mapa", span: 3 };
    if (!hist) {
        return { ...base, sub: "Bairro como está na OS × histórico da cidade",
            blocos: [{ t: "nota", html: "Carregue a base de OS (relatório de ordens) pra conferir os bairros com o histórico de cada cidade." }] };
    }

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
    const ordem = typeof SITUACAO_BAIRRO_BACKLOG !== "undefined" ? SITUACAO_BAIRRO_BACKLOG : {};
    const estranhos = lista.filter(g => IGO_SITUACAO_PILULA[g.situacao.tipo])
        .sort((a, b) => (ordem[a.situacao.tipo]?.ordem ?? 9) - (ordem[b.situacao.tipo]?.ordem ?? 9)
            || b.oss.length - a.oss.length || a.cidade.localeCompare(b.cidade, "pt-BR"));
    const osEstranhas = estranhos.reduce((s, g) => s + g.oss.length, 0);
    const TETO = 12;

    return {
        ...base,
        sub: `${IG.fmt(lista.length)} bairros com OS em aberto · ${IG.fmt(estranhos.length)} fora do normal`,
        selo: estranhos.length ? `${IG.fmt(osEstranhas)} OS` : "",
        blocos: [
            estranhos.length
                ? {
                    t: "tabela", cab: ["Cidade", "Bairro na OS", "OS", "Situação", "Detalhe"], num: [2],
                    linhas: estranhos.slice(0, TETO).map(g => ({
                        celulas: [g.cidade, g.nome || "(em branco)", g.oss.length, IGO_SITUACAO_PILULA[g.situacao.tipo], igoDetalheBairro(g.situacao)],
                        acao: () => abrirPopupBacklog(`${g.nome || "(bairro em branco)"} · ${g.cidade}`, g.oss)
                    }))
                }
                : { t: "nota", html: "Nenhum bairro fora do normal nas OS em aberto." },
            estranhos.length > TETO ? { t: "nota", html: `Mostrando os ${TETO} primeiros — a lista completa está em <b>Bairros em aberto</b>, logo abaixo.` } : null
        ]
    };
}

const igoFiltro = { cidades: [], assuntos: [], detalhe: [] };   // detalhe = assunto pelo nome (cartão "Por assunto"), 01/12

function igoOpcoesFiltro(lista, chave) {
    const m = new Map();
    for (const o of lista) { const k = chave(o); m.set(k, (m.get(k) ?? 0) + 1); }
    return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "pt-BR"));
}

function igoRotuloRecorte(valores, nome, plural) {
    if (!valores.length) return "";
    return valores.length <= 2 ? valores.map(nome).join(" + ") : `${valores.length} ${plural}`;
}

// 23/11: relatório saiu da Agenda (operação) e foi para a aba "Ordens" (agenda-agendadas)
registrarInfografico("agenda-agendadas", async () => {
    const modelo = await igoBacklog();
    if (!modelo || !modelo.total) return [];
    const hoje = typeof ixcMeiaNoite === "function" ? ixcMeiaNoite() : new Date(new Date().setHours(0, 0, 0, 0));
    // 25/11: assunto vai pelo GRUPO (js/config/assuntosequivalentes.js); rompimento, VoIP e portabilidade não contam
    const unificar = typeof grupoDoAssunto === "function" ? grupoDoAssunto
        : typeof assuntoUnificado === "function" ? assuntoUnificado : (a => a);
    const foraRel = typeof assuntoForaDoRelatorioCampo === "function" ? assuntoForaDoRelatorioCampo : () => false;
    const nomeAssunto = a => typeof grupoDoAssunto === "function" ? a : IG.assuntoCurto(a);
    const cidadeDe = o => o.cidade || "—";
    const passaCidade = o => !igoFiltro.cidades.length || igoFiltro.cidades.includes(cidadeDe(o));
    const passaAssunto = o => !igoFiltro.assuntos.length || igoFiltro.assuntos.includes(unificar(o.assunto));
    const detDe = o => IG.assuntoCurto(o.assunto);
    const passaDet = o => !igoFiltro.detalhe.length || igoFiltro.detalhe.includes(detDe(o));
    const passa = o => passaCidade(o) && passaAssunto(o) && passaDet(o);

    const base = modelo.itens.filter(o => !foraRel(o.assunto));
    const daCidade = base.filter(o => passaCidade(o) && passaDet(o)), doAssunto = base.filter(o => passaAssunto(o) && passaDet(o));
    const semDet = base.filter(o => passaCidade(o) && passaAssunto(o));     // o cartão "Por assunto" mostra todos para poder escolher
    const opCidades = igoOpcoesFiltro(doAssunto, cidadeDe);
    const opAssuntos = igoOpcoesFiltro(daCidade, o => unificar(o.assunto));
    const opDetalhe = igoOpcoesFiltro(semDet, detDe);
    igoFiltro.cidades = igoFiltro.cidades.filter(c => opCidades.some(([x]) => x === c));
    igoFiltro.assuntos = igoFiltro.assuntos.filter(a => opAssuntos.some(([x]) => x === a));
    igoFiltro.detalhe = igoFiltro.detalhe.filter(a => opDetalhe.some(([x]) => x === a));

    const itens = base.filter(passa);
    const total = itens.length;
    const recorteAssunto = igoRotuloRecorte(igoFiltro.assuntos, nomeAssunto, "grupos");
    const recorteDet = igoRotuloRecorte(igoFiltro.detalhe, a => a, "assuntos");
    const recorte = [igoRotuloRecorte(igoFiltro.cidades, c => c, "cidades"), recorteAssunto, recorteDet].filter(Boolean).join(" · ");
    const pop = (titulo, oss) => () => abrirPopupBacklog(recorte ? `${titulo} · ${recorte}` : titulo, oss);
    const cartoes = [];
    const refazer = () => { renderizarInfografico("agenda-agendadas"); if (typeof redesenharAgendaAgendadas === "function") redesenharAgendaAgendadas(); };
    cartoes.filtros = [
        { rotulo: "Cidade", plural: "cidades", feminino: true, todos: `Todas as cidades (${IG.fmt(doAssunto.length)})`, valores: igoFiltro.cidades,
            opcoes: opCidades.map(([c, n]) => ({ valor: c, nome: c, n })),
            aoMudar: v => { igoFiltro.cidades = v; refazer(); } },
        { rotulo: "Grupo de assunto", plural: "grupos", todos: `Todos os grupos (${IG.fmt(daCidade.length)})`, valores: igoFiltro.assuntos,
            opcoes: opAssuntos.map(([a, n]) => ({ valor: a, nome: nomeAssunto(a), n })),
            aoMudar: v => { igoFiltro.assuntos = v; refazer(); } },
        { rotulo: "Assunto", plural: "assuntos", todos: `Todos os assuntos (${IG.fmt(semDet.length)})`, valores: igoFiltro.detalhe,
            opcoes: opDetalhe.map(([a, n]) => ({ valor: a, nome: a, n })),
            aoMudar: v => { igoFiltro.detalhe = v; refazer(); } }
    ];
    cartoes.limparFiltros = () => { igoFiltro.cidades = []; igoFiltro.assuntos = []; igoFiltro.detalhe = []; refazer(); };
    cartoes.filtrosNoTopo = true;   // 24/11: filtro de cidade/assunto no topo da aba

    const agendadas = itens.filter(i => i.agendada);
    const semAgenda = itens.filter(i => !i.agendada);
    const reagendadas = itens.filter(i => i.reagendamentos > 0);
    const assumidas = itens.filter(i => i.assumida);
    const antigas = itens.filter(i => i.antiga);
    cartoes.push({
        titulo: "OS de campo em aberto", sub: recorte || "Agendadas × sem agendamento", cor: "azul", icone: "caixa",
        blocos: [
            { t: "destaque", fatias: [{ rotulo: "Agendadas", n: agendadas.length, cor: "azul" }, { rotulo: "Sem agendamento", n: semAgenda.length, cor: "laranja" }],
                centro: IG.fmt(total), sub: "em aberto", valor: IG.pctDe(semAgenda.length, total), corValor: "laranja", texto: "ainda <b>sem agendamento</b>" },
            { t: "kpis", itens: [
                { rotulo: "Agendadas", valor: IG.fmt(agendadas.length), cor: "azul", acao: pop("Agendadas", agendadas) },
                { rotulo: "Reagendadas", valor: IG.fmt(reagendadas.length), cor: "laranja", acao: pop("Reagendadas", reagendadas) },
                { rotulo: "Assumidas", valor: IG.fmt(assumidas.length), cor: "roxo", acao: pop("Assumidas", assumidas) },
                { rotulo: `+${typeof BACKLOG_DIAS_ANTIGA !== "undefined" ? BACKLOG_DIAS_ANTIGA : 3} dias`, valor: IG.fmt(antigas.length), cor: "vermelho", acao: pop("Mais de 3 dias em aberto", antigas) }
            ] }
        ]
    });

    const faixas = IGO_FAIXAS_IDADE.map(f => ({ ...f, oss: [] }));
    let semData = 0;
    for (const o of itens) {
        const d = igoDiasAberta(o.abertura, hoje);
        if (d === null) { semData++; continue; }
        faixas.find(f => d >= f.de && d <= f.ate)?.oss.push(o);
    }
    const velhas = faixas[faixas.length - 1].oss.length;
    cartoes.push({
        titulo: "Há quanto tempo estão abertas", sub: "Idade das OS de campo (pela abertura)", cor: "laranja", icone: "relogio",
        blocos: [
            { t: "colunas", itens: faixas.map(f => ({ rotulo: f.rotulo, n: f.oss.length, cor: f.cor, acao: f.oss.length ? pop(`Abertas: ${f.rotulo}`, f.oss) : null })) },
            { t: "nota", html: (velhas ? `<b>${IG.fmt(velhas)} OS</b> abertas há mais de 10 dias.` : "Nenhuma OS aberta há mais de 10 dias.")
                + (semData ? ` ${IG.fmt(semData)} sem data de abertura.` : "") }
        ]
    });

    const prio = igoPrioridades(modelo, itens, hoje, passa);
    if (prio) {
        const gruposComOs = IGO_PRIO_GRUPOS.filter(g => prio.grupos[g.id].length);
        const abrir = g => () => {
            const lista = prio.grupos[g.id];
            if (g.id === "finalizada" && typeof abrirPopupPrioridade === "function") abrirPopupPrioridade(`Pedido de prioridade · ${g.rotulo}`, lista);
            else abrirPopupBacklog(`Pedido de prioridade · ${g.rotulo}`, lista);
        };
        cartoes.push({
            titulo: "Pedidos de prioridade", sub: "Com pedido de urgência nas mensagens", cor: "vermelho", icone: "alerta",
            selo: prio.insistentes ? `${IG.fmt(prio.insistentes)} pediram 2x+` : "",
            blocos: prio.total
                ? [
                    { t: "waffle", grupos: gruposComOs.map(g => ({ rotulo: g.rotulo, n: prio.grupos[g.id].length, cor: g.cor })) },
                    { t: "linhas", total: prio.total, itens: gruposComOs.map(g => ({ rotulo: g.rotulo, n: prio.grupos[g.id].length, cor: g.cor, extra: IG.pctDe(prio.grupos[g.id].length, prio.total), acao: abrir(g) })) }
                ]
                : [{ t: "nota", html: "Nenhuma OS de campo em aberto com pedido de prioridade ou urgência nas mensagens." }]
        });
    }

    // 26/11 (usuário): cada ASSUNTO pelo nome (não só o grupo); o grupo vai no rótulo pequeno
    // 01/12: clicar num assunto seleciona (filtra a aba inteira); clicar de novo tira. Os escolhidos ficam sempre na lista.
    const porAssunto = new Map();
    for (const o of semDet) {
        const k = IG.assuntoCurto(o.assunto);
        if (!porAssunto.has(k)) porAssunto.set(k, []);
        porAssunto.get(k).push(o);
    }
    const sel = igoFiltro.detalhe;
    const ordenados = [...porAssunto].sort((a, b) => b[1].length - a[1].length);
    const assuntos = [...ordenados.slice(0, 15), ...ordenados.slice(15).filter(([a]) => sel.includes(a))];
    const totalDet = semDet.length;
    const grupoDe = oss => typeof grupoDoAssunto === "function" ? nomeAssunto(unificar(oss[0].assunto)) : "";
    const alternarDet = a => () => { igoFiltro.detalhe = sel.includes(a) ? sel.filter(x => x !== a) : [...sel, a]; refazer(); };
    cartoes.push({
        titulo: "Por assunto",
        sub: sel.length ? `${sel.length} selecionado${sel.length > 1 ? "s" : ""} · ${IG.fmt(total)} OS · clique de novo para tirar`
            : `Em aberto por assunto${porAssunto.size > 15 ? ` · 15 de ${porAssunto.size}` : ""} · clique para selecionar`,
        selo: sel.length ? "filtrando" : "", cor: "verde", icone: "lista",
        blocos: [
            { t: "linhas", itens: assuntos.map(([a, oss]) => ({
                rotulo: sel.includes(a) ? `✓ ${a}` : a,
                titulo: `${sel.includes(a) ? "Tirar da seleção" : "Selecionar (filtra a aba)"}${grupoDe(oss) ? ` · Grupo: ${grupoDe(oss)}` : ""}`,
                n: oss.length, cor: !sel.length || sel.includes(a) ? "verde" : "cinza", extra: IG.pctDe(oss.length, totalDet), acao: alternarDet(a) })) },
            sel.length ? { t: "nota", html: "A aba inteira está filtrada por esses assuntos. As OS abrem pelos números do cartão <b>OS de campo em aberto</b>." } : null
        ].filter(Boolean)
    });

    const porCidade = new Map();
    for (const o of itens) { const c = o.cidade || "—"; if (!porCidade.has(c)) porCidade.set(c, []); porCidade.get(c).push(o); }
    const cidades = [...porCidade].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], "pt-BR")).slice(0, 12);
    // 26/11: pilhas pelo prazo (no prazo / atrasada / pediu outra data / CTO) — total da cidade em cima da coluna
    const agora = Date.now();
    const prazoDe = new Map(itens.map(o => [o, igoPrazo(o, modelo.eventosPorOs?.[String(o.id)], agora)]));
    const naSituacao = (oss, s) => oss.filter(o => prazoDe.get(o) === s.id);
    cartoes.push({
        titulo: "Por cidade", sub: `${recorteAssunto ? `${recorteAssunto} em aberto` : "OS de campo em aberto"} · total ${IG.fmt(total)} · prazo: instalação 72h, demais 48h (da abertura da OS)`, cor: "azul", icone: "mapa", span: 2,
        blocos: [{ t: "colunas", cor: "azul",
            itens: cidades.map(([c, oss]) => ({ rotulo: c, n: oss.length,
                pilha: IGO_PRAZO.map(s => { const lista = naSituacao(oss, s); return { rotulo: s.rotulo, n: lista.length, cor: s.cor, acao: pop(`${c} · ${s.rotulo}`, lista) }; }) })),
            legenda: IGO_PRAZO.map(s => ({ rotulo: s.rotulo, cor: s.cor, n: naSituacao(itens, s).length })) }]
    });

    const bairros = await igoCartaoBairros(itens);
    if (bairros) cartoes.push(bairros);

    return cartoes;
});
