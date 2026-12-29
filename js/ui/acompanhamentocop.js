// COP > Acompanhamento COP (25/11/2026 — TESTE LOCAL): cada atendente do COP entra com o próprio login e vê
// o SEU grupo de técnicos: técnicos (com telefone), OS agendadas do dia com as observações das mensagens
// (ex.: "só à tarde", "só atende ligação") e as OS reagendadas no dia (quem reagendou + motivo).
// Grupos em configuracoes_app, chave "acompanhamento_cop":
//   { grupos: [{ nome, responsavel, emails[], cidades[], setores[], turno, tecnicos: [{id, nome, cidade, equipe, dupla, telefone}] }] }
// Dados das OS: mesmo arquivo das OS em aberto (R2, buscarOsPendentesCacheado). Uma OS é do grupo quando:
//   1) o técnico da OS (COLABORADOR RESPONSAVEL da última movimentação) é do grupo; ou
//   2) o setor da OS é um setor do grupo (terceiras: agenda vai para a filial, não para o técnico); ou
//   3) a cidade é do grupo e a OS não tem técnico/setor de nenhum grupo ("sem técnico do grupo").
//      21/12: OS em setor de terceira (Conect Veloz, Technomais, Azul, terceirizado) nunca entra pela cidade —
//      só pelo técnico ou pelo setor cadastrado no grupo da terceira (⚙ Grupos).
(function () {
    "use strict";

    const CHAVE = "acompanhamento_cop";
    const SETORES_FORA = new Set(["tecnico infraestrutura amo", "recolhimento terceirizado"]);   // não são dos técnicos do COP
    // 21/12 (Murillo: "o técnico Wanderson da Veloz está aparecendo no grupo da Rayane como reagendamento"): OS da terceira
    // com técnico fora dos grupos (Wanderson Dias - VELOZ não está no grupo do Gilcimar) caía no grupo do COP pela cidade.
    const SETOR_TERCEIRA = /veloz|technomais|azul|terceirizad/;
    const EM_CAMPO = new Set(["deslocamento", "execucao"]);
    // 10/12 (tarefa 98): OS do dia sem técnico identificado vão para um grupo próprio na Operação hoje
    const SEMTEC = "Sem técnico", GI_SEMTEC = -2;
    const LOCAL = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);

    const est = { cfg: null, grupo: null, diaOffset: 0, tec: null, cache: null, editando: false, aviso: null, timer: null, tlTimer: null, aba: "agendadas", tl: null, tlTick: null, setorVisto: new Map() };
    const ATUALIZA_MS = 10 * 60000;    // OS em aberto (arquivo grande): de 10 em 10 min
    // 02/12 (usuário: "tempo real"): o robô publica a timeline a cada 3 min; a página pergunta a cada 1 min.
    // O worker responde 304 quando o arquivo não mudou (ETag) — nada é baixado — e só redesenha se veio versão nova.
    const TL_MS = 60000;
    const $ = id => document.getElementById(id);
    const norm = t => String(t ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase();
    const esc = t => String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const z = n => String(n).padStart(2, "0");
    const isoDia = d => `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
    const dataBR = s => {
        const m = String(s || "").match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[ T](\d{2}):(\d{2}))?/);
        return m && m[3] !== "0000" ? new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0)) : null;
    };
    const hora = d => d ? `${z(d.getHours())}:${z(d.getMinutes())}` : "";
    const nomeBonito = s => String(s || "").trim().toLowerCase()
        .replace(/(^|[\s\-\/(])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos|E)\b/g, w => w.toLowerCase());
    const curto = n => { const p = String(n || "").replace(/\s*-\s*(VELOZ|TECHNOMAIS|AZUL)\s*$/i, "").trim().split(/\s+/); return p.length > 2 ? `${p[0]} ${p[p.length - 1]}` : p.join(" "); };
    const diaAlvo = () => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + est.diaOffset); return d; };
    const rotuloDia = () => {
        const d = diaAlvo(), o = est.diaOffset;
        const nome = o === 0 ? "Hoje" : o === 1 ? "Amanhã" : o === -1 ? "Ontem" : d.toLocaleDateString("pt-BR", { weekday: "long" });
        return `${nome.charAt(0).toUpperCase() + nome.slice(1)}, ${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}`;
    };
    const fones = t => String(t || "").split(/[\/,;]+/).map(x => x.replace(/\D/g, "")).filter(x => x.length >= 10);
    const foneFmt = f => f.length === 11 ? `(${f.slice(0, 2)}) ${f.slice(2, 7)}-${f.slice(7)}` : f.length === 10 ? `(${f.slice(0, 2)}) ${f.slice(2, 6)}-${f.slice(6)}` : f;

    // ---------- observações tiradas das mensagens da OS ----------
    // (o texto já chega sem acento e minúsculo — norm)
    const REGRAS_OBS = [
        { rot: "Só à tarde", cls: "hora", re: /(so|somente|apenas|prefere|preferencia|pode|consegue|estara|esta)\s(\S+\s){0,4}(a|na|de|pela|parte da)\s+tarde|(turno|periodo) da tarde/ },
        { rot: "Só de manhã", cls: "hora", re: /(so|somente|apenas|prefere|preferencia|pode|consegue|estara|esta)\s(\S+\s){0,4}(a|na|de|pela|parte da)\s+manha|(turno|periodo) da manha/ },
        { rot: "1º horário", cls: "hora", re: /(1[ºo°]|primeiro)\s*horario/ },
        { rot: "Horário pedido", cls: "hora", re: /(a partir|apos|depois|antes)\s+d[aeo]s?\s+\d{1,2}\s*(h|:|hs|hrs|horas)|(as|para as)\s+\d{1,2}(:\d\d)?\s*(h|hs|hrs|horas)/ },
        { rot: "Só atende ligação", cls: "contato", re: /(so|somente|apenas)\s(\S+\s){0,3}(por\s)?(ligacao|ligar|telefone|chamada)|nao (tem|usa|possui) (whats|zap|wpp)/ },
        { rot: "Só WhatsApp", cls: "contato", re: /(so|somente|apenas)\s(\S+\s){0,3}(por\s)?(whats|zap|wpp|mensagem)/ },
        { rot: "Ligar antes", cls: "contato", re: /(ligar|ligacao|contato|avisar|entrar em contato)\s(\S+\s){0,3}antes|antes de (ir|sair|chegar|passar)/ },
        { rot: "Urgência", cls: "alerta", re: /urgen|trabalha em casa|home ?office/ },
        { rot: "Fim de semana", cls: "alerta", re: /sabado|domingo|fim de semana|final de semana/ },
        { rot: "Vai avisar", cls: "alerta", re: /(vai|ira) (avisar|retornar|entrar em contato)|aguardar (o )?(retorno|contato) do cliente/ },
        { rot: "Cachorro", cls: "local", re: /cachorro|cao bravo|caes/ },
        { rot: "Portão/portaria", cls: "local", re: /portao|portaria|interfone|porteiro|condominio/ },
        { rot: "Idoso/acessib.", cls: "local", re: /idos[oa]|cadeirante|acamad/ }
    ];
    // mensagem do sistema (não é texto de gente)
    const ehSistema = m => !m || /^(ordem|o\.s\.?|os) (assumida|aberta|encaminhada|finalizada|executada)|^altera[cç][aã]o de (setor|dados)|^ajuste de setor|^chamado aberto|^agendamento de ordem de servi|^usu[aá]rio .{3,60}, iniciou o deslocamento|^\S+ - ordem para \S+\.?$/i.test(String(m).trim());

    function observacoes(msgs) {
        const achou = new Map();
        for (const m of [...msgs].sort((a, b) => (b.data || 0) - (a.data || 0))) {
            if (ehSistema(m.msg)) continue;
            const t = norm(m.msg);
            for (const r of REGRAS_OBS) if (!achou.has(r.rot) && r.re.test(t)) achou.set(r.rot, { ...r, fonte: m.msg, data: m.data });
        }
        return [...achou.values()];
    }

    // ---------- modelo ----------
    function montar(linhas) {
        const porOs = new Map(), reag = [];
        for (const l of linhas) {
            const r = l.dados || l;
            const id = String(r["ID OS"] ?? "").trim();
            if (!id) continue;
            const quando = dataBR(r.DATA);
            let o = porOs.get(id);
            if (!o) {
                o = { id, cliente: String(r.CLIENTE || "").trim(), assunto: String(r.ASSUNTO || "").trim(), cidade: nomeBonito(r.CIDADE),
                    bairro: nomeBonito(r.BAIRRO), setor: String(r.SETOR || "").trim(), login: String(r.LOGIN || "").trim(),
                    agenda: null, status: "", tecId: "", ultima: null, msgs: [] };
                porOs.set(id, o);
            }
            // 21/12 (copiar roteiro): coordenadas do cliente para o link do mapa
            if (!o.lat) { const la = parseFloat(String(r.LATITUDE ?? "").replace(",", ".")), lo = parseFloat(String(r.LONGITUDE ?? "").replace(",", ".")); if (la && lo) { o.lat = la.toFixed(6); o.lng = lo.toFixed(6); } }   // vem "-22.23," às vezes
            const col = String(r["COLABORADOR RESPONSAVEL"] ?? "").trim();
            const hist = String(r.HISTARICO || "");
            // 26/11: mensagem registrada e "Alteração de dados da O.S." trazem o colaborador de QUEM ESCREVEU (atendente do COP),
            // não o técnico — ex.: OS 2058713 agendada p/ David Targino (129) e depois mensagem do Rafael (68) tirava do David
            const movTec = !/^1[56]$/.test(String(r.EVENTO ?? "").trim()) && !/registrou uma mensagem/i.test(hist)
                && !/^altera[cç][aã]o de dados/i.test(String(r.MENSAGEM || "").trim());
            const msg = { data: quando, agenda: dataBR(r.AGENDAMENTO), status: String(r.STATUS || "").trim(), msg: String(r.MENSAGEM || "").trim(), hist, col, movTec,
                tarefa: String(r["PRAXIMA TAREFA"] || "").trim(), resposta: String(r["RESPOSTA PADRAO"] || "").trim() };
            o.msgs.push(msg);
            if (!o.setor && r.SETOR) o.setor = String(r.SETOR).trim();
            if (quando && (!o.ultima || quando >= o.ultima)) {
                o.ultima = quando; o.status = msg.status;
                o.agenda = dataBR(r.AGENDAMENTO);
            }
            if (movTec && col && col !== "0" && quando && (!o.tecQuando || quando >= o.tecQuando)) { o.tecQuando = quando; o.tecId = col; }
            if (/reagendou/i.test(hist) && quando) {
                const quem = (hist.match(/Usu[aá]rio\s+(.+?)\s*,\s*reagendou/i) || [])[1] || "";
                reag.push({ os: o, data: quando, quem: quem.trim(), col, msg: msg.msg, resposta: msg.resposta, status: msg.status });
            }
        }
        // técnico da OS: última movimentação DE TÉCNICO com colaborador (acima); sem nenhuma, a última com colaborador
        for (const o of porOs.values()) if (!o.tecId) {
            const m = o.msgs.filter(x => x.col && x.col !== "0" && x.data).sort((a, b) => b.data - a.data)[0];
            if (m) o.tecId = m.col;
        }
        // 10/12 (tarefa 98): agenda que a OS tinha ANTES do reagendamento — diz se ela estava na agenda de hoje
        for (const r of reag) {
            const antes = r.os.msgs.filter(m => m.data && m.data < r.data).sort((a, b) => b.data - a.data)[0];
            r.agendaAntes = antes ? antes.agenda : null;
        }
        // 04/12: guarda o setor de cada OS vista em aberto — depois de finalizada ela sai do arquivo e a timeline não traz o setor
        for (const o of porOs.values()) if (o.setor) est.setorVisto.set(o.id, o.setor);
        const geradoEm = linhas[0] && linhas[0].capturado_em;
        return { porOs, reag, geradoEm, lidoEm: Date.now() };
    }

    // ---------- grupos ----------
    // 30/11: coberturas de folga — num período, os técnicos de um grupo passam para outro grupo.
    // grupos() já devolve os grupos "do dia" (com os emprestados); o editor usa gruposBase().
    const gruposBase = () => (est.cfg && est.cfg.grupos) || [];
    // 09/12 (Murillo: "mudar o nome para Fabio Bento"): nome mostrado no card ≠ nome usado para casar com o IXC/escala.
    // t.nome continua o nome completo do IXC (vínculos por nome/ID não mudam); t.apelido = "Nome no card" (7ª coluna do ⚙ Grupos).
    // Sem apelido: 1º + último nome; se isso repetir o de OUTRO técnico (Fabio Bento dos Santos × Fabio Santos), 1º + 2º nome.
    let apCache = { cfg: null, cont: null };
    function nomeTec(t) {
        if (!t) return "";
        if (t.apelido && String(t.apelido).trim()) return String(t.apelido).trim();
        const c = curto(t.nome);
        if (apCache.cfg !== est.cfg) {
            const cont = new Map();
            for (const x of gruposBase().flatMap(g => g.tecnicos || [])) {
                const k = norm(x.apelido || curto(x.nome)), n = norm(x.nome);
                if (!cont.has(k)) cont.set(k, new Set());
                cont.get(k).add(n);
            }
            apCache = { cfg: est.cfg, cont };
        }
        const mesmos = apCache.cont.get(norm(c));
        if (!mesmos || mesmos.size < 2) return c;
        const p = String(t.nome || "").replace(/\s*-\s*(VELOZ|TECHNOMAIS|AZUL)\s*$/i, "").trim().split(/\s+/)
            .filter((w, i) => i === 0 || !/^(de|da|do|das|dos|e)$/i.test(w));
        return p.length > 2 ? `${p[0]} ${p[1]}` : c;
    }
    let efCache = { cfg: null, k: "", v: [] };
    function gruposDoDia(dia) {
        const k = `${dia}|${est.cobVer || 0}|${est.escVer || 0}`;
        if (efCache.cfg === est.cfg && efCache.k === k) return efCache.v;
        // 18/12: infra/supervisores ("Outras atividades" seg–sex na Escala) saem dos grupos; ficam em foraOp para a tela mostrar
        const gs = gruposBase().map(g => {
            const tecs = g.tecnicos || [], foraOp = tecs.filter(foraDaOperacao);
            return { ...g, tecnicos: tecs.filter(t => !foraOp.includes(t)), foraOp, cidades: [...(g.cidades || [])], setores: [...(g.setores || [])], recebe: [], cede: [] };
        });
        for (const c of est.cob || []) {
            if (!(c.inicio <= dia && dia <= c.fim)) continue;
            const src = gs.find(g => g.nome === c.de), tgt = gs.find(g => g.nome === c.para);
            if (!src || !tgt || src === tgt) continue;
            const quer = Array.isArray(c.tecnicos) && c.tecnicos.length ? new Set(c.tecnicos) : null;
            const vao = src.tecnicos.filter(t => !quer || quer.has(chaveTec(t)));
            if (!vao.length) continue;
            src.tecnicos = src.tecnicos.filter(t => !vao.includes(t));
            tgt.tecnicos.push(...vao);
            const todos = !src.tecnicos.length;      // grupo inteiro: cidades e setores (terceiras) vão junto
            if (todos) { tgt.cidades.push(...src.cidades); tgt.setores.push(...src.setores); src.cidades = []; src.setores = []; }
            tgt.recebe.push({ de: src.nome, tecs: vao, todos, motivo: c.motivo || "" });
            src.cede.push({ para: tgt.nome, tecs: vao, todos, motivo: c.motivo || "" });
        }
        efCache = { cfg: est.cfg, k, v: gs };
        return gs;
    }
    const grupos = () => gruposDoDia(isoDia(diaAlvo()));
    const gruposHoje = () => gruposDoDia(isoDia(new Date()));
    const emprestadoDe = (g, t) => ((g && g.recebe) || []).find(r => r.tecs.includes(t));
    const nomeCurtoGrupo = n => String(n || "").replace(/^grupo\s+/i, "");
    function indices() {
        const tecGrupo = new Map(), setorGrupo = new Map(), nomeTec = new Map();
        grupos().forEach((g, gi) => {
            (g.tecnicos || []).forEach(t => {
                if (t.id) tecGrupo.set(String(t.id), gi);
                nomeTec.set(norm(t.nome).replace(/\s*-\s*(veloz|technomais|azul)$/, ""), { gi, t });
            });
            (g.setores || []).forEach(s => setorGrupo.set(norm(s), gi));
        });
        return { tecGrupo, setorGrupo, nomeTec };
    }
    /** {dono:'tec'|'setor'|'cidade', tec} se a OS é do grupo gi; senão null */
    function daOsNoGrupo(o, gi, idx) {
        const g = grupos()[gi];
        if (o.tecId && idx.tecGrupo.get(o.tecId) === gi) return { dono: "tec", tec: g.tecnicos.find(t => String(t.id) === o.tecId) };
        const sg = idx.setorGrupo.get(norm(o.setor));
        if (sg !== undefined) return sg === gi ? { dono: "setor", tec: null } : null;
        if (o.tecId && idx.tecGrupo.has(o.tecId)) return null;
        if (SETOR_TERCEIRA.test(norm(o.setor))) return null;     // terceira não entra em grupo do COP pela cidade
        if ((g.cidades || []).some(c => norm(c) === norm(o.cidade))) return { dono: "cidade", tec: null };
        return null;
    }
    // 26/11: nome completo igual vence em QUALQUER grupo antes do "1º + último nome"
    // (ex.: "Fabio Bento dos Santos" do Gilberto × "Fabio Santos" da Rayane)
    function tecPorNome(nome, gi, idx) {
        const n = norm(nome); if (!n) return null;
        const exato = [...idx.nomeTec].find(([k]) => k === n);
        if (exato) return exato[1].gi === gi ? exato[1].t : null;
        for (const [k, v] of idx.nomeTec) if (v.gi === gi && k.split(" ")[0] === n.split(" ")[0] && k.split(" ").pop() === n.split(" ").pop()) return v.t;
        return null;
    }

    function dadosDoGrupo(gi) {
        const idx = indices(), g = grupos()[gi], alvo = isoDia(diaAlvo());
        const agendadas = [], reagendadas = [], emCampo = [];
        for (const o of est.cache.porOs.values()) {
            if (SETORES_FORA.has(norm(o.setor))) continue;
            const d = daOsNoGrupo(o, gi, idx);
            if (!d) continue;
            const st = norm(o.status);
            if (o.agenda && isoDia(o.agenda) === alvo && st !== "finalizada") agendadas.push({ ...o, dono: d.dono, tec: d.tec, obs: observacoes(o.msgs) });
            if (EM_CAMPO.has(st) && d.tec) emCampo.push({ ...o, tec: d.tec });
        }
        for (const r of est.cache.reag) {
            if (isoDia(r.data) !== alvo || SETORES_FORA.has(norm(r.os.setor))) continue;
            // quem reagendou é técnico de algum grupo? então vai para o grupo dele (e só dele)
            // ID IXC da movimentação manda; o nome só decide quando o ID não é de técnico de grupo
            const giNome = r.col && idx.tecGrupo.has(r.col) && tecPorNome(r.quem, idx.tecGrupo.get(r.col), idx)
                ? idx.tecGrupo.get(r.col) : grupos().findIndex((x, i) => tecPorNome(r.quem, i, idx));
            if (giNome >= 0 && giNome !== gi) continue;
            const tNome = giNome === gi ? tecPorNome(r.quem, gi, idx) : null;
            const tRow = r.col && idx.tecGrupo.get(r.col) === gi ? g.tecnicos.find(t => String(t.id) === r.col) : null;
            if (!tNome && r.col && idx.tecGrupo.has(r.col) && idx.tecGrupo.get(r.col) !== gi) continue;
            const d = daOsNoGrupo(r.os, gi, idx);
            if (!tRow && !tNome && !d) continue;
            reagendadas.push({ ...r, tec: tNome || tRow || (d && d.tec) || null });
        }
        agendadas.sort((a, b) => (a.agenda - b.agenda) || a.id.localeCompare(b.id));
        reagendadas.sort((a, b) => b.data - a.data);
        return { g, agendadas, reagendadas, emCampo };
    }

    // 26/11: visão "Todos os grupos" (admin/editor) — TODAS as OS agendadas do dia, cada uma com o grupo dela
    const TODOS = -1;
    const grupoTodos = () => ({ nome: "Todos os grupos", responsavel: "", todos: true,
        tecnicos: grupos().flatMap(g => g.tecnicos || []) });
    const nomeGrupoDoTec = t => (grupos().find(g => (g.tecnicos || []).includes(t)) || {}).nome || "";
    function grupoDaOs(o, idx) {
        let achou = null;
        for (let gi = 0; gi < grupos().length; gi++) {
            const d = daOsNoGrupo(o, gi, idx);
            if (d && (d.dono !== "cidade" || !achou)) { achou = { ...d, gi }; if (d.dono !== "cidade") break; }
        }
        return achou;
    }
    function dadosTodos() {
        const idx = indices(), g = grupoTodos(), alvo = isoDia(diaAlvo());
        const nomeG = gi => (gi >= 0 && grupos()[gi] ? grupos()[gi].nome : "Sem grupo");
        const agendadas = [], reagendadas = [], emCampo = [];
        for (const o of est.cache.porOs.values()) {
            if (SETORES_FORA.has(norm(o.setor))) continue;
            const d = grupoDaOs(o, idx), st = norm(o.status);
            if (o.agenda && isoDia(o.agenda) === alvo && st !== "finalizada")
                agendadas.push({ ...o, dono: d ? d.dono : "nenhum", tec: d && d.tec, grupoNome: nomeG(d ? d.gi : -1), obs: observacoes(o.msgs) });
            if (EM_CAMPO.has(st) && d && d.tec) emCampo.push({ ...o, tec: d.tec });
        }
        for (const r of est.cache.reag) {
            if (isoDia(r.data) !== alvo || SETORES_FORA.has(norm(r.os.setor))) continue;
            let gi = r.col && idx.tecGrupo.has(r.col) ? idx.tecGrupo.get(r.col) : -1;
            let tec = gi >= 0 ? grupos()[gi].tecnicos.find(t => String(t.id) === r.col) : null;
            const giNome = grupos().findIndex((x, i) => tecPorNome(r.quem, i, idx));
            if (giNome >= 0 && !(gi >= 0 && tecPorNome(r.quem, gi, idx))) { gi = giNome; tec = tecPorNome(r.quem, gi, idx); }
            if (gi < 0) { const d = grupoDaOs(r.os, idx); if (d) { gi = d.gi; tec = d.tec; } }
            reagendadas.push({ ...r, tec: tec || null, grupoNome: nomeG(gi) });
        }
        agendadas.sort((a, b) => (a.agenda - b.agenda) || a.id.localeCompare(b.id));
        reagendadas.sort((a, b) => b.data - a.data);
        return { g, agendadas, reagendadas, emCampo };
    }

    // grupo de quem está logado: pelo e-mail (se configurado) ou pelo NOME do login × responsável do grupo
    // (26/11: o usuário não vai cadastrar e-mails — "Letícia Barroso" bate com "LETÍCIA ALVES OLIVEIRA BARROSO":
    //  mesmo primeiro nome + o último nome do responsável aparece no nome do login)
    // 06/12 (bug "o grupo não aparece de imediato"): antes só valia o nome do perfil com 1º + último nome do responsável;
    // login com nome curto ("Rayane"), sem nome no perfil ou e-mail genérico caía no 1º grupo / "Todos" e a pessoa
    // tinha que escolher toda vez. Agora: e-mail → nome do perfil, nome de exibição e nome do e-mail (1º + último) →
    // 1º nome que só um responsável tem → último grupo que a pessoa escolheu (guardado neste navegador).
    function grupoPeloLogin() {
        const gs = grupos();
        const email = norm(APP?.usuario?.email);
        const porEmail = gs.findIndex(g => (g.emails || []).some(e => norm(e) === email));
        if (porEmail >= 0) return porEmail;
        const doEmail = String(APP?.usuario?.email || "").split("@")[0].replace(/[._\-\d]+/g, " ");
        const pref = typeof nomePreferido === "function" ? nomePreferido() : "";
        const candidatos = [APP?.usuario?.nome, pref, doEmail].map(n => norm(n).split(/\s+/).filter(Boolean)).filter(n => n.length);
        const resp = gs.map(g => norm(g.responsavel).split(/\s+/).filter(Boolean));
        for (const nome of candidatos) {
            const i = resp.findIndex(r => r.length > 0 && r[0] === nome[0] && (r.length === 1 || nome.slice(1).includes(r[r.length - 1])));
            if (i >= 0) return i;
        }
        for (const nome of candidatos) {
            const achou = resp.map((r, i) => (r[0] === nome[0] ? i : -1)).filter(i => i >= 0);
            if (achou.length === 1) return achou[0];
        }
        return -1;
    }
    const chaveEscolha = () => `acp_grupo_${APP?.usuario?.id || ""}`;
    function grupoEscolhido() {
        try {
            const nome = localStorage.getItem(chaveEscolha());
            if (!nome) return null;
            if (nome === "*") return podeVerTodos() ? TODOS : null;
            const i = grupos().findIndex(g => g.nome === nome);
            return i >= 0 ? i : null;
        } catch { return null; }
    }
    function guardarEscolha(gi) {
        try {
            if (gi === TODOS) localStorage.setItem(chaveEscolha(), "*");
            else if (grupos()[gi]) localStorage.setItem(chaveEscolha(), grupos()[gi].nome);
        } catch { }
    }
    function grupoDoUsuario() {
        const m = grupoPeloLogin();
        if (m >= 0) return m;
        const e = grupoEscolhido();
        return e !== null && e >= 0 ? e : -1;
    }
    const podeEditar = () => typeof ehAdmin === "function" && ehAdmin();
    // 26/11: todo mundo vê todos os grupos (se alguém faltar, os colegas acham o técnico e o número);
    // abre no grupo da pessoa
    const podeTrocarGrupo = () => true;
    const podeVerTodos = () => typeof podeEditarOperacao === "function" && podeEditarOperacao();   // admin ou editor
    const ehTodos = () => est.grupo === TODOS && podeVerTodos();

    // ---------- férias, folga e atestado da escala (06/12) ----------
    // Murillo: "colaboradores de férias devem aparecer no acompanhamento do COP, você vê na planilha férias e folga".
    // A planilha da escala já chega ao banco: o robô atualiza escala_tecnicos_dados 1x/dia (7h30) — FE = férias,
    // FG/FR/DSR/BH… = folga, AT/FA = atestado. Aqui só lemos essa linha (1 leitura por dia por página; a aba Escala usa o mesmo cache).
    const FORA_ROT = { ferias: "Férias", folga: "Folga", atestado: "Atestado" };
    function carregarEscalaGrupo() {
        if (typeof carregarEscalaTecnicos !== "function" || typeof EscalaDia === "undefined") return Promise.resolve();
        const hoje = isoDia(new Date());
        if (est.escDia === hoje) return est.escPromise || Promise.resolve();
        const forcar = !!est.escDia;                       // virou o dia com a página aberta: lê de novo
        est.escDia = hoje;
        est.escPromise = carregarEscalaTecnicos(forcar)
            .then(t => { est.escTechs = Array.isArray(t) ? t : []; est.escSit = null; est.escVer = (est.escVer || 0) + 1; })
            .catch(e => { console.warn("Acompanhamento COP / escala:", e.message || e); })
            .finally(() => { est.escPromise = null; });
        return est.escPromise;
    }
    /** {situacao, rot, ate} se o técnico do grupo está de férias/folga/atestado no dia escolhido; senão null */
    function foraDaEscala(t) {
        if (!t || !est.escTechs || !est.escTechs.length) return null;
        const dia = isoDia(diaAlvo());
        if (!est.escSit || est.escSit.dia !== dia) {
            const lista = [];
            try {
                for (const d of EscalaDia.montarDia(est.escTechs, diaAlvo())) {
                    const sit = d.resumo && d.resumo.situacao;
                    lista.push({ nome: d.tech.nome, cidade: d.tech.cidade, sit: FORA_ROT[sit] ? sit : null,
                        ate: sit === "ferias" && /^\d{4}-\d{2}-\d{2}/.test(d.tech.feriasFim || "") ? d.tech.feriasFim : "" });
                }
            } catch (e) { console.warn("Acompanhamento COP / escala do dia:", e.message || e); }
            est.escSit = { dia, lista, porTec: new Map() };
        }
        const k = chaveTec(t);
        if (!est.escSit.porTec.has(k)) {
            const i = casarNaEscala(est.escSit.lista, [t.nome], outrosDosGrupos(t), t.cidade);     // 18/12: casamento por pedaços do nome
            const achou = i >= 0 ? est.escSit.lista[i] : null;
            est.escSit.porTec.set(k, achou && achou.sit ? { situacao: achou.sit, rot: FORA_ROT[achou.sit], ate: achou.ate } : null);
        }
        return est.escSit.porTec.get(k);
    }
    const rotFora = f => f ? `${f.rot}${f.ate ? ` até ${dBR(f.ate)}` : ""}` : "";
    function htmlForaHoje(g) {
        const fora = (g.tecnicos || []).map(t => ({ t, f: foraDaEscala(t) })).filter(x => x.f);
        const op = (g.foraOp || []).length ? `<span class="acp-fora-bloco" title="Na Escala têm Outras atividades de segunda a sexta (infra, supervisão): não contam como técnicos do grupo. Para voltar, tire Outras atividades do padrão dele na Escala.">
            <span class="acp-fora-tag folga">Fora da operação</span> ${g.foraOp.map(t => `<b>${esc(nomeTec(t))}</b>`).join(", ")} <span class="acp-suave">(outras atividades na escala)</span></span>` : "";
        if (!fora.length) return op ? `<div class="acp-card acp-fora">${op}</div>` : "";
        const bloco = sit => {
            const xs = fora.filter(x => x.f.situacao === sit);
            return xs.length ? `<span class="acp-fora-bloco"><span class="acp-fora-tag ${sit}">${FORA_ROT[sit]}</span> ${xs.map(x => `<b>${esc(nomeTec(x.t))}</b>${x.f.ate ? ` <span class="acp-suave">até ${dBR(x.f.ate)}</span>` : ""}`).join(", ")}</span>` : "";
        };
        return `<div class="acp-card acp-fora"><span class="acp-fora-tit">${est.diaOffset === 0 ? "Fora hoje" : "Fora neste dia"} <span class="acp-suave">(escala)</span></span>${bloco("ferias")}${bloco("folga")}${bloco("atestado")}${op}</div>`;
    }

    // ---------- tela ----------
    function render() {
        const alvo = $("acompCopConteudo");
        if (!alvo) return;
        estilo();
        if (est.editando) { alvo.innerHTML = htmlEditor(); ligarEditor(alvo); return; }
        if (!grupos().length) { alvo.innerHTML = `<div class="acp-card acp-vazio">Nenhum grupo configurado ainda.${podeEditar() ? ` <button class="acp-btn" data-ac-editar>⚙ Configurar grupos</button>` : ""}</div>`; ligar(alvo); return; }
        // 06/12: outra pessoa entrou no mesmo navegador (sair/entrar sem recarregar) → volta a escolher pelo login dela
        if (est.usuarioId !== (APP?.usuario?.id || "")) { est.usuarioId = APP?.usuario?.id || ""; est.grupo = null; est.tec = null; est.cidade = ""; }
        if (est.grupo === null || (!grupos()[est.grupo] && !ehTodos())) {
            const m = grupoPeloLogin(), e = m >= 0 ? null : grupoEscolhido();
            est.grupo = m >= 0 ? m : e !== null ? e : podeVerTodos() ? TODOS : 0;
        }
        if (!est.cache) { alvo.innerHTML = `<div class="acp-card acp-vazio">Carregando as OS…</div>`; return; }
        if (est.escDia !== isoDia(new Date())) carregarEscalaGrupo().then(() => { if (est.escTechs && est.escTechs.length) render(); });
        if (est.obsDia !== isoDia(diaAlvo()) && !est.obsCarregando) {
            est.obsCarregando = true;
            carregarObs().finally(() => { est.obsCarregando = false; render(); });
        }
        const D0 = ehTodos() ? dadosTodos() : dadosDoGrupo(est.grupo);
        est.cidadesOpc = cidadesDoGrupo(D0);
        est.D0 = D0;                         // 21/12: o "Copiar roteiro" usa todas as OS do técnico, sem o filtro de cidade
        const D = filtrarCidade(D0);
        est.gVis = D.g;                      // a timeline desenha só os técnicos que sobraram no filtro
        const tecSel = est.tec;
        const filtraTec = arr => tecSel ? arr.filter(x => x.tec && String(x.tec.id || x.tec.nome) === tecSel) : arr;
        const diag = `${est.cache.porOs.size} OS em aberto lidas · ${est.cache.reag.length} reagendamentos · login ${APP?.usuario?.email || "?"} (${APP?.usuario?.papel || "?"}) · grupo ${grupoPeloLogin() >= 0 ? grupos()[grupoPeloLogin()].nome : grupoEscolhido() !== null && grupoEscolhido() >= 0 ? `${grupos()[grupoEscolhido()].nome} (escolhido neste navegador)` : "nenhum pelo login"}`;
        const corpo = est.aba === "timeline"
            ? `<div class="acp-principal">${htmlAbas(D, filtraTec)}</div>`
            : `<div class="acp-colunas">${htmlTecnicos(D)}<div class="acp-principal">${htmlAbas(D, filtraTec)}</div></div>`;
        alvo.innerHTML = htmlTopo(D) + (est.cobAberto && podeVerTodos() ? htmlCob() : "") + htmlKpis(D) + htmlForaHoje(D.g) + corpo + `<p class="acp-diag">${esc(diag)}</p>`;
        ligar(alvo, D);
        if (est.aba === "timeline" && est.diaOffset === 0) {
            if (est.tl && est.tl.dados) desenharTimeline();
            else if (!est.tl || (!est.tl.carregando && !est.tl.erro)) carregarTimeline().then(render);
        }
    }

    // 27/11: filtro de cidade — OS (agendadas/reagendadas/em campo) da cidade e os técnicos da cidade
    // (pelo cadastro do grupo, que pode ter várias cidades, ou por terem OS nela)
    function cidadesDoGrupo({ g, agendadas, reagendadas }) {
        const s = new Map(), add = c => { if (c) s.set(norm(c), nomeBonito(c)); };
        (g.tecnicos || []).forEach(t => cidadesDe(t).forEach(add));
        agendadas.forEach(o => add(o.cidade)); reagendadas.forEach(r => add(r.os && r.os.cidade));
        return [...s.values()].sort((a, b) => a.localeCompare(b, "pt-BR"));
    }
    function filtrarCidade(D) {
        const c = norm(est.cidade);
        if (!c) return D;
        const agendadas = D.agendadas.filter(o => norm(o.cidade) === c);
        const reagendadas = D.reagendadas.filter(r => norm(r.os && r.os.cidade) === c);
        const emCampo = D.emCampo.filter(o => norm(o.cidade) === c);
        const tecnicos = (D.g.tecnicos || []).filter(t => cidadesDe(t).some(k => norm(k) === c)
            || agendadas.some(o => o.tec === t) || reagendadas.some(r => r.tec === t) || emCampo.some(o => o.tec === t));
        return { ...D, g: { ...D.g, tecnicos }, agendadas, reagendadas, emCampo };
    }

    function htmlTopo({ g }) {
        const atualizado = est.cache.geradoEm ? new Date(est.cache.geradoEm).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "";
        const sel = podeTrocarGrupo()
            ? `<select class="acp-sel" data-ac-grupo aria-label="Grupo">${podeVerTodos() ? `<option value="${TODOS}" ${ehTodos() ? "selected" : ""}>Todos os grupos — todas as OS</option>` : ""}${grupos().map((x, i) => `<option value="${i}" ${i === est.grupo ? "selected" : ""}>${esc(x.nome)} — ${esc(x.responsavel || "")}${i === grupoDoUsuario() ? " (seu grupo)" : ""}${x.cede.some(c => c.todos) ? ` (folga → ${esc(nomeCurtoGrupo(x.cede[0].para))})` : x.recebe.length ? ` (+ ${esc(x.recebe.map(r => nomeCurtoGrupo(r.de)).join(", "))})` : ""}</option>`).join("")}</select>`
            : `<strong class="acp-grupo-nome">${esc(g.nome)}</strong>`;
        return `
          ${est.aviso ? `<div class="acp-aviso ${est.aviso.erro ? "erro" : ""}">${esc(est.aviso.texto)}</div>` : ""}
          <div class="acp-topo">
            <div class="acp-topo-esq">
              ${sel}
              <select class="acp-sel" data-ac-cidade aria-label="Cidade"><option value="">Todas as cidades</option>${(est.cidadesOpc || []).map(c => `<option ${norm(c) === norm(est.cidade) ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
              <span class="acp-suave">${g.todos ? `<b>${grupos().length} grupos</b> · todas as OS agendadas do dia` : `Responsável: <b>${esc(g.responsavel || "—")}</b>${g.turno ? ` · ${esc(g.turno)}` : ""}`}</span>
              ${htmlAvisoCob(g)}
            </div>
            <div class="acp-dia">
              <button type="button" class="acp-seta" data-ac-dia="-1" aria-label="Dia anterior">‹</button>
              <button type="button" class="acp-chip ${est.diaOffset === 0 ? "on" : ""}" data-ac-ir="0">Hoje</button>
              <button type="button" class="acp-chip ${est.diaOffset === 1 ? "on" : ""}" data-ac-ir="1">Amanhã</button>
              <button type="button" class="acp-seta" data-ac-dia="1" aria-label="Próximo dia">›</button>
              <strong class="acp-dia-rot">${esc(rotuloDia())}</strong>
            </div>
            <div class="acp-acoes">
              ${atualizado ? `<span class="acp-suave">IXC às ${atualizado}</span>` : ""}
              <button type="button" class="acp-btn" data-ac-recarregar title="Buscar de novo">↻</button>
              ${podeVerTodos() ? `<button type="button" class="acp-btn ${est.cobAberto ? "on" : ""}" data-ac-cob title="Folga: num dia, os técnicos de um grupo passam para outro">⇄ Coberturas${(est.cob || []).filter(c => c.fim >= isoDia(new Date())).length ? ` <b>${(est.cob || []).filter(c => c.fim >= isoDia(new Date())).length}</b>` : ""}</button>` : ""}
              ${podeEditar() ? `<button type="button" class="acp-btn" data-ac-editar>⚙ Grupos</button>` : ""}
            </div>
          </div>`;
    }

    function htmlKpis({ g, agendadas, reagendadas, emCampo }) {
        const comObs = agendadas.filter(o => o.obs.length).length;
        const k = (rot, v, extra = "") => `<div class="acp-kpi ${extra}"><span>${rot}</span><b>${v}</b></div>`;
        return `<div class="acp-kpis">
            ${k("Técnicos", (g.tecnicos || []).length)}
            ${k("OS agendadas", agendadas.length, "prim")}
            ${k("Com observação", comObs, comObs ? "alerta" : "")}
            ${k("Reagendadas no dia", reagendadas.length, reagendadas.length ? "aviso" : "")}
            ${est.diaOffset === 0 ? k("Em campo agora", emCampo.length) : ""}
          </div>`;
    }

    function htmlTecnicos({ g, agendadas, reagendadas, emCampo }) {
        const cont = (arr, t) => arr.filter(x => x.tec && x.tec === t).length;
        const linhas = (g.tecnicos || []).map(t => {
            const chave = String(t.id || t.nome);
            const fora = foraDaEscala(t);
            const nAg = cont(agendadas, t), nRe = cont(reagendadas, t), campo = emCampo.find(x => x.tec === t);
            const fs = fones(t.telefone);
            return `<li class="acp-tec ${est.tec === chave ? "on" : ""} ${fora ? "fora" : ""}">
                <button type="button" class="acp-tec-nome" data-ac-tec="${esc(chave)}" title="Filtrar as OS deste técnico">
                  <span class="acp-ponto ${campo ? "campo" : nAg ? "agenda" : ""}" title="${campo ? `Em ${esc(campo.status.toLowerCase())} na OS ${esc(campo.id)}` : ""}"></span>
                  <b>${esc(nomeTec(t))}</b>${fora ? ` <span class="acp-fora-tag ${fora.situacao}" title="Escala (planilha)">${esc(rotFora(fora))}</span>` : ""}${emprestadoDe(g, t) ? ` <span class="acp-cob-tag" title="Cobertura: veio do ${esc(emprestadoDe(g, t).de)} neste dia">⇄ ${esc(nomeCurtoGrupo(emprestadoDe(g, t).de))}</span>` : ""}
                  <span class="acp-suave">${esc([g.todos ? nomeGrupoDoTec(t) : "", t.cidade, t.equipe].filter(Boolean).join(" · "))}${t.dupla ? ` · dupla ${esc(curto(t.dupla))}` : ""}</span>
                </button>
                <span class="acp-tec-num">${nAg ? `<button type="button" class="acp-copiar acp-roteiro" data-ac-roteiro="${esc(chave)}" aria-label="Copiar roteiro" title="Copiar roteiro — copia o roteiro do dia (hora, OS, assunto, cliente, bairro e mapa) para mandar ao técnico no WhatsApp">📋<span class="acp-rot-txt"> Copiar roteiro</span></button>` : ""}${nAg ? `<span class="acp-pill" title="OS agendadas">${nAg}</span>` : ""}${nRe ? `<span class="acp-pill re" title="Reagendadas">${nRe}↺</span>` : ""}${obsDoTec(t) || est.obsEditando === chave ? "" : `<button type="button" class="acp-obs-add" data-ac-obs="${esc(chave)}" title="Observação do dia (carro quebrado, problema de rota…)">+ obs</button>`}</span>
                ${htmlObsTec(t)}
                <span class="acp-fones">${fs.length ? fs.map(f => `<span class="acp-fone"><a href="tel:+55${f}" title="Ligar">${foneFmt(f)}</a><button type="button" class="acp-copiar" data-ac-copiar="${f}" title="Copiar o número">Copiar</button><a class="acp-wa" href="https://wa.me/55${f}" target="_blank" rel="noopener" title="WhatsApp">WhatsApp</a></span>`).join("") : `<span class="acp-suave">sem telefone</span>`}</span>
              </li>`;
        }).join("");
        const todos = (g.tecnicos || []).filter(t => fones(t.telefone).length)
            .map(t => `${nomeTec(t)}${t.cidade ? ` (${t.cidade})` : ""} - ${fones(t.telefone).map(foneFmt).join(" / ")}`).join("\n");
        return `<aside class="acp-card acp-tecs">
            <div class="acp-card-tit">Técnicos do grupo ${est.tec ? `<button type="button" class="acp-limpar" data-ac-tec="">× todos</button>` : ""}
              ${todos ? `<button type="button" class="acp-copiar acp-copiar-todos" data-ac-copiar="${esc(todos)}" title="Copia nome e número de todos, um por linha">Copiar todos os números</button>` : ""}</div>
            <ul>${linhas}</ul>
            <div class="acp-legenda"><span><i class="acp-ponto campo"></i>em campo agora</span><span><i class="acp-ponto agenda"></i>tem OS no dia</span></div>
          </aside>`;
    }

    function htmlAbas(D, filtraTec) {
        const ag = filtraTec(D.agendadas), re = filtraTec(D.reagendadas);
        return `<div class="acp-abas">
              <button type="button" class="${est.aba === "agendadas" ? "on" : ""}" data-ac-aba="agendadas">Ordens agendadas <b>${ag.length}</b></button>
              <button type="button" class="${est.aba === "reagendadas" ? "on" : ""}" data-ac-aba="reagendadas">Reagendadas <b>${re.length}</b></button>
              <button type="button" class="${est.aba === "timeline" ? "on" : ""}" data-ac-aba="timeline">Timeline</button>
            </div>
            ${est.aba === "agendadas" ? htmlAgendadas(ag) : est.aba === "reagendadas" ? htmlReagendadas(re) : htmlTimeline(D.g)}`;
    }

    // ---------- timeline: arquivo timeline-dados.json que o robô publica no R2 a cada 10 min ----------
    // Usa o mesmo motor/desenho da Agenda > Timeline (js/ui/timelineagenda.js), só com os técnicos do grupo.
    const semSufixo = n => norm(n).replace(/\s*-\s*(veloz|technomais|azul|motoexpress)\s*$/, "").trim();
    const mesmoNome = (a, b) => {
        const x = semSufixo(a).split(/\s+/).filter(Boolean), y = semSufixo(b).split(/\s+/).filter(Boolean);
        return x.length > 0 && y.length > 0 && (x.join(" ") === y.join(" ") || (x[0] === y[0] && x[x.length - 1] === y[y.length - 1]));
    };
    // 18/12: técnico do grupo (nome completo do IXC) × escala (nome curto: "Kleytton Mendonça", "Edson medeiros", "Ivan").
    // Antes só nome igual ou 1º+último: 50 dos 65 técnicos internos ficavam sem escala — férias/folga não apareciam e a
    // capacidade caía no padrão. Ordem: nome igual → todos os pedaços do nome da escala dentro do nome do grupo (o que casa
    // mais pedaços; empate: na ordem do nome, depois mesma cidade) → 1º+último único → 1º nome único na mesma cidade.
    const NOME_LIGA = new Set(["de", "da", "do", "das", "dos", "e"]);
    const pedacosNome = n => semSufixo(n).split(/\s+/).filter(w => w.length > 1 && !NOME_LIGA.has(w));
    const umaLetra = (a, b) => {          // "jefferson" × "jeferson", "gymenes" × "gimenes"
        if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 5) return false;
        let i = 0, j = 0, d = 0;
        while (i < a.length && j < b.length) {
            if (a[i] === b[j]) { i++; j++; continue; }
            if (++d > 1) return false;
            if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
        }
        return d + (a.length - i) + (b.length - j) <= 1;
    };
    const parecidoNome = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b.slice(0, 4)) || b.startsWith(a.slice(0, 4)))) || umaLetra(a, b);
    /** índice em lista ([{nome, cidade}]) do técnico da escala para os nomes dados; -1 se não achar ou ficar ambíguo.
     *  excluir = nomes (semSufixo) de OUTROS técnicos dos grupos — a linha da escala com o nome exato de outro não serve. */
    function casarNaEscala(lista, nomes, excluir, cidade) {
        nomes = (nomes || []).filter(Boolean);
        // 18/12 (correção): terceira ("Felipe Silva - VELOZ") não casa com ninguém da escala — antes do casamento por
        // pedaços isso já era assim; com ele, "Felipe Silva - VELOZ" pegava a folga do "Felipe" interno e
        // "Jairo da Silva - TECHNOMAIS" a do "Jairo". Linhas da escala com empresa entre parênteses também ficam de fora.
        if (nomes.some(n => /\s-\s*[a-z]+\s*$/i.test(String(n)))) return -1;
        for (const n of nomes) { const i = lista.findIndex(x => semSufixo(x.nome) === semSufixo(n)); if (i >= 0) return i; }
        const livre = x => !/\(/.test(String(x.nome || "")) && (!excluir || !excluir.has(semSufixo(x.nome)));
        const cids = String(cidade || "").split(",").map(norm).filter(Boolean);
        for (const n of nomes) {
            const b = pedacosNome(n);
            if (!b.length) continue;
            const c = [];
            lista.forEach((x, i) => {
                if (!livre(x)) return;
                const a = pedacosNome(x.nome);
                if (a.length && parecidoNome(a[0], b[0]) && a.every(w => b.some(y => parecidoNome(w, y))))
                    c.push({ i, n: a.length, pref: a.every((w, k) => parecidoNome(w, b[k] || "")), cid: cids.includes(norm(x.cidade)) });
            });
            if (!c.length) continue;
            const max = Math.max(...c.map(x => x.n));
            let top = c.filter(x => x.n === max);
            if (top.length > 1) { const p = top.filter(x => x.pref); if (p.length) top = p; }
            if (top.length > 1) { const p = top.filter(x => x.cid); if (p.length) top = p; }
            if (top.length === 1) return top[0].i;
        }
        for (const n of nomes) { const c = []; lista.forEach((x, i) => { if (livre(x) && mesmoNome(x.nome, n)) c.push(i); }); if (c.length === 1) return c[0]; }
        for (const n of nomes) {
            const p = pedacosNome(n)[0];
            if (!p || !cids.length) continue;
            const c = []; lista.forEach((x, i) => { if (livre(x) && pedacosNome(x.nome)[0] === p && cids.includes(norm(x.cidade))) c.push(i); });
            if (c.length === 1) return c[0];
        }
        return -1;
    }
    const outrosDosGrupos = t => { const n = semSufixo(t.nome); return new Set(gruposBase().flatMap(x => x.tecnicos || []).map(o => semSufixo(o.nome)).filter(o => o !== n)); };
    // 18/12 (Murillo: "técnicos de infra constando dentro da operação e dos grupos do COP"): quem tem "Outras atividades"
    // como padrão de segunda a sexta na Escala não é técnico de campo (infra, supervisores — a mesma marcação que já os tira
    // da capacidade). Sai dos grupos do Acompanhamento e da Operação hoje; aparece na linha "Fora da operação".
    let escTecCache = { techs: null, por: new Map() };
    function escTecDe(t) {
        const techs = est.escTechs;
        if (!t || !Array.isArray(techs) || !techs.length) return null;
        if (escTecCache.techs !== techs) escTecCache = { techs, por: new Map() };
        const k = chaveTec(t);
        if (!escTecCache.por.has(k)) { const i = casarNaEscala(techs, [t.nome], outrosDosGrupos(t), t.cidade); escTecCache.por.set(k, i >= 0 ? techs[i] : null); }
        return escTecCache.por.get(k);
    }
    const DIAS_UTEIS = ["seg", "ter", "qua", "qui", "sex"];
    function foraDaOperacao(t) {
        if (!t || / - /.test(String(t.nome || ""))) return false;          // terceiras não estão na escala
        const e = escTecDe(t), h = e && e.horarios;
        return !!h && DIAS_UTEIS.every(d => h[d] && h[d].outras);
    }
    async function carregarTimeline() {
        est.tl = { ...(est.tl || {}), carregando: true, erro: null };
        try {
            if (typeof lerArquivoCop !== "function" || typeof tlMontar !== "function") throw new Error("a timeline não está disponível nesta página");
            const j = await lerArquivoCop("timeline-dados.json");
            if (!j || !Array.isArray(j.movs)) throw new Error("o robô ainda não publicou a timeline de hoje");
            if (est.tl && est.tl.dados && j.geradoEm && j.geradoEm === est.tl.geradoEm) { est.tl = { ...est.tl, carregando: false, lidoEm: Date.now() }; return false; }
            const movs = [...j.movs].sort((a, b) => String(a.data).localeCompare(String(b.data)));
            const porOs = tlPorOs(movs);
            const ordensMap = new Map((j.ordens || []).map(o => [String(o.id), o]));
            // 10/12 (tarefa 98, Murillo: "todas as ordens"): só sai das previstas a OS que já teve VISITA hoje —
            // OS agendada hoje para hoje (evento "agendou") ou reagendada para mais tarde continua na agenda do técnico
            const visitadas = new Set([...porOs].filter(([, o]) => o.visitas.length).map(([id]) => id));
            const previstas = tlAgendadasPrevistas(j.osHoje || [], visitadas);
            const prevSemTec = opPrevistasSemTec(j.osHoje || [], visitadas, new Set(previstas.map(p => String(p.id))));
            // OS sem técnico (nem deslocamento, nem execução, nem colaborador da OS) não somem: vão para a linha "Sem técnico"
            const ordensTl = new Map(ordensMap);
            for (const id of porOs.keys()) { const o = ordensTl.get(id); if (!o || !o.tecnico_responsavel) ordensTl.set(id, { ...(o || { id }), tecnico_responsavel: SEMTEC }); }
            const dados = tlMontar(movs, ordensTl, [...previstas, ...prevSemTec], []);
            // 27/11: pop-up da OS (tlAbrirOs) e aba Operação hoje usam as movimentações/ordens do arquivo
            dados.mov = movs; dados.ordens = ordensMap; dados.linhasOs = j.osHoje || [];
            dados.osHojePorId = new Map((j.osHoje || []).map(l => [String((l.dados || l)["ID OS"]), l.dados || l]));
            est.tl = { dados, geradoEm: j.geradoEm, lidoEm: Date.now() };
            return true;
        } catch (e) {
            console.error("Acompanhamento COP / timeline:", e);
            est.tl = { ...(est.tl || {}), carregando: false, erro: e.message || String(e) };
            return false;
        }
    }
    // 10/12 (tarefa 98): agendadas de hoje SEM técnico na OS — o tlAgendadasPrevistas descarta; aqui viram "Sem técnico"
    function opPrevistasSemTec(linhas, visitadas, ja) {
        const hoje = isoDia(new Date()), out = [];
        for (const l of linhas) {
            const r = l.dados || l, id = String(r["ID OS"] ?? "").trim();
            if (!id || visitadas.has(id) || ja.has(id) || String(r["TECNICO AGENDA"] || "").trim()) continue;
            const ag = dataBR(r.AGENDAMENTO);
            if (!ag || isoDia(ag) !== hoje) continue;
            if (typeof TL_EXCLUIR !== "undefined" && TL_EXCLUIR.test(norm(r.ASSUNTO))) continue;
            out.push({ id, tec: SEMTEC, cliente: r.CLIENTE || "", cidade: nomeBonito(r.CIDADE), assunto: r.ASSUNTO || "", agendamento: ag });
        }
        return out;
    }
    function linhasTimeline(g) {
        const linhas = (est.tl && est.tl.dados && est.tl.dados.linhasTec) || [];
        return (g.tecnicos || []).filter(t => !est.tec || String(t.id || t.nome) === est.tec).map(t => {
            const blocos = [];
            // nome completo de OUTRO técnico cadastrado (ex.: Fabio Bento dos Santos × Fabio Santos) não entra pelo "1º + último nome"
            const outros = new Set(grupos().flatMap(x => x.tecnicos || []).filter(o => o !== t).map(o => semSufixo(o.nome)));
            for (const lt of linhas) if (mesmoNome(lt.nome, t.nome) && (semSufixo(lt.nome) === semSufixo(t.nome) || !outros.has(semSufixo(lt.nome)))) blocos.push(...lt.blocos);
            blocos.sort((a, b) => a.ini - b.ini);
            return { t, blocos };
        });
    }
    function htmlTimeline(g) {
        if (est.diaOffset !== 0) return `<div class="acp-card acp-vazio">A timeline mostra só o dia de hoje. <button type="button" class="acp-btn" data-ac-ir="0">Ir para hoje</button></div>`;
        if (!est.tl || (!est.tl.dados && !est.tl.erro)) return `<div class="acp-card acp-vazio">Montando a timeline do dia…</div>`;
        if (!est.tl.dados) return `<div class="acp-card acp-vazio">Não consegui montar a timeline: ${esc(est.tl.erro)} <button type="button" class="acp-btn" data-ac-recarregar>Tentar de novo</button></div>`;
        const rows = linhasTimeline(g);
        const c = { fin: 0, over: 0, exec: 0, desloc: 0, interr: 0, prev: 0 };
        rows.forEach(r => r.blocos.forEach(b => {
            if (b.tipo === "prev") c.prev++;
            else if (b.estado === "fin") c.fin++; else if (b.estado === "fin-over") c.over++;
            else if (b.estado === "exec") c.exec++; else if (b.estado === "desloc") c.desloc++; else if (b.estado === "interr") c.interr++;
        }));
        const ger = est.tl.geradoEm ? new Date(est.tl.geradoEm) : null;
        const velho = ger && (Date.now() - ger) > 30 * 60000;
        return `<div id="acpTimeline" class="acp-card">
            <div class="acp-tl-topo">
              <div class="acp-tl-res">
                <span class="r fin"><b>${c.fin}</b> feitas no tempo</span><span class="r over"><b>${c.over}</b> passaram do tempo</span>
                <span class="r exec"><b>${c.exec}</b> em execução</span><span class="r desloc"><b>${c.desloc}</b> em deslocamento</span>
                <span class="r interr"><b>${c.interr}</b> não concluídas</span><span class="r prev"><b>${c.prev}</b> previstas</span>
              </div>
              <span class="acp-suave ${velho ? "acp-velho" : ""}">${ger ? `timeline do IXC às ${hora(ger)}${velho ? " — o robô não atualiza há mais de 30 min" : ""} · ` : ""}atualiza de 10 em 10 min</span>
            </div>
            <div class="tl-legend">
              <span class="it"><span class="tl-sw fin"></span> Feita no tempo</span><span class="it"><span class="tl-sw over"></span> Passou do tempo</span>
              <span class="it"><span class="tl-sw exec"></span> Em execução</span><span class="it"><span class="tl-sw desloc"></span> Deslocamento</span>
              <span class="it"><span class="tl-sw interr"></span> Não concluída</span><span class="it"><span class="tl-sw prev"></span> Prevista</span>
              <span class="it"><span class="tl-sw agora"></span> Agora</span><span class="acp-suave">clique numa OS para ver o histórico</span>
            </div>
            <div class="tl-board" id="acpTlBoard"><div class="tl-grid" id="acpTlGrid"></div></div>
          </div>`;
    }
    function desenharTimeline() {
        const board = $("acpTlBoard"), grid = $("acpTlGrid");
        if (!board || !grid || !est.tl || !est.tl.dados) return;
        const rows = linhasTimeline(est.gVis || (ehTodos() ? grupoTodos() : grupos()[est.grupo]));
        const NAMEW = 220, hw = Math.max(70, Math.floor((board.clientWidth - NAMEW) / (TL_JANELA_FIM - TL_JANELA_INI)));
        const laneW = (TL_DIA_FIM - TL_DIA_INI) * hw;
        const antes = _tlHourW;
        _tlHourW = hw;                       // tlBlocoHtml usa a largura global da hora; devolvo no fim
        try {
            let html = `<div class="tl-cell tl-corner tl-head">Técnico</div><div class="tl-cell tl-head tl-hours" style="height:38px">`;
            for (let h = TL_DIA_INI; h < TL_DIA_FIM; h++) html += `<span class="tl-htick" style="left:${(h - TL_DIA_INI) * hw}px">${h}h</span>`;
            html += `</div>`;
            rows.forEach(({ t, blocos }, i) => {
                const fx = tlFaixas(blocos), alt = Math.max(1, fx.n) * TL_ROW + 8, zebra = i % 2 ? " zebra" : "";
                html += `<div class="tl-cell tl-name${zebra}${blocos.length ? "" : " semos"}" style="min-height:${alt}px"><span class="nm">${esc(nomeTec(t))}</span><span class="mt"><span>${esc([t.cidade, t.equipe].filter(Boolean).join(" · "))}</span></span></div>`;
                const semOs = t.dupla ? `sem OS no nome dele — anda com ${curto(t.dupla)}` : "sem OS hoje";
                html += `<div class="tl-cell tl-lane${zebra}" style="min-height:${alt}px">${blocos.length ? "" : `<span class="tl-semos-chip">${esc(semOs)}</span>`}${blocos.map((b, k) => tlBlocoHtml(b, fx.de[k])).join("")}</div>`;
            });
            html += `<div class="tl-nowline" id="acpTlNow"><span class="tl-nowflag" id="acpTlNowFlag">--:--</span></div>`;
            grid.style.width = (NAMEW + laneW) + "px";
            grid.style.gridTemplateColumns = NAMEW + "px " + laneW + "px";
            grid.style.setProperty("--tl-hourw", hw + "px");
            grid.innerHTML = html;
            grid.dataset.hw = hw; grid.dataset.namew = NAMEW;
        } finally { _tlHourW = antes; }
        // começa na janela de trabalho, com o "agora" à vista
        const agoraH = tlHoras(new Date());
        board.scrollLeft = Math.max(0, (Math.min(Math.max(TL_JANELA_INI, agoraH - 6), 24 - (TL_JANELA_FIM - TL_JANELA_INI)) - TL_DIA_INI) * hw);
        grid.querySelectorAll(".tl-os, .tl-blk").forEach(el => {
            el.style.cursor = "pointer";
            el.addEventListener("click", () => { const m = String(el.title || "").match(/#(\d+)/); if (m) abrirHistorico(m[1]); });
        });
        tickTimeline();
        if (!est.tlTick) est.tlTick = setInterval(tickTimeline, 30000);
    }
    function tickTimeline() {
        const grid = $("acpTlGrid");
        if (!grid || !grid.dataset.hw) return;
        const hw = +grid.dataset.hw, nw = +grid.dataset.namew, d = new Date(), h = tlHoras(d);
        const nl = $("acpTlNow"), nf = $("acpTlNowFlag");
        if (nl) { nl.style.left = (nw + (Math.min(TL_DIA_FIM, Math.max(TL_DIA_INI, h)) - TL_DIA_INI) * hw) + "px"; nf.textContent = hora(d); }
        grid.querySelectorAll('.tl-os[data-live="1"]').forEach(el => {
            const ini = +el.dataset.ini, exec = +el.dataset.exec, exp = +el.dataset.exp;
            el.style.width = Math.max(16, (h - ini) * hw) + "px";
            const p = el.querySelector(".tl-perf-live");
            if (!p) return;
            if (el.classList.contains("desloc")) { p.textContent = `${Math.round((h - ini) * 60)}min em deslocamento`; return; }
            const min = (h - exec) * 60, over = min > exp;
            el.classList.toggle("over", over);
            p.textContent = over ? `▲ passou +${Math.round(min - exp)}min` : `▶ ${Math.round(min)}min · no tempo`;
        });
    }

    const chipObs = o => `<span class="acp-obs ${o.cls}" title="${esc((o.data ? o.data.toLocaleString("pt-BR").slice(0, 17) + " — " : "") + o.fonte)}">${esc(o.rot)}</span>`;
    const ultimaMsg = o => {
        const m = [...o.msgs].filter(x => x.data && x.msg && !ehSistema(x.msg)).sort((a, b) => b.data - a.data)[0];
        return m ? `<div class="acp-msg" title="${esc(m.msg)}"><span class="acp-suave">${m.data.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span> ${esc(m.msg.length > 160 ? m.msg.slice(0, 160) + "…" : m.msg)}</div>` : "";
    };
    const stCls = s => "acp-st-" + norm(s).replace(/\s+/g, "-");

    function htmlAgendadas(lista) {
        if (!lista.length) return `<div class="acp-card acp-vazio">Nenhuma OS em aberto agendada para ${esc(rotuloDia().toLowerCase())} neste grupo.</div>`;
        // agrupa por técnico (OS da terceira/cidade sem técnico do grupo vão para o fim)
        const blocos = new Map();
        for (const o of lista) {
            const k = o.grupoNome !== undefined   // visão "Todos os grupos"
                ? (o.tec ? `${nomeTec(o.tec)} · ${o.grupoNome}` : o.dono === "setor" ? `${o.setor} (filial — sem técnico definido) · ${o.grupoNome}`
                    : o.dono === "nenhum" ? `Sem grupo · ${o.cidade || "sem cidade"}` : `Sem técnico do grupo (pela cidade) · ${o.grupoNome}`)
                : o.tec ? o.tec.nome : o.dono === "setor" ? `${o.setor} (filial — sem técnico definido)` : "Sem técnico do grupo (pela cidade)";
            (blocos.get(k) || blocos.set(k, []).get(k)).push(o);
        }
        // na visão "Todos os grupos" ordena pelo grupo (parte depois do " · "), depois pelo técnico
        const gr = k => (k.includes(" · ") ? k.split(" · ").pop() : "");
        const ordem = [...blocos.keys()].sort((a, b) => (/^Sem grupo/.test(a) - /^Sem grupo/.test(b)) || gr(a).localeCompare(gr(b), "pt-BR")
            || (/^Sem|filial/.test(a) - /^Sem|filial/.test(b)) || a.localeCompare(b, "pt-BR"));
        return ordem.map(k => {
            const os = blocos.get(k);
            return `<div class="acp-card acp-bloco">
              <div class="acp-card-tit">${esc(/^Sem|filial| · /.test(k) ? k : curto(k))} <span class="acp-suave">${os.length} OS</span>${os[0].tec ? `<button type="button" class="acp-copiar acp-roteiro" data-ac-roteiro="${esc(String(os[0].tec.id || os[0].tec.nome))}" title="Copia o roteiro do dia para mandar ao técnico no WhatsApp">📋 Copiar roteiro</button>` : ""}${(() => { const ob = obsDoTec(os[0].tec); return ob ? `<span class="acp-bloco-obs" title="Observação do dia">📝 ${esc(ob.texto)}</span>` : ""; })()}</div>
              <div class="acp-tab-wrap"><table class="acp-tab">
                <thead><tr><th>Hora</th><th>OS</th><th>Cliente</th><th>Assunto</th><th>Bairro</th><th>Cidade</th><th>Status</th><th>Observações / última mensagem</th></tr></thead>
                <tbody>${os.map(o => `<tr>
                  <td class="acp-hora">${hora(o.agenda)}</td>
                  <td><a href="#" data-ac-os="${esc(o.id)}">${esc(o.id)}</a></td>
                  <td>${esc(o.cliente)}</td>
                  <td class="acp-assunto">${esc(o.assunto)}</td>
                  <td>${esc(o.bairro)}</td>
                  <td>${esc(o.cidade || "—")}</td>
                  <td><span class="acp-status ${stCls(o.status)}">${esc(o.status || "—")}</span></td>
                  <td class="acp-obs-cel">${o.obs.map(chipObs).join("")}${ultimaMsg(o)}</td>
                </tr>`).join("")}</tbody>
              </table></div>
            </div>`;
        }).join("");
    }

    function htmlReagendadas(lista) {
        if (!lista.length) return `<div class="acp-card acp-vazio">Nenhuma OS do grupo reagendada em ${esc(rotuloDia().toLowerCase())}.</div>`;
        return `<div class="acp-card">
            <div class="acp-tab-wrap"><table class="acp-tab">
              <thead><tr><th>Hora</th><th>OS</th><th>Cliente</th><th>Quem reagendou</th><th>Motivo / mensagem</th><th>Situação agora</th></tr></thead>
              <tbody>${lista.map(r => `<tr>
                <td class="acp-hora">${hora(r.data)}</td>
                <td><a href="#" data-ac-os="${esc(r.os.id)}">${esc(r.os.id)}</a></td>
                <td>${esc(r.os.cliente)}<div class="acp-suave">${esc([r.os.bairro, r.os.cidade].filter(Boolean).join(" · "))}</div></td>
                <td>${esc(nomeBonito(r.quem) || "—")}${r.tec && norm(curto(r.tec.nome)) !== norm(curto(r.quem)) ? `<div class="acp-suave">técnico: ${esc(nomeTec(r.tec))}</div>` : ""}${r.grupoNome ? `<div class="acp-suave">${esc(r.grupoNome)}</div>` : ""}</td>
                <td class="acp-motivo">${(() => {
                    const resp = r.resposta.trim(), msg = r.msg.trim();
                    const resto = resp && norm(msg).startsWith(norm(resp)) ? msg.slice(resp.length).replace(/^[\s.\-–:]+/, "") : msg;
                    return (resp ? `<b>${esc(resp)}</b>${resto ? "<br>" : ""}` : "") + esc(resto || (resp ? "" : "—"));
                })()}</td>
                <td><span class="acp-status ${stCls(r.os.status)}">${esc(r.os.status || "—")}</span>${r.os.agenda ? `<div class="acp-suave">agenda ${r.os.agenda.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</div>` : ""}</td>
              </tr>`).join("")}</tbody>
            </table></div>
          </div>`;
    }

    function abrirHistorico(id) {
        const o = est.cache && est.cache.porOs.get(String(id));
        const corpo = $("modalOsIxcCorpo"), titulo = $("modalOsIxcTitulo");
        if (!o || !corpo || !titulo || typeof abrirModal !== "function") return;
        const msgs = o.msgs.filter(m => m.data).sort((a, b) => a.data - b.data);
        const obs = observacoes(o.msgs);
        titulo.textContent = `OS ${id}`;
        corpo.innerHTML = `
          <div class="modal-resumo resumo-grid">
            <div><span>Cliente</span><strong>${esc(o.cliente || "—")}</strong></div>
            <div><span>Cidade / Bairro</span><strong>${esc(o.cidade || "—")} / ${esc(o.bairro || "—")}</strong></div>
            <div><span>Assunto</span><strong>${esc(o.assunto || "—")}</strong></div>
            <div><span>Setor</span><strong>${esc(o.setor || "—")}</strong></div>
            <div><span>Agendada para</span><strong>${o.agenda ? esc(o.agenda.toLocaleString("pt-BR").slice(0, 17)) : "—"}</strong></div>
          </div>
          ${obs.length ? `<div class="acp-modal-obs">${obs.map(chipObs).join("")}</div>` : ""}
          <ol class="ixc-timeline">${msgs.map(m => `
            <li class="ixc-timeline-item">
              <div class="ixc-timeline-topo">
                <span class="ixc-timeline-data">${m.data.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
                <span class="acp-status ${stCls(m.status)}">${esc(m.status || "—")}</span>
              </div>
              ${m.hist ? `<div class="ixc-timeline-evento">${esc(m.hist)}</div>` : ""}
              ${m.msg ? `<div class="ixc-timeline-msg">${esc(m.msg)}</div>` : ""}
            </li>`).join("")}</ol>`;
        abrirModal("modalOsIxc");
    }

    function ligar(alvo) {
        const on = (sel, ev, fn) => alvo.querySelectorAll(sel).forEach(b => b.addEventListener(ev, fn));
        on("[data-ac-dia]", "click", e => { est.diaOffset += Number(e.currentTarget.dataset.acDia); render(); });
        on("[data-ac-ir]", "click", e => { est.diaOffset = Number(e.currentTarget.dataset.acIr); render(); });
        on("[data-ac-grupo]", "change", e => { est.grupo = Number(e.target.value); est.tec = null; guardarEscolha(est.grupo); render(); });
        on("[data-ac-cidade]", "change", e => { est.cidade = e.target.value; est.tec = null; render(); });
        on("[data-ac-tec]", "click", e => { const k = e.currentTarget.dataset.acTec; est.tec = !k || est.tec === k ? null : k; render(); });
        on("[data-ac-aba]", "click", e => { est.aba = e.currentTarget.dataset.acAba; render(); });
        on("[data-ac-os]", "click", e => { e.preventDefault(); abrirHistorico(e.currentTarget.dataset.acOs); });
        on("[data-ac-recarregar]", "click", async () => { if (est.tl) await carregarTimeline(); await carregarObs(); carregarOs(true); });
        on("[data-ac-editar]", "click", () => { est.editando = true; est.aviso = null; render(); });
        ligarCob(alvo, on);
        on("[data-ac-obs]", "click", e => { e.stopPropagation(); est.obsEditando = e.currentTarget.dataset.acObs; render(); const i = alvo.querySelector("[data-ac-obs-input]"); if (i) { i.focus(); i.select(); } });
        on("[data-ac-obs-cancelar]", "click", () => { est.obsEditando = null; render(); });
        const salvarObsDaTela = async () => {
            const i = alvo.querySelector("[data-ac-obs-input]"); if (!i) return;
            i.disabled = true;
            try { await salvarObs(i.dataset.acObsInput, i.value); est.obsEditando = null; est.aviso = null; }
            catch (err) { est.aviso = { texto: "Não salvou a observação: " + (err.message || err), erro: true }; }
            render();
        };
        on("[data-ac-obs-salvar]", "click", salvarObsDaTela);
        on("[data-ac-obs-input]", "keydown", e => { if (e.key === "Enter") salvarObsDaTela(); if (e.key === "Escape") { est.obsEditando = null; render(); } });
        on("[data-ac-copiar]", "click", async e => {
            const b = e.currentTarget, txt = b.dataset.acCopiar, antes = b.textContent;
            try { await navigator.clipboard.writeText(txt); }
            catch { const t = document.createElement("textarea"); t.value = txt; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove(); }
            b.textContent = "Copiado ✓"; b.classList.add("ok");
            setTimeout(() => { b.textContent = antes; b.classList.remove("ok"); }, 1500);
        });
        on("[data-ac-roteiro]", "click", async e => {
            e.stopPropagation();
            const b = e.currentTarget, txt = textoRoteiro(b.dataset.acRoteiro), antes = b.innerHTML;
            if (!txt) return;
            await copiarTexto(txt);
            // 21/12: na lista de técnicos o botão pode estar só com o ícone (coluna estreita) — o aviso segue o mesmo formato
            b.innerHTML = b.querySelector(".acp-rot-txt") ? `✓<span class="acp-rot-txt"> Copiado!</span>` : "Copiado!"; b.classList.add("ok");
            setTimeout(() => { b.innerHTML = antes; b.classList.remove("ok"); }, 1800);
        });
    }

    // 21/12 (Murillo: "botão de copiar roteiro ... o atendente copiar o roteiro e mandar para o técnico"): texto para o
    // WhatsApp com as OS agendadas do técnico no dia, em ordem de horário. Telefone/CPF do cliente e o texto das mensagens
    // ficam de fora; vão só as etiquetas de observação (ex.: "Ligar antes", "Só à tarde") e o link do mapa (coordenadas da OS).
    function textoRoteiro(chave) {
        const D = est.D0; if (!D) return "";
        const os = D.agendadas.filter(o => o.tec && String(o.tec.id || o.tec.nome) === chave).sort((a, b) => (a.agenda - b.agenda) || a.id.localeCompare(b.id));
        if (!os.length) return "";
        const t = os[0].tec;
        const linhas = [`*Roteiro — ${nomeTec(t)}*`, `${rotuloDia()} · ${os.length} OS`];
        os.forEach((o, i) => {
            linhas.push("", `*${i + 1}) ${hora(o.agenda) || "sem hora"} · OS ${o.id}*`);
            if (o.assunto) linhas.push(`Assunto: ${o.assunto}`);
            if (o.cliente) linhas.push(`Cliente: ${o.cliente}`);
            const lugar = [o.bairro, o.cidade].filter(Boolean).join(" — ");
            if (lugar) linhas.push(`Bairro: ${lugar}`);
            if (o.lat && o.lng) linhas.push(`Mapa: https://maps.google.com/?q=${o.lat},${o.lng}`);
            if (o.obs && o.obs.length) linhas.push(`Obs.: ${o.obs.map(x => x.rot).join(" · ")}`);
        });
        return linhas.join("\n");
    }
    async function copiarTexto(txt) {
        try { await navigator.clipboard.writeText(txt); }
        catch { const t = document.createElement("textarea"); t.value = txt; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove(); }
    }

    // ---------- edição dos grupos (admin) ----------
    const linhaTec = t => [t.id, t.nome, t.cidade, t.equipe, t.telefone, t.dupla, ...(t.apelido ? [t.apelido] : [])].map(v => String(v ?? "").replace(/\|/g, "/")).join(" | ");
    function htmlEditor() {
        return `<div class="acp-card acp-form">
            <p class="acp-suave">Um bloco por grupo. <b>Logins</b> = e-mails de quem entra no site e vê este grupo. <b>Setores</b> = OS desse setor são do grupo (terceiras). <b>Cidades</b> = OS da cidade sem técnico de nenhum grupo também aparecem.<br>
            Técnicos: um por linha — <code>ID IXC | Nome | Cidade | Equipe | Telefone | Dupla | Nome no card</code>. Nome = nome completo do IXC (é por ele que a OS, a timeline e a escala casam); <b>Nome no card</b> (opcional) = como o técnico aparece na tela.</p>
            ${gruposBase().map((g, i) => `<fieldset class="acp-gform" data-ac-g="${i}">
              <div class="acp-grid">
                <label>Nome do grupo<input data-f="nome" value="${esc(g.nome)}"></label>
                <label>Responsável<input data-f="responsavel" value="${esc(g.responsavel || "")}"></label>
                <label>Turno / observação<input data-f="turno" value="${esc(g.turno || "")}"></label>
              </div>
              <div class="acp-grid">
                <label>Logins (e-mails, separados por vírgula)<input data-f="emails" value="${esc((g.emails || []).join(", "))}"></label>
                <label>Setores do IXC<input data-f="setores" value="${esc((g.setores || []).join(", "))}"></label>
                <label>Cidades<input data-f="cidades" value="${esc((g.cidades || []).join(", "))}"></label>
              </div>
              <label>Técnicos<textarea data-f="tecnicos" rows="${Math.min(16, (g.tecnicos || []).length + 2)}">${esc((g.tecnicos || []).map(linhaTec).join("\n"))}</textarea></label>
              <div class="acp-acoes-form"><button type="button" class="acp-btn perigo" data-ac-remover="${i}">Remover grupo</button></div>
            </fieldset>`).join("")}
            ${(() => { const c = (est.cfg && est.cfg.produtividade) || {}, v = k => esc((Array.isArray(c[k]) ? c[k] : PROD_PADRAO[k]).join("\n"));
                return `<fieldset class="acp-gform" data-ac-prod>
              <p class="acp-suave"><b>Produtividade de hoje</b> (aba Operação hoje) — um nome por linha, como está no IXC. Mesma regra dos relatórios do Cláudio; se mudar aqui, avise para mudar no bot também.</p>
              <div class="acp-grid">
                <label>Pessoal do COP (fica fora de tudo)<textarea data-f="cop" rows="6">${v("cop")}</textarea></label>
                <label>Supervisores e encarregados (fora do ranking e da média; bloco à parte)<textarea data-f="supervisores" rows="6">${v("supervisores")}</textarea></label>
                <label>Terceiro sem sufixo no IXC (<code>Nome | Equipe</code>)<textarea data-f="terceiros" rows="6">${v("terceiros")}</textarea></label>
              </div>
            </fieldset>`; })()}
            <div class="acp-acoes-form">
              <button type="button" class="acp-btn" data-ac-novo>+ Grupo</button>
              <span style="flex:1"></span>
              <button type="button" class="acp-btn" data-ac-cancelar>Cancelar</button>
              <button type="button" class="acp-btn prim" data-ac-salvar>Salvar</button>
            </div>
          </div>`;
    }
    const lista = s => String(s || "").split(",").map(x => x.trim()).filter(Boolean);
    function lerEditor(alvo) {
        const pf = alvo.querySelector("[data-ac-prod]"), linhasDe = k => pf.querySelector(`[data-f="${k}"]`).value.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
        const produtividade = pf ? { cop: linhasDe("cop"), supervisores: linhasDe("supervisores"), terceiros: linhasDe("terceiros") } : (est.cfg && est.cfg.produtividade);
        return { ...(produtividade ? { produtividade } : {}), grupos: [...alvo.querySelectorAll("[data-ac-g]")].map(f => {
            const v = k => f.querySelector(`[data-f="${k}"]`).value;
            return { nome: v("nome").trim() || "Grupo", responsavel: v("responsavel").trim(), turno: v("turno").trim(),
                emails: lista(v("emails")).map(e => e.toLowerCase()), setores: lista(v("setores")), cidades: lista(v("cidades")),
                tecnicos: v("tecnicos").split(/\r?\n/).map(l => l.split("|").map(x => x.trim())).filter(p => p[1] || p[0])
                    .map(([id, nome, cidade, equipe, telefone, dupla, apelido]) => ({ id: (id || "").replace(/\D/g, ""), nome: nome || "", cidade: cidade || "", equipe: equipe || "", telefone: telefone || "", dupla: dupla || "", ...(apelido ? { apelido } : {}) })) };
        }) };
    }
    function ligarEditor(alvo) {
        alvo.querySelector("[data-ac-cancelar]").addEventListener("click", () => { est.editando = false; render(); });
        alvo.querySelector("[data-ac-novo]").addEventListener("click", () => { est.cfg = lerEditor(alvo); est.cfg.grupos.push({ nome: "Novo grupo", responsavel: "", emails: [], setores: [], cidades: [], tecnicos: [] }); render(); });
        alvo.querySelectorAll("[data-ac-remover]").forEach(b => b.addEventListener("click", () => {
            const c = lerEditor(alvo); const g = c.grupos[+b.dataset.acRemover];
            if (!confirm(`Remover o grupo "${g.nome}"?`)) return;
            c.grupos.splice(+b.dataset.acRemover, 1); est.cfg = c; render();
        }));
        alvo.querySelector("[data-ac-salvar]").addEventListener("click", async e => {
            const cfg = lerEditor(alvo);
            e.currentTarget.disabled = true;
            try {
                const { error } = await supabaseClient.from("configuracoes_app").upsert({ chave: CHAVE, valor: cfg,
                    atualizado_em: new Date().toISOString(), atualizado_por: APP?.usuario?.email || "" });
                if (error) throw error;
                est.cfg = cfg; est.editando = false; est.grupo = null; est.aviso = { texto: "Grupos salvos." };
            } catch (err) { est.aviso = { texto: "Não salvou: " + (err.message || err), erro: true }; e.currentTarget.disabled = false; }
            render();
        });
    }

    // ---------- observação do técnico no dia (26/11) ----------
    // "quebrou o carro", "problema de rota"… — uma por técnico por dia, todos veem e editam; zera no dia seguinte.
    // Guardada na tabela os_anotacoes (qualquer login lê/grava) com a chave "tecobs|AAAA-MM-DD|<ID IXC ou nome>".
    const OBS_PREF = "tecobs|";
    const chaveTec = t => String(t.id || norm(t.nome));
    async function carregarObs() {
        const dia = isoDia(diaAlvo());
        try {
            const { data, error } = await supabaseClient.from("os_anotacoes").select("os_id, texto, autor, atualizado_em").like("os_id", `${OBS_PREF}${dia}|%`);
            if (error) throw error;
            est.obs = new Map((data || []).map(r => [String(r.os_id).split("|").slice(2).join("|"), r]));
        } catch (e) { console.warn("Acompanhamento COP / observações:", e.message || e); est.obs = est.obs || new Map(); }
        est.obsDia = dia;
        await carregarCoberturas();
        if (!est.obsLimpo) {   // apaga as de dias anteriores (zera todo dia)
            est.obsLimpo = true;
            supabaseClient.from("os_anotacoes").delete().like("os_id", `${OBS_PREF}%`).lt("os_id", `${OBS_PREF}${isoDia(new Date())}`).then(() => {}, () => {});
        }
    }
    async function salvarObs(chave, texto) {
        const dia = isoDia(diaAlvo()), id = `${OBS_PREF}${dia}|${chave}`, t = String(texto || "").trim().slice(0, 200);
        if (!t) {
            const { error } = await supabaseClient.from("os_anotacoes").delete().eq("os_id", id);
            if (error) throw error;
            est.obs.delete(chave); return;
        }
        const reg = { os_id: id, texto: t, autor: APP?.usuario?.nome || APP?.usuario?.email || null, atualizado_em: new Date().toISOString() };
        const { error } = await supabaseClient.from("os_anotacoes").upsert(reg, { onConflict: "os_id" });
        if (error) throw error;
        est.obs.set(chave, reg);
    }
    const obsDoTec = t => (t && est.obs && est.obsDia === isoDia(diaAlvo()) ? est.obs.get(chaveTec(t)) : null) || null;
    function htmlObsTec(t) {
        const k = chaveTec(t), ob = obsDoTec(t);
        if (est.obsEditando === k) return `<span class="acp-obs-ed">
            <input data-ac-obs-input="${esc(k)}" maxlength="200" value="${esc(ob ? ob.texto : "")}" placeholder="Ex.: carro quebrou, problema de rota, saiu mais cedo…">
            <button type="button" class="acp-copiar" data-ac-obs-salvar="${esc(k)}">Salvar</button>
            <button type="button" class="acp-copiar" data-ac-obs-cancelar>Cancelar</button></span>`;
        if (!ob) return "";
        const quando = new Date(ob.atualizado_em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
        return `<button type="button" class="acp-obs-tec" data-ac-obs="${esc(k)}" title="Clique para editar ou apagar">📝 ${esc(ob.texto)} <span class="acp-suave">— ${esc(curto(ob.autor || ""))} ${quando}</span></button>`;
    }

    // ---------- coberturas de folga (30/11) ----------
    // Ex.: dia 05/12 a Letícia folga → os técnicos do Grupo Letícia ficam com o Grupo Rayane.
    // Guardadas em os_anotacoes (admin e editor gravam; configuracoes_app é só admin) com a chave
    // "grupocob|<fim>|<id>" e o texto em JSON {de, para, inicio, fim, tecnicos[], motivo}. Vencidas há 7 dias são apagadas.
    const COB_PREF = "grupocob|";
    async function carregarCoberturas() {
        try {
            const { data, error } = await supabaseClient.from("os_anotacoes").select("os_id, texto, autor, atualizado_em").like("os_id", `${COB_PREF}%`);
            if (error) throw error;
            const lidas = (data || []).map(r => { try { return { ...JSON.parse(r.texto), chave: r.os_id, autor: r.autor }; } catch { return null; } })
                .filter(c => c && c.de && c.para && c.inicio && c.fim);
            const corte = isoDia(new Date(Date.now() - 7 * 86400000));
            const velhas = lidas.filter(c => c.fim < corte);
            if (velhas.length) supabaseClient.from("os_anotacoes").delete().in("os_id", velhas.map(c => c.chave)).then(() => {}, () => {});
            est.cob = lidas.filter(c => c.fim >= corte).sort((a, b) => a.inicio.localeCompare(b.inicio) || a.de.localeCompare(b.de));
        } catch (e) { console.warn("Acompanhamento COP / coberturas:", e.message || e); est.cob = est.cob || []; }
        est.cobVer = (est.cobVer || 0) + 1;
    }
    const dBR = iso => iso ? iso.split("-").reverse().slice(0, 2).join("/") : "";
    const periodoCob = c => c.inicio === c.fim ? dBR(c.inicio) : `${dBR(c.inicio)} a ${dBR(c.fim)}`;
    function htmlAvisoCob(g) {
        if (!g || g.todos) return "";
        const p = [];
        for (const c of g.cede || []) p.push(`<span class="acp-cob-aviso">⇄ ${c.todos ? "Os técnicos deste grupo estão" : `${c.tecs.length} técnico${c.tecs.length > 1 ? "s" : ""} (${esc(c.tecs.map(t => nomeTec(t)).join(", "))}) ${c.tecs.length > 1 ? "estão" : "está"}`} com o <b>${esc(c.para)}</b> neste dia${c.motivo ? ` — ${esc(c.motivo)}` : ""}</span>`);
        for (const r of g.recebe || []) p.push(`<span class="acp-cob-aviso">⇄ Neste dia o grupo também cobre ${r.todos ? `o <b>${esc(r.de)}</b>` : `${r.tecs.length} técnico${r.tecs.length > 1 ? "s" : ""} do <b>${esc(r.de)}</b>`}${r.motivo ? ` — ${esc(r.motivo)}` : ""}</span>`);
        return p.join("");
    }
    function htmlCob() {
        const base = gruposBase(), hoje = isoDia(new Date());
        const f = est.cobForm || (est.cobForm = { de: base[0] ? base[0].nome : "", para: base[1] ? base[1].nome : "", inicio: isoDia(diaAlvo()), fim: isoDia(diaAlvo()), motivo: "", tecs: null });
        const gDe = base.find(g => g.nome === f.de);
        const tecs = (gDe && gDe.tecnicos) || [];
        const marcado = t => !f.tecs || f.tecs.includes(chaveTec(t));
        const linhas = (est.cob || []).filter(c => c.fim >= hoje).map(c => `<tr>
              <td><b>${periodoCob(c)}</b></td>
              <td>${esc(c.de)} → <b>${esc(c.para)}</b></td>
              <td>${Array.isArray(c.tecnicos) && c.tecnicos.length ? `${c.tecnicos.length} técnico${c.tecnicos.length > 1 ? "s" : ""}` : "Grupo inteiro"}</td>
              <td>${esc(c.motivo || "")}</td>
              <td class="acp-suave">${esc(curto(c.autor || ""))}</td>
              <td><button type="button" class="acp-copiar" data-ac-cob-del="${esc(c.chave)}">Remover</button></td>
            </tr>`).join("");
        const opt = sel => base.map(g => `<option ${g.nome === sel ? "selected" : ""}>${esc(g.nome)}</option>`).join("");
        return `<div class="acp-card acp-cob">
            <div class="acp-card-tit">⇄ Coberturas de folga <span class="acp-suave" style="font-weight:400">— no período, os técnicos do grupo que folga aparecem no outro grupo (Acompanhamento, Timeline e Operação hoje)</span></div>
            ${linhas ? `<div class="acp-tab-wrap"><table class="acp-tab"><thead><tr><th>Período</th><th>Grupo</th><th>Técnicos</th><th>Motivo</th><th>Por</th><th></th></tr></thead><tbody>${linhas}</tbody></table></div>` : `<p class="acp-suave">Nenhuma cobertura marcada de hoje em diante.</p>`}
            <div class="acp-cob-form">
              <label>Grupo que folga<select class="acp-sel" data-cob="de">${opt(f.de)}</select></label>
              <label>Técnicos vão para<select class="acp-sel" data-cob="para">${opt(f.para)}</select></label>
              <label>De<input type="date" data-cob="inicio" value="${esc(f.inicio)}" min="${hoje}"></label>
              <label>Até<input type="date" data-cob="fim" value="${esc(f.fim)}" min="${hoje}"></label>
              <label class="lg">Motivo<input data-cob="motivo" maxlength="120" value="${esc(f.motivo)}" placeholder="Ex.: folga da Letícia"></label>
            </div>
            <div class="acp-cob-tecs"><span class="acp-suave">Técnicos (desmarque quem não vai):</span>
              ${tecs.map(t => `<label><input type="checkbox" data-cob-tec value="${esc(chaveTec(t))}" ${marcado(t) ? "checked" : ""}> ${esc(nomeTec(t))}</label>`).join("") || `<span class="acp-suave">Grupo sem técnicos.</span>`}
            </div>
            <div class="acp-acoes-form"><span class="acp-suave" data-cob-msg></span><span style="flex:1"></span>
              <button type="button" class="acp-btn" data-ac-cob>Fechar</button>
              <button type="button" class="acp-btn prim" data-ac-cob-salvar>Salvar cobertura</button></div>
          </div>`;
    }
    function lerCobForm(alvo) {
        const v = k => (alvo.querySelector(`[data-cob="${k}"]`) || {}).value || "";
        const caixas = [...alvo.querySelectorAll("[data-cob-tec]")];
        const marc = caixas.filter(c => c.checked).map(c => c.value);
        return { de: v("de"), para: v("para"), inicio: v("inicio"), fim: v("fim"), motivo: v("motivo").trim(), tecs: marc.length === caixas.length ? null : marc };
    }
    function ligarCob(alvo, on) {
        on("[data-ac-cob]", "click", () => { est.cobAberto = !est.cobAberto; render(); });
        on('[data-cob="de"]', "change", () => { est.cobForm = { ...lerCobForm(alvo), tecs: null }; render(); });
        on('[data-cob="inicio"]', "change", e => { const f = lerCobForm(alvo); if (f.fim < f.inicio) { const i = alvo.querySelector('[data-cob="fim"]'); if (i) i.value = f.inicio; } });
        on("[data-ac-cob-del]", "click", async e => {
            const b = e.currentTarget;
            if (b.dataset.conf !== "1") { b.dataset.conf = "1"; b.textContent = "Confirmar remoção"; return; }
            b.disabled = true;
            const { error } = await supabaseClient.from("os_anotacoes").delete().eq("os_id", b.dataset.acCobDel);
            est.aviso = error ? { texto: "Não removeu: " + error.message, erro: true } : { texto: "Cobertura removida." };
            await carregarCoberturas(); render();
        });
        on("[data-ac-cob-salvar]", "click", async e => {
            const f = lerCobForm(alvo), msg = alvo.querySelector("[data-cob-msg]");
            const erro = !f.de || !f.para ? "Escolha os grupos." : f.de === f.para ? "Escolha dois grupos diferentes."
                : !f.inicio || !f.fim ? "Preencha as datas." : f.fim < f.inicio ? "A data final é antes da inicial."
                : f.tecs && !f.tecs.length ? "Marque pelo menos um técnico." : "";
            if (erro) { msg.textContent = erro; return; }
            e.currentTarget.disabled = true; msg.textContent = "Salvando…";
            const reg = { de: f.de, para: f.para, inicio: f.inicio, fim: f.fim, motivo: f.motivo, tecnicos: f.tecs };
            const { error } = await supabaseClient.from("os_anotacoes").insert({ os_id: `${COB_PREF}${f.fim}|${Date.now().toString(36)}`, texto: JSON.stringify(reg),
                autor: APP?.usuario?.nome || APP?.usuario?.email || null, atualizado_em: new Date().toISOString() });
            if (error) { msg.textContent = "Não salvou: " + error.message; e.currentTarget.disabled = false; return; }
            est.cobForm = null; est.aviso = { texto: `Cobertura salva: ${f.de} → ${f.para} (${periodoCob(f)}).` };
            await carregarCoberturas(); render();
        });
    }

    // ---------- carga ----------
    // 06/12: duas aberturas ao mesmo tempo (início do site + clique) liam os grupos 2 vezes
    let cfgPromise = null;
    function carregarCfg() {
        if (!cfgPromise) cfgPromise = carregarCfgAgora().finally(() => { cfgPromise = null; });
        return cfgPromise;
    }
    async function carregarCfgAgora() {
        const { data, error } = await supabaseClient.from("configuracoes_app").select("valor").eq("chave", CHAVE).maybeSingle();
        if (error) throw error;
        const ok = data && data.valor && Array.isArray(data.valor.grupos) && data.valor.grupos.length;
        est.cfg = ok ? data.valor : { grupos: [] };
        est.cfgVazia = !ok;              // não guarda "sem grupo": a próxima abertura lê de novo
        await carregarCoberturas();
    }
    async function carregarOs(forcar) {
        try {
            if (forcar && typeof invalidarCacheOsPendentes === "function") invalidarCacheOsPendentes();
            let linhas = await buscarOsPendentesCacheado();
            if (!linhas || !linhas.length) {           // veio vazio (sessão/arquivo): tenta mais uma vez já
                if (typeof invalidarCacheOsPendentes === "function") invalidarCacheOsPendentes();
                linhas = await buscarOsPendentesCacheado();
            }
            if (!linhas || !linhas.length) throw new Error("a leitura das OS em aberto voltou vazia — clique em ↻ ou saia e entre de novo");
            est.cache = montar(linhas);
            est.linhasOs = linhas;
            est.aviso = null;
        } catch (e) {
            console.error("Acompanhamento COP:", e);
            est.aviso = { texto: "Não consegui carregar as OS: " + (e.message || e), erro: true };
        }
        render();
    }
    async function renderizar() {
        const alvo = $("acompCopConteudo");
        if (!alvo) return;
        estilo();
        try { if (!est.cfg || est.cfgVazia) await carregarCfg(); }
        catch (e) { alvo.innerHTML = `<div class="acp-card acp-vazio">Não consegui ler os grupos: ${esc(e.message || e)}</div>`; return; }
        render();
        if (!est.cache || Date.now() - est.cache.lidoEm > 120000) await carregarOs(false);
        // atualiza sozinho enquanto a aba estiver aberta: timeline a cada 1 min (só redesenha se mudou), OS de 10 em 10 min
        clearInterval(est.timer); clearInterval(est.tlTimer);
        const parar = () => { clearInterval(est.timer); clearInterval(est.tlTimer); clearInterval(est.tlTick); est.tlTick = null; };
        est.tlTimer = setInterval(async () => {
            if (!$("secao-acompanhamento-cop")?.classList.contains("ativa")) { parar(); return; }
            if (est.editando || est.obsEditando || document.hidden || !(est.tl && est.tl.dados)) return;
            if (await carregarTimeline()) render();
        }, TL_MS);
        est.timer = setInterval(async () => {
            if (!$("secao-acompanhamento-cop")?.classList.contains("ativa")) { parar(); return; }
            if (est.editando || est.obsEditando) return;
            await carregarObs();
            await carregarOs(true);
        }, ATUALIZA_MS);
    }

    function estilo() {
        if ($("estilo-acomp-cop")) return;
        const s = document.createElement("style");
        s.id = "estilo-acomp-cop";
        s.textContent = `
#acompCopConteudo{display:flex;flex-direction:column;gap:14px}
.acp-topo{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}
.acp-topo-esq{display:flex;flex-direction:column;gap:3px}
.acp-grupo-nome{font-size:1.15rem}
.acp-dia,.acp-acoes{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.acp-dia-rot{margin-left:6px}
.acp-seta,.acp-chip,.acp-btn{border:1px solid var(--cor-borda);background:var(--cor-fundo-card);color:var(--cor-texto);border-radius:999px;padding:6px 14px;font:inherit;font-size:.88rem;cursor:pointer}
.acp-seta{padding:6px 11px;line-height:1}
.acp-chip.on,.acp-btn.prim{background:var(--cor-primaria);border-color:var(--cor-primaria);color:#fff}
.acp-btn.perigo{color:#b91c1c}
.acp-sel{border:1px solid var(--cor-borda);border-radius:999px;padding:7px 14px;background:var(--cor-fundo-card);color:var(--cor-texto);font:inherit;font-weight:600;max-width:100%}
.acp-suave{color:var(--cor-texto-suave);font-size:.82rem;font-weight:400}
.acp-aviso{padding:9px 12px;border-radius:10px;font-size:.88rem;background:#dcfce7;color:#15803d}
.acp-aviso.erro{background:#fee2e2;color:#b91c1c}
.acp-cob-aviso{display:block;margin-top:4px;font-size:.84rem;padding:5px 10px;border-radius:8px;background:#ede9fe;color:#5b21b6}
html[data-tema="dark"] .acp-cob-aviso{background:#2e1065;color:#ddd6fe}
.acp-cob-tag{font-size:.72rem;font-weight:600;padding:1px 7px;border-radius:999px;background:#ede9fe;color:#5b21b6;white-space:nowrap}
html[data-tema="dark"] .acp-cob-tag{background:#2e1065;color:#ddd6fe}
.acp-btn.on{border-color:var(--cor-primaria);color:var(--cor-primaria);font-weight:600}
.acp-cob{display:flex;flex-direction:column;gap:12px}
.acp-cob-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px}
.acp-cob-form label{display:flex;flex-direction:column;gap:4px;font-size:.82rem;font-weight:600}
.acp-cob-form input{font:inherit;font-weight:400;padding:7px 11px;border:1px solid var(--cor-borda);border-radius:10px;background:var(--cor-fundo);color:var(--cor-texto)}
.acp-cob-form .lg{grid-column:span 2}
.acp-cob-tecs{display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center;font-size:.86rem}
.acp-cob-tecs label{display:flex;gap:5px;align-items:center;cursor:pointer}
.acp-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.acp-kpi{padding:12px 16px;border:1px solid var(--cor-borda);border-radius:14px;background:var(--cor-fundo-card)}
.acp-kpi span{display:block;font-size:.76rem;color:var(--cor-texto-suave);text-transform:uppercase;letter-spacing:.03em}
.acp-kpi b{font-size:1.6rem;line-height:1.15}
.acp-kpi.prim{border-color:var(--cor-primaria)} .acp-kpi.prim b{color:var(--cor-primaria)}
.acp-kpi.alerta b{color:#b45309} .acp-kpi.aviso b{color:#b91c1c}
.acp-colunas{display:grid;grid-template-columns:minmax(280px,360px) 1fr;gap:14px;align-items:start}
.acp-principal{display:flex;flex-direction:column;gap:12px;min-width:0}
.acp-card{border:1px solid var(--cor-borda);border-radius:16px;background:var(--cor-fundo-card);padding:14px 16px}
.acp-card-tit{display:flex;align-items:center;gap:10px;font-weight:600;margin-bottom:10px}
.acp-vazio{color:var(--cor-texto-suave);text-align:center;padding:26px}
.acp-tecs{position:sticky;top:12px;max-height:calc(100vh - 40px);overflow:auto}
.acp-tecs ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
.acp-tec{display:grid;grid-template-columns:minmax(175px,1fr) auto;gap:2px 8px;padding:8px 6px;border-bottom:1px solid var(--cor-borda);border-radius:8px}
.acp-tec:last-child{border-bottom:0}
.acp-tec.on{background:color-mix(in srgb,var(--cor-primaria) 10%,transparent)}
.acp-tec-nome{all:unset;cursor:pointer;display:flex;flex-wrap:wrap;align-items:center;gap:2px 7px;min-width:0}
.acp-tec-nome .acp-suave{width:100%;padding-left:15px;font-size:.76rem}
.acp-tec-num{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:4px;align-items:flex-start}
.acp-fones{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:4px 10px;padding-left:15px;font-size:.82rem}
.acp-fones a{color:var(--cor-primaria);text-decoration:none;font-variant-numeric:tabular-nums}
.acp-fones a.acp-wa{color:#15803d;font-size:.76rem}
.acp-fone{display:inline-flex;align-items:center;gap:6px}
.acp-copiar{border:1px solid var(--cor-borda);background:var(--cor-fundo);color:var(--cor-texto-suave);border-radius:999px;padding:1px 8px;font:inherit;font-size:.72rem;cursor:pointer}
.acp-copiar:hover{border-color:var(--cor-primaria);color:var(--cor-primaria)}
.acp-copiar.ok{border-color:#15803d;color:#15803d}
.acp-roteiro{white-space:nowrap;font-weight:600}
/* 21/12 (regressão do v16): o botão espremia o nome do técnico — o nome fica com no mínimo 175px, os botões quebram linha
   à direita; com a lista estreita (até 340px) o "Copiar roteiro" vira só o ícone 📋 (o texto fica no tooltip) e, bem
   estreita (até 300px), os botões descem para a linha de baixo do nome */
.acp-tecs{container-type:inline-size}
@container (max-width:340px){.acp-tec .acp-rot-txt{display:none}}
@container (max-width:300px){.acp-tec{grid-template-columns:1fr}.acp-tec-num{justify-content:flex-start;padding-left:15px;grid-row:2}}
.acp-card-tit .acp-roteiro{margin-left:8px}
.acp-copiar-todos{margin-left:auto;font-size:.76rem;padding:3px 10px;font-weight:600}
.acp-pill{display:inline-block;min-width:22px;text-align:center;padding:1px 7px;border-radius:999px;font-size:.76rem;font-weight:700;background:color-mix(in srgb,var(--cor-primaria) 14%,transparent);color:var(--cor-primaria)}
.acp-pill.re{background:#fee2e2;color:#b91c1c}
.acp-obs-add{border:1px dashed var(--cor-borda);background:transparent;color:var(--cor-texto-suave);border-radius:999px;padding:0 8px;font:inherit;font-size:.72rem;cursor:pointer}
.acp-obs-add:hover{border-color:#d97706;color:#b45309}
.acp-obs-tec{grid-column:1/-1;margin-left:15px;text-align:left;border:1px solid #fcd34d;background:#fffbeb;color:#92400e;border-radius:8px;padding:4px 8px;font:inherit;font-size:.8rem;font-weight:600;cursor:pointer}
.acp-obs-tec .acp-suave{font-weight:400}
.acp-obs-ed{grid-column:1/-1;margin-left:15px;display:flex;gap:6px;align-items:center}
.acp-obs-ed input{flex:1;min-width:0;padding:5px 8px;border:1px solid #d97706;border-radius:8px;font:inherit;font-size:.82rem;background:var(--cor-fundo);color:var(--cor-texto)}
.acp-bloco-obs{font-size:.78rem;font-weight:600;color:#92400e;background:#fffbeb;border:1px solid #fcd34d;border-radius:999px;padding:1px 9px}
@media (prefers-color-scheme:dark){.acp-obs-tec,.acp-bloco-obs{background:#451a03;color:#fde68a;border-color:#92400e}}
.acp-ponto{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--cor-borda);flex:none}
.acp-ponto.campo{background:#d97706} .acp-ponto.agenda{background:var(--cor-primaria)}
.acp-fora{display:flex;flex-wrap:wrap;align-items:center;gap:6px 18px;padding:10px 14px;font-size:.88rem}
.acp-fora-tit{font-weight:700}
.acp-fora-bloco{display:inline-flex;flex-wrap:wrap;align-items:center;gap:4px}
.acp-fora-tag{font-size:.72rem;font-weight:600;padding:1px 8px;border-radius:999px;white-space:nowrap;background:#e0f2fe;color:#0369a1}
.acp-fora-tag.ferias{background:#fef3c7;color:#92400e}
.acp-fora-tag.atestado{background:#fee2e2;color:#b91c1c}
html[data-tema="dark"] .acp-fora-tag{background:#0c4a6e;color:#bae6fd}
html[data-tema="dark"] .acp-fora-tag.ferias{background:#78350f;color:#fde68a}
html[data-tema="dark"] .acp-fora-tag.atestado{background:#7f1d1d;color:#fecaca}
.acp-tec.fora .acp-tec-nome b{opacity:.6}
.acp-legenda{display:flex;gap:12px;margin-top:8px;font-size:.76rem;color:var(--cor-texto-suave)}
.acp-legenda i{margin-right:4px}
.acp-limpar{border:0;background:var(--cor-fundo-elevado,#eee);color:var(--cor-texto-suave);border-radius:999px;padding:2px 10px;font:inherit;font-size:.78rem;cursor:pointer}
.acp-abas{display:flex;gap:6px;flex-wrap:wrap}
.acp-abas button{border:1px solid var(--cor-borda);background:var(--cor-fundo-card);color:var(--cor-texto);border-radius:999px;padding:7px 16px;font:inherit;cursor:pointer}
.acp-abas button.on{background:var(--cor-primaria);border-color:var(--cor-primaria);color:#fff}
.acp-abas b{margin-left:4px}
.acp-tab-wrap{overflow-x:auto}
.acp-tab{width:100%;border-collapse:collapse;font-size:.85rem}
.acp-tab th{text-align:left;font-size:.74rem;text-transform:uppercase;letter-spacing:.03em;color:var(--cor-texto-suave);padding:6px 8px;border-bottom:1px solid var(--cor-borda);white-space:nowrap}
.acp-tab td{padding:7px 8px;border-bottom:1px solid var(--cor-borda);vertical-align:top}
.acp-tab tr:last-child td{border-bottom:0}
.acp-tab a{color:var(--cor-primaria);font-weight:600;text-decoration:none}
.acp-hora{font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}
.acp-assunto{max-width:200px}
.acp-obs-cel{min-width:240px;max-width:420px}
.acp-motivo{min-width:220px;max-width:420px}
.acp-msg{font-size:.8rem;margin-top:3px;color:var(--cor-texto)}
.acp-obs{display:inline-block;margin:0 4px 3px 0;padding:2px 8px;border-radius:999px;font-size:.74rem;font-weight:600;cursor:help;background:var(--cor-fundo-elevado,#eee)}
.acp-obs.hora{background:#dbeafe;color:#1d4ed8} .acp-obs.contato{background:#dcfce7;color:#15803d}
.acp-obs.alerta{background:#fee2e2;color:#b91c1c} .acp-obs.local{background:#fef3c7;color:#92400e}
html[data-tema="dark"] .acp-obs.hora{background:#1e3a8a;color:#bfdbfe} html[data-tema="dark"] .acp-obs.contato{background:#14532d;color:#bbf7d0}
html[data-tema="dark"] .acp-obs.alerta{background:#7f1d1d;color:#fecaca} html[data-tema="dark"] .acp-obs.local{background:#78350f;color:#fde68a}
html[data-tema="dark"] .acp-pill.re{background:#7f1d1d;color:#fecaca}
.acp-modal-obs{margin:10px 0}
.acp-status{display:inline-block;padding:2px 9px;border-radius:999px;font-size:.74rem;background:var(--cor-fundo-elevado,#eee);color:var(--cor-texto-suave);white-space:nowrap}
.acp-st-agendada{background:color-mix(in srgb,var(--cor-primaria) 14%,transparent);color:var(--cor-primaria)}
.acp-st-deslocamento,.acp-st-execucao{background:color-mix(in srgb,#D97706 16%,transparent);color:#B45309}
.acp-st-aguardando-agendamento{background:#fee2e2;color:#b91c1c}
.acp-form fieldset{border:1px solid var(--cor-borda);border-radius:12px;padding:12px;margin:0 0 12px}
.acp-form label{display:grid;gap:4px;font-size:.78rem;color:var(--cor-texto-suave);margin-bottom:8px}
.acp-form input,.acp-form textarea{font:inherit;font-size:.86rem;color:var(--cor-texto);background:var(--cor-fundo);border:1px solid var(--cor-borda);border-radius:10px;padding:7px 10px;width:100%;box-sizing:border-box}
.acp-form textarea{font-family:ui-monospace,Consolas,monospace;font-size:.8rem;line-height:1.5}
.acp-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.acp-acoes-form{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
@media (max-width:980px){.acp-colunas{grid-template-columns:1fr}.acp-tecs{position:static;max-height:none;order:2}.acp-principal{order:1}}
.acp-diag{margin:4px 0 0;font-size:.72rem;color:var(--cor-texto-suave);opacity:.75}
@media (max-width:700px){.acp-grid{grid-template-columns:1fr}}`;
        // cores/variáveis da timeline da Agenda valem também aqui
        if (typeof TL_CSS === "string") s.textContent += "\n" + TL_CSS.replace(/#agendaTimelineConteudo/g, "#acpTimeline")
            + "\n" + TL_CSS.replace(/#agendaTimelineConteudo/g, "#opHojeConteudo");
        s.textContent += `
#acpTimeline{padding:14px}
.acp-tl-topo{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 14px;margin-bottom:10px}
.acp-tl-res{display:flex;flex-wrap:wrap;gap:6px}
.acp-tl-res .r{font-size:.8rem;padding:3px 10px;border-radius:999px;border:1px solid var(--cor-borda)}
.acp-tl-res .r b{font-size:.95rem;margin-right:3px}
.acp-tl-res .fin{color:var(--tl-verde);background:var(--tl-verde-bg)} .acp-tl-res .over{color:var(--tl-amarelo);background:var(--tl-amarelo-bg)}
.acp-tl-res .exec{color:var(--tl-azul);background:var(--tl-azul-bg)} .acp-tl-res .desloc{color:var(--tl-roxo);background:var(--tl-roxo-bg)}
.acp-tl-res .interr{color:var(--tl-rosa);background:var(--tl-rosa-bg)} .acp-tl-res .prev{color:var(--cor-texto-suave)}
.acp-velho{color:#b91c1c;font-weight:600}
#acpTimeline .tl-board{max-height:72vh}
#opHojeConteudo{display:flex;flex-direction:column;gap:14px}
#opHojeConteudo .acp-kpi small{font-size:.8rem;font-weight:500;color:var(--cor-texto-suave)}
#opHojeConteudo .acp-kpi.ok b{color:var(--tl-verde)}
.op-filtros{display:flex;flex-wrap:wrap;gap:8px}
.op-grupo{padding:14px 16px}
.op-grupo-topo{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px 14px}
.op-grupo-nome{font-size:1.05rem}
.op-mini{display:flex;flex-wrap:wrap;gap:5px}
.op-mini span{font-size:.78rem;padding:2px 9px;border-radius:999px;border:1px solid var(--cor-borda)}
.op-mini .fin{color:var(--tl-verde);background:var(--tl-verde-bg)} .op-mini .over{color:var(--tl-amarelo);background:var(--tl-amarelo-bg)}
.op-mini .exec{color:var(--tl-azul);background:var(--tl-azul-bg)} .op-mini .interr{color:var(--tl-rosa);background:var(--tl-rosa-bg)} .op-mini .prev{color:var(--cor-texto-suave)}
.op-barra{display:flex;height:8px;border-radius:999px;overflow:hidden;background:var(--tl-cinza-bg);margin:10px 0 6px}
.op-barra i{display:block;height:100%}
.op-barra .fin{background:var(--tl-verde)} .op-barra .over{background:var(--tl-amarelo)} .op-barra .exec{background:var(--tl-azul)}
.op-barra .desloc{background:var(--tl-roxo)} .op-barra .interr{background:var(--tl-rosa)} .op-barra .atras{background:var(--tl-vermelho)} .op-barra .prev{background:var(--tl-cinza);opacity:.45}
.op-tab tbody tr{cursor:pointer} .op-tab tbody tr:hover td{background:color-mix(in srgb,var(--cor-primaria) 5%,transparent)}
.op-tab tbody tr.on td{background:color-mix(in srgb,var(--cor-primaria) 11%,transparent)}
.op-n{text-align:center;font-variant-numeric:tabular-nums;white-space:nowrap}
.op-over{color:var(--tl-amarelo);font-weight:600} .op-interr{color:var(--tl-rosa);font-weight:700} .op-atras{color:var(--tl-vermelho);font-size:.74rem;font-weight:600}
.op-obs{font-size:.76rem;font-weight:600;color:#92400e;margin-top:2px}
html[data-tema="dark"] .op-obs{color:#fde68a}
.op-agora{display:inline-block;font-size:.8rem;padding:2px 9px;border-radius:8px;background:var(--tl-cinza-bg);color:var(--tl-cinza)}
.op-agora.exec{background:var(--tl-azul-bg);color:var(--tl-azul);font-weight:600} .op-agora.desloc{background:var(--tl-roxo-bg);color:var(--tl-roxo);font-weight:600}
.op-agora.livre{background:var(--tl-verde-bg);color:var(--tl-verde)} .op-agora.atras{background:var(--tl-vermelho-bg);color:var(--tl-vermelho);font-weight:600}
.op-sit{display:inline-block;padding:2px 9px;border-radius:999px;font-size:.74rem;font-weight:600;white-space:nowrap;background:var(--tl-cinza-bg);color:var(--tl-cinza)}
.op-sit.fin{background:var(--tl-verde-bg);color:var(--tl-verde)} .op-sit.over{background:var(--tl-amarelo-bg);color:var(--tl-amarelo)}
.op-sit.exec{background:var(--tl-azul-bg);color:var(--tl-azul)} .op-sit.desloc{background:var(--tl-roxo-bg);color:var(--tl-roxo)}
.op-sit.interr{background:var(--tl-rosa-bg);color:var(--tl-rosa)} .op-sit.atras{background:var(--tl-vermelho-bg);color:var(--tl-vermelho)}
.op-lista-topo{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin-bottom:10px}
.op-diag{max-width:220px;font-size:.82rem;white-space:normal}
.op-prod{display:grid;gap:2px}
.op-prod-l{display:grid;grid-template-columns:34px minmax(150px,240px) 1fr 40px 74px;align-items:center;gap:10px;width:100%;padding:6px 8px;border:0;border-radius:10px;background:none;color:var(--cor-texto);font:inherit;text-align:left;cursor:pointer}
.op-prod-l:hover,.op-prod-l.on{background:var(--cor-fundo-elevado)}
.op-prod-pos{color:var(--cor-texto-suave);font-size:.82rem;text-align:right}
.op-prod-nome{display:grid;min-width:0} .op-prod-nome b,.op-prod-nome small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .op-prod-nome small{color:var(--cor-texto-suave);font-size:.74rem}
.op-prod-barra{position:relative;height:14px;border-radius:7px;background:var(--cor-fundo-elevado)}
.op-prod-barra i{position:absolute;left:0;top:0;bottom:0;border-radius:7px;background:var(--cor-primaria)}
.op-prod-barra i.acima{background:var(--tl-verde)} .op-prod-barra i.abaixo{background:var(--tl-vermelho)}
.op-prod-barra em{position:absolute;top:-4px;bottom:-4px;width:2px;margin-left:-1px;background:var(--cor-texto)}
.op-prod-n{text-align:right;font-size:1.05rem}
.op-prod-dif{font-size:.8rem;text-align:right} .op-prod-dif.acima{color:var(--tl-verde)} .op-prod-dif.abaixo{color:var(--tl-vermelho)} .op-prod-dif.na{color:var(--cor-texto-suave)}
@media (max-width:640px){.op-prod-l{grid-template-columns:28px 1fr 34px 60px}.op-prod-barra{grid-column:2/-1;grid-row:2}}
.op-prod-bloco{margin-top:12px;padding:10px 12px;border-top:1px solid var(--cor-borda,rgba(127,127,127,.25));font-size:.88rem}
.op-prod-bloco ul{margin:6px 0 0;padding-left:18px} .op-prod-bloco li{margin:3px 0}
.op-prod-bloco ul.op-prod-inline{display:flex;flex-wrap:wrap;gap:4px 18px;padding-left:0;list-style:none}
.op-prod-x{padding:0;border:0;background:none;color:inherit;font:inherit;font-weight:600;cursor:pointer} .op-prod-x:hover,.op-prod-x.on{text-decoration:underline}
.op-busca{flex:1;min-width:200px;padding:7px 12px;border:1px solid var(--cor-borda);border-radius:999px;font:inherit;font-size:.86rem;background:var(--cor-fundo);color:var(--cor-texto)}
.op-sit.reag,.op-mini .reag{background:var(--tl-rosa-bg);color:var(--tl-rosa)} .op-barra .reag{background:var(--tl-rosa);opacity:.6}
.op-mini .atras{color:var(--tl-vermelho);background:var(--tl-vermelho-bg)}
.op-orig{display:inline-block;font-size:.68rem;padding:0 6px;border-radius:6px;border:1px dashed var(--cor-borda);color:var(--cor-texto-suave);vertical-align:middle;cursor:help}
.op-semtec{border-style:dashed}
.op-nf-n{display:inline-block;min-width:1.5em;padding:0 6px;border-radius:999px;background:var(--tl-amarelo-bg);color:var(--tl-amarelo);font-weight:700;text-align:center;font-size:.8rem}
/* 29/12 Variação A (Murillo): "Não feito hoje" vira faixa de uma linha, recolhida por padrão; cores suaves; regra no "?" */
.op-nfa{--nf-atras:#d97706;--nf-interr:#be185d;--nf-reag:#7c3aed;padding:10px 14px;border-left:4px solid var(--nf-atras)}
html[data-tema="dark"] .op-nfa{--nf-atras:#fbbf24;--nf-interr:#f472b6;--nf-reag:#a78bfa}
.op-nfa.vazio{border-left-color:var(--tl-verde)}
.op-nfa-linha{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px}
.op-nfa-tit{font-weight:700;display:flex;align-items:center;gap:8px}
.op-nfa-num{font-variant-numeric:tabular-nums;font-size:1.05rem;color:var(--nf-atras)} .op-nfa.vazio .op-nfa-num{color:var(--tl-verde)}
.op-nfa-pilha{flex:1;min-width:120px;max-width:260px}
.op-nfa-acoes{margin-left:auto;display:flex;gap:6px;align-items:center}
.op-nf-ajuda{position:relative;display:inline-flex}
.op-nf-ajuda>button{width:20px;height:20px;border-radius:50%;border:1px solid var(--cor-borda);background:var(--cor-fundo);color:var(--cor-texto-suave);font:600 .75rem system-ui;cursor:pointer;padding:0;line-height:1}
.op-nf-ajuda .pop{display:none;position:absolute;z-index:20;top:26px;left:-10px;width:min(440px,80vw);padding:10px 12px;border:1px solid var(--cor-borda);border-radius:12px;background:var(--cor-fundo-card);box-shadow:0 8px 24px rgba(15,23,42,.14);font-size:.8rem;font-weight:400;color:var(--cor-texto);line-height:1.5}
.op-nf-ajuda.aberta .pop,.op-nf-ajuda:hover .pop{display:block}
.op-nf-dot{display:inline-block;width:8px;height:8px;border-radius:50%;vertical-align:middle;margin-right:5px}
.op-nf-dot.atras{background:var(--nf-atras)} .op-nf-dot.interr{background:var(--nf-interr)} .op-nf-dot.reag{background:var(--nf-reag)} .op-nf-dot.prev{background:var(--tl-cinza)}
.op-nf-cont{display:inline-flex;align-items:center;gap:2px;font:inherit;font-size:.84rem;color:var(--cor-texto-suave);white-space:nowrap;border:0;background:none;padding:3px 8px;border-radius:999px;cursor:pointer}
.op-nf-cont b{color:var(--cor-texto);margin-right:3px} .op-nf-cont:hover{background:var(--cor-fundo)} .op-nf-cont.on{background:var(--cor-fundo);box-shadow:inset 0 0 0 1px var(--cor-borda)}
.op-nf-pilha{display:flex;height:6px;border-radius:999px;overflow:hidden;background:var(--tl-cinza-bg)}
.op-nf-pilha i{display:block;height:100%} .op-nf-pilha .atras{background:var(--nf-atras)} .op-nf-pilha .interr{background:var(--nf-interr)} .op-nf-pilha .reag{background:var(--nf-reag)} .op-nf-pilha .prev{background:var(--tl-cinza)}
.op-nfa-corpo{margin-top:10px;border-top:1px solid var(--cor-borda);padding-top:8px}
.op-nfa-busca{padding:5px 12px;border:1px solid var(--cor-borda);border-radius:999px;font:inherit;font-size:.84rem;background:var(--cor-fundo);color:var(--cor-texto);min-width:200px}
.op-nfa-tab{width:100%;border-collapse:collapse;font-size:.86rem}
.op-nfa-tab th{text-align:left;font-size:.72rem;text-transform:uppercase;letter-spacing:.03em;color:var(--cor-texto-suave);font-weight:600;padding:4px 8px}
.op-nfa-tab td{padding:6px 8px;border-top:1px solid var(--cor-borda);vertical-align:middle}
.op-nfa-tab tr.tec{cursor:pointer} .op-nfa-tab tr.tec:hover td{background:var(--cor-fundo)}
.op-nfa-tab .n{text-align:right;font-variant-numeric:tabular-nums;width:56px} .op-nfa-tab .seta{width:18px;color:var(--cor-texto-suave)} .op-nfa-tab .pil{width:28%}
.op-nfa-tab tr.det td{background:var(--cor-fundo);padding:4px 8px 8px 34px}
.op-nf-osl{width:100%;border-collapse:collapse;font-size:.82rem;margin:4px 0 2px}
.op-nf-osl td{padding:4px 8px;border-top:1px solid var(--cor-borda);vertical-align:top}
.op-nf-osl a{color:var(--cor-primaria);font-weight:600;text-decoration:none} .op-nf-osl a:hover{text-decoration:underline}
@media (max-width:700px){.op-nfa-pilha{display:none}.op-nfa-tab .pil,.op-nfa-tab .gr{display:none}}
.op-nf-mark{display:inline-block;font-size:.68rem;font-weight:700;padding:1px 6px;border-radius:6px;background:var(--tl-vermelho);color:#fff}
.op-motivo{font-size:.76rem;color:var(--tl-rosa);max-width:240px;white-space:normal}
.op-tot{font-size:.88rem} .op-tot .p b{color:var(--cor-primaria)} .op-tot .g b{color:var(--tl-roxo)}
.op-semjust{font-size:.82rem;padding:3px 10px;border-radius:999px;font-weight:600}
.op-semjust.falta{background:var(--tl-vermelho-bg);color:var(--tl-vermelho)} .op-semjust.ok{background:var(--tl-verde-bg);color:var(--tl-verde)}
.op-pcel{min-width:130px;white-space:nowrap}
.op-pbar{position:relative;display:inline-block;width:70px;height:9px;border-radius:999px;background:var(--tl-cinza-bg);vertical-align:middle;margin-right:6px;overflow:hidden}
.op-pbar i{position:absolute;left:0;top:0;bottom:0;border-radius:999px}
.op-pbar.p i{background:var(--cor-primaria)} .op-pbar.g i{background:var(--tl-roxo)}
.op-pbar em{position:absolute;right:0;top:0;bottom:0;width:3px;background:var(--tl-verde)}
.op-pnum{font-variant-numeric:tabular-nums} .op-pnum.p{color:var(--cor-primaria)} .op-pnum.g{color:var(--tl-roxo)}
.op-pg{white-space:nowrap;font-size:.84rem} .op-pg .p{color:var(--cor-primaria)} .op-pg .g{color:var(--tl-roxo)}
.op-just{max-width:220px;font-size:.84rem;white-space:normal} .op-falta{color:var(--tl-vermelho);font-weight:600;font-size:.8rem}
.op-det td{background:var(--cor-fundo-elevado)!important;cursor:default}
.op-det-in{display:flex;flex-direction:column;gap:6px;font-size:.84rem;white-space:normal;line-height:1.7}
.oj-btn{display:inline-block;margin-left:4px;padding:1px 9px;border-radius:999px;font:inherit;font-size:.74rem;font-weight:600;cursor:pointer;border:1px solid;vertical-align:middle;max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.oj-btn.falta{border-color:var(--tl-vermelho);color:var(--tl-vermelho);background:var(--tl-vermelho-bg)}
.oj-btn.ok{border-color:transparent;color:var(--tl-verde);background:var(--tl-verde-bg)}
.oj-aviso{margin:0 0 10px;padding:8px 12px;border-radius:10px;background:#fef3c7;color:#92400e;font-size:.84rem}
html[data-tema="dark"] .oj-aviso{background:#3a2d12;color:#fde68a}
.oj-fundo{position:fixed;inset:0;z-index:4000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(15,23,42,.45)}
.oj-modal{--tl-verde:#15803d;--tl-vermelho:#dc2626;--tl-roxo:#7c3aed;width:min(620px,100%);max-height:calc(100vh - 32px);overflow:auto;display:flex;flex-direction:column;gap:12px;padding:18px 20px;border-radius:18px;background:var(--cor-fundo-card);color:var(--cor-texto);box-shadow:0 20px 60px rgba(0,0,0,.3)}
.oj-cab{display:flex;justify-content:space-between;align-items:flex-start;gap:10px} .oj-cab b{font-size:1.1rem}
.oj-x{border:0;background:none;color:var(--cor-texto-suave);font-size:1.6rem;line-height:1;cursor:pointer}
.oj-nums{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px}
@media (max-width:560px){.oj-nums{grid-template-columns:repeat(4,minmax(0,1fr))}}
.oj-nums div{padding:6px 8px;border:1px solid var(--cor-borda);border-radius:10px;text-align:center}
.oj-nums span{display:block;font-size:.62rem;line-height:1.2;min-height:2.4em;text-transform:uppercase;color:var(--cor-texto-suave)} .oj-nums b{font-size:1.15rem}
.oj-nums .oj-p b{color:var(--cor-primaria)} .oj-nums .oj-g b{color:var(--tl-roxo)}
.oj-nf{font-size:.84rem} .oj-nf summary{cursor:pointer;font-weight:600;color:var(--tl-vermelho)} .oj-nf ul{margin:6px 0 0;padding-left:18px;max-height:150px;overflow:auto}
.oj-campo{display:flex;flex-direction:column;gap:4px;font-size:.86rem;font-weight:600}
.oj-campo em{font-style:normal;font-size:.72rem;font-weight:700;color:var(--tl-vermelho);text-transform:uppercase;margin-left:4px}
.oj-campo select,.oj-campo input,.oj-campo textarea{font:inherit;font-weight:400;padding:8px 10px;border:1px solid var(--cor-borda);border-radius:10px;background:var(--cor-fundo);color:var(--cor-texto)}
.oj-campo textarea{resize:vertical}
.oj-rod{display:flex;flex-wrap:wrap;align-items:center;gap:8px;justify-content:flex-end} .oj-rod>.acp-suave{margin-right:auto;font-size:.8rem}
.oj-erro{color:var(--tl-vermelho);font-size:.84rem;font-weight:600}
.oj-lista{border:1px solid var(--cor-borda);border-radius:12px;padding:10px 12px}
.oj-lista-tit{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:.9rem} .oj-lista-tit em{font-style:normal;font-size:.68rem;font-weight:700;color:var(--tl-vermelho);text-transform:uppercase}
.oj-lista-tit .acp-btn{margin-left:auto}
.oj-lista ul{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:6px}
.oj-item{display:grid;grid-template-columns:auto 1fr auto;gap:10px;align-items:flex-start;padding:8px 10px;border-radius:10px;background:color-mix(in srgb,var(--cor-primaria) 5%,transparent);font-size:.86rem}
.oj-faixa{font-variant-numeric:tabular-nums;font-weight:700;white-space:nowrap;color:var(--cor-primaria);min-width:118px}
.oj-item-txt .acp-suave{font-size:.76rem;margin-top:2px} .oj-item-acoes{display:flex;gap:4px}
.oj-vazio{margin:8px 0 0;font-size:.84rem}
.oj-form{display:flex;flex-direction:column;gap:10px;border:1px dashed var(--cor-primaria);border-radius:12px;padding:10px 12px} .oj-form[hidden]{display:none}
.oj-form-tit{font-weight:700;font-size:.9rem}
.oj-horas{display:flex;flex-wrap:wrap;align-items:flex-end;gap:10px} .oj-horas .oj-campo{width:120px} .oj-horas .acp-suave{font-size:.76rem}
.oj-agora{display:flex;align-items:center;gap:5px;font-size:.86rem;padding-bottom:9px}`;
        document.head.appendChild(s);
    }

    let _rz;
    window.addEventListener("resize", () => {
        if (est.aba !== "timeline" || !$("acpTlGrid")) return;
        clearTimeout(_rz); _rz = setTimeout(desenharTimeline, 150);
    });

    // ---------- Gestão do COP > Operação hoje (27/11) ----------
    // O que cada técnico fez hoje (pela timeline do IXC que o robô publica no R2): finalizadas no tempo / passaram,
    // em execução, deslocamento, não concluídas, previstas e atrasadas — separado por grupo do COP, com filtro
    // de cidade e a lista completa das OS do dia. Clicar numa OS abre o pop-up da OS (tlAbrirOs).
    const op = { cidade: "", grupo: "", assunto: "", tec: "", sit: "", busca: "", diag: "", det: "", timer: null,
        // 29/12 "Não feito hoje" (Variação A): aberto/fechado fica salvo neste navegador
        nfAberto: (() => { try { return localStorage.getItem("cop_op_nf_aberto") === "1"; } catch { return false; } })(), nfFiltro: "", nfBusca: "", nfTecs: new Set(), nfTodos: false };
    const SEM_DIAG = "__sem__";
    // 27/11: filtro de assunto — "g:<grupo de assunto>" (grupoDoAssunto) ou "a:<assunto>"
    const assuntoDoBloco = b => b.info.assunto || b.a || "";
    const grupoAss = a => typeof grupoDoAssunto === "function" ? grupoDoAssunto(a) : "";
    const passaAssunto = b => {
        if (!op.assunto) return true;
        const a = assuntoDoBloco(b), v = op.assunto.slice(2);
        return op.assunto.startsWith("g:") ? grupoAss(a) === v : norm(a) === norm(v);
    };
    function opAssuntos(tecs) {
        const gs = new Map(), as = new Map();
        tecs.forEach(x => x.blocos.forEach(b => {
            const a = assuntoDoBloco(b).trim(); if (!a) return;
            const g = grupoAss(a); if (g) gs.set(g, (gs.get(g) || 0) + 1);
            const k = norm(a); as.set(k, { nome: a, n: ((as.get(k) || {}).n || 0) + 1 });
        }));
        return { grupos: [...gs].sort((p, q) => q[1] - p[1]), assuntos: [...as.values()].sort((p, q) => p.nome.localeCompare(q.nome, "pt-BR")) };
    }
    const OP_SIT = {
        fin: ["Feita no tempo", "fin"], "fin-over": ["Passou do tempo", "over"], exec: ["Em execução", "exec"],
        desloc: ["Em deslocamento", "desloc"], interr: ["Não concluída", "interr"], reag: ["Reagendada (sem visita)", "reag"],
        prev: ["Prevista", "prev"], atras: ["Atrasada (não iniciada)", "atras"]
    };
    const sitDe = b => b.tipo === "prev" ? (b.fila ? "atras" : "prev") : b.estado;
    const OP_FILTROS = [["", "Todas"], ["final", "Finalizadas"], ["campo", "Em campo"], ["interr", "Não concluídas / reagendadas"], ["pend", "Previstas / atrasadas"], ["naofeito", "Não feitas hoje"]];
    const passaSit = (s, b) => !op.sit || (op.sit === "final" ? s === "fin" || s === "fin-over" : op.sit === "campo" ? s === "exec" || s === "desloc"
        : op.sit === "pend" ? s === "prev" || s === "atras" : op.sit === "interr" ? s === "interr" || s === "reag"
        : op.sit === "naofeito" ? !!(b && b.naoFeito) : s === op.sit);
    // 10/12 (tarefa 98): "não feito hoje" — regra mostrada na tela. Até o fim do expediente (OP_FIM_DIA h) conta o que já
    // não tem como ser feito no horário: atrasada (agenda passou e não começou), não concluída (visitou e saiu sem fechar)
    // e reagendada; depois do fim do expediente conta TUDO o que estava na agenda de hoje e não foi finalizado.
    // OS finalizada hoje por qualquer técnico, ou em campo agora com outro técnico (antes do fim do dia), não conta.
    const OP_FIM_DIA = 18;
    const passouFimDia = () => new Date().getHours() >= OP_FIM_DIA;

    function opInfoOs(id) {
        const d = est.tl.dados, o = (d.ordens && d.ordens.get(id)) || {}, c = est.cache && est.cache.porOs.get(id);
        const h = (d.osHojePorId && d.osHojePorId.get(id)) || {};
        return {
            cliente: (c && c.cliente) || o.cliente || h.CLIENTE || "", assunto: (c && c.assunto) || o.assunto || h.ASSUNTO || "",
            cidade: (c && c.cidade) || nomeBonito(o.cidade || h.CIDADE || ""), bairro: (c && c.bairro) || nomeBonito(h.BAIRRO || ""),
            diag: String(o.diag || h.DIAGNOSTICO || "").trim(),   // 03/12: o robô manda o diagnóstico em ordens (timeline-dados.json)
            // 04/12: setor da OS (Produtividade de hoje) — ordens da timeline (quando o robô mandar), agendadas de hoje, OS em aberto ou já vista em aberto
            setor: String(o.setor || h.SETOR || (c && c.setor) || est.setorVisto.get(id) || "").trim(),
            // 10/12 (tarefa 97/98): de onde o robô tirou o técnico — "deslocamento" | "execucao" | "os" (colaborador da OS)
            origem: String(o.tecnico_origem || "")
        };
    }
    // reagendamentos de hoje por OS (o mais recente) — vêm das OS em aberto (R2), que trazem quem reagendou e o motivo
    function opReagHoje() {
        const hoje = isoDia(new Date()), m = new Map();
        for (const r of (est.cache && est.cache.reag) || []) {
            if (!r.data || isoDia(r.data) !== hoje) continue;
            const u = m.get(r.os.id); if (!u || r.data > u.data) m.set(r.os.id, r);
        }
        return m;
    }
    const motivoReag = r => r ? String(r.resposta || r.msg || "").replace(/\s+/g, " ").trim().slice(0, 160) : "";
    function opModelo() {
        const linhas = est.tl.dados.linhasTec || [], usadas = new Set(), tecs = [];
        const cad = gruposHoje().flatMap((g, gi) => (g.tecnicos || []).map(t => ({ g, gi, t })));
        for (const { g, gi, t } of cad) {
            const outros = new Set(cad.filter(x => x.t !== t).map(x => semSufixo(x.t.nome)));
            const blocos = [];
            for (const lt of linhas) if (lt.nome !== SEMTEC && mesmoNome(lt.nome, t.nome) && (semSufixo(lt.nome) === semSufixo(t.nome) || !outros.has(semSufixo(lt.nome)))) { blocos.push(...lt.blocos); usadas.add(lt); }
            const nomes = [t.nome, ...linhas.filter(lt => usadas.has(lt) && mesmoNome(lt.nome, t.nome)).map(lt => lt.nome)];
            tecs.push({ chave: `${gi}|${t.id || norm(t.nome)}`, nome: nomeTec(t), t, gi, grupo: g.nome, cidade: t.cidade || "", dupla: t.dupla || "", blocos, nomes });
        }
        // 03/12: a timeline separa o técnico por cidade da OS (uma linha por cidade); fora dos grupos
        // junta pelo nome, senão quem atende 2 cidades aparecia 2 vezes (e contava 2 técnicos na média)
        const fora = new Map();
        for (const lt of linhas) if (!usadas.has(lt) && lt.blocos.length) {
            const cid = lt.cidade === "Sem cidade" ? "" : lt.cidade;
            const sem = lt.nome === SEMTEC;
            const k = sem ? `${GI_SEMTEC}|semtec` : lt.fora ? `-1|fora|${norm(lt.cidade)}` : `-1|${norm(lt.nome)}`;
            const x = fora.get(k);
            if (x) { x.blocos.push(...lt.blocos); if (!sem && cid && !cidadesDe(x).some(c => norm(c) === norm(cid))) x.cidade = [x.cidade, cid].filter(Boolean).join(", "); continue; }
            const novo = sem ? { chave: k, nome: SEMTEC, t: null, gi: GI_SEMTEC, grupo: SEMTEC, cidade: "", blocos: [...lt.blocos], nomes: [] }
                : { chave: k, nome: lt.fora ? `Fora da escala (${lt.cidade})` : curto(nomeBonito(lt.nome)), t: null, gi: -1, grupo: "Fora dos grupos", cidade: cid, blocos: [...lt.blocos], nomes: lt.fora ? [] : [lt.nome] };
            fora.set(k, novo); tecs.push(novo);
        }
        opReagSemVisita(tecs, fora);
        const reagPor = opReagHoje();
        for (const x of tecs) x.blocos = x.blocos.map(b => {
            const nb = { ...b, sit: b.sit || sitDe(b), info: opInfoOs(String(b.id)) };
            if (nb.sit === "interr" && !nb.motivo) nb.motivo = motivoReag(reagPor.get(String(b.id)));
            return nb;
        }).sort((a, b) => a.ini - b.ini);
        return tecs;
    }
    // 10/12 (tarefa 98): OS reagendada hoje SEM visita (o técnico nem saiu, ou o COP mudou a data) some da timeline —
    // a agenda de hoje virou outro dia. Volta como bloco "reagendada" no técnico da OS, com quem reagendou e o motivo.
    // Só entra se ela estava na agenda de hoje (agenda antes do reagendamento = hoje) ou se quem reagendou é técnico.
    // Reagendada para mais tarde HOJE já aparece como prevista (osHoje) e não é repetida aqui.
    function opReagSemVisita(tecs, fora) {
        const hoje = isoDia(new Date()), agora = new Date();
        const jaTem = new Set(tecs.flatMap(x => x.blocos.map(b => String(b.id))));
        const cop = prodListas().cop, ordens = (est.tl.dados && est.tl.dados.ordens) || new Map();
        const acha = nome => {
            if (!nome || cop.has(semSufixo(nome))) return null;
            return tecs.find(x => x.gi >= 0 && x.t && semSufixo(x.t.nome) === semSufixo(nome))
                || tecs.find(x => x.gi !== GI_SEMTEC && (x.nomes || []).some(n => mesmoNome(n, nome)));
        };
        for (const [id, r] of opReagHoje()) {
            if (jaTem.has(id) || SETORES_FORA.has(norm(r.os.setor))) continue;
            if (typeof TL_EXCLUIR !== "undefined" && TL_EXCLUIR.test(norm(r.os.assunto))) continue;
            const porQuem = acha(r.quem);
            const estavaHoje = r.agendaAntes && isoDia(r.agendaAntes) === hoje;
            if (!estavaHoje && !porQuem) continue;
            const porId = r.os.tecId ? tecs.find(x => x.gi >= 0 && x.t && String(x.t.id) === String(r.os.tecId)) : null;
            const o = ordens.get(id);
            let x = porQuem || porId || (o && o.tecnico_responsavel ? acha(o.tecnico_responsavel) : null);
            if (!x) {
                x = fora.get(`${GI_SEMTEC}|semtec`);
                if (!x) { x = { chave: `${GI_SEMTEC}|semtec`, nome: SEMTEC, t: null, gi: GI_SEMTEC, grupo: SEMTEC, cidade: "", blocos: [], nomes: [] }; fora.set(x.chave, x); tecs.push(x); }
            }
            const nova = r.os.agenda && isoDia(r.os.agenda) === hoje ? r.os.agenda : null;
            const motivo = motivoReag(r);
            x.blocos.push({ tipo: "reag", id, cli: r.os.cliente, a: r.os.assunto, exp: "", ini: nova || r.data, fim: null,
                sit: nova ? (nova > agora ? "prev" : "atras") : "reag", motivo, quem: r.quem, novaAgenda: r.os.agenda,
                perf: `↺ reagendada${r.quem ? ` por ${curto(nomeBonito(r.quem))}` : ""}${r.os.agenda ? ` para ${r.os.agenda.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}${nova ? ` ${hora(nova)}` : ""}` : ""}` });
            jaTem.add(id);
        }
    }
    const cidadesDe = x => String(x.cidade || "").split(/\s*[,;\/]\s*/).map(c => c.trim()).filter(Boolean);
    function opCidades(tecs) {
        const s = new Map();
        tecs.forEach(x => { cidadesDe(x).forEach(c => s.set(norm(c), nomeBonito(c))); x.blocos.forEach(b => { if (b.info.cidade) s.set(norm(b.info.cidade), b.info.cidade); }); });
        return [...s.values()].sort((a, b) => a.localeCompare(b, "pt-BR"));
    }
    // recorte de cidade/grupo: técnico entra se é da cidade ou tem OS nela; só contam as OS da cidade
    function opRecorte(tecs) {
        const c = norm(op.cidade);
        return tecs.filter(x => op.grupo === "" || String(x.gi) === op.grupo).map(x => {
            let blocos = x.blocos, entra = true;
            if (c) {
                const daCidade = cidadesDe(x).some(k => norm(k) === c);
                blocos = blocos.filter(b => norm(b.info.cidade) === c || (!b.info.cidade && daCidade));
                entra = daCidade || blocos.length > 0;
            }
            // com assunto escolhido, só ficam os técnicos que têm OS desse assunto hoje
            if (op.assunto) { blocos = blocos.filter(passaAssunto); entra = blocos.length > 0; }
            return entra ? { ...x, blocos } : null;
        }).filter(Boolean);
    }
    function opConta(blocos) {
        const c = { fin: 0, "fin-over": 0, exec: 0, desloc: 0, interr: 0, reag: 0, prev: 0, atras: 0 };
        blocos.forEach(b => { c[b.sit] = (c[b.sit] || 0) + 1; });
        c.final = c.fin + c["fin-over"]; c.total = blocos.length;
        return c;
    }
    function opAgora(x) {
        const vivos = x.blocos.filter(b => b.tipo === "os");
        const ex = vivos.find(b => b.sit === "exec"), de = vivos.find(b => b.sit === "desloc");
        const prox = x.blocos.filter(b => b.sit === "prev" || b.sit === "atras").sort((a, b) => a.ini - b.ini)[0];
        const proxTxt = p => `${p.id}${p.sit === "atras" ? " (atrasada)" : ` às ${hora(p.ini)}`}`;
        if (ex) return { cls: "exec", txt: `Executando a OS ${ex.id} desde ${hora(ex.execIni || ex.ini)}` };
        if (de) return { cls: "desloc", txt: `Indo para a OS ${de.id} (saiu ${hora(de.ini)})` };
        const ult = vivos.filter(b => b.fim).sort((a, b) => b.fim - a.fim)[0];
        if (ult) return { cls: prox ? "livre" : "fim", txt: `${prox ? "Livre" : "Sem mais OS"} desde ${hora(ult.fim)}${prox ? ` · próxima ${proxTxt(prox)}` : ""}` };
        if (prox) return { cls: "atras", txt: `Não começou · 1ª OS ${proxTxt(prox)}` };
        return { cls: "nada", txt: x.dupla ? `Sem OS no nome dele — anda com ${curto(x.dupla)}` : "Sem OS hoje" };
    }
    const opChip = s => `<span class="op-sit ${OP_SIT[s] ? OP_SIT[s][1] : ""}">${esc(OP_SIT[s] ? OP_SIT[s][0] : s)}</span>`;
    const opMin = (a, b) => a && b ? Math.round((b - a) / 60000) : null;

    // ---------- Produtividade de hoje: mesma regra dos relatórios do Cláudio (04/12, C:\cop-robo\relatorios\montar.js) ----------
    // Equipe interna: só OS dos setores de campo com assunto de campo; pessoal do COP fora de tudo; infraestrutura,
    // rompimentos (rota alarmada) e supervisores em blocos à parte, fora da média. Terceiras (nome com sufixo) como antes.
    // As listas ficam em Acompanhamento COP › ⚙ Grupos (configuracoes_app "acompanhamento_cop", campo produtividade);
    // sem nada salvo lá, valem as listas abaixo (as mesmas do bot).
    const PROD_PADRAO = {
        cop: ["Gilcimar de Aguiar Coracao", "Murillo Leopoldino Calazans", "Gilberto Torres Serpa", "Gilberto Goncalves da Silva",
            "Leticia Alves de Oliveira Barroso", "Rayane Freire do Nascimento", "Rafael Duarte Ouverney", "Guilherme Abner de Morais Mello", "Joao Carlos Gomes Damaceno"],
        supervisores: ["Saulo da Rocha Yassaka", "Bruce Mello Martins", "Leonardo Rosa Nogueira", "Thiago do Nascimento Herdy de Souza", "Denis Barbosa dos Santos", "Carlos Alberto Reis de Oliveira",
            "Kevin Luis Fernandes", "Luan Knupp Leopoldino"],   // Kevin = encarregado; Luan Knupp (Luan Batista Souza é do escritório)
        terceiros: ["Kelve Fernandes | Technomais"]      // terceiro cadastrado no IXC sem o sufixo da equipe
    };
    const PROD_SETOR_CAMPO = /^(tecnico manutencao|tecnico instalacao|recolhimento interno)$/;
    const PROD_SETOR_INFRA = /^tecnico infraestrutura amo$/;
    const PROD_CAMPO = /INSTALA[ÇC][ÃA]O NOVO CLIENTE|^SEM CONEX|^VERIFICAR CONEX|RECOLHIMENTO DE EQUIP|RETIRADA DE EQUIP|^TRANSFER[ÊE]NCIA DE ENDERE|^TROCA DE EQUIPAMENTO|^TROCA DE COMODO|VISITA T[ÉE]CNICA|TELEFONIA VOIP|ADICIONAR REPETIDOR - COMODATO|MUDAN[ÇC]A DE TECNOLOGIA|^REPARO P[ÓO]S/i;   // igual ao CAMPO do montar.js (04/12: reparo pós = garantia, é campo)
    const PROD_ROTA = /ROTA ALARMADA/i;
    const NOME_SUP = "Supervisores e encarregados";
    const prodListas = () => {
        const c = (est.cfg && est.cfg.produtividade) || {}, l = k => Array.isArray(c[k]) ? c[k] : PROD_PADRAO[k];
        return { cop: new Set(l("cop").map(semSufixo)), sup: new Set(l("supervisores").map(semSufixo)),
            terc: new Set(l("terceiros").map(x => semSufixo(String(x).split("|")[0]))) };
    };
    const ehTerceiraNome = n => /-\s*(veloz|azul|\w*mais)\s*$/i.test(norm(n)) || /^\s*\d+\s*-/.test(String(n || ""));
    // 04/12 (usuário: "a regra tem que ser a mesma para tudo"): vale para as tabelas por grupo, "Fora dos grupos",
    // os indicadores do topo, o ranking e a lista completa da aba Operação hoje. Terceiras: mesmo filtro de assunto de campo
    // (o setor delas é a filial, então não entra a regra de setor). OS finalizada 2 vezes pelo mesmo técnico no dia vale 1.
    const soUltimaFin = blocos => {
        const ult = new Map();
        blocos.forEach(b => { if (b.sit === "fin" || b.sit === "fin-over") { const u = ult.get(String(b.id)); if (!u || (b.fim || b.ini) >= (u.fim || u.ini)) ult.set(String(b.id), b); } });
        return blocos.filter(b => !(b.sit === "fin" || b.sit === "fin-over") || ult.get(String(b.id)) === b);
    };
    // separa os blocos do recorte em campo (tabelas/ranking/média), infra, supervisores e rompimentos
    function opProdClassifica(tecs) {
        const L = prodListas(), campo = [], infra = [], sup = [], romp = new Map(), excl = new Set();
        let semSetor = 0;
        for (const x of tecs) {
            const nomes = (x.nomes || []).map(semSufixo);
            if (nomes.some(n => L.cop.has(n))) { excl.add(x.chave); continue; }   // pessoal do COP: fora de tudo
            const terceira = nomes.some(n => L.terc.has(n)) || (x.nomes || []).some(ehTerceiraNome) || (x.t && ehTerceiraNome(x.t.nome));
            const superv = !terceira && nomes.some(n => L.sup.has(n));
            if (superv) excl.add(x.chave);
            const setorDe = b => norm(b.info.setor);
            // OS sem setor (a timeline ainda não traz): se o técnico tem outra OS hoje do setor de infra, vai para infra
            const tecInfra = x.blocos.some(b => PROD_SETOR_INFRA.test(setorDe(b)));
            const c = [], i = [], s = [];
            for (const b of x.blocos) {
                const a = assuntoDoBloco(b), st = setorDe(b);
                if (/RECOLHIMENTO DE EQUIP/i.test(a) || st === "recolhimento terceirizado") continue;
                if (PROD_ROTA.test(a)) { if (!romp.has(String(b.id)) || b.tipo === "os") romp.set(String(b.id), { x, b }); continue; }
                if (terceira) { if (PROD_SETOR_INFRA.test(st)) i.push(b); else if (PROD_CAMPO.test(a)) c.push(b); continue; }
                const ehInfra = PROD_SETOR_INFRA.test(st) || (!st && tecInfra && !PROD_CAMPO.test(a));
                const setorCampo = PROD_SETOR_CAMPO.test(st);
                if (superv) { if (ehInfra || ((setorCampo || !st) && PROD_CAMPO.test(a))) s.push(b); continue; }
                if (ehInfra) { i.push(b); continue; }
                if (st && !setorCampo) continue;                                 // retenção, faturamento, suporte, B2B/K2, Infovias…
                if (!PROD_CAMPO.test(a)) continue;
                if (!st) semSetor++;
                c.push(b);
            }
            if (c.length) campo.push({ x, blocos: soUltimaFin(c) });
            if (i.length) infra.push({ x, blocos: soUltimaFin(i) });
            if (s.length) sup.push({ x, blocos: soUltimaFin(s) });
        }
        return { campo, infra, sup, romp: [...romp.values()], excl, semSetor };
    }

    // ---------- 10/12 (tarefa 98): desfecho do dia, produtividade produtiva × geral e justificativa por técnico ----------
    // Desfecho de cada OS distinta na agenda do técnico: finalizada > em campo > reagendada/não concluída > atrasada > prevista.
    function opDia(blocos) {
        const por = new Map();
        blocos.forEach(b => { const k = String(b.id); (por.get(k) || por.set(k, []).get(k)).push(b); });
        const d = { agenda: por.size, fin: 0, campo: 0, naofeita: 0, atras: 0, prev: 0, os: { fin: [], campo: [], naofeita: [], atras: [], prev: [] } };
        for (const bs of por.values()) {
            const tem = (...s) => bs.filter(b => s.includes(b.sit)).sort((a, b) => (b.fim || b.ini) - (a.fim || a.ini))[0];
            let cat, ref;
            if ((ref = tem("fin", "fin-over"))) cat = "fin";
            else if ((ref = tem("exec", "desloc"))) cat = "campo";
            else if ((ref = tem("interr", "reag"))) cat = "naofeita";
            else if ((ref = tem("atras"))) cat = "atras";
            else { ref = bs[0]; cat = "prev"; }
            d[cat]++; d.os[cat].push(ref);
        }
        return d;
    }
    // capacidade: a mesma da Escala › Capacidade (configuracoes_app "capacidade_operacional": valor do técnico, senão o padrão
    // da situação dele na escala de hoje — manutenção 6 / instalação 4). Lida 1 vez por dia por página (1 linha).
    const CAP_PADRAO = { instalador: 4, manutencao: 6 };
    async function opCarregarCap() {
        const dia = isoDia(new Date());
        if (est.capCfg && est.capCfgDia === dia) return;
        try {
            const { data, error } = await supabaseClient.from("configuracoes_app").select("valor").eq("chave", "capacidade_operacional").maybeSingle();
            if (error) throw error;
            const v = (data && data.valor) || {};
            est.capCfg = { padrao: { ...CAP_PADRAO, ...(v.padrao || {}) }, porTecnico: v.porTecnico || {} };
        } catch (e) { console.warn("Operação hoje / capacidade:", e.message || e); est.capCfg = est.capCfg || { padrao: { ...CAP_PADRAO }, porTecnico: {} }; }
        est.capCfgDia = dia;
    }
    function opEscHoje() {
        const dia = isoDia(new Date()), n = (est.escTechs || []).length;
        if (est.opEsc && est.opEsc.dia === dia && est.opEsc.n === n) return est.opEsc;
        let lista = [];
        try { if (n && typeof EscalaDia !== "undefined") { const d0 = new Date(); d0.setHours(0, 0, 0, 0); lista = EscalaDia.montarDia(est.escTechs, d0); } }
        catch (e) { console.warn("Operação hoje / escala:", e.message || e); }
        est.opEsc = { dia, n, lista, por: new Map() };
        return est.opEsc;
    }
    function opEscDoTec(x) {
        const E = opEscHoje();
        if (!E.lista.length) return null;
        if (E.por.has(x.chave)) return E.por.get(x.chave);
        const nomes = [x.t && x.t.nome, ...(x.nomes || [])].filter(Boolean);
        // 18/12: mesmo casamento do Acompanhamento (pedaços do nome; antes só nome igual ou 1º+último)
        const terceira = nomes.length && nomes.every(n => /\s-\s*[a-z]+\s*$/i.test(String(n)));   // terceiras não estão na escala
        const i = terceira ? -1 : casarNaEscala(E.lista.map(d => ({ nome: d.tech.nome, cidade: d.tech.cidade })), nomes, x.t ? outrosDosGrupos(x.t) : null, (x.t && x.t.cidade) || x.cidade);
        const achou = i >= 0 ? E.lista[i] : null;
        E.por.set(x.chave, achou || null);
        return achou || null;
    }
    function opCap(x, d) {
        const cfg = est.capCfg || { padrao: { ...CAP_PADRAO }, porTecnico: {} };
        const e = opEscDoTec(x);
        const parceiro = (e && e.parceiro && e.parceiro.nome) || x.dupla;
        if (!d.agenda && parceiro) return { v: 0, fonte: `dupla com ${curto(nomeBonito(parceiro))} — a capacidade da equipe conta no parceiro` };
        const aj = e ? cfg.porTecnico[e.tech.id] : undefined;
        if (aj !== undefined && aj !== null && aj !== "") return { v: Number(aj), fonte: "valor do técnico (Escala › Capacidade)" };
        if (e && e.trabalha) return { v: Number(cfg.padrao[e.resumo.situacao] || 0), fonte: `padrão ${e.resumo.situacao === "manutencao" ? "manutenção" : "instalação"} (Escala › Capacidade)` };
        return { v: Number(cfg.padrao.manutencao || 0), fonte: e ? "padrão manutenção — fora da escala hoje" : "padrão manutenção — não achei o técnico na escala" };
    }
    const opForaHoje = x => { const e = opEscDoTec(x); return e && !e.trabalha ? (FORA_ROT[e.resumo.situacao] || "Não trabalha hoje") : ""; };
    const pctTxt = v => v == null ? "—" : `${v}%`;

    // OBS + justificativa por técnico por dia: tabela obs_tecnico_dia (database/obs_tecnico_dia.sql), 1 linha por técnico por dia —
    // pronta para a planilha diária. Lida 1 vez ao abrir e junto com as OS em aberto (10 em 10 min): ~1 linha por técnico, só de hoje.
    // Sem a tabela criada: aviso na tela; no servidor local (teste) grava só neste navegador, nunca no banco.
    const OJ_TAB = "obs_tecnico_dia", OJ_LOCAL = "cop_obs_tecnico_dia_teste";
    const OJ_MOTIVOS = ["Dentro da meta", "Chuva / tempo", "Cliente ausente / sem acesso ao local", "Rota longa / muito deslocamento",
        "OS demorada / complexa", "Falta de material / equipamento", "Problema no veículo", "Apoio a outra equipe",
        "Dupla — produção no parceiro", "Chegou tarde / saiu cedo", "Treinamento / reunião / administrativo",
        "Agenda fraca (poucas OS para ele)", "Técnico ruim / baixa produtividade", "Problema de saúde / passou mal", "Folga", "Outro (descrever)"];
    const ojChave = x => x.t ? chaveTec(x.t) : `nome:${semSufixo((x.nomes || [])[0] || x.nome)}`;
    // 21/12 (Murillo: "não dá para justificar duas vezes" — quebrou o carro 11h–13h e depois passou mal): várias justificativas
    // por técnico no dia, cada uma com motivo, início/fim (ou "até agora"), detalhe e observação — tabela obs_tecnico_justificativa
    // (C:\cop-robo\justificativa_multipla_2112.sql). Um gatilho no banco mantém obs_tecnico_dia como RESUMO do dia (motivos juntos),
    // que a planilha do robô continua lendo. Aqui o resumo é montado do mesmo jeito a partir dos itens.
    const OJ_ITENS = "obs_tecnico_justificativa", OJ_LOCAL_ITENS = "cop_obs_tecnico_justificativa_teste";
    const ojHM = t => { const m = String(t || "").match(/^(\d{1,2}):(\d{2})/); return m ? +m[1] * 60 + +m[2] : null; };
    const ojHHMM = t => { const v = ojHM(t); return v == null ? "" : `${z(Math.floor(v / 60))}:${z(v % 60)}`; };
    const ojFaixa = i => ojHM(i.inicio) == null ? "sem horário" : `${ojHHMM(i.inicio)}–${ojHM(i.fim) == null ? "até agora" : ojHHMM(i.fim)}`;
    // minutos justificados no dia: junta os intervalos (sobreposição conta uma vez); "até agora" = agora (dia passado: 18h)
    function ojMinutos(itens, dia) {
        const agora = dia === isoDia(new Date()) ? new Date().getHours() * 60 + new Date().getMinutes() : OP_FIM_DIA * 60;
        const iv = itens.map(i => [ojHM(i.inicio), ojHM(i.fim) ?? Math.max(agora, ojHM(i.inicio) ?? 0)]).filter(([a, b]) => a != null && b > a).sort((x, y) => x[0] - y[0]);
        let tot = 0, ca = null, cb = null;
        for (const [a, b] of iv) { if (ca == null || a > cb) { if (ca != null) tot += cb - ca; ca = a; cb = b; } else cb = Math.max(cb, b); }
        return ca == null ? 0 : tot + cb - ca;
    }
    const ojDur = m => m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? z(m % 60) : ""}` : `${m}min`;
    const ojOrdem = (a, b) => ((ojHM(a.inicio) ?? -1) - (ojHM(b.inicio) ?? -1)) || String(a.criado_em || "").localeCompare(String(b.criado_em || ""));
    function ojResumo(itens, dia) {
        const l = [...itens].sort(ojOrdem), ult = [...itens].sort((a, b) => String(b.atualizado_em || "").localeCompare(String(a.atualizado_em || "")))[0] || {};
        return { justificativa: [...new Set(l.map(i => i.motivo))].join(" + "),
            justificativa_detalhe: l.map(i => `${i.motivo}${ojHM(i.inicio) == null ? "" : " " + ojFaixa(i)}${String(i.detalhe || "").trim() ? ": " + String(i.detalhe).trim() : ""}`).join("; "),
            obs: l.map(i => String(i.obs || "").trim()).filter(Boolean).join(" | "), autor: ult.autor, atualizado_em: ult.atualizado_em, itens: l, minutos: ojMinutos(l, dia) };
    }
    const ojReg = chave => (est.oj && est.oj.map.get(chave)) || null;
    const ojMeu = i => (i.autor_email && String(i.autor_email).toLowerCase() === String(APP?.usuario?.email || "").toLowerCase()) || podeVerTodos();
    const ojTem = chave => { const r = ojReg(chave); return !!(r && String(r.justificativa || "").trim()); };
    const tabelaFalta = e => !!e && (e.code === "PGRST205" || e.code === "42P01" || /could not find the table|does not exist|schema cache/i.test(e.message || ""));
    const ojLocalTodos = () => { try { return JSON.parse(localStorage.getItem(OJ_LOCAL)) || []; } catch { return []; } };
    async function ojCarregar(forcar) {
        const dia = isoDia(new Date());
        if (!forcar && est.oj && est.oj.dia === dia) return;
        const oj = { dia, tabela: true, multi: true, map: new Map(), erro: "" };
        const agrupa = linhas => { const g = new Map(); linhas.forEach(r => (g.get(r.chave_tecnico) || g.set(r.chave_tecnico, []).get(r.chave_tecnico)).push(r)); g.forEach((l, k) => oj.map.set(k, ojResumo(l, dia))); };
        try {
            const { data, error } = await supabaseClient.from(OJ_ITENS)
                .select("id, data, chave_tecnico, id_tecnico, nome, grupo, cidade, motivo, detalhe, inicio, fim, obs, autor, autor_email, criado_em, atualizado_em").eq("data", dia);
            if (error) throw error;
            agrupa(data || []); est.oj = oj; return;
        } catch (e) {
            if (!tabelaFalta(e)) { oj.erro = e.message || String(e); if (est.oj && est.oj.dia === dia) oj.map = est.oj.map; est.oj = oj; console.warn("Operação hoje / justificativas:", oj.erro); return; }
            oj.multi = false;      // SQL novo ainda não rodado: mostra o resumo antigo (1 por técnico), sem lançar
            if (LOCAL) { const l = (() => { try { return JSON.parse(localStorage.getItem(OJ_LOCAL_ITENS)) || []; } catch { return []; } })().filter(r => r.data === dia); if (l.length) { agrupa(l); oj.local = true; } }
        }
        if (oj.local) { est.oj = oj; return; }
        try {
            const { data, error } = await supabaseClient.from(OJ_TAB)
                .select("data, chave_tecnico, id_tecnico, nome, grupo, cidade, justificativa, justificativa_detalhe, obs, autor, atualizado_em").eq("data", dia);
            if (error) throw error;
            (data || []).forEach(r => oj.map.set(r.chave_tecnico, ojResumo([{ id: null, motivo: r.justificativa, detalhe: r.justificativa_detalhe, obs: r.obs,
                autor: r.autor, atualizado_em: r.atualizado_em, criado_em: r.atualizado_em }], dia)));
        } catch (e) {
            if (tabelaFalta(e)) { oj.tabela = false; if (LOCAL) ojLocalTodos().filter(r => r.data === dia).forEach(r => oj.map.set(r.chave_tecnico, r)); }
            else { oj.erro = e.message || String(e); if (est.oj && est.oj.dia === dia) oj.map = est.oj.map; console.warn("Operação hoje / justificativas:", oj.erro); }
        }
        est.oj = oj;
    }
    async function ojSalvarItem(item) {
        const agora = new Date().toISOString();
        const r = { ...item, autor: APP?.usuario?.nome || APP?.usuario?.email || null, autor_email: APP?.usuario?.email || null, atualizado_em: agora };
        if (!est.oj.multi) {
            if (!LOCAL) throw new Error("falta rodar no Supabase o SQL das várias justificativas (obs_tecnico_justificativa)");
            const l = (() => { try { return JSON.parse(localStorage.getItem(OJ_LOCAL_ITENS)) || []; } catch { return []; } })().filter(x => x.id !== r.id);
            l.push({ ...r, id: r.id || Date.now(), criado_em: r.criado_em || agora });
            localStorage.setItem(OJ_LOCAL_ITENS, JSON.stringify(l.filter(x => x.data >= isoDia(new Date(Date.now() - 7 * 86400000)))));
            est.oj.local = true; await ojCarregar(true); return;
        }
        const { id, criado_em, ...campos } = r;
        const { error } = id ? await supabaseClient.from(OJ_ITENS).update(campos).eq("id", id)
            : await supabaseClient.from(OJ_ITENS).insert(campos);
        if (error) throw error;
        await ojCarregar(true);
    }
    async function ojRemoverItem(id) {
        if (!est.oj.multi) {
            const l = (() => { try { return JSON.parse(localStorage.getItem(OJ_LOCAL_ITENS)) || []; } catch { return []; } })().filter(x => x.id !== id);
            localStorage.setItem(OJ_LOCAL_ITENS, JSON.stringify(l)); await ojCarregar(true); return;
        }
        const { error } = await supabaseClient.from(OJ_ITENS).delete().eq("id", id);
        if (error) throw error;
        await ojCarregar(true);
    }
    function ojFechar() { const m = $("ojModal"); if (m) m.remove(); document.removeEventListener("keydown", ojTecla); }
    function ojTecla(e) { if (e.key === "Escape") ojFechar(); }
    function ojAbrir(chave) {
        const R = op.ultProd && op.ultProd.get(chave);
        if (!R) return;
        ojFechar();
        const ob = ojReg(chave) || {}, { x, d, cap } = R;
        const osLi = (b, extra) => `<li><a href="#" data-op-os="${esc(b.id)}">${esc(b.id)}</a> · ${esc(tlCurto(b.info.assunto || b.a || ""))}${b.info.cidade ? ` · ${esc(b.info.cidade)}` : ""}${extra ? ` — <span class="acp-suave">${esc(extra)}</span>` : ""}</li>`;
        const nf = [...d.os.naofeita, ...d.os.atras].map(b => osLi(b, b.sit === "atras" ? "atrasada, não iniciada" : (b.motivo || (b.perf || "").replace(/^↺\s*/, "") || OP_SIT[b.sit][0]))).join("");
        const itens = ob.itens || [];
        const hm = v => new Date(v).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
        const podeLancar = est.oj && (est.oj.multi || LOCAL);
        const fundo = document.createElement("div");
        fundo.id = "ojModal"; fundo.className = "oj-fundo";
        fundo.innerHTML = `<div class="oj-modal" role="dialog" aria-modal="true" aria-labelledby="ojTit">
            <div class="oj-cab"><div><b id="ojTit">${esc(x.nome)}</b><div class="acp-suave">${esc([x.grupo, x.cidade, R.fora].filter(Boolean).join(" · "))} · ${esc(new Date().toLocaleDateString("pt-BR"))}</div></div>
              <button type="button" class="oj-x" data-oj-fechar aria-label="Fechar">×</button></div>
            ${est.oj && !est.oj.tabela ? `<div class="oj-aviso">${LOCAL ? "Tabela <b>obs_tecnico_dia</b> ainda não criada no Supabase — <b>modo teste</b>: o que salvar aqui fica só neste navegador." : "Tabela <b>obs_tecnico_dia</b> ainda não criada no Supabase — não dá para salvar. Cole o arquivo database/obs_tecnico_dia.sql no SQL Editor."}</div>` : ""}
            <div class="oj-nums">
              <div><span>Na agenda</span><b>${d.agenda}</b></div><div><span>Finalizadas</span><b>${d.fin}</b></div>
              <div><span>Reag. / não feitas</span><b>${d.naofeita}</b></div><div><span>Atrasadas / pendentes</span><b>${d.atras + d.prev + d.campo}</b></div>
              <div><span>Capacidade</span><b>${cap.v}</b></div>
              <div class="oj-p"><span>Produtiva</span><b>${pctTxt(R.prodPct)}</b></div><div class="oj-g"><span>Geral</span><b>${pctTxt(R.geralPct)}</b></div>
            </div>
            ${nf ? `<details class="oj-nf" open><summary>${d.naofeita + d.atras} OS não feita${d.naofeita + d.atras === 1 ? "" : "s"} na agenda dele</summary><ul>${nf}</ul></details>` : ""}
            ${est.oj && !est.oj.multi && !LOCAL ? `<div class="oj-aviso">Falta rodar no Supabase o SQL das várias justificativas (obs_tecnico_justificativa) — por enquanto só dá para ver a justificativa já lançada.</div>` : ""}
            <div class="oj-lista">
              <div class="oj-lista-tit"><b>Justificativas do dia</b> <em>obrigatória ao menos 1</em>
                ${itens.length && ob.minutos ? `<span class="acp-suave" title="Soma dos horários; o que se sobrepõe conta uma vez">${ojDur(ob.minutos)} justificados</span>` : ""}
                ${podeLancar ? `<button type="button" class="acp-btn" data-oj-novo>+ Justificativa</button>` : ""}</div>
              ${itens.length ? `<ul>${itens.map(i => `<li class="oj-item">
                  <span class="oj-faixa">${esc(ojFaixa(i))}</span>
                  <div class="oj-item-txt"><b>${esc(i.motivo)}</b>${i.detalhe ? ` — ${esc(i.detalhe)}` : ""}${i.obs ? `<div>${esc(i.obs)}</div>` : ""}
                    <div class="acp-suave">${esc(curto(i.autor || "") || "—")}${i.atualizado_em ? ` · ${hm(i.atualizado_em)}` : ""}</div></div>
                  ${podeLancar && i.id != null && ojMeu(i) ? `<span class="oj-item-acoes"><button type="button" class="acp-copiar" data-oj-editar="${esc(i.id)}">Editar</button><button type="button" class="acp-copiar" data-oj-remover="${esc(i.id)}">Remover</button></span>` : ""}
                </li>`).join("")}</ul>` : `<p class="acp-suave oj-vazio">Ainda sem justificativa hoje.</p>`}
            </div>
            <div class="oj-form" data-oj-form ${itens.length || !podeLancar ? "hidden" : ""}>
              <div class="oj-form-tit" data-oj-form-tit>Nova justificativa</div>
              <label class="oj-campo"><span>Motivo <em>obrigatório</em></span>
                <select data-oj-motivo><option value="">— escolha —</option>${OJ_MOTIVOS.map(m => `<option>${esc(m)}</option>`).join("")}</select></label>
              <div class="oj-horas">
                <label class="oj-campo"><span>Início</span><input type="time" data-oj-ini></label>
                <label class="oj-campo"><span>Fim</span><input type="time" data-oj-fim></label>
                <label class="oj-agora"><input type="checkbox" data-oj-agora> até agora</label>
                <span class="acp-suave">Sem horário = vale para o dia.</span>
              </div>
              <label class="oj-campo"><span>Detalhe <span class="acp-suave">(obrigatório em "Outro")</span></span>
                <input data-oj-detalhe maxlength="300" placeholder="Ex.: pneu furou na estrada para Lumiar; voltou às 13h"></label>
              <label class="oj-campo">Observação
                <textarea data-oj-obs maxlength="1000" rows="3" placeholder="O que aconteceu com o técnico (carro, rota, material, cliente, saúde…)"></textarea></label>
            </div>
            <div class="oj-rod">
              <span class="acp-suave">${itens.length ? `${itens.length} justificativa${itens.length > 1 ? "s" : ""} · última: ${esc(curto(ob.autor || ""))}${ob.atualizado_em ? " em " + hm(ob.atualizado_em) : ""}` : ""}</span>
              <span class="oj-erro" data-oj-erro></span>
              <button type="button" class="acp-btn" data-oj-fechar>Fechar</button>
              <button type="button" class="acp-btn prim" data-oj-salvar ${itens.length || !podeLancar ? "hidden" : ""}>Salvar justificativa</button>
            </div>
          </div>`;
        document.body.appendChild(fundo);
        document.addEventListener("keydown", ojTecla);
        fundo.addEventListener("click", e => { if (e.target === fundo) ojFechar(); });
        fundo.querySelectorAll("[data-oj-fechar]").forEach(b => b.addEventListener("click", ojFechar));
        fundo.querySelectorAll("[data-op-os]").forEach(a => a.addEventListener("click", e => {
            e.preventDefault();
            if (typeof tlAbrirOs === "function") tlAbrirOs(a.dataset.opOs, { ...est.tl.dados, linhasOs: est.linhasOs || est.tl.dados.linhasOs });
        }));
        const sel = fundo.querySelector("[data-oj-motivo]"), form = fundo.querySelector("[data-oj-form]"), btnSalvar = fundo.querySelector("[data-oj-salvar]");
        const fIni = fundo.querySelector("[data-oj-ini]"), fFim = fundo.querySelector("[data-oj-fim]"), fAgora = fundo.querySelector("[data-oj-agora]");
        const fDet = fundo.querySelector("[data-oj-detalhe]"), fObs = fundo.querySelector("[data-oj-obs]"), erro = fundo.querySelector("[data-oj-erro]");
        let editando = null;                         // id do item em edição (null = nova)
        const abrirForm = item => {
            editando = item ? item.id : null;
            fundo.querySelector("[data-oj-form-tit]").textContent = item ? "Editar justificativa" : "Nova justificativa";
            if (item && !OJ_MOTIVOS.includes(item.motivo)) sel.insertAdjacentHTML("beforeend", `<option>${esc(item.motivo)}</option>`);
            sel.value = item ? item.motivo : ""; fIni.value = item ? ojHHMM(item.inicio) : ""; fFim.value = item ? ojHHMM(item.fim) : "";
            fAgora.checked = !!(item && ojHM(item.inicio) != null && ojHM(item.fim) == null); fFim.disabled = fAgora.checked;
            fDet.value = item ? item.detalhe || "" : ""; fObs.value = item ? item.obs || "" : "";
            form.hidden = false; btnSalvar.hidden = false; erro.textContent = ""; sel.focus();
        };
        if (!form.hidden) sel.focus();
        fAgora.addEventListener("change", () => { fFim.disabled = fAgora.checked; if (fAgora.checked) fFim.value = ""; });
        const novo = fundo.querySelector("[data-oj-novo]");
        if (novo) novo.addEventListener("click", () => abrirForm(null));
        fundo.querySelectorAll("[data-oj-editar]").forEach(b => b.addEventListener("click", () => abrirForm(itens.find(i => String(i.id) === b.dataset.ojEditar))));
        fundo.querySelectorAll("[data-oj-remover]").forEach(b => b.addEventListener("click", async () => {
            const it = itens.find(i => String(i.id) === b.dataset.ojRemover);
            if (!it || !confirm(`Remover a justificativa "${it.motivo}" (${ojFaixa(it)})?`)) return;
            b.disabled = true;
            try { await ojRemoverItem(it.id); opRender(); ojAbrir(chave); }
            catch (er) { b.disabled = false; erro.textContent = "Não removeu: " + (er.message || er); }
        }));
        btnSalvar.addEventListener("click", async e => {
            const btn = e.currentTarget, motivo = sel.value, det = fDet.value.trim(), obs = fObs.value.trim();
            const ini = fIni.value || null, fim = fAgora.checked ? null : (fFim.value || null);
            if (!motivo) { erro.textContent = "Escolha o motivo."; sel.focus(); return; }
            if (/^Outro/.test(motivo) && !det) { erro.textContent = "Descreva o motivo no detalhe."; fDet.focus(); return; }
            if (fim && !ini) { erro.textContent = "Preencha o início (ou apague o fim)."; fIni.focus(); return; }
            if (ini && fim && fim < ini) { erro.textContent = "O fim é antes do início."; fFim.focus(); return; }
            if (ini && !fim && !fAgora.checked) { erro.textContent = "Preencha o fim ou marque \"até agora\"."; fFim.focus(); return; }
            btn.disabled = true; erro.textContent = "";
            try {
                const ant = editando != null ? itens.find(i => i.id === editando) : null;
                await ojSalvarItem({ ...(ant ? { id: ant.id, criado_em: ant.criado_em } : {}), data: est.oj.dia, chave_tecnico: chave,
                    id_tecnico: (x.t && x.t.id) ? String(x.t.id) : null, nome: x.t ? x.t.nome : (x.nomes[0] || x.nome), grupo: x.grupo || null, cidade: x.cidade || null,
                    motivo, detalhe: det || null, inicio: ini, fim, obs: obs || null });
                opRender(); ojAbrir(chave);
            } catch (er) { btn.disabled = false; erro.textContent = "Não salvou: " + (er.message || er); }
        });
    }
    // planilha do dia: 1 linha por técnico (a mesma estrutura da tabela), para colar na planilha diária
    function ojCsv(linhas) {
        const cel = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
        const cab = ["Data", "Técnico", "ID IXC", "Grupo", "Cidade", "Na agenda", "Finalizadas", "Reag./não feitas", "Atrasadas", "Pendentes", "Capacidade",
            "Produtiva %", "Geral %", "Justificativa", "Detalhe", "Observações", "Quem anotou", "Anotado em", "Nº justificativas", "Tempo justificado"];
        const l = linhas.map(r => { const o = ojReg(r.chave) || {};
            return [new Date().toLocaleDateString("pt-BR"), r.x.t ? r.x.t.nome : r.x.nome, r.x.t && r.x.t.id || "", r.x.grupo, r.x.cidade, r.d.agenda, r.d.fin, r.d.naofeita, r.d.atras,
                r.d.prev + r.d.campo, r.cap.v, r.prodPct ?? "", r.geralPct ?? "", o.justificativa || "", o.justificativa_detalhe || "", o.obs || "", o.autor || "",
                o.atualizado_em ? new Date(o.atualizado_em).toLocaleString("pt-BR") : "", (o.itens || []).length || "", o.minutos ? ojDur(o.minutos) : ""].map(cel).join(";"); });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob(["﻿" + [cab.join(";"), ...l].join("\r\n")], { type: "text/csv;charset=utf-8" }));
        a.download = `Produtividade e justificativas ${isoDia(new Date())}.csv`; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }

    function opRender() {
        const alvo = $("opHojeConteudo");
        if (!alvo) return;
        if (!gruposHoje().length) { alvo.innerHTML = `<div class="acp-card acp-vazio">Nenhum grupo do COP configurado (Acompanhamento COP › ⚙ Grupos).</div>`; return; }
        if (!est.tl || (!est.tl.dados && !est.tl.erro)) { alvo.innerHTML = `<div class="acp-card acp-vazio">Montando a operação de hoje…</div>`; return; }
        if (!est.tl.dados) { alvo.innerHTML = `<div class="acp-card acp-vazio">Não consegui ler a timeline do dia: ${esc(est.tl.erro)} <button type="button" class="acp-btn" data-op-recarregar>Tentar de novo</button></div>`; opLigar(alvo); return; }

        const todos = opModelo(), cidades = opCidades(todos), recorte = opRecorte(todos), assuntosOpc = opAssuntos(todos);
        // 04/12: mesma regra do bot em toda a aba — tabelas, topo, ranking e lista só com OS de campo (opProdClassifica);
        // técnico do grupo sem nenhuma OS hoje continua (sem movimento); COP e supervisores saem
        const cls_ = opProdClassifica(recorte);
        const campoPor = new Map(cls_.campo.map(r => [r.x.chave, r.blocos]));
        const tecs = recorte.filter(x => campoPor.has(x.chave) || (x.gi >= 0 && !x.blocos.length && !cls_.excl.has(x.chave)))
            .map(x => ({ ...x, blocos: campoPor.get(x.chave) || [] }));
        // 10/12 (tarefa 98): marca o que NÃO foi feito hoje (regra em OP_FIM_DIA) — olha todas as OS do dia (finalizada por
        // qualquer técnico não conta)
        const finG = new Set(), ativoG = new Set(), fimDia = passouFimDia();
        todos.forEach(x => x.blocos.forEach(b => { const id = String(b.id); if (b.sit === "fin" || b.sit === "fin-over") finG.add(id); if (b.sit === "exec" || b.sit === "desloc") ativoG.add(id); }));
        todos.forEach(x => x.blocos.forEach(b => {
            const id = String(b.id);
            b.naoFeito = !finG.has(id) && (b.sit === "atras" || ((b.sit === "interr" || b.sit === "reag") && (fimDia || !ativoG.has(id)))
                || (fimDia && (b.sit === "prev" || b.sit === "exec" || b.sit === "desloc")));
        }));
        // produtividade produtiva × geral por técnico do dia (Sem técnico e "Fora da escala" não são técnicos)
        const ehReal = x => x.gi !== GI_SEMTEC && !String(x.chave).includes("|fora|");
        const prodLinhas = tecs.filter(ehReal).map(x => {
            const d = opDia(x.blocos), cap = opCap(x, d), fora = opForaHoje(x);
            return { x, d, cap, fora, chave: ojChave(x), ger: d.fin + d.naofeita,
                prodPct: cap.v ? Math.round(d.fin / cap.v * 100) : null, geralPct: cap.v ? Math.round((d.fin + d.naofeita) / cap.v * 100) : null };
        }).filter(r => r.d.agenda || !r.fora);       // de férias/folga/atestado e sem OS: não é técnico do dia
        op.ultProd = new Map(prodLinhas.map(r => [r.chave, r]));
        op.ultProdLista = prodLinhas;
        const semJust = prodLinhas.filter(r => !ojTem(r.chave));
        const k = opConta(tecs.flatMap(x => x.blocos));
        const comOs = tecs.filter(x => x.blocos.some(b => b.tipo === "os")).length;
        const semMov = tecs.filter(x => x.gi >= 0 && !x.blocos.some(b => b.tipo === "os")).length;
        const ger = est.tl.geradoEm ? new Date(est.tl.geradoEm) : null, velho = ger && (Date.now() - ger) > 30 * 60000;
        const pct = k.final ? Math.round(k.fin / k.final * 100) : 0;
        const kpi = (rot, v, cls = "", dica = "") => `<div class="acp-kpi ${cls}" ${dica ? `title="${esc(dica)}"` : ""}><span>${rot}</span><b>${v}</b></div>`;
        const obsOk = est.obsDia === isoDia(new Date());

        const ordemGi = gi => gi >= 0 ? gi : 1000 - gi;      // grupos, depois "Fora dos grupos", depois "Sem técnico"
        const gruposVis = [...new Set(tecs.map(x => x.gi))].sort((a, b) => ordemGi(a) - ordemGi(b));
        const btnOj = x => {
            const r = op.ultProd.get(ojChave(x));
            if (!ehReal(x) || !r) return "";
            const o = ojReg(r.chave), tem = ojTem(r.chave);
            return `<button type="button" class="oj-btn ${tem ? "ok" : "falta"}" data-oj-abrir="${esc(r.chave)}" title="${esc(tem ? `${o.justificativa}${o.justificativa_detalhe ? " — " + o.justificativa_detalhe : ""}${o.obs ? "\nOBS: " + o.obs : ""}` : "Falta a justificativa de produtividade de hoje — clique para anotar")}">${tem ? `✔ ${esc(String((o.itens && o.itens[0] && o.itens[0].motivo) || o.justificativa).split(" / ")[0])}${o.itens && o.itens.length > 1 ? ` +${o.itens.length - 1}` : ""}` : "Justificar"}</button>`;
        };
        const nOrigemOs = x => new Set(x.blocos.filter(b => b.info.origem === "os").map(b => String(b.id))).size;
        const tagOrigem = n => n ? `<span class="op-orig" title="Técnico tirado do colaborador da OS (sem deslocamento nem execução registrados no nome dele) — pode ser fechamento interno">${n} pela OS</span>` : "";
        const htmlGrupo = gi => {
            const lista = tecs.filter(x => x.gi === gi).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
            const g = gi >= 0 ? gruposHoje()[gi] : gi === GI_SEMTEC ? { nome: SEMTEC, responsavel: "OS do dia em que o IXC não mostra técnico (nem deslocamento, execução ou colaborador da OS)" }
                : { nome: "Fora dos grupos", responsavel: "técnicos/terceiras sem grupo cadastrado" };
            const c = opConta(lista.flatMap(x => x.blocos));
            const tot = c.total || 1;
            const barra = ["fin", "fin-over", "exec", "desloc", "interr", "reag", "atras", "prev"].map(s => c[s] ? `<i class="${OP_SIT[s][1]}" style="width:${c[s] / tot * 100}%" title="${OP_SIT[s][0]}: ${c[s]}"></i>` : "").join("");
            const linhas = lista.map(x => {
                const cx = opConta(x.blocos), ag = opAgora(x), ini = x.blocos.find(b => b.tipo === "os");
                const ob = obsOk && x.t && est.obs ? est.obs.get(chaveTec(x.t)) : null;
                const r = op.ultProd.get(ojChave(x)), nf = new Set(x.blocos.filter(b => b.naoFeito).map(b => String(b.id))).size;
                return `<tr class="${op.tec === x.chave ? "on" : ""}" data-op-tec="${esc(x.chave)}" title="Ver as OS deste técnico na lista completa">
                  <td><b>${esc(x.nome)}</b>${x.gi >= 0 && emprestadoDe(gruposHoje()[x.gi], x.t) ? ` <span class="acp-cob-tag" title="Cobertura de hoje">⇄ ${esc(nomeCurtoGrupo(emprestadoDe(gruposHoje()[x.gi], x.t).de))}</span>` : ""} ${btnOj(x)}<div class="acp-suave">${esc([x.cidade, x.t && x.t.equipe].filter(Boolean).join(" · "))} ${tagOrigem(nOrigemOs(x))}</div>${ob ? `<div class="op-obs">📝 ${esc(ob.texto)}</div>` : ""}</td>
                  <td><span class="op-agora ${ag.cls}">${esc(ag.txt)}</span></td>
                  <td class="op-n">${ini ? hora(ini.ini) : "—"}</td>
                  <td class="op-n"><b>${cx.final}</b>${cx.final ? `<div class="acp-suave">${cx.fin} no tempo${cx["fin-over"] ? ` · <span class="op-over">${cx["fin-over"]} passou</span>` : ""}</div>` : ""}</td>
                  <td class="op-n">${cx.exec + cx.desloc || "—"}</td>
                  <td class="op-n">${cx.interr + cx.reag ? `<span class="op-interr">${cx.interr + cx.reag}</span>` : "—"}</td>
                  <td class="op-n">${cx.prev + cx.atras ? `${cx.prev + cx.atras}${cx.atras ? `<div class="op-atras">${cx.atras} atrasada${cx.atras > 1 ? "s" : ""}</div>` : ""}` : "—"}</td>
                  <td class="op-n">${nf ? `<span class="op-nf-n">${nf}</span>` : "—"}</td>
                  <td class="op-n">${r && r.cap.v ? `<span class="op-pg"><b class="p">${pctTxt(r.prodPct)}</b> · <b class="g">${pctTxt(r.geralPct)}</b></span>` : "—"}</td>
                </tr>`;
            }).join("");
            return `<div class="acp-card op-grupo${gi === GI_SEMTEC ? " op-semtec" : ""}">
                <div class="op-grupo-topo">
                  <div><b class="op-grupo-nome">${esc(g.nome)}</b> <span class="acp-suave">${esc(g.responsavel || "")}${gi === GI_SEMTEC ? "" : ` · ${lista.length} técnico${lista.length === 1 ? "" : "s"}`}</span></div>
                  <div class="op-mini"><span><b>${c.final}</b> finalizadas</span><span class="fin"><b>${c.fin}</b> no tempo</span><span class="over"><b>${c["fin-over"]}</b> passaram</span><span class="exec"><b>${c.exec + c.desloc}</b> em campo</span><span class="interr"><b>${c.interr + c.reag}</b> não concluídas / reagendadas</span><span class="prev"><b>${c.prev + c.atras}</b> faltam</span></div>
                </div>
                ${gi >= 0 ? htmlAvisoCob(g) : ""}
                <div class="op-barra">${barra}</div>
                <div class="acp-tab-wrap"><table class="acp-tab op-tab">
                  <thead><tr><th>Técnico</th><th>Como está agora</th><th>Começou</th><th>Finalizadas</th><th>Em campo</th><th>Não concl. / reag.</th><th>Faltam</th><th title="Não feitas hoje (regra no ? da faixa Não feito hoje)">Não feitas</th><th title="Produtividade produtiva · geral (detalhe em Produtividade do dia)">Produtiva · Geral</th></tr></thead>
                  <tbody>${linhas || `<tr><td colspan="9" class="acp-suave">Nenhum técnico neste recorte.</td></tr>`}</tbody>
                </table></div>
              </div>`;
        };

        // 10/12 (tarefa 98): alerta do que não foi feito hoje — contador + lista por técnico
        const nfPor = tecs.map(x => { const vist = new Set(); return { x, os: x.blocos.filter(b => b.naoFeito && !vist.has(String(b.id)) && vist.add(String(b.id))) }; }).filter(r => r.os.length)
            .sort((a, b) => b.os.length - a.os.length || a.x.nome.localeCompare(b.x.nome, "pt-BR"));
        const nfIds = new Set(nfPor.flatMap(r => r.os.map(b => String(b.id))));
        const nfConta = s => new Set(nfPor.flatMap(r => r.os.filter(b => s.includes(b.sit)).map(b => String(b.id)))).size;
        const nfTxt = b => b.sit === "atras" ? `atrasada${b.tipo === "reag" ? " (reagendada p/ hoje)" : ""}` : b.sit === "interr" ? `não concluída${b.motivo ? ": " + b.motivo : b.perf ? " · " + b.perf.replace(/^↺\s*não concluída · /, "") : ""}`
            : b.sit === "reag" ? `reagendada${b.motivo ? ": " + b.motivo : ""}` : OP_SIT[b.sit] ? OP_SIT[b.sit][0].toLowerCase() : b.sit;
        // 29/12 (Murillo: "não quero que apareça assim no início" — escolheu a Variação A): faixa de uma linha, recolhida por
        // padrão (lembra no navegador), contadores com pontinho de cor (clicar filtra), regra no "?", tabela por técnico ao abrir
        // (8 com mais OS + "mostrar todos" + busca) e as OS do técnico em linhas ao clicar nele.
        const NF_TIPOS = [["atras", "atrasadas"], ["interr", "não concluídas"], ["reag", "reagendadas sem visita"], ...(fimDia ? [["prev", "ficaram para trás"]] : [])];
        const nfGrupoSit = s => s === "exec" || s === "desloc" ? "prev" : s;            // depois das 18h em campo/previstas = "ficaram para trás"
        const nfPassa = b => !op.nfFiltro || nfGrupoSit(b.sit) === op.nfFiltro;
        const nfPilha = arr => { const tot = arr.length || 1; return `<div class="op-nf-pilha" title="${esc(NF_TIPOS.map(([s, r]) => `${arr.filter(b => nfGrupoSit(b.sit) === s).length} ${r}`).join(" · "))}">${NF_TIPOS.map(([s]) => { const n = arr.filter(b => nfGrupoSit(b.sit) === s).length; return n ? `<i class="${s}" style="width:${n / tot * 100}%"></i>` : ""; }).join("")}</div>`; };
        const nfRegra = `<b>Não feito hoje</b> = OS que estava na agenda de hoje e não foi finalizada. ${fimDia ? `Depois das ${OP_FIM_DIA}h conta <b>tudo</b> o que não foi finalizado (inclusive o que ainda está em campo ou previsto).` : `Até as ${OP_FIM_DIA}h contam só as que já passaram do ponto: <span class="op-nf-dot atras"></span><b>atrasada</b> (horário agendado passou e não começou), <span class="op-nf-dot interr"></span><b>não concluída</b> (visitou e saiu sem fechar) e <span class="op-nf-dot reag"></span><b>reagendada</b> (estava para hoje e foi para outro dia). Em campo e previstas para mais tarde ainda não contam; depois das ${OP_FIM_DIA}h tudo o que não foi finalizado entra.`} OS finalizada por qualquer técnico hoje sai da conta.`;
        const nfLista = nfPor.map(r => ({ ...r, os: r.os.filter(nfPassa) })).filter(r => r.os.length)
            .filter(r => !op.nfBusca || norm(`${r.x.nome} ${r.x.grupo} ${r.x.cidade || ""}`).includes(norm(op.nfBusca)))
            .sort((a, b) => b.os.length - a.os.length || a.x.nome.localeCompare(b.x.nome, "pt-BR"));
        const nfMax = Math.max(1, ...nfLista.map(r => r.os.length));
        const nfVis = op.nfTodos || op.nfBusca ? nfLista : nfLista.slice(0, 8);
        const nfOsLinhas = r => `<table class="op-nf-osl">${[...r.os].sort((a, b) => (a.ini || 0) - (b.ini || 0)).map(b => `<tr>
              <td style="width:84px"><a href="#" data-op-os="${esc(b.id)}" title="Abrir a OS">${esc(b.id)}</a></td>
              <td style="white-space:nowrap"><span class="op-nf-dot ${nfGrupoSit(b.sit)}"></span>${esc(nfTxt(b))}</td>
              <td class="acp-suave" style="white-space:nowrap">${b.ini ? "agenda " + hora(b.ini) : ""}</td>
              <td>${esc(b.info.cliente || "")} <span class="acp-suave">· ${esc(tlCurto(b.info.assunto || b.a || ""))}</span></td></tr>`).join("")}</table>`;
        const nfCont = (s, r) => { const n = nfConta(s === "prev" ? ["prev", "exec", "desloc"] : [s]); if (!n && op.nfFiltro !== s) return ""; return `<button type="button" class="op-nf-cont ${op.nfFiltro === s ? "on" : ""}" data-op-nf-filtro="${s}" title="${op.nfFiltro === s ? "Tirar o filtro" : "Ver só: " + r}"><span class="op-nf-dot ${s}"></span><b>${n}</b>${r}</button>`; };
        const htmlAlerta = `<div class="acp-card op-nfa ${nfIds.size ? "" : "vazio"}" id="opAlerta">
            <div class="op-nfa-linha">
              <span class="op-nfa-tit">Não feito hoje <span class="op-nfa-num">${nfIds.size} OS</span>
                <span class="op-nf-ajuda"><button type="button" aria-label="Como é contado" data-op-nf-ajuda>?</button><span class="pop">${nfRegra}</span></span></span>
              ${nfIds.size ? `<span>${NF_TIPOS.map(([s, r]) => nfCont(s, r)).join("")}</span>
              <div class="op-nfa-pilha">${nfPilha(nfPor.flatMap(r => r.os))}</div>
              <span class="op-nfa-acoes"><button type="button" class="acp-btn" data-op-sit="naofeito" title="Filtra a lista completa lá embaixo">Ver na lista completa</button>
                <button type="button" class="acp-btn" data-op-nf-abrir aria-expanded="${!!op.nfAberto}">${op.nfAberto ? "Recolher ▴" : `Por técnico (${nfPor.length}) ▾`}</button></span>`
                : `<span class="acp-suave">Nada em atraso neste recorte.</span>`}
            </div>
            ${nfIds.size && op.nfAberto ? `<div class="op-nfa-corpo">
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:4px"><input class="op-nfa-busca" data-op-nf-busca placeholder="Buscar técnico, grupo ou cidade…" value="${esc(op.nfBusca || "")}">
                ${op.nfFiltro ? `<span class="acp-suave">só <b>${esc((NF_TIPOS.find(t => t[0] === op.nfFiltro) || [, ""])[1])}</b> · <a href="#" data-op-nf-filtro="${op.nfFiltro}">tirar filtro</a></span>` : `<span class="acp-suave">clique no técnico para ver as OS</span>`}</div>
              <table class="op-nfa-tab"><thead><tr><th></th><th>Técnico</th><th class="gr">Grupo</th><th class="pil">Composição</th><th class="n">OS</th></tr></thead><tbody>
              ${nfVis.map(r => { const ab = op.nfTecs.has(r.x.chave); return `<tr class="tec" data-op-nf-tec="${esc(r.x.chave)}" aria-expanded="${ab}"><td class="seta">${ab ? "▾" : "▸"}</td>
                <td><b>${esc(r.x.nome)}</b>${r.x.cidade ? ` <span class="acp-suave">· ${esc(r.x.cidade)}</span>` : ""}</td><td class="acp-suave gr">${esc(r.x.grupo || "")}</td>
                <td class="pil"><div style="width:${r.os.length / nfMax * 100}%">${nfPilha(r.os)}</div></td><td class="n"><b>${r.os.length}</b></td></tr>
                ${ab ? `<tr class="det"><td colspan="5">${nfOsLinhas(r)}</td></tr>` : ""}`; }).join("") || `<tr><td colspan="5" class="acp-suave">Ninguém neste filtro.</td></tr>`}
              </tbody></table>
              ${!op.nfBusca && nfLista.length > 8 ? `<div style="margin-top:8px"><button type="button" class="acp-btn" data-op-nf-todos>${op.nfTodos ? "Mostrar só os 8 com mais OS" : `Mostrar todos os ${nfLista.length} técnicos`}</button></div>` : ""}
            </div>` : ""}
          </div>`;

        // 10/12 (tarefa 98): produtividade produtiva × geral + justificativa obrigatória por técnico
        const somaCap = prodLinhas.reduce((s, r) => s + (r.cap.v || 0), 0), somaFinDia = prodLinhas.reduce((s, r) => s + r.d.fin, 0);
        const somaGer = prodLinhas.reduce((s, r) => s + r.ger, 0), somaAg = prodLinhas.reduce((s, r) => s + r.d.agenda, 0);
        const pTot = somaCap ? Math.round(somaFinDia / somaCap * 100) : null, gTot = somaCap ? Math.round(somaGer / somaCap * 100) : null;
        const barraPct = (v, cls) => `<span class="op-pbar ${cls}"><i style="width:${Math.min(100, v || 0)}%"></i>${v > 100 ? `<em title="acima da capacidade"></em>` : ""}</span><b class="op-pnum ${cls}">${pctTxt(v)}</b>`;
        const listaOs = (arr, f) => arr.length ? arr.map(b => `<a href="#" data-op-os="${esc(b.id)}">${esc(b.id)}</a>${f ? ` <span class="acp-suave">${esc(f(b))}</span>` : ""}`).join(" · ") : `<span class="acp-suave">—</span>`;
        const detalhe = r => `<tr class="op-det"><td colspan="10"><div class="op-det-in">
              <div><b>Produtiva</b> = finalizadas ÷ capacidade = ${r.d.fin} ÷ ${r.cap.v} = <b>${pctTxt(r.prodPct)}</b> · <b>Geral</b> = (finalizadas + reagendadas/não concluídas) ÷ capacidade = (${r.d.fin} + ${r.d.naofeita}) ÷ ${r.cap.v} = <b>${pctTxt(r.geralPct)}</b> <span class="acp-suave">· capacidade: ${esc(r.cap.fonte)}</span></div>
              <div><span class="op-sit fin">Finalizadas ${r.d.fin}</span> ${listaOs(r.d.os.fin)}</div>
              <div><span class="op-sit interr">Reagendadas / não concluídas ${r.d.naofeita}</span> ${listaOs(r.d.os.naofeita, b => b.motivo || (b.perf || "").replace(/^↺\s*/, ""))}</div>
              <div><span class="op-sit exec">Em campo ${r.d.campo}</span> ${listaOs(r.d.os.campo)}</div>
              <div><span class="op-sit atras">Atrasadas ${r.d.atras}</span> ${listaOs(r.d.os.atras, b => b.ini ? "agenda " + hora(b.ini) : "")} <span class="op-sit">Previstas ${r.d.prev}</span> ${listaOs(r.d.os.prev, b => hora(b.ini))}</div>
            </div></td></tr>`;
        const prodOrd = [...prodLinhas].sort((a, b) => ordemGi(a.x.gi) - ordemGi(b.x.gi) || a.x.nome.localeCompare(b.x.nome, "pt-BR"));
        const htmlProdDia = `<div class="acp-card" id="opProdDia">
            <div class="op-lista-topo">
              <b>Produtividade do dia — produtiva × geral</b>
              <span class="op-tot">Total: <span class="p">Produtiva <b>${pctTxt(pTot)}</b></span> <span class="acp-suave">(${somaFinDia} ÷ ${somaCap})</span> · <span class="g">Geral <b>${pctTxt(gTot)}</b></span> <span class="acp-suave">(${somaGer} ÷ ${somaCap}) · ${somaAg} OS na agenda · ${prodLinhas.length} técnicos</span></span>
              <span class="op-semjust ${semJust.length ? "falta" : "ok"}" title="${esc(semJust.map(r => r.x.nome).join(", "))}">${semJust.length ? `<b>${semJust.length}</b> de ${prodLinhas.length} sem justificativa` : "Todos justificados"}</span>
              <button type="button" class="acp-copiar" data-oj-csv>Baixar planilha do dia (CSV)</button>
            </div>
            ${est.oj && !est.oj.tabela ? `<div class="oj-aviso">Tabela <b>obs_tecnico_dia</b> ainda não criada no Supabase (database/obs_tecnico_dia.sql).${LOCAL ? " Modo teste: as justificativas ficam só neste navegador." : " As justificativas não podem ser salvas até criar a tabela."}</div>` : ""}
            ${est.oj && est.oj.erro ? `<div class="oj-aviso">Não consegui ler as justificativas: ${esc(est.oj.erro)}</div>` : ""}
            <div class="acp-tab-wrap"><table class="acp-tab op-tab op-prodtab">
              <thead><tr><th>Técnico</th><th>Na agenda</th><th>Finalizadas</th><th>Reag. / não concl.</th><th>Atrasadas / pendentes</th><th>Capacidade</th><th>Produtiva</th><th>Geral</th><th>Justificativa</th><th></th></tr></thead>
              <tbody>${prodOrd.map(r => `<tr class="${op.det === r.chave ? "on" : ""}" data-op-det="${esc(r.chave)}" title="Clique para ver o detalhe">
                  <td><b>${esc(r.x.nome)}</b><div class="acp-suave">${esc([r.x.grupo, r.x.cidade, r.fora].filter(Boolean).join(" · "))}</div></td>
                  <td class="op-n">${r.d.agenda}</td><td class="op-n"><b>${r.d.fin}</b></td><td class="op-n">${r.d.naofeita || "—"}</td>
                  <td class="op-n">${r.d.atras + r.d.prev + r.d.campo || "—"}${r.d.atras ? `<div class="op-atras">${r.d.atras} atrasada${r.d.atras > 1 ? "s" : ""}</div>` : ""}</td>
                  <td class="op-n" title="${esc(r.cap.fonte)}">${r.cap.v}</td>
                  <td class="op-pcel">${r.cap.v ? barraPct(r.prodPct, "p") : "—"}</td><td class="op-pcel">${r.cap.v ? barraPct(r.geralPct, "g") : "—"}</td>
                  <td class="op-just">${ojTem(r.chave) ? `<span>${esc(ojReg(r.chave).justificativa)}</span>${(ojReg(r.chave).itens || []).length > 1 || ojReg(r.chave).minutos ? `<div class="acp-suave">${(ojReg(r.chave).itens || []).length} justificativa${(ojReg(r.chave).itens || []).length > 1 ? "s" : ""}${ojReg(r.chave).minutos ? ` · ${ojDur(ojReg(r.chave).minutos)}` : ""}</div>` : ""}${ojReg(r.chave).obs ? `<div class="acp-suave">${esc(String(ojReg(r.chave).obs).slice(0, 80))}</div>` : ""}` : `<span class="op-falta">sem justificativa</span>`}</td>
                  <td>${btnOj(r.x)}</td>
                </tr>${op.det === r.chave ? detalhe(r) : ""}`).join("") || `<tr><td colspan="10" class="acp-suave">Nenhum técnico neste recorte.</td></tr>`}</tbody>
            </table></div>
            <p class="acp-suave" style="margin:8px 2px 0;font-size:.8rem"><b>Produtiva</b> = OS finalizadas ÷ capacidade do técnico. <b>Geral</b> = (finalizadas + reagendadas/não concluídas — o que estava na agenda dele e teve desfecho, ex.: chuva, cliente ausente) ÷ capacidade. Capacidade = OS/dia da Escala › Capacidade (valor do técnico, senão o padrão da situação dele na escala de hoje: manutenção ${(est.capCfg || { padrao: CAP_PADRAO }).padrao.manutencao}, instalação ${(est.capCfg || { padrao: CAP_PADRAO }).padrao.instalador}); em dupla a capacidade conta uma vez, no técnico que leva as OS. Mesmo recorte e mesma regra de OS de campo das tabelas. Total = soma das finalizadas ÷ soma das capacidades. A justificativa é obrigatória para todos os técnicos do dia (de férias/folga/atestado sem OS ficam fora) — mesmo que seja "técnico ruim".</p>
          </div>`;

        // 03/12: produtividade de hoje (média por técnico, sempre a média geral do recorte; sem média por cidade) — só OS finalizadas por técnico × a média (mesmo recorte de cidade/grupo/assunto)
        // conta OS distintas: OS reaberta e finalizada de novo no mesmo dia (2 visitas "finalizada") vale 1
        // 04/12: mesma regra do bot — só OS de campo; COP fora; infra, supervisores e rompimentos em blocos à parte, fora da média
        const finIds = blocos => new Set(blocos.filter(b => b.sit === "fin" || b.sit === "fin-over").map(b => String(b.id)));
        const finOs = blocos => finIds(blocos).size;
        const abertasOs = blocos => { const f = finIds(blocos); return new Set(blocos.filter(b => !f.has(String(b.id))).map(b => String(b.id))).size; };
        const prod = tecs.filter(x => x.blocos.some(b => b.tipo === "os")).map(x => ({ x, fin: finOs(x.blocos) }))
            .sort((a, b) => b.fin - a.fin || a.x.nome.localeCompare(b.x.nome, "pt-BR"));
        prod.forEach((r, i) => { r.pos = i && r.fin === prod[i - 1].fin ? prod[i - 1].pos : i + 1; });   // empate = mesma posição
        const finTot = prod.reduce((s, r) => s + r.fin, 0);
        const med = prod.length ? finTot / prod.length : 0, maxFin = Math.max(1, ...prod.map(r => r.fin));
        const medTxt = med.toFixed(1).replace(".", ",");
        const acima = prod.filter(r => r.fin > med + 0.05).length, abaixo = prod.filter(r => r.fin < med - 0.05).length;
        const plural = (n, s, p) => `${n} ${n === 1 ? s : p}`;
        const tecLink = x => `<button type="button" class="op-prod-x ${op.tec === x.chave ? "on" : ""}" data-op-tec="${esc(x.chave)}" title="Ver as OS na lista completa">${esc(x.nome)}</button>`;
        const linhaExtra = r => { const f = finOs(r.blocos), ab = abertasOs(r.blocos);
            return `${tecLink(r.x)} <b>${f}</b> finalizada${f === 1 ? "" : "s"}${ab ? ` <span class="acp-suave">· ${ab} em aberto</span>` : ""}${r.x.cidade ? ` <span class="acp-suave">· ${esc(r.x.cidade)}</span>` : ""}`; };
        const somaFin = L => L.reduce((s, r) => s + finOs(r.blocos), 0);
        const htmlInfra = cls_.infra.length ? `<div class="op-prod-bloco"><b>Infraestrutura de Rede</b> <span class="acp-suave">${plural(cls_.infra.length, "técnico", "técnicos")} · ${somaFin(cls_.infra)} finalizadas · fora da média</span>
            <ul>${cls_.infra.sort((p, q) => finOs(q.blocos) - finOs(p.blocos) || p.x.nome.localeCompare(q.x.nome, "pt-BR")).map(r => `<li>${linhaExtra(r)}</li>`).join("")}</ul></div>` : "";
        const htmlSup = cls_.sup.length ? `<div class="op-prod-bloco"><b>${NOME_SUP}</b> <span class="acp-suave">fora do ranking e da média</span>
            <ul class="op-prod-inline">${cls_.sup.sort((p, q) => finOs(q.blocos) - finOs(p.blocos) || p.x.nome.localeCompare(q.x.nome, "pt-BR")).map(r => `<li>${linhaExtra(r)}</li>`).join("")}</ul></div>` : "";
        const rFin = cls_.romp.filter(({ b }) => b.sit === "fin" || b.sit === "fin-over").length;
        const htmlRomp = cls_.romp.length ? `<div class="op-prod-bloco"><b>Rompimentos (rota alarmada)</b> <span class="acp-suave">${plural(cls_.romp.length, "OS", "OS")} · ${rFin} finalizada${rFin === 1 ? "" : "s"} · ${cls_.romp.length - rFin} em aberto · fora da média</span>
            <ul>${cls_.romp.sort((p, q) => p.b.ini - q.b.ini).map(({ x, b }) => `<li><a href="#" data-op-os="${esc(b.id)}">${esc(b.id)}</a> · ${esc(b.info.cidade || "—")} · ${tecLink(x)} · ${opChip(b.sit)}</li>`).join("")}</ul></div>` : "";
        const htmlProd = `<div class="acp-card" id="opProd">
            <div class="op-lista-topo">
              <b>Produtividade de hoje</b>
              <span class="acp-suave">${prod.length} técnico${prod.length === 1 ? "" : "s"} com OS de campo · <b>${finTot}</b> finalizadas · média <b>${medTxt}</b> por técnico · ${acima} acima e ${abaixo} abaixo da média</span>
            </div>
            <div class="op-prod">${prod.map(r => {
                const dif = r.fin - med, cls = dif > 0.05 ? "acima" : dif < -0.05 ? "abaixo" : "na";
                return `<button type="button" class="op-prod-l ${op.tec === r.x.chave ? "on" : ""}" data-op-tec="${esc(r.x.chave)}" title="Ver as OS deste técnico na lista completa">
                  <span class="op-prod-pos">${r.pos}º</span>
                  <span class="op-prod-nome"><b>${esc(r.x.nome)}</b><small>${esc([r.x.grupo, r.x.cidade, r.x.dupla ? `dupla ${curto(r.x.dupla)}` : ""].filter(Boolean).join(" · "))}</small></span>
                  <span class="op-prod-barra"><i class="${cls}" style="width:${r.fin / maxFin * 100}%"></i><em style="left:${med / maxFin * 100}%" title="média ${medTxt}"></em></span>
                  <span class="op-prod-n"><b>${r.fin}</b></span>
                  <span class="op-prod-dif ${cls}">${cls === "na" ? "na média" : `${dif > 0 ? "+" : "−"}${Math.abs(dif).toFixed(1).replace(".", ",")}`}</span>
                </button>`;
            }).join("") || `<p class="acp-suave">Nenhum técnico com OS de campo hoje neste recorte.</p>`}</div>
            ${htmlInfra}${htmlRomp}${htmlSup}
            <p class="acp-suave" style="margin:8px 2px 0;font-size:.8rem">OS finalizadas hoje (timeline do IXC), no recorte de cidade/grupo/assunto acima; OS finalizada 2 vezes no dia conta 1. Mesma regra dos relatórios do Cláudio: equipe interna só com OS dos setores Técnico Manutenção, Técnico Instalação e Recolhimento interno com assunto de campo (retenção, faturamento, suporte, B2B/K2, Infovias ficam fora); terceiras com o mesmo filtro de assunto de campo; pessoal do COP fora. Infraestrutura de Rede, rompimentos (rota alarmada) e supervisores/encarregados ficam fora do ranking e da média. A mesma regra vale para as tabelas por grupo e os números do topo. Média = finalizadas ÷ técnicos com OS de campo hoje — cada técnico conta uma vez e todos são comparados com essa média. A linha vertical é a média; verde = acima, vermelho = abaixo. Clique no técnico para ver as OS dele na lista abaixo.${cls_.semSetor ? ` <span title="A timeline do IXC ainda não traz o setor das OS finalizadas; essas foram classificadas pelo assunto.">${plural(cls_.semSetor, "OS da equipe interna sem setor na timeline foi classificada", "OS da equipe interna sem setor na timeline foram classificadas")} pelo assunto.</span>` : ""}</p>
          </div>`;

        // lista completa
        const bq = norm(op.busca);
        // lista: OS de campo + as dos blocos à parte (infra, rompimentos, supervisores), com o bloco no lugar do grupo
        const extraLista = (L, grupo) => L.map(r => ({ ...r.x, grupo, blocos: r.blocos }));
        const rompPor = new Map(); cls_.romp.forEach(({ x, b }) => { const r = rompPor.get(x.chave) || rompPor.set(x.chave, { x, blocos: [] }).get(x.chave); r.blocos.push(b); });
        const tecsLista = [...tecs, ...extraLista(cls_.infra, "Infraestrutura de Rede"), ...extraLista([...rompPor.values()], "Rompimentos"), ...extraLista(cls_.sup, NOME_SUP)];
        const base = tecsLista.filter(x => !op.tec || x.chave === op.tec).flatMap(x => x.blocos.map(b => ({ x, b })))
            .filter(({ x, b }) => passaSit(b.sit, b) && (!bq || norm(`${b.id} ${b.info.cliente} ${b.info.bairro} ${b.info.assunto} ${b.info.diag} ${x.nome}`).includes(bq)));
        // 03/12: filtro de diagnóstico (opções = diagnósticos da lista já filtrada pelos outros campos)
        const diags = new Map(); let semDiag = 0;
        base.forEach(({ b }) => { if (b.info.diag) { const k = norm(b.info.diag); diags.set(k, { nome: b.info.diag, n: ((diags.get(k) || {}).n || 0) + 1 }); } else semDiag++; });
        const passaDiag = b => !op.diag || (op.diag === SEM_DIAG ? !b.info.diag : norm(b.info.diag) === op.diag);
        const lista = base.filter(({ b }) => passaDiag(b)).sort((p, q) => p.b.ini - q.b.ini);
        const selDiag = `<select class="acp-sel" data-op-diag aria-label="Diagnóstico"><option value="">Todos os diagnósticos</option>${[...diags].sort((p, q) => p[1].nome.localeCompare(q[1].nome, "pt-BR"))
            .map(([k, d]) => `<option value="${esc(k)}" ${op.diag === k ? "selected" : ""}>${esc(d.nome)} (${d.n})</option>`).join("")}${semDiag ? `<option value="${SEM_DIAG}" ${op.diag === SEM_DIAG ? "selected" : ""}>Sem diagnóstico (${semDiag})</option>` : ""}</select>`;
        const tecSel = op.tec && tecsLista.find(x => x.chave === op.tec);
        op.ultimaLista = lista;
        const htmlLista = `<div class="acp-card" id="opLista">
            <div class="op-lista-topo">
              <b>Lista completa <span class="acp-suave">${lista.length} OS</span></b>
              ${tecSel ? `<button type="button" class="acp-limpar" data-op-tec="">× ${esc(tecSel.nome)}</button>` : ""}
              <div class="acp-abas">${OP_FILTROS.map(([v, r]) => `<button type="button" class="${op.sit === v ? "on" : ""}" data-op-sit="${v}">${r}</button>`).join("")}</div>
              ${selDiag}
              <input class="op-busca" data-op-busca placeholder="Buscar OS, cliente, bairro, técnico, diagnóstico…" value="${esc(op.busca)}">
              <button type="button" class="acp-copiar" data-op-csv>Baixar CSV</button>
            </div>
            <div class="acp-tab-wrap"><table class="acp-tab">
              <thead><tr><th>Início</th><th>OS</th><th>Cliente</th><th>Cidade / Bairro</th><th>Assunto</th><th>Técnico</th><th>Situação</th><th>Diagnóstico</th><th>Fim</th><th>Tempo</th></tr></thead>
              <tbody>${lista.map(({ x, b }) => {
                  const dur = b.tipo === "os" ? opMin(b.execIni || b.ini, b.fim || (b.sit === "exec" ? new Date() : null)) : null;
                  return `<tr>
                    <td class="acp-hora">${hora(b.ini)}${b.tipo === "os" && b.descFim ? `<div class="acp-suave">exec ${hora(b.descFim)}</div>` : ""}</td>
                    <td><a href="#" data-op-os="${esc(b.id)}">${esc(b.id)}</a></td>
                    <td>${esc(b.info.cliente || "—")}</td>
                    <td>${esc(b.info.cidade || "—")}${b.info.bairro ? `<div class="acp-suave">${esc(b.info.bairro)}</div>` : ""}</td>
                    <td class="acp-assunto">${esc(tlCurto(b.info.assunto || b.a))}</td>
                    <td>${esc(x.nome)}${b.info.origem === "os" ? ` ${tagOrigem(1).replace(">1 pela OS<", ">pela OS<")}` : ""}<div class="acp-suave">${esc(x.grupo)}</div></td>
                    <td>${opChip(b.sit)}${b.naoFeito ? ` <span class="op-nf-mark" title="Não feita hoje">não feita</span>` : ""}${b.perf && (b.sit === "interr" || b.tipo === "reag") ? `<div class="acp-suave">${esc(b.perf.replace(/^↺\s*/, ""))}</div>` : ""}${b.motivo ? `<div class="op-motivo">${esc(b.motivo)}</div>` : ""}</td>
                    <td class="op-diag">${b.info.diag ? esc(b.info.diag) : `<span class="acp-suave">—</span>`}</td>
                    <td class="acp-hora">${b.tipo === "os" ? (b.fim ? hora(b.fim) : "—") : b.tipo === "reag" && b.novaAgenda ? `<span class="acp-suave">nova data ${b.novaAgenda.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}</span>` : ""}</td>
                    <td class="op-n">${dur != null ? `${dur} min<div class="acp-suave">esperado ${b.exp}</div>` : b.tipo === "prev" ? `<span class="acp-suave">esperado ${b.exp}</span>` : ""}</td>
                  </tr>`;
              }).join("") || `<tr><td colspan="10" class="acp-suave">Nenhuma OS neste filtro.</td></tr>`}</tbody>
            </table></div>
          </div>`;

        alvo.innerHTML = `
          <div class="acp-topo">
            <div class="acp-topo-esq">
              <div class="op-filtros">
                <select class="acp-sel" data-op-cidade aria-label="Cidade"><option value="">Todas as cidades</option>${cidades.map(c => `<option ${norm(c) === norm(op.cidade) ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
                <select class="acp-sel" data-op-grupo aria-label="Grupo"><option value="">Todos os grupos</option>${gruposHoje().map((g, i) => `<option value="${i}" ${op.grupo === String(i) ? "selected" : ""}>${esc(g.nome)} — ${esc(g.responsavel || "")}</option>`).join("")}<option value="-1" ${op.grupo === "-1" ? "selected" : ""}>Fora dos grupos</option><option value="${GI_SEMTEC}" ${op.grupo === String(GI_SEMTEC) ? "selected" : ""}>${SEMTEC}</option></select>
                <select class="acp-sel" data-op-assunto aria-label="Assunto"><option value="">Todos os assuntos</option>
                  ${assuntosOpc.grupos.length ? `<optgroup label="Grupos de assunto">${assuntosOpc.grupos.map(([g, n]) => `<option value="g:${esc(g)}" ${op.assunto === "g:" + g ? "selected" : ""}>${esc(g)} (${n})</option>`).join("")}</optgroup>` : ""}
                  <optgroup label="Assuntos">${assuntosOpc.assuntos.map(a => `<option value="a:${esc(a.nome)}" ${op.assunto === "a:" + a.nome ? "selected" : ""}>${esc(tlCurto(a.nome))} (${a.n})</option>`).join("")}</optgroup>
                </select>
              </div>
              <span class="acp-suave">${esc(new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit" }))} · clique no técnico para ver as OS dele, e na OS para abrir</span>
            </div>
            <div class="acp-acoes">
              ${ger ? `<span class="acp-suave ${velho ? "acp-velho" : ""}">timeline do IXC às ${hora(ger)}${velho ? " — o robô não atualiza há mais de 30 min" : ""} · atualiza de 10 em 10 min</span>` : ""}
              <button type="button" class="acp-btn" data-op-recarregar title="Buscar de novo">↻</button>
            </div>
          </div>
          <div class="acp-kpis">
            ${kpi("Técnicos com OS hoje", `${comOs}<small> / ${tecs.filter(ehReal).length}</small>`)}
            ${kpi("OS do dia", new Set(tecs.flatMap(x => x.blocos.map(b => String(b.id)))).size, "", "Todas as OS do dia no recorte: finalizadas, em campo, agendadas ainda não iniciadas, reagendadas e não concluídas (inclusive Sem técnico)")}
            ${kpi("Finalizadas", k.final, "prim")}
            ${kpi("No tempo", `${k.fin}${k.final ? `<small> ${pct}%</small>` : ""}`, "ok")}
            ${kpi("Passaram do tempo", k["fin-over"], k["fin-over"] ? "alerta" : "")}
            ${kpi("Em campo agora", k.exec + k.desloc, "", `${k.exec} em execução · ${k.desloc} em deslocamento`)}
            ${kpi("Não concl. / reagendadas", k.interr + k.reag, k.interr + k.reag ? "aviso" : "", `${k.interr} visitas que terminaram sem fechar (reagendada, encaminhada ou outro técnico assumiu) · ${k.reag} reagendadas sem visita`)}
            ${kpi("Não feito hoje", nfIds.size, nfIds.size ? "alerta" : "ok", "Detalhe e regra na faixa Não feito hoje, logo abaixo")}
            ${kpi("Sem justificativa", `${semJust.length}<small> / ${prodLinhas.length}</small>`, semJust.length ? "aviso" : "ok", "Técnicos do dia sem a justificativa de produtividade (botão Justificar)")}
            ${kpi("Faltam", k.prev + k.atras, "", `${k.prev} previstas · ${k.atras} atrasadas (a agenda passou e não começou)`)}
            ${kpi("Fora da média", cls_.infra.length + cls_.sup.length + cls_.romp.length, "", `Infraestrutura de Rede: ${cls_.infra.length} técnico(s) · Rompimentos: ${cls_.romp.length} OS · ${NOME_SUP}: ${cls_.sup.length} — veja abaixo da Produtividade de hoje`)}
            ${kpi("Sem movimento", semMov, semMov ? "alerta" : "", "Técnicos dos grupos sem nenhuma OS iniciada hoje")}
          </div>
          ${htmlAlerta}
          ${htmlProdDia}
          ${gruposVis.map(htmlGrupo).join("") || `<div class="acp-card acp-vazio">Nenhum técnico nesta cidade/grupo.</div>`}
          ${htmlProd}
          ${htmlLista}`;
        opLigar(alvo);
    }

    function opLigar(alvo) {
        const on = (sel, ev, fn) => alvo.querySelectorAll(sel).forEach(b => b.addEventListener(ev, fn));
        on("[data-op-cidade]", "change", e => { op.cidade = e.target.value; op.tec = ""; opRender(); });
        on("[data-op-grupo]", "change", e => { op.grupo = e.target.value; op.tec = ""; opRender(); });
        on("[data-op-assunto]", "change", e => { op.assunto = e.target.value; op.tec = ""; opRender(); });
        on("[data-op-sit]", "click", e => {
            op.sit = e.currentTarget.dataset.opSit; const doAlerta = !!e.currentTarget.closest("#opAlerta"); opRender();
            if (doAlerta) $("opLista")?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
        on("[data-op-diag]", "change", e => { op.diag = e.target.value; opRender(); });
        on("[data-op-tec]", "click", e => {
            const k = e.currentTarget.dataset.opTec; op.tec = !k || op.tec === k ? "" : k; opRender();
            if (op.tec) $("opLista")?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
        on("[data-op-os]", "click", e => {
            e.preventDefault();
            if (typeof tlAbrirOs === "function") tlAbrirOs(e.currentTarget.dataset.opOs, { ...est.tl.dados, linhasOs: est.linhasOs || est.tl.dados.linhasOs });
        });
        on("[data-op-recarregar]", "click", async () => { est.tl = null; opRender(); await opCarregar(true); });
        // 29/12 "Não feito hoje" (Variação A)
        on("[data-op-nf-ajuda]", "click", e => e.currentTarget.parentElement.classList.toggle("aberta"));
        on("[data-op-nf-abrir]", "click", () => { op.nfAberto = !op.nfAberto; try { localStorage.setItem("cop_op_nf_aberto", op.nfAberto ? "1" : "0"); } catch { } opRender(); });
        on("[data-op-nf-filtro]", "click", e => { e.preventDefault(); const s = e.currentTarget.dataset.opNfFiltro; op.nfFiltro = op.nfFiltro === s ? "" : s; if (op.nfFiltro) op.nfAberto = true; opRender(); });
        on("[data-op-nf-tec]", "click", e => { if (e.target.closest("a")) return; const k = e.currentTarget.dataset.opNfTec; if (op.nfTecs.has(k)) op.nfTecs.delete(k); else op.nfTecs.add(k); opRender(); });
        on("[data-op-nf-todos]", "click", () => { op.nfTodos = !op.nfTodos; opRender(); });
        const nfBusca = alvo.querySelector("[data-op-nf-busca]");
        if (nfBusca) nfBusca.addEventListener("input", () => {
            op.nfBusca = nfBusca.value; const pos = nfBusca.selectionStart; opRender();
            const n = $("opHojeConteudo")?.querySelector("[data-op-nf-busca]"); if (n) { n.focus(); n.setSelectionRange(pos, pos); }
        });
        // 10/12 (tarefa 98): pop-up de OBS/justificativa, detalhe da produtividade e planilha do dia
        on("[data-oj-abrir]", "click", e => { e.stopPropagation(); ojAbrir(e.currentTarget.dataset.ojAbrir); });
        on("[data-op-det]", "click", e => { if (e.target.closest("a,button")) return; const k = e.currentTarget.dataset.opDet; op.det = op.det === k ? "" : k; opRender(); });
        on("[data-oj-csv]", "click", () => ojCsv(op.ultProdLista || []));
        on("[data-op-csv]", "click", () => {
            const cel = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
            const cab = ["Início", "OS", "Cliente", "Cidade", "Bairro", "Assunto", "Técnico", "Origem do técnico", "Grupo", "Situação", "Não feita hoje", "Motivo", "Diagnóstico", "Fim", "Esperado (min)"];
            const l = (op.ultimaLista || []).map(({ x, b }) => [hora(b.ini), b.id, b.info.cliente, b.info.cidade, b.info.bairro, tlCurto(b.info.assunto || b.a), x.nome, b.info.origem || "", x.grupo,
                OP_SIT[b.sit] ? OP_SIT[b.sit][0] : b.sit, b.naoFeito ? "sim" : "", b.motivo || (b.perf || "").replace(/^↺\s*/, ""), b.info.diag, b.tipo === "os" && b.fim ? hora(b.fim) : "", b.exp].map(cel).join(";"));
            const a = document.createElement("a");
            a.href = URL.createObjectURL(new Blob(["﻿" + [cab.join(";"), ...l].join("\r\n")], { type: "text/csv;charset=utf-8" }));
            a.download = `Operação hoje ${isoDia(new Date())}.csv`; a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        });
        const busca = alvo.querySelector("[data-op-busca]");
        if (busca) busca.addEventListener("input", () => {
            op.busca = busca.value; const pos = busca.selectionStart; opRender();
            const n = $("opHojeConteudo")?.querySelector("[data-op-busca]"); if (n) { n.focus(); n.setSelectionRange(pos, pos); }
        });
    }

    async function opCarregar(forcar) {
        const nova = await carregarTimeline();
        if (forcar === "tl") { if (nova) opRender(); return; }
        opRender();
        if (est.diaOffset === 0 && est.obsDia !== isoDia(new Date())) { await carregarObs(); opRender(); }
        // 10/12 (tarefa 98): justificativas do dia + capacidade + escala (leituras pequenas; escala usa o cache da aba Escala)
        const hoje = isoDia(new Date());
        if (!est.oj || est.oj.dia !== hoje || !est.capCfg || est.capCfgDia !== hoje || est.escDia !== hoje) {
            await Promise.all([ojCarregar(false), opCarregarCap(), carregarEscalaGrupo()]); opRender();
        }
        if (forcar || !est.cache || Date.now() - est.cache.lidoEm > 120000) { if (forcar === true) await ojCarregar(true); await carregarOs(!!forcar); opRender(); }
    }
    async function renderizarOperacaoHoje() {
        const alvo = $("opHojeConteudo");
        if (!alvo) return;
        estilo();
        try { if (!est.cfg || est.cfgVazia) await carregarCfg(); }
        catch (e) { alvo.innerHTML = `<div class="acp-card acp-vazio">Não consegui ler os grupos: ${esc(e.message || e)}</div>`; return; }
        if (est.tl && est.tl.dados && Date.now() - est.tl.lidoEm < 120000) opRender();
        else { if (!est.tl || !est.tl.dados) { est.tl = null; opRender(); } await opCarregar(false); }
        clearInterval(op.timer); clearInterval(op.tlTimer);
        let ultimaOs = Date.now();
        // 02/12: timeline a cada 1 min (304 = nada baixado; só redesenha se mudou); OS em aberto de 10 em 10 min
        op.tlTimer = setInterval(async () => {
            if (!$("secao-operacao-hoje")?.classList.contains("ativa")) { clearInterval(op.timer); clearInterval(op.tlTimer); return; }
            if (document.hidden) return;
            if (Date.now() - ultimaOs >= ATUALIZA_MS) { ultimaOs = Date.now(); await opCarregar(true); }
            else await opCarregar("tl");
        }, TL_MS);
    }
    window.renderizarOperacaoHoje = renderizarOperacaoHoje;

    window.renderizarAcompanhamentoCop = renderizar;
})();
