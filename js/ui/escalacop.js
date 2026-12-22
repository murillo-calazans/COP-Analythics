// Meu COP + Escala do COP (16/12/2026 — PRÉVIA LOCAL, não publicada).
// Murillo: "como vou jogar tudo no banco de dados, pode tirar esses links da planilha, e deixar a edição de escala
// parecida com as da equipe técnica" / "uma nova aba 'meu menu' ... com toda as informações do colaborador".
// Banco: database/escala_cop.sql (cop_colaboradores, cop_escala_dia, cop_dias, cop_ferias, cop_avisos).
// Regra do dia: seg–sex sem linha = horário padrão · sáb/dom/feriado sem linha = não trabalha · férias valem sozinhas.
// Lê só o mês aberto (± 1 semana): poucas dezenas de linhas. Grava admin/editor (RLS igual à escala técnica).
// Aberta dentro do index (Gestão do COP > Meu COP) num iframe: esconde o cabeçalho e avisa a altura ao index.
// Teste: escala-cop.html?mock=1 SÓ em 127.0.0.1/localhost — dados de database/escala_cop_mock.json (gerado pela importação),
// "Ver como" troca a pessoa e &papel=leitor mostra a tela de quem não edita. Nada é gravado no modo de teste.
(function () {
    "use strict";
    const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    const Q = new URLSearchParams(location.search);
    const MOCK = LOCAL && Q.has("mock");
    const INICIO_5X2 = new Date(2026, 11, 16);   // antes disso só existem os plantões de fim de semana (histórico)
    const EMBUTIDA = window.self !== window.top;
    if (EMBUTIDA) {
        document.documentElement.classList.add("ec-embutida");
        try { const t = window.parent.document.documentElement.dataset.tema; if (t) document.documentElement.dataset.tema = t; } catch { }
    }
    const avisarAltura = () => { if (EMBUTIDA) try { window.parent.postMessage({ escalaCopAltura: document.documentElement.scrollHeight }, location.origin); } catch { } };

    const $ = id => document.getElementById(id);
    const esc = t => String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const z = n => String(n).padStart(2, "0");
    const iso = d => `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
    const deIso = s => { const [a, m, d] = String(s).slice(0, 10).split("-").map(Number); return new Date(a, m - 1, d); };
    const hhmm = t => t ? String(t).slice(0, 5) : null;
    const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"], DC = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
    const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
    const dm = d => `${z(d.getDate())}/${z(d.getMonth() + 1)}`, dmy = d => `${dm(d)}/${d.getFullYear()}`;
    const ehFds = d => d.getDay() === 0 || d.getDay() === 6;
    const hoje0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
    const segunda = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
    const ROT = { folga: "Folga", ferias: "Férias", atestado: "Atestado" };

    const est = { usuario: null, papel: "leitor", eu: null, verComo: null, aba: "meu", mes: new Date(hoje0().getFullYear(), hoje0().getMonth(), 1),
                  colabs: [], escala: new Map(), dias: new Map(), ferias: [], perfis: [], carregado: null, mock: null };
    const podeEditar = () => est.papel === "admin" || est.papel === "editor";

    // ======================= dados =======================
    async function mockDados() {
        if (!est.mock) est.mock = await (await fetch("database/escala_cop_mock.json", { cache: "no-store" })).json();
        return est.mock;
    }
    async function carregarBase() {
        if (MOCK) {
            const m = await mockDados();
            est.colabs = m.colaboradores; est.ferias = m.ferias;
            est.perfis = m.colaboradores.filter(c => c.ativo).map((c, i) => ({ id: "u-" + c.id, nome: c.nome, papel: "leitor" }));
            est.usuario = { id: "u-adm" }; est.papel = Q.get("papel") || "admin";
            const p = Q.get("pessoa"); est.eu = p ? est.colabs.find(c => c.nome === p) || null : null;
            return;
        }
        const { data: s } = await supabaseClient.auth.getSession();
        if (!s || !s.session) throw new Error("login");
        est.usuario = s.session.user;
        const [perfil, colabs, ferias] = await Promise.all([
            supabaseClient.from("perfis").select("papel, nome").eq("id", est.usuario.id).maybeSingle(),
            supabaseClient.from("cop_colaboradores").select("*").order("ordem"),
            supabaseClient.from("cop_ferias").select("id, colaborador_id, inicio, fim, observacao")]);
        if (colabs.error) throw colabs.error;
        est.papel = (perfil.data && perfil.data.papel) || "leitor";
        est.colabs = colabs.data || []; est.ferias = ferias.data || [];
        est.eu = est.colabs.find(c => c.perfil_id === est.usuario.id) || null;
        if (podeEditar()) {   // para o vínculo do login no cadastro do colaborador (só admin/editor; 1 leitura pequena)
            const pf = await supabaseClient.from("perfis").select("id, nome, papel").order("nome");
            est.perfis = pf.data || [];
        }
    }
    // escala e dias do intervalo [de, ate]
    async function carregarPeriodo(de, ate) {
        const chave = iso(de) + "|" + iso(ate);
        if (est.carregado === chave) return;
        let linhas, dias;
        if (MOCK) {
            const m = await mockDados();
            linhas = m.escala.filter(l => l.data >= iso(de) && l.data <= iso(ate));
            dias = m.dias.filter(l => l.data >= iso(de) && l.data <= iso(ate));
        } else {
            const [a, b] = await Promise.all([
                supabaseClient.from("cop_escala_dia").select("data, colaborador_id, situacao, entrada, saida, almoco, texto").gte("data", iso(de)).lte("data", iso(ate)),
                supabaseClient.from("cop_dias").select("data, feriado, observacao").gte("data", iso(de)).lte("data", iso(ate))]);
            if (a.error) throw a.error;
            linhas = a.data || []; dias = b.data || [];
        }
        est.escala = new Map(linhas.map(l => [l.data + "|" + l.colaborador_id, l]));
        est.dias = new Map(dias.map(d => [String(d.data).slice(0, 10), d]));
        est.carregado = chave;
    }
    async function gravar(tabela, op, linha, filtro) {
        if (MOCK) {   // modo de teste: só na memória
            const m = await mockDados();
            const lista = { cop_escala_dia: m.escala, cop_dias: m.dias, cop_ferias: m.ferias, cop_colaboradores: m.colaboradores }[tabela];
            const igual = x => Object.entries(filtro).every(([k, v]) => String(x[k]) === String(v));
            const i = lista.findIndex(igual);
            if (op === "apagar") { if (i >= 0) lista.splice(i, 1); }
            else if (i >= 0) Object.assign(lista[i], linha); else lista.push(Object.assign({ id: Date.now() }, filtro, linha));
            est.carregado = null; return;
        }
        let r;
        if (op === "apagar") { let qy = supabaseClient.from(tabela).delete(); for (const [k, v] of Object.entries(filtro)) qy = qy.eq(k, v); r = await qy; }
        else if (op === "inserir") r = await supabaseClient.from(tabela).insert(Object.assign({}, filtro, linha));
        else r = await supabaseClient.from(tabela).upsert(Object.assign({}, filtro, linha));
        if (r.error) throw r.error;
        est.carregado = null;
    }

    // ======================= regra do dia =======================
    const naEscala = () => est.colabs.filter(c => c.ativo && c.na_escala).sort((a, b) => a.ordem - b.ordem);
    const deFerias = (c, d) => est.ferias.some(f => f.colaborador_id === c.id && deIso(f.inicio) <= d && d <= deIso(f.fim));
    function infoDia(d) { const x = est.dias.get(iso(d)); return { feriado: x && x.feriado || "", obs: x && x.observacao || "" }; }
    function celula(c, d) {
        const l = est.escala.get(iso(d) + "|" + c.id);
        const { feriado } = infoDia(d);
        if (l) {
            if (l.situacao === "trabalha") return { situacao: "trabalha", entrada: hhmm(l.entrada) || hhmm(c.entrada), saida: hhmm(l.saida) || hhmm(c.saida), almoco: hhmm(l.almoco) || hhmm(c.almoco), excecao: !!(l.entrada || l.almoco) };
            return { situacao: l.situacao, texto: l.texto, excecao: true };
        }
        if (deFerias(c, d)) return { situacao: "ferias" };
        if (!c.na_escala) return null;                                      // fora da grade (sem ponto/dia fixo, ex.: Murillo): só o que for lançado
        if (d < INICIO_5X2) return null;                                    // histórico: só plantões lançados
        if (!ehFds(d) && !feriado) return { situacao: "trabalha", entrada: hhmm(c.entrada), saida: hhmm(c.saida), almoco: hhmm(c.almoco) };
        return null;
    }
    const horarioTxt = p => p.entrada ? `${p.entrada} às ${p.saida || "?"}` : "horário padrão";

    // ======================= telas =======================
    function meuCop(c) {
        const h = hoje0();
        if (!c) return `<div class="card"><div class="tit">Meu COP</div><div class="suave">${podeEditar() ? "Escolha um colaborador em “Ver como” para ver a tela dele." : "Seu login ainda não está ligado a um colaborador da escala. Peça ao administrador para ligar em Escala do COP › clique no seu nome."}</div></div>`;
        const ph = celula(c, h);
        const hojeTxt = !ph ? "Hoje você não está escalado" : ph.situacao === "trabalha" ? `Hoje você trabalha das <b>${esc(ph.entrada)} às ${esc(ph.saida)}</b>${ph.almoco ? `, almoço às <b>${esc(ph.almoco)}</b>` : ""}` : `Hoje: <b>${esc(ROT[ph.situacao] || ph.texto || ph.situacao)}</b>`;
        const prox = []; for (let i = 0; i < 14; i++) { const d = new Date(h); d.setDate(d.getDate() + i); prox.push(d); }
        const folgas = [], plantoes = [];
        for (let i = 0; i < 45; i++) {
            const d = new Date(h); d.setDate(d.getDate() + i); const p = celula(c, d); if (!p) continue;
            const { feriado, obs } = infoDia(d);
            if (p.situacao === "folga" && !ehFds(d)) folgas.push(d);
            if (p.situacao === "trabalha" && (ehFds(d) || feriado)) plantoes.push({ d, p, feriado, obs });
        }
        const fer = est.ferias.filter(f => f.colaborador_id === c.id).sort((a, b) => a.inicio < b.inicio ? -1 : 1);
        const td = d => { const p = celula(c, d); const cl = `${d.getTime() === h.getTime() ? " hoje" : ""}${ehFds(d) ? " fds" : ""}`;
            if (!p) return `<td class="off${cl}">—</td>`;
            if (p.situacao === "trabalha") return `<td class="trab${cl}"><b>${esc(p.entrada)}–${esc(p.saida || "")}</b>${p.almoco ? `<small>almoço ${esc(p.almoco)}</small>` : ""}</td>`;
            return `<td class="${p.situacao}${cl}">${esc(ROT[p.situacao] || p.texto || p.situacao)}</td>`; };
        return `<div class="card"><div class="tit">Olá, ${esc(c.nome.split(" ")[0])} <span class="suave">${DIAS[h.getDay()]} ${dmy(h)}</span></div>
              <div style="font-size:1.05rem">${hojeTxt}</div>
              <div class="suave" style="margin-top:6px">${c.na_escala ? `Seu horário padrão: seg. a sex. ${esc(hhmm(c.entrada) || "?")} às ${esc(hhmm(c.saida) || "?")}${c.almoco ? ` · almoço ${esc(hhmm(c.almoco))}` : ""}` : "Sem horário nem dia fixo (fora da grade do 5x2)"}</div></div>
            <div class="card"><div class="tit">Meus próximos 14 dias</div><div class="tabwrap"><table class="grade"><thead><tr>${prox.map(d => `<th class="${d.getTime() === h.getTime() ? "hoje" : ""}${ehFds(d) ? " fds" : ""}">${DC[d.getDay()]} ${dm(d)}</th>`).join("")}</tr></thead><tbody><tr>${prox.map(td).join("")}</tr></tbody></table></div></div>
            <div class="grade2">
              <div class="card"><div class="tit">Minhas folgas de seg. a sex.</div>${folgas.length ? `<div class="chips">${folgas.map(d => `<span class="tag folga">${DC[d.getDay()]} ${dm(d)}</span>`).join("")}</div>` : '<div class="suave">Nenhuma nas próximas semanas</div>'}</div>
              <div class="card"><div class="tit">Fins de semana e feriados em que trabalho</div>${plantoes.length ? `<ul style="margin:0;padding-left:18px">${plantoes.map(x => `<li>${DIAS[x.d.getDay()]} ${dm(x.d)} — ${esc(x.p.entrada)} às ${esc(x.p.saida)}${x.feriado ? ` <span class="tag feriado">★ ${esc(x.feriado)}</span>` : ""}${x.obs ? ` <span class="tag obs">${esc(x.obs)}</span>` : ""}</li>`).join("")}</ul>` : '<div class="suave">Nenhum nas próximas semanas</div>'}</div>
              <div class="card"><div class="tit">Minhas férias</div>${fer.length ? fer.map(f => { const a = deIso(f.inicio), b = deIso(f.fim); return `<div>${dmy(a)} a ${dmy(b)} ${b < h ? '<span class="suave">(já foram)</span>' : a <= h ? '<span class="tag ferias">em férias</span>' : '<span class="tag ferias">programadas</span>'}</div>`; }).join("") : '<div class="suave">Sem férias lançadas</div>'}</div>
              ${!c.na_escala ? "" : `<div class="card"><div class="tit">Minha folha de ponto</div><div class="suave">A Folha de ponto do site (folha do mês, atestados e “Li e concordo”) entra aqui, filtrada para você, quando o folha_ponto.sql estiver no banco e a pasta das folhas configurada no robô.</div></div>`}
            </div>`;
    }

    function gradeMes(editar) {
        const ini = new Date(est.mes), fim = new Date(ini.getFullYear(), ini.getMonth() + 1, 0), h = hoje0();
        const pessoas = naEscala();
        const cls = d => `${d.getTime() === h.getTime() ? " hoje" : ""}${ehFds(d) ? " fds" : ""}`;
        let html = "";
        for (let s = segunda(ini); s <= fim; s.setDate(s.getDate() + 7)) {
            const ds = []; for (let i = 0; i < 7; i++) { const d = new Date(s); d.setDate(d.getDate() + i); ds.push(d); }
            const cab = ds.map(d => {
                const { feriado, obs } = infoDia(d); const n = pessoas.filter(c => { const p = celula(c, d); return p && p.situacao === "trabalha"; }).length;
                return `<th class="${cls(d)}" data-dia="${iso(d)}" style="${d.getMonth() !== ini.getMonth() ? "opacity:.45" : ""}">${DC[d.getDay()]} ${dm(d)}<small>${n} no COP</small>${feriado || obs ? `<span class="obs" title="${esc([feriado, obs].filter(Boolean).join(" — "))}">${esc(feriado || obs)}</span>` : ""}</th>`;
            }).join("");
            const corpo = pessoas.map(c => `<tr><td class="nome" data-colab="${c.id}">${esc(c.nome)}</td>${ds.map(d => {
                const p = celula(c, d); const at = `data-colab="${c.id}" data-dia="${iso(d)}"`; const ex = p && p.excecao ? " excecao" : ""; const op = d.getMonth() !== ini.getMonth() ? ' style="opacity:.45"' : "";
                if (!p) return `<td class="off${cls(d)}" ${at}${op}>—</td>`;
                if (p.situacao === "trabalha") return `<td class="trab${cls(d)}${ex}" ${at}${op}><b>${esc(p.entrada || "")}–${esc(p.saida || "")}</b>${p.almoco ? `<small>almoço ${esc(p.almoco)}</small>` : ""}</td>`;
                return `<td class="${p.situacao}${cls(d)}${ex}" ${at}${op}>${esc(ROT[p.situacao] || p.texto || p.situacao)}</td>`;
            }).join("")}</tr>`).join("");
            html += `<div class="suave" style="margin:12px 0 2px;font-weight:600">Semana de ${dm(ds[0])} a ${dmy(ds[6])}</div>
              <div class="tabwrap"><table class="grade${editar ? " editavel" : ""}"><thead><tr><th>Colaborador</th>${cab}</tr></thead><tbody>${corpo}</tbody></table></div>`;
        }
        return html;
    }

    // quem está no cadastro mas fora da grade (sem ponto/dia fixo, estagiárias): só a lista, para abrir o cadastro e as férias
    function foraDaGrade() {
        const f = est.colabs.filter(c => c.ativo && !c.na_escala).sort((a, b) => a.ordem - b.ordem);
        if (!f.length) return "";
        return `<div class="suave" style="margin:14px 0 4px;font-weight:600">Fora da grade (sem horário/dia fixo)</div><div class="chips">${f.map(c => {
            const fe = est.ferias.filter(x => x.colaborador_id === c.id && deIso(x.fim) >= hoje0()).map(x => `férias ${dm(deIso(x.inicio))} a ${dm(deIso(x.fim))}`).join(", ");
            return podeEditar() ? `<button class="chip" data-fora="${c.id}" style="cursor:pointer;border:0"><b>${esc(c.nome)}</b>${fe ? " · " + esc(fe) : ""}</button>` : `<span class="chip"><b>${esc(c.nome)}</b>${fe ? " · " + esc(fe) : ""}</span>`;
        }).join("")}</div>`;
    }

    function hojeNoCop() {
        const h = hoje0(), pessoas = naEscala();
        const trab = [], fora = [];
        pessoas.forEach(c => { const p = celula(c, h); if (!p) return; (p.situacao === "trabalha" ? trab : fora).push({ c, p }); });
        trab.sort((a, b) => (a.p.entrada || "").localeCompare(b.p.entrada || ""));
        const { feriado, obs } = infoDia(h);
        return `<div class="card"><div class="tit">No COP hoje — ${trab.length} pessoa${trab.length !== 1 ? "s" : ""} <span class="suave">${DIAS[h.getDay()]} ${dmy(h)}</span>${feriado ? ` <span class="tag feriado">★ ${esc(feriado)}</span>` : ""}${obs ? ` <span class="tag obs">${esc(obs)}</span>` : ""}</div>
            <div class="chips">${trab.map(x => `<span class="chip"><b>${esc(x.c.nome)}</b> ${esc(horarioTxt(x.p))}${x.p.almoco ? " · almoço " + esc(x.p.almoco) : ""}</span>`).join("") || '<span class="suave">Ninguém escalado hoje</span>'}</div>
            ${fora.length ? `<div class="fora">${fora.map(x => `<span class="tag ${x.p.situacao}">${esc(x.c.nome)}: ${esc((ROT[x.p.situacao] || x.p.texto || "").toLowerCase())}</span>`).join("")}</div>` : ""}</div>`;
    }

    async function render() {
        const ini = new Date(est.mes), fim = new Date(ini.getFullYear(), ini.getMonth() + 1, 0);
        const de = segunda(ini), ate = new Date(segunda(fim)); ate.setDate(ate.getDate() + 6);
        const h = hoje0(), ate45 = new Date(h); ate45.setDate(ate45.getDate() + 45);
        // período lido: o mês aberto (±1 semana) e, na aba Meu COP, hoje + 45 dias
        await carregarPeriodo(est.aba === "meu" ? (h < de ? h : de) : de, est.aba === "meu" ? (ate45 > ate ? ate45 : ate) : ate);
        const pessoa = podeEditar() && est.verComo ? est.colabs.find(c => c.id === est.verComo) : est.eu;
        const vercomo = podeEditar() ? `<div class="vercomo">Ver como: <select id="ecVerComo"><option value="">— escolha —</option>${est.colabs.filter(c => c.ativo).sort((a, b) => a.ordem - b.ordem).map(c => `<option value="${c.id}"${pessoa && pessoa.id === c.id ? " selected" : ""}>${esc(c.nome)}</option>`).join("")}</select><span class="suave" style="color:inherit">admin e editor veem qualquer colaborador</span></div>` : "";
        const abas = `<div class="abas"><button class="aba${est.aba === "meu" ? " ativa" : ""}" data-aba="meu">Meu COP</button><button class="aba${est.aba === "escala" ? " ativa" : ""}" data-aba="escala">Escala do COP</button></div>`;
        const teste = MOCK ? `<div class="faixa">Modo de teste (local): dados da importação da planilha, nada é gravado no banco.</div>` : "";
        let corpo;
        if (est.aba === "meu") corpo = `${vercomo}${meuCop(pessoa)}<h2 class="secao">Painel do COP</h2>${hojeNoCop()}`;
        else corpo = `${hojeNoCop()}<div class="card"><div class="tit">Escala de ${MESES[ini.getMonth()]} de ${ini.getFullYear()}
              <span class="nav"><button class="btn" id="ecPrev">‹</button><button class="btn" id="ecHoje">Hoje</button><button class="btn" id="ecNext">›</button><button class="btn" id="ecExportar" title="Baixa a escala do mês (abre no navegador; tem Baixar PDF e Baixar planilha)">⬇ Exportar escala</button>${podeEditar() ? '<button class="btn prim" id="ecNovo">+ Colaborador</button>' : ""}</span></div>
              <div class="suave">${podeEditar() ? "Clique no nome para o cadastro (horário padrão, login, férias), no dia para folga/horário, no cabeçalho do dia para feriado e observação." : "Só admin e editor alteram a escala."}${ini < INICIO_5X2 ? " Antes de 16/12/2026 só existem os plantões de fim de semana." : ""}</div>
              ${gradeMes(podeEditar())}${foraDaGrade()}</div>`;
        $("ecConteudo").innerHTML = teste + abas + corpo;
        document.querySelectorAll("[data-aba]").forEach(b => b.onclick = () => { est.aba = b.dataset.aba; render(); });
        if ($("ecVerComo")) $("ecVerComo").onchange = e => { est.verComo = Number(e.target.value) || null; render(); };
        if ($("ecPrev")) {
            $("ecPrev").onclick = () => { est.mes.setMonth(est.mes.getMonth() - 1); render(); };
            $("ecNext").onclick = () => { est.mes.setMonth(est.mes.getMonth() + 1); render(); };
            $("ecHoje").onclick = () => { est.mes = new Date(h.getFullYear(), h.getMonth(), 1); render(); };
            $("ecExportar").onclick = exportarMes;
        }
        if (podeEditar() && est.aba === "escala") {
            if ($("ecNovo")) $("ecNovo").onclick = () => modalColab(null);
            document.querySelectorAll(".editavel td[data-dia]").forEach(td => td.onclick = () => modalDia(Number(td.dataset.colab), deIso(td.dataset.dia)));
            document.querySelectorAll("[data-fora]").forEach(b => b.onclick = () => modalColab(Number(b.dataset.fora)));
            document.querySelectorAll(".editavel td.nome").forEach(td => td.onclick = () => modalColab(Number(td.dataset.colab)));
            document.querySelectorAll(".editavel th[data-dia]").forEach(th => th.onclick = () => modalInfoDia(deIso(th.dataset.dia)));
        }
        avisarAltura();
    }

    // ======================= exportar (22/12) =======================
    // Murillo: "na escala do meu setor nao está com a opção de exportar a escala". Mesmo jeito da escala técnica
    // (escala.html "Exportar escala"): baixa um HTML autônomo do mês aberto com "Baixar PDF" (imprimir) e, além disso,
    // "Baixar planilha" (CSV com ; e BOM, abre no Excel). Usa só o que já está carregado: nenhuma consulta a mais no banco.
    function textoCelula(p) {
        if (!p) return "—";
        if (p.situacao === "trabalha") return `${p.entrada || ""}–${p.saida || ""}${p.almoco ? ` (almoço ${p.almoco})` : ""}`;
        return ROT[p.situacao] || p.texto || p.situacao;
    }
    function baixar(nome, conteudo, tipo) {
        const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
        const a = document.createElement("a"); a.href = url; a.download = nome;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    function exportarMes() {
        const ini = new Date(est.mes), fim = new Date(ini.getFullYear(), ini.getMonth() + 1, 0);
        const pessoas = naEscala(), titulo = `Escala do COP — ${MESES[ini.getMonth()]} de ${ini.getFullYear()}`;
        const doMes = []; for (let d = new Date(ini); d <= fim; d.setDate(d.getDate() + 1)) doMes.push(new Date(d));
        // planilha: uma linha por colaborador, uma coluna por dia do mês
        const cq = t => `"${String(t).replace(/"/g, '""')}"`;
        const csv = "﻿" + [["Colaborador", ...doMes.map(d => `${DC[d.getDay()]} ${dmy(d)}`)].map(cq).join(";"),
            ...pessoas.map(c => [c.nome, ...doMes.map(d => textoCelula(celula(c, d)))].map(cq).join(";")),
            ["Feriado/observação", ...doMes.map(d => { const x = infoDia(d); return [x.feriado, x.obs].filter(Boolean).join(" — "); })].map(cq).join(";")].join("\r\n");
        // grade por semana (igual à tela, sem a edição)
        let semanas = "";
        for (let s = segunda(ini); s <= fim; s.setDate(s.getDate() + 7)) {
            const ds = []; for (let i = 0; i < 7; i++) { const d = new Date(s); d.setDate(d.getDate() + i); ds.push(d); }
            const fora = d => d.getMonth() !== ini.getMonth() ? " foram" : "";
            const cab = ds.map(d => { const { feriado, obs } = infoDia(d); const n = pessoas.filter(c => { const p = celula(c, d); return p && p.situacao === "trabalha"; }).length;
                return `<th class="${ehFds(d) ? "fds" : ""}${fora(d)}">${DC[d.getDay()]} ${dm(d)}<small>${n} no COP</small>${feriado || obs ? `<em>${esc([feriado, obs].filter(Boolean).join(" — "))}</em>` : ""}</th>`; }).join("");
            const corpo = pessoas.map(c => `<tr><td class="nome">${esc(c.nome)}</td>${ds.map(d => { const p = celula(c, d);
                const cl = (!p ? "off" : p.situacao === "trabalha" ? "trab" : p.situacao) + (ehFds(d) ? " fds" : "") + fora(d);
                if (p && p.situacao === "trabalha") return `<td class="${cl}"><b>${esc(p.entrada || "")}–${esc(p.saida || "")}</b>${p.almoco ? `<small>almoço ${esc(p.almoco)}</small>` : ""}</td>`;
                return `<td class="${cl}">${esc(textoCelula(p))}</td>`; }).join("")}</tr>`).join("");
            semanas += `<section class="semana"><h3>Semana de ${dm(ds[0])} a ${dmy(ds[6])}</h3><table><thead><tr><th class="nomec">Colaborador</th>${cab}</tr></thead><tbody>${corpo}</tbody></table></section>`;
        }
        const foraGrade = est.colabs.filter(c => c.ativo && !c.na_escala).sort((a, b) => a.ordem - b.ordem).map(c => {
            const fe = est.ferias.filter(x => x.colaborador_id === c.id && deIso(x.fim) >= ini && deIso(x.inicio) <= fim).map(x => `férias ${dm(deIso(x.inicio))} a ${dm(deIso(x.fim))}`).join(", ");
            return esc(c.nome) + (fe ? " · " + esc(fe) : ""); });
        const css = `*{box-sizing:border-box;font-family:"Segoe UI",Arial,sans-serif}body{margin:0;padding:20px;background:#eef1f6;color:#161d2b}
            .bar{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;background:#fff;border:1px solid #dfe4ec;border-radius:12px;padding:10px 14px;margin-bottom:18px}
            .bar span{font-size:12px;color:#6b768c}.bar button{border:0;border-radius:8px;padding:9px 16px;font-size:13px;font-weight:600;cursor:pointer;background:#173a68;color:#fff;margin-left:6px}
            h1{font-size:20px;margin:0 0 4px}.sub{font-size:12px;color:#6b768c;margin-bottom:14px}
            .semana{background:#fff;border:1px solid #dfe4ec;border-radius:12px;padding:10px 12px;margin-bottom:14px;break-inside:avoid}
            .semana h3{font-size:13px;margin:0 0 6px;color:#6b768c}table{width:100%;border-collapse:separate;border-spacing:3px;font-size:12px;table-layout:fixed}
            th{font-size:11px;color:#6b768c;padding:4px;text-align:center;vertical-align:top}th small{display:block;font-weight:400}th em{display:block;font-style:normal;color:#b45309;font-weight:700}
            th.nomec{text-align:left;width:150px}th.fds{background:#fff7ed;border-radius:6px}
            td{text-align:center;padding:5px 3px;border-radius:6px;background:#f7f8fb;color:#6b768c}td small{display:block;font-size:10px;color:#6b768c}
            td.nome{background:transparent;color:#161d2b;font-weight:600;text-align:left;white-space:nowrap}
            td.trab{background:#dbeafe;color:#161d2b}td.folga{background:#e2e8f0;color:#475569;font-weight:700}td.ferias{background:#d1fae5;color:#047857;font-weight:700}
            td.atestado{background:#fee2e2;color:#b91c1c;font-weight:700}td.outro{background:#cffafe;color:#0e7490;font-weight:700}td.off.fds{background:#fff7ed}
            .foram{opacity:.45}.fora{font-size:12px;color:#6b768c}
            @media print{body{background:#fff;padding:0}.no-print{display:none}.semana{border:0;padding:0}@page{size:A4 landscape;margin:10mm}}`;
        const csvB64 = btoa(unescape(encodeURIComponent(csv)));
        const nomeBase = `escala-cop_${ini.getFullYear()}-${z(ini.getMonth() + 1)}`;
        const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(titulo)}</title><style>${css}</style></head><body>
            <div class="bar no-print"><span>Imprime em A4 deitado · a planilha abre no Excel</span><div><button onclick="window.print()">Baixar PDF</button><button id="bxCsv">Baixar planilha</button></div></div>
            <h1>${esc(titulo)}</h1><div class="sub">Gerado em ${dmy(hoje0())} · COP Analytics</div>${semanas}
            ${foraGrade.length ? `<div class="fora"><b>Fora da grade (sem horário/dia fixo):</b> ${foraGrade.join(" · ")}</div>` : ""}
            <script>document.getElementById("bxCsv").onclick=function(){var b=atob("${csvB64}"),u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);
            var a=document.createElement("a");a.href=URL.createObjectURL(new Blob([u],{type:"text/csv;charset=utf-8"}));a.download="${nomeBase}.csv";document.body.appendChild(a);a.click();a.remove();};<\/script></body></html>`;
        baixar(nomeBase + ".html", html, "text/html;charset=utf-8");
    }

    // ======================= modais (mesmo jeito da escala técnica) =======================
    const sw = (id, rot, on) => `<div class="toggle-row"><label for="${id}">${rot}</label><label class="switch"><input type="checkbox" id="${id}"${on ? " checked" : ""}><span class="slider"></span></label></div>`;
    function abrirModal(html, salvar) {
        $("ecModal").innerHTML = `<div class="modal-overlay"><div class="modal">${html}<div class="modal-actions"><button class="btn" id="mCancelar">Cancelar</button><button class="btn prim" id="mSalvar">Salvar</button></div></div></div>`;
        // 16/12: dentro do iframe (que tem a altura da página toda) "position:fixed" centraliza a janela no meio do iframe,
        // longe de onde a pessoa está olhando; põe a janela na parte do iframe que está visível na tela
        if (EMBUTIDA) try {
            const r = window.frameElement.getBoundingClientRect(), vh = window.parent.innerHeight;
            const topo = Math.max(0, -r.top), alt = Math.max(300, vh - Math.max(0, r.top));
            const ov = document.querySelector("#ecModal .modal-overlay");
            Object.assign(ov.style, { position: "absolute", top: topo + "px", bottom: "auto", height: alt + "px" });
            ov.querySelector(".modal").style.maxHeight = Math.round(alt * 0.92) + "px";
        } catch { }
        const fechar = () => { $("ecModal").innerHTML = ""; };
        $("mCancelar").onclick = fechar;
        $("mSalvar").onclick = async () => { try { await salvar(); fechar(); await render(); } catch (e) { alert("Não salvou: " + (e.message || e)); } };
    }
    function modalDia(colabId, d) {
        const c = est.colabs.find(x => x.id === colabId), l = est.escala.get(iso(d) + "|" + colabId);
        const p = celula(c, d), util = !ehFds(d) && !infoDia(d).feriado;
        const sit = l ? l.situacao : null;
        abrirModal(`<h3>${esc(c.nome)}</h3><div class="sub suave">${DIAS[d.getDay()]} ${dmy(d)} · padrão: ${util ? `trabalha ${esc(hhmm(c.entrada))} às ${esc(hhmm(c.saida))}` : "não trabalha (fim de semana/feriado)"}</div>
            ${sw("mTrab", util ? "Horário diferente do padrão" : "Trabalha neste dia", sit === "trabalha")}
            <div class="field-row"><div class="field"><label>Início</label><input type="time" id="mIni" value="${esc(l && hhmm(l.entrada) || (p && p.entrada) || hhmm(c.entrada) || "")}"></div>
              <div class="field"><label>Fim</label><input type="time" id="mFim" value="${esc(l && hhmm(l.saida) || (p && p.saida) || hhmm(c.saida) || "")}"></div>
              <div class="field"><label>Almoço</label><input type="time" id="mAlm" value="${esc(l && hhmm(l.almoco) || (p && p.almoco) || hhmm(c.almoco) || "")}"></div></div>
            ${sw("mFolga", "Folga", sit === "folga")}${sw("mAtestado", "Atestado", sit === "atestado")}${sw("mFerias", "Férias (só este dia — período longo vai no cadastro)", sit === "ferias")}
            <div class="field"><label>Outra atividade (texto)</label><input type="text" id="mOutro" placeholder="ex.: curso, banco de horas" value="${esc(sit === "outro" ? l.texto : "")}"></div>
            <div class="suave">Tudo desligado = volta ao padrão do dia.</div>`, async () => {
            const chave = { data: iso(d), colaborador_id: colabId };
            const v = id => $(id).value || null;
            let linha = null;
            if ($("mFolga").checked) linha = { situacao: "folga" };
            else if ($("mAtestado").checked) linha = { situacao: "atestado" };
            else if ($("mFerias").checked) linha = { situacao: "ferias" };
            else if ($("mOutro").value.trim()) linha = { situacao: "outro", texto: $("mOutro").value.trim() };
            else if ($("mTrab").checked) linha = { situacao: "trabalha", entrada: v("mIni"), saida: v("mFim"), almoco: v("mAlm") };
            if (!linha) return gravar("cop_escala_dia", "apagar", null, chave);
            return gravar("cop_escala_dia", "salvar", Object.assign({ entrada: null, saida: null, almoco: null, texto: null }, linha), chave);
        });
    }
    function modalInfoDia(d) {
        const x = infoDia(d);
        abrirModal(`<h3>${DIAS[d.getDay()]} ${dmy(d)}</h3><div class="sub suave">Feriado e observação do dia (aparecem para todos)</div>
            <div class="field"><label>Feriado</label><input type="text" id="mFer" value="${esc(x.feriado)}" placeholder="ex.: Natal"></div>
            <div class="field"><label>Observação</label><input type="text" id="mObs" value="${esc(x.obs)}" placeholder="ex.: Natal - a confirmar"></div>
            <div class="suave">Em feriado, quem não for marcado como “trabalha” fica de folga.</div>`, async () => {
            const f = $("mFer").value.trim(), o = $("mObs").value.trim();
            if (!f && !o) return gravar("cop_dias", "apagar", null, { data: iso(d) });
            return gravar("cop_dias", "salvar", { feriado: f || null, observacao: o || null }, { data: iso(d) });
        });
    }
    function modalColab(id) {
        const c = id ? est.colabs.find(x => x.id === id) : { nome: "", apelido: "", entrada: "08:00", saida: "17:24", almoco: "12:00", ativo: true, na_escala: true, perfil_id: null, ordem: 500 };
        const fer = id ? est.ferias.filter(f => f.colaborador_id === id) : [];
        abrirModal(`<h3>${id ? esc(c.nome) : "Novo colaborador"}</h3><div class="sub suave">Cadastro e horário padrão de segunda a sexta</div>
            <div class="field"><label>Nome</label><input type="text" id="cNome" value="${esc(c.nome)}"></div>
            <div class="field"><label>Login no COP Analytics</label><select id="cPerfil"><option value="">— sem login —</option>${est.perfis.map(p => `<option value="${esc(p.id)}"${p.id === c.perfil_id ? " selected" : ""}>${esc(p.nome || p.id)}${p.papel ? " · " + esc(p.papel) : ""}</option>`).join("")}</select></div>
            <div class="field-row"><div class="field"><label>Entrada</label><input type="time" id="cEnt" value="${esc(hhmm(c.entrada) || "")}"></div><div class="field"><label>Saída</label><input type="time" id="cSai" value="${esc(hhmm(c.saida) || "")}"></div><div class="field"><label>Almoço</label><input type="time" id="cAlm" value="${esc(hhmm(c.almoco) || "")}"></div></div>
            ${sw("cEscala", "Entra na grade da escala", c.na_escala)}${sw("cAtivo", "Ativo no COP", c.ativo)}
            <div class="field"><label>Férias</label>${fer.map(f => `<div class="item-ferias">${dmy(deIso(f.inicio))} a ${dmy(deIso(f.fim))}<button data-tira="${f.id}">tirar</button></div>`).join("") || '<div class="suave">Nenhuma</div>'}
              <div class="field-row" style="margin-top:6px"><div class="field"><input type="date" id="cFerIni"></div><div class="field"><input type="date" id="cFerFim"></div></div></div>`, async () => {
            const linha = { nome: $("cNome").value.trim(), perfil_id: $("cPerfil").value || null, entrada: $("cEnt").value || null, saida: $("cSai").value || null,
                            almoco: $("cAlm").value || null, na_escala: $("cEscala").checked, ativo: $("cAtivo").checked };
            if (!linha.nome) throw new Error("falta o nome");
            if (id) await gravar("cop_colaboradores", "salvar", linha, { id });
            else await gravar("cop_colaboradores", "inserir", Object.assign({ ordem: 500 }, linha), {});
            const a = $("cFerIni").value, b = $("cFerFim").value;
            if (id && a && b) await gravar("cop_ferias", "inserir", { colaborador_id: id, inicio: a, fim: b }, {});
            if (!MOCK) { est.carregado = null; await carregarBase(); } else { est.colabs = est.mock.colaboradores; est.ferias = est.mock.ferias; }
        });
        document.querySelectorAll("[data-tira]").forEach(b => b.onclick = async () => {
            if (!confirm("Tirar estas férias?")) return;
            await gravar("cop_ferias", "apagar", null, { id: Number(b.dataset.tira) });
            if (!MOCK) await carregarBase(); else est.ferias = est.mock.ferias;
            $("ecModal").innerHTML = ""; render();
        });
    }

    async function iniciar() {
        try {
            await carregarBase();
            if (Q.get("aba") === "escala" || (!MOCK && !est.eu)) est.aba = "escala";   // 16/12: login sem vínculo (ex.: admin) abre direto na Escala do COP
            const m = Q.get("mes"); if (m && /^\d{4}-\d{2}$/.test(m)) est.mes = new Date(+m.slice(0, 4), +m.slice(5) - 1, 1);
            if (MOCK && Q.get("pessoa") && podeEditar()) est.verComo = est.eu && est.eu.id;
            await render();
        } catch (e) {
            $("ecConteudo").innerHTML = e.message === "login" ? `<div class="card">Entre no <a href="index.html">COP Analytics</a> para ver a escala.</div>`
                : `<div class="erro">Não consegui carregar a escala: ${esc(e.message || e)}</div>`;
            avisarAltura();
        }
    }
    window.addEventListener("resize", avisarAltura);
    iniciar();
})();
