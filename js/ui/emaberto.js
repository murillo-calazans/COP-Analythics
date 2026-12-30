// Agenda do dia › Em aberto (30/12/2026) — tela para agendar uma a uma.
// Murillo: "quero ter visão nessas ordens e conseguir agendar uma por uma, olhando as que estão em aberto, sem precisar fazer
// uma análise, ex: alguém pedindo ordem próximo de um bairro, vai ali olha o bairro e já joga para agendamento."
// Cidade → bairros (contagem, idade) → OS (assunto, situação, setor, idade, agenda atual, última mensagem) com mapa,
// "Próximas" (2 km pelo mapa; sem coordenada, o mesmo bairro) e "Agendar" (data, manhã/tarde, setor da lista, técnico opcional).
// O "Agendar" põe na fila (tabela agenda_pedidos, database/agenda_pedidos.sql); SÓ o Murillo confirma o envio ao robô
// (função agenda_confirmar, conferida no banco). O robô grava no IXC (contrato: previas\em-aberto-agendar\CONTRATO-agenda_pedidos.md).
// Dados: o mesmo arquivo de OS em aberto do R2 que a aba já lia (buscarOsPendentesCacheado) — nenhuma consulta nova pesada;
// do banco só a fila (linhas abertas + de hoje), ao abrir e depois de mexer; 30 s só enquanto o robô está executando.
// Substitui renderizarAgendaBacklog (agendabacklog.js: o montarBacklog/montarTodasAbertas continuam lá e são usados aqui).
(function () {
    const TABELA = "agenda_pedidos";
    const SETORES = [[7, "TÉCNICO INSTALAÇÃO"], [4, "TÉCNICO MANUTENÇÃO"], [73, "CONECT VELOZ"], [61, "TECHNOMAIS"], [59, "TÉCNICO INFRAESTRUTURA AMO"], [52, "CONTROLE DE OPERAÇÕES"]];
    const TERCEIRAS = /VELOZ|TECHNOMAIS|AZUL|INOVA|TERCEIRIZ/;
    const LEAFLET = { css: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css", js: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js" };
    const DIA = 86400000;
    const F = { cidade: "", bairro: "", busca: "", campo: true, semAg: true, prio: false, idade: 0, setor: "", assunto: "", perto: null, limite: 40 };
    const E = { os: null, fonte: null, geradoEm: null, carregando: false, erro: null, fila: [], filaErro: null, semTabela: false, aprovador: null, timer: null, modal: null, msg: "" };
    const esc = s => (typeof escaparHtml === "function" ? escaparHtml(s) : String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])));
    const norm = s => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
    const curtoAss = a => String(a || "").replace(/\s*\(\d+\)/g, "").trim();
    const idadeCls = d => d >= 15 ? "i2" : d >= 7 ? "i1" : "i0";
    const stCls = s => ({ "aberta": "st-aberta", "aguardando agendamento": "st-aguardando", "agendada": "st-agendada", "encaminhada": "st-encaminhada", "assumida": "st-assumida" }[String(s).toLowerCase()] || "");
    const dm = d => d ? new Date(d).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }) : "";
    const dmh = d => d ? new Date(d).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
    const km = (a, b) => { const r = x => x * Math.PI / 180, dLa = r(b.lat - a.lat), dLo = r(b.lon - a.lon);
        return 2 * 6371 * Math.asin(Math.sqrt(Math.sin(dLa / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLo / 2) ** 2)); };
    const $ = id => document.getElementById(id);
    const isoHoje = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
    const semTabela = e => /agenda_pedidos|agenda_confirmar|PGRST20[25]|42P01|42883/.test(`${e?.code || ""} ${e?.message || ""}`) && /exist|find|schema cache|not found|Could not/i.test(e?.message || "");

    function estilo() {
        if ($("estilo-emaberto")) return;
        const s = document.createElement("style"); s.id = "estilo-emaberto";
        s.textContent = `
#agendaAbertoConteudo .ea{display:flex;flex-direction:column;gap:12px;--ea-verde:#15803d;--ea-verde-bg:#e6f4ea;--ea-amar:#b45309;--ea-amar-bg:#fbecd6;--ea-verm:#b91c1c;--ea-verm-bg:#fde8e8;--ea-roxo:#7c3aed;--ea-roxo-bg:#efe7fd;--ea-cinza-bg:#eef1f6;--ea-prim-bg:#e6edfd}
html[data-tema="dark"] #agendaAbertoConteudo .ea{--ea-verde:#34d399;--ea-verde-bg:#143227;--ea-amar:#fbbf24;--ea-amar-bg:#3a2d12;--ea-verm:#f87171;--ea-verm-bg:#3a1a1a;--ea-roxo:#a78bfa;--ea-roxo-bg:#2a1f4a;--ea-cinza-bg:#1b2740;--ea-prim-bg:#15274a}
.ea-card{background:var(--cor-fundo-card);border:1px solid var(--cor-borda);border-radius:14px;padding:12px 14px}
.ea-filtros{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center}
.ea-busca{flex:1;min-width:240px;padding:8px 14px;border:1px solid var(--cor-borda);border-radius:999px;font:inherit;background:var(--cor-fundo);color:var(--cor-texto)}
.ea-sel{padding:6px 12px;border:1px solid var(--cor-borda);border-radius:999px;font:inherit;font-size:.86rem;background:var(--cor-fundo);color:var(--cor-texto);max-width:260px}
.ea-chip{border:1px solid var(--cor-borda);background:var(--cor-fundo-card);color:var(--cor-texto);border-radius:999px;padding:5px 11px;font:inherit;font-size:.84rem;cursor:pointer;white-space:nowrap}
.ea-chip.on{background:var(--cor-primaria);border-color:var(--cor-primaria);color:#fff;font-weight:600} .ea-chip small{opacity:.75}
.ea-cidades{display:flex;gap:6px;flex-wrap:wrap}
.ea-resumo{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:.88rem;align-items:center} .ea-resumo b{font-size:1.05rem}
.ea-suave{color:var(--cor-texto-suave)}
.ea-grade{display:grid;grid-template-columns:290px 1fr;gap:12px;align-items:start}
@media (max-width:900px){.ea-grade{grid-template-columns:1fr}}
.ea-bairros{position:sticky;top:8px;max-height:calc(100vh - 40px);overflow:auto;padding:6px}
.ea-bairro{display:grid;grid-template-columns:1fr auto;gap:2px 8px;padding:7px 10px;border-radius:10px;cursor:pointer;border:1px solid transparent}
.ea-bairro:hover{background:var(--cor-fundo)} .ea-bairro.on{background:var(--ea-prim-bg);border-color:var(--cor-primaria)}
.ea-bairro .n{font-weight:700;font-variant-numeric:tabular-nums;text-align:right}
.ea-bairro .info{grid-column:1/-1;display:flex;gap:6px;font-size:.74rem;color:var(--cor-texto-suave);align-items:center}
.ea-mini{display:flex;height:4px;border-radius:99px;overflow:hidden;background:var(--ea-cinza-bg);flex:1;max-width:90px} .ea-mini i{display:block;height:100%}
.ea-dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--ea-verm)}
.ea-idade{display:inline-block;padding:0 7px;border-radius:999px;font-size:.74rem;font-weight:600;font-variant-numeric:tabular-nums}
.ea-idade.i0{background:var(--ea-verde-bg);color:var(--ea-verde)} .ea-idade.i1{background:var(--ea-amar-bg);color:var(--ea-amar)} .ea-idade.i2{background:var(--ea-verm-bg);color:var(--ea-verm)}
.ea-mapa{height:280px;border-radius:12px;border:1px solid var(--cor-borda);margin-bottom:10px;z-index:1}
.ea-perto{display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:10px;background:var(--ea-roxo-bg);color:var(--ea-roxo);font-size:.86rem;margin-bottom:8px} .ea-perto button{margin-left:auto}
.ea-os{display:grid;grid-template-columns:90px 1fr auto;gap:2px 12px;padding:9px 4px;border-top:1px solid var(--cor-borda);align-items:start}
.ea-os:first-child{border-top:0} .ea-os.marcada{background:color-mix(in srgb,var(--cor-primaria) 6%,transparent)} .ea-os.na-fila{opacity:.6}
.ea-os a.id{color:var(--cor-primaria);font-weight:700;text-decoration:none;font-variant-numeric:tabular-nums}
.ea-os .cli{font-weight:600}
.ea-os .l2{grid-column:2;display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center;font-size:.8rem;color:var(--cor-texto-suave)}
.ea-os .msg{grid-column:2;font-size:.78rem;color:var(--cor-texto-suave);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:760px}
.ea-os .acoes{grid-row:1/span 3;grid-column:3;display:flex;flex-direction:column;gap:5px;align-items:stretch}
.ea-tag{display:inline-block;padding:1px 8px;border-radius:999px;font-size:.72rem;font-weight:600;background:var(--ea-cinza-bg);color:var(--cor-texto-suave)}
.ea-tag.st-aberta{background:#e0f2fe;color:#0369a1} .ea-tag.st-aguardando{background:var(--ea-amar-bg);color:var(--ea-amar)} .ea-tag.st-agendada{background:var(--ea-verde-bg);color:var(--ea-verde)}
.ea-tag.st-encaminhada{background:#fce7f1;color:#be185d} .ea-tag.st-assumida{background:var(--ea-roxo-bg);color:var(--ea-roxo)} .ea-tag.prio{background:var(--ea-verm);color:#fff} .ea-tag.terc{background:var(--ea-amar);color:#fff}
.ea-btn{border:1px solid var(--cor-borda);background:var(--cor-fundo-card);color:var(--cor-texto);border-radius:999px;padding:5px 12px;font:inherit;font-size:.84rem;cursor:pointer;white-space:nowrap}
.ea-btn:hover{border-color:var(--cor-primaria)} .ea-btn.prim{background:var(--cor-primaria);border-color:var(--cor-primaria);color:#fff;font-weight:600} .ea-btn.peq{padding:3px 10px;font-size:.78rem}
.ea-btn[disabled]{opacity:.5;cursor:not-allowed}
.ea-aviso{padding:8px 12px;border-radius:10px;font-size:.84rem} .ea-aviso.terc{background:var(--ea-amar-bg);color:var(--ea-amar);border:1px solid var(--ea-amar)}
.ea-aviso.prio{background:var(--ea-verm-bg);color:var(--ea-verm)} .ea-aviso.info{background:var(--ea-prim-bg);color:var(--cor-primaria)}
.ea-fundo{position:fixed;inset:0;z-index:4000;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;padding:16px}
.ea-modal{background:var(--cor-fundo-card);color:var(--cor-texto);border-radius:16px;padding:16px 18px;width:min(560px,100%);max-height:92vh;overflow:auto;display:flex;flex-direction:column;gap:10px;box-shadow:0 20px 50px rgba(0,0,0,.3)}
.ea-modal h3{margin:0;font-size:1.05rem} .ea-modal label{display:flex;flex-direction:column;gap:4px;font-size:.82rem;font-weight:600}
.ea-modal input,.ea-modal select,.ea-modal textarea{font:inherit;font-weight:400;font-size:.9rem;padding:7px 10px;border:1px solid var(--cor-borda);border-radius:10px;background:var(--cor-fundo);color:var(--cor-texto)}
.ea-modal textarea{min-height:54px;resize:vertical} .ea-duas{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.ea-rod{display:flex;justify-content:flex-end;gap:8px;align-items:center}
.ea-fila{position:fixed;right:16px;bottom:16px;z-index:3000;width:min(400px,calc(100vw - 32px));max-height:60vh;overflow:auto;background:var(--cor-fundo-card);color:var(--cor-texto);border:1px solid var(--cor-borda);border-radius:14px;box-shadow:0 10px 30px rgba(15,23,42,.18);padding:10px 12px}
.ea-fila-l{display:flex;gap:8px;align-items:center;font-size:.82rem;padding:4px 0;border-top:1px solid var(--cor-borda)}
.ea-fila-l .x{margin-left:auto;border:0;background:none;color:var(--cor-texto-suave);cursor:pointer;font-size:1rem}
.ea-fila-st{white-space:nowrap;font-size:.72rem;font-weight:600;padding:0 7px;border-radius:999px;background:var(--ea-cinza-bg)}
.ea-fila-st.feito{background:var(--ea-verde-bg);color:var(--ea-verde)} .ea-fila-st.erro,.ea-fila-st.pulado{background:var(--ea-verm-bg);color:var(--ea-verm)} .ea-fila-st.confirmado,.ea-fila-st.executando{background:var(--ea-prim-bg);color:var(--cor-primaria)}
`;
        document.head.appendChild(s);
    }

    // ---------- dados ----------
    function montar(linhas) {
        const todas = typeof montarTodasAbertas === "function" ? montarTodasAbertas(linhas) : { itens: [], eventosPorOs: {}, osInfo: {} };
        const extra = new Map();
        for (const l of linhas) {
            const r = l.dados || l, id = String(r["ID OS"] || "").trim(); if (!id) continue;
            let e = extra.get(id); if (!e) extra.set(id, e = { lat: null, lon: null, pri: "N", msg: "", msgData: null });
            const la = parseFloat(String(r.LATITUDE || "").replace(",", ".")), lo = parseFloat(String(r.LONGITUDE || "").replace(",", "."));
            if (la && lo && Math.abs(la) > 1 && Math.abs(lo) > 1) { e.lat = la; e.lon = lo; }
            if (r.PRIORIDADE) e.pri = r.PRIORIDADE;
            const d = typeof ixcDataBR === "function" ? ixcDataBR(r.DATA) : null, m = String(r.MENSAGEM || "").replace(/\s+/g, " ").trim();
            if (m && (!e.msgData || (d && d >= e.msgData)) && !/^(Ordem de servi|Status alterado|Agendamento alterado)/i.test(m)) { e.msg = m.slice(0, 200); e.msgData = d; }
        }
        const agora = Date.now(), campo = typeof Motor !== "undefined" && Motor.assuntoEhDeCampo ? Motor.assuntoEhDeCampo : () => true;
        E.fonte = { eventosPorOs: todas.eventosPorOs, osInfo: todas.osInfo };
        return todas.itens.map(o => { const e = extra.get(String(o.id)) || {}, st = String(o.status || "").toLowerCase();
            return { id: String(o.id), cli: o.cliente, cid: o.cidade || "—", bai: String(o.bairro || "").trim(), baiN: norm(o.bairro) || "SEM BAIRRO", ass: o.assunto, set: o.setor, st: o.status,
                ab: o.abertura, ag: o.agendamento, aguarda: o.aguardaCliente || null, idade: o.abertura ? Math.floor((agora - o.abertura) / DIA) : 0,
                lat: e.lat, lon: e.lon, msg: e.msg, msgData: e.msgData, campo: campo(o.assunto),
                prioridade: e.pri === "A" || e.pri === "C" || /\(369\)|NOVA TENTATIVA/i.test(o.assunto || ""), terceira: TERCEIRAS.test(norm(o.setor)),
                semAg: ["aberta", "aguardando agendamento", "encaminhada"].includes(st) }; });
    }
    async function carregar(forcar) {
        if (E.carregando) return; E.carregando = true; E.erro = null;
        try {
            if (forcar && typeof invalidarCacheOsPendentes === "function") invalidarCacheOsPendentes();
            const linhas = typeof buscarOsPendentesCacheado === "function" ? await buscarOsPendentesCacheado() : [];
            E.geradoEm = linhas.reduce((m, l) => l.capturado_em && (!m || l.capturado_em > m) ? l.capturado_em : m, null);
            E.os = montar(linhas);
        } catch (e) { E.erro = e.message || String(e); E.os = E.os || []; }
        finally { E.carregando = false; }
    }
    async function carregarFila() {
        if (typeof supabaseClient === "undefined") return;
        try {
            const hoje = isoHoje() + "T00:00:00-03:00";
            const { data, error } = await supabaseClient.from(TABELA)
                .select("id, os_id, cliente, bairro, cidade, dia, periodo, setor_id, setor_nome, tecnico, status, resultado, criado_por_nome, criado_em, prioridade")
                .or(`status.in.(fila,confirmado,executando),criado_em.gte.${hoje}`).order("criado_em", { ascending: true }).limit(200);
            if (error) throw error;
            E.fila = data || []; E.filaErro = null; E.semTabela = false;
        } catch (e) { if (semTabela(e)) { E.semTabela = true; E.fila = []; } else E.filaErro = e.message || String(e); }
        if (E.aprovador === null) {
            try { const { data } = await supabaseClient.rpc("ixc_meu_acesso"); E.aprovador = !!(data && data.aprovador); } catch { E.aprovador = false; }
        }
        vigiarFila();
    }
    function vigiarFila() {
        clearTimeout(E.timer);
        if (!E.fila.some(f => f.status === "confirmado" || f.status === "executando")) return;
        E.timer = setTimeout(async () => {
            if (!$("agendaAbertoConteudo") || $("agendaAbertoConteudo").hidden || document.hidden) { vigiarFila(); return; }
            await carregarFila(); desenhar();
        }, 30000);
    }
    const naFila = id => E.fila.some(f => f.os_id === id && ["fila", "confirmado", "executando"].includes(f.status));

    // ---------- tela ----------
    function base() {
        const q = norm(F.busca);
        return (E.os || []).filter(o => (!F.campo || o.campo) && (!F.semAg || o.semAg) && (!F.prio || o.prioridade) && o.idade >= F.idade
            && (!F.setor || o.set === F.setor) && (!F.assunto || curtoAss(o.ass) === F.assunto)
            && (!q || norm(`${o.id} ${o.cli} ${o.bai} ${o.ass}`).includes(q)));
    }
    function desenhar() {
        const alvo = $("agendaAbertoConteudo"); if (!alvo) return;
        estilo();
        if (!E.os) { alvo.innerHTML = `<div class="ixc-vazio"><p>Carregando o que está em aberto…</p></div>`; return; }
        const b = base();
        const cid = {}; b.forEach(o => cid[o.cid] = (cid[o.cid] || 0) + 1);
        const lc = Object.entries(cid).sort((x, y) => y[1] - x[1]);
        if (!F.cidade || !cid[F.cidade]) F.cidade = lc.length ? lc[0][0] : "";
        const naCid = b.filter(o => o.cid === F.cidade);
        const bm = new Map(); naCid.forEach(o => { const x = bm.get(o.baiN) || { nome: o.bai || "Sem bairro", n: 0, velha: 0, prio: 0, os: [] }; x.n++; x.velha = Math.max(x.velha, o.idade); x.prio += o.prioridade ? 1 : 0; x.os.push(o); bm.set(o.baiN, x); });
        const lb = [...bm.entries()].sort((x, y) => y[1].n - x[1].n || y[1].velha - x[1].velha);
        if (F.bairro && !bm.has(F.bairro)) F.bairro = "";
        const barra = os => { const t = os.length, g = k => os.filter(o => idadeCls(o.idade) === k).length;
            return `<span class="ea-mini">${[["i0", "var(--ea-verde)"], ["i1", "var(--ea-amar)"], ["i2", "var(--ea-verm)"]].map(([k, c]) => g(k) ? `<i style="width:${g(k) / t * 100}%;background:${c}"></i>` : "").join("")}</span>`; };
        let lista = F.bairro ? naCid.filter(o => o.baiN === F.bairro) : naCid;
        const ref = F.perto && (E.os || []).find(o => o.id === F.perto);
        let perto = "";
        if (ref) {
            if (ref.lat) { lista = b.filter(o => o.cid === ref.cid && o.lat && o.id !== ref.id).map(o => ({ ...o, dist: km(ref, o) })).filter(o => o.dist <= 2).sort((x, y) => x.dist - y.dist);
                perto = `<div class="ea-perto">📍 Perto da OS <b>${esc(ref.id)}</b> (${esc(ref.bai)}): <b>${lista.length}</b> OS a até 2 km <button type="button" class="ea-btn peq" data-ea-perto-sair>Voltar</button></div>`; }
            else { lista = b.filter(o => o.cid === ref.cid && o.baiN === ref.baiN && o.id !== ref.id);
                perto = `<div class="ea-perto">📍 OS <b>${esc(ref.id)}</b> sem coordenada no IXC: mesmo bairro (${esc(ref.bai)}): <b>${lista.length}</b> OS <button type="button" class="ea-btn peq" data-ea-perto-sair>Voltar</button></div>`; }
        } else lista = [...lista].sort((x, y) => (y.prioridade - x.prioridade) || y.idade - x.idade);
        const vis = lista.slice(0, F.limite);
        const set = {}, ass = {}; (E.os || []).filter(o => !F.campo || o.campo).forEach(o => { set[o.set || ""] = (set[o.set || ""] || 0) + 1; const a = curtoAss(o.ass); ass[a] = (ass[a] || 0) + 1; });
        const podeAgendar = !E.semTabela;
        alvo.innerHTML = `<div class="ea">
          ${E.erro ? `<div class="ea-aviso prio">Não consegui ler as OS em aberto: ${esc(E.erro)}</div>` : ""}
          ${E.semTabela ? `<div class="ea-aviso info">A fila de agendamento ainda não está ativa no banco (rodar database/agenda_pedidos.sql). Dá para olhar as OS; o botão Agendar fica desligado.</div>` : ""}
          ${E.msg ? `<div class="ea-aviso info">${esc(E.msg)}</div>` : ""}
          <div class="ea-card ea-filtros">
            <input class="ea-busca" data-ea-busca placeholder="Buscar bairro, cliente, OS ou assunto…" value="${esc(F.busca)}">
            <button type="button" class="ea-chip ${F.campo ? "on" : ""}" data-ea-tog="campo" title="Esconde auditoria, exclusão de acesso e outras que não vão para a rua">Só de campo</button>
            <button type="button" class="ea-chip ${F.semAg ? "on" : ""}" data-ea-tog="semAg" title="Abertas, aguardando agendamento e encaminhadas. Desligue para ver também as agendadas">Só sem agendamento</button>
            <button type="button" class="ea-chip ${F.prio ? "on" : ""}" data-ea-tog="prio">Prioridade</button>
            <span class="ea-suave" style="font-size:.8rem">Idade</span>
            ${[[0, "Todas"], [3, "3+ dias"], [7, "7+ dias"], [15, "15+ dias"]].map(([v, r]) => `<button type="button" class="ea-chip ${F.idade === v ? "on" : ""}" data-ea-idade="${v}">${r}</button>`).join("")}
            <select class="ea-sel" data-ea-setor><option value="">Todos os setores</option>${Object.entries(set).sort((a, b) => b[1] - a[1]).map(([s, n]) => `<option value="${esc(s)}" ${F.setor === s ? "selected" : ""}>${esc(s || "sem setor")} (${n})</option>`).join("")}</select>
            <select class="ea-sel" data-ea-assunto><option value="">Todos os assuntos</option>${Object.entries(ass).sort((a, b) => b[1] - a[1]).map(([s, n]) => `<option value="${esc(s)}" ${F.assunto === s ? "selected" : ""}>${esc(s)} (${n})</option>`).join("")}</select>
            <button type="button" class="ea-btn peq" data-ea-recarregar title="Ler de novo">↻</button>
          </div>
          <div class="ea-cidades">${lc.map(([c, n]) => `<button type="button" class="ea-chip ${F.cidade === c ? "on" : ""}" data-ea-cid="${esc(c)}">${esc(c)} <small>${n}</small></button>`).join("") || `<span class="ea-suave">Nenhuma OS com estes filtros.</span>`}</div>
          <div class="ea-card ea-resumo"><span><b>${naCid.length}</b> OS em ${esc(F.cidade || "—")}</span><span><b>${lb.length}</b> bairros</span>
            <span><b>${naCid.filter(o => o.idade >= 7).length}</b> com 7+ dias</span><span><b>${naCid.filter(o => o.prioridade).length}</b> prioridade</span>
            <span class="ea-suave">${naCid.filter(o => !o.lat).length} sem coordenada no IXC (só na lista)</span>
            <span class="ea-suave" style="margin-left:auto">${E.geradoEm ? "OS em aberto de " + dmh(E.geradoEm) + " · " : ""}ordem: prioridade, depois mais antiga</span></div>
          <div class="ea-grade">
            <div class="ea-card ea-bairros">
              <div class="ea-bairro ${!F.bairro ? "on" : ""}" data-ea-bai=""><span><b>Todos os bairros</b></span><span class="n">${naCid.length}</span><span class="info">${lb.length} bairros · ${esc(F.cidade)}</span></div>
              ${lb.map(([k, x]) => `<div class="ea-bairro ${F.bairro === k ? "on" : ""}" data-ea-bai="${esc(k)}"><span>${esc(x.nome)}</span><span class="n">${x.n}</span>
                <span class="info">${barra(x.os)} mais antiga <span class="ea-idade ${idadeCls(x.velha)}">${x.velha}d</span>${x.prio ? ` <span class="ea-dot" title="${x.prio} prioridade"></span>` : ""}</span></div>`).join("")}
            </div>
            <div class="ea-card" id="eaDireita"><div class="ea-mapa" id="eaMapa"></div>${perto}
              <div>${vis.map(o => { const f = naFila(o.id);
                return `<div class="ea-os ${ref && ref.id === o.id ? "marcada" : ""} ${f ? "na-fila" : ""}">
                  <a class="id" href="#" data-ea-abrir="${esc(o.id)}" title="Ver o histórico da OS">${esc(o.id)}</a>
                  <div><span class="cli">${esc(o.cli)}</span> <span class="ea-suave">· ${esc(o.bai)}</span>${o.dist != null ? ` <span class="ea-tag">${o.dist < 1 ? Math.round(o.dist * 1000) + " m" : o.dist.toFixed(1) + " km"}</span>` : ""}</div>
                  <div class="acoes"><button type="button" class="ea-btn ${f ? "" : "prim"} peq" data-ea-agendar="${esc(o.id)}" ${podeAgendar && !f ? "" : "disabled"}>${f ? "Na fila ✓" : "Agendar"}</button>
                    <button type="button" class="ea-btn peq" data-ea-perto="${esc(o.id)}" title="OS perto desta (2 km pelo mapa; sem coordenada, o mesmo bairro)">Próximas</button></div>
                  <div class="l2">${o.prioridade ? `<span class="ea-tag prio">Prioridade</span>` : ""}<span>${esc(curtoAss(o.ass))}</span><span class="ea-tag ${stCls(o.st)}">${esc(o.st)}</span><span class="ea-tag">${esc(o.set || "sem setor")}</span>
                    <span class="ea-idade ${idadeCls(o.idade)}" title="Aberta em ${o.ab ? new Date(o.ab).toLocaleDateString("pt-BR") : "—"}">${o.idade} dia${o.idade === 1 ? "" : "s"}</span>
                    ${o.ag ? `<span class="${o.terceira ? "ea-tag terc" : ""}">${o.terceira ? "⚠ " : ""}agendada ${dmh(o.ag)}${o.terceira ? " · " + esc(o.set) : ""}</span>` : ""}
                    ${o.aguarda ? `<span class="ea-tag st-aguardando">cliente pediu ${dm(o.aguarda)}</span>` : ""}</div>
                  ${o.msg ? `<div class="msg" title="${esc(o.msg)}">💬 ${o.msgData ? dm(o.msgData) + " — " : ""}${esc(o.msg)}</div>` : ""}
                </div>`; }).join("") || `<div class="ea-suave" style="padding:12px">Nenhuma OS com estes filtros.</div>`}
              ${lista.length > F.limite ? `<div style="text-align:center;padding:10px"><button type="button" class="ea-btn" data-ea-mais>Mostrar mais (${lista.length - F.limite})</button></div>` : ""}</div>
            </div>
          </div>
        </div>`;
        desenharMapa(ref ? [ref, ...lista] : lista, ref);
        desenharFila();
        ligar(alvo);
    }

    // ---------- mapa (Leaflet, o mesmo do Mapa de calor; carregado só aqui) ----------
    let mapa = null, camada = null, carregandoL = null;
    function leaflet() {
        if (window.L && window.L.map) return Promise.resolve();
        if (carregandoL) return carregandoL;
        carregandoL = new Promise((ok, er) => {
            if (!document.querySelector(`link[href="${LEAFLET.css}"]`)) { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = LEAFLET.css; document.head.appendChild(l); }
            const s = document.createElement("script"); s.src = LEAFLET.js; s.onload = ok; s.onerror = () => { carregandoL = null; er(new Error("sem mapa")); }; document.head.appendChild(s);
        });
        return carregandoL;
    }
    async function desenharMapa(lista, ref) {
        const el = $("eaMapa"); if (!el) return;
        try { await leaflet(); } catch { el.innerHTML = `<div class="ea-suave" style="padding:20px">Mapa indisponível agora.</div>`; return; }
        if (!$("eaMapa")) return;
        if (mapa) { try { mapa.remove(); } catch { } }
        mapa = L.map("eaMapa"); L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: "© OpenStreetMap" }).addTo(mapa);
        camada = L.layerGroup().addTo(mapa);
        const pts = lista.filter(o => o.lat).slice(0, 600);
        const cor = o => o.prioridade ? "#b91c1c" : o.idade >= 15 ? "#dc2626" : o.idade >= 7 ? "#d97706" : "#16a34a";
        pts.forEach(o => { const eRef = ref && ref.id === o.id;
            L.circleMarker([o.lat, o.lon], { radius: eRef ? 9 : 6, color: eRef ? "#7c3aed" : "#fff", weight: 2, fillColor: eRef ? "#7c3aed" : cor(o), fillOpacity: .9 })
                .bindTooltip(`<b>${esc(o.id)}</b> ${esc(o.cli)}<br>${esc(o.bai)} · ${esc(curtoAss(o.ass))} · ${o.idade}d`).addTo(camada)
                .on("click", () => document.querySelector(`[data-ea-agendar="${o.id}"]`)?.closest(".ea-os")?.scrollIntoView({ behavior: "smooth", block: "center" })); });
        if (ref && ref.lat) L.circle([ref.lat, ref.lon], { radius: 2000, color: "#7c3aed", weight: 1, fillOpacity: .04 }).addTo(camada);
        if (pts.length) mapa.fitBounds(L.latLngBounds(pts.map(o => [o.lat, o.lon])).pad(.15), { maxZoom: 16 });
        else mapa.setView([-22.3, -42.5], 8);
        setTimeout(() => mapa && mapa.invalidateSize(), 60);
    }

    // ---------- agendar ----------
    function proxUtil() { const d = new Date(); d.setDate(d.getDate() + 1); if (d.getDay() === 0) d.setDate(d.getDate() + 1); return d.toLocaleDateString("sv-SE"); }
    function sugerirSetor(o) { const a = norm(o.ass); return /INSTALA|TRANSFER|MUDANCA DE ENDERECO/.test(a) ? 7 : /INFRA|ROTA ALARMADA|ROMPIMENTO/.test(a) ? 59 : 4; }
    function abrirAgendar(id) {
        const o = (E.os || []).find(x => x.id === id); if (!o) return;
        const fundo = document.createElement("div"); fundo.className = "ea-fundo";
        const sug = sugerirSetor(o);
        fundo.innerHTML = `<div class="ea-modal" role="dialog" aria-label="Agendar OS ${esc(o.id)}">
            <h3>Agendar OS ${esc(o.id)}</h3>
            <div class="ea-suave" style="font-size:.86rem">${esc(o.cli)} · ${esc(o.bai)}, ${esc(o.cid)}<br>${esc(curtoAss(o.ass))} · <span class="ea-tag ${stCls(o.st)}">${esc(o.st)}</span> · setor ${esc(o.set || "—")} · ${o.idade} dias</div>
            ${o.prioridade ? `<div class="ea-aviso prio"><b>Prioridade</b> (nova tentativa / prioridade no IXC): agendar o quanto antes.</div>` : ""}
            ${o.ag && o.terceira ? `<div class="ea-aviso terc"><b>Atenção:</b> já está agendada para <b>${esc(o.set)}</b> em ${dmh(o.ag)}. Agendar aqui tira da terceira.
                <label style="flex-direction:row;gap:6px;align-items:center;margin-top:6px;font-weight:600"><input type="checkbox" data-ciente> Estou ciente, agendar mesmo assim</label></div>`
              : o.ag ? `<div class="ea-aviso info">Já tem agendamento em ${dmh(o.ag)} — vira reagendamento.</div>` : ""}
            ${o.aguarda ? `<div class="ea-aviso info">Cliente pediu ${new Date(o.aguarda).toLocaleDateString("pt-BR")}.</div>` : ""}
            <div class="ea-duas"><label>Data<input type="date" data-dia min="${isoHoje()}" value="${o.aguarda ? new Date(o.aguarda).toLocaleDateString("sv-SE") : proxUtil()}"></label>
              <label>Período<select data-per><option value="manha">Manhã (8h–12h)</option><option value="tarde">Tarde (13h–18h)</option></select></label></div>
            <div class="ea-duas"><label>Setor<select data-setor>${SETORES.map(([v, n]) => `<option value="${v}" ${v === sug ? "selected" : ""}>${n}</option>`).join("")}</select></label>
              <label>Técnico (opcional)<input data-tec maxlength="80" placeholder="Vazio: o setor distribui"></label></div>
            <label>Mensagem na OS<textarea data-msg maxlength="500">AGENDADO PELO COP. FAZER CONTATO ANTES DE IR</textarea></label>
            <div class="ea-suave" style="font-size:.78rem">Vai para a <b>fila de agendamento</b>. Só o Murillo confirma o envio; aí o robô confere a OS ao vivo (não finalizada, não em campo, não segurada) e grava no IXC.</div>
            <div class="ea-rod"><span class="ea-suave" data-erro style="margin-right:auto;font-size:.82rem"></span><button type="button" class="ea-btn" data-cancelar>Cancelar</button><button type="button" class="ea-btn prim" data-salvar>Pôr na fila</button></div>
          </div>`;
        document.body.appendChild(fundo);
        const fechar = () => fundo.remove();
        fundo.addEventListener("click", e => { if (e.target === fundo) fechar(); });
        fundo.querySelector("[data-cancelar]").onclick = fechar;
        fundo.querySelector("[data-salvar]").onclick = async e => {
            const erro = fundo.querySelector("[data-erro]"), q = s => fundo.querySelector(s);
            if (o.ag && o.terceira && !q("[data-ciente]").checked) { erro.textContent = "Marque que está ciente da terceira."; return; }
            const dia = q("[data-dia]").value; if (!dia || dia < isoHoje()) { erro.textContent = "Escolha uma data de hoje em diante."; return; }
            const msg = q("[data-msg]").value.trim(); if (msg.length < 3) { erro.textContent = "Escreva a mensagem."; return; }
            const setorId = +q("[data-setor]").value;
            e.currentTarget.disabled = true;
            let nome = null; try { const { data } = await supabaseClient.auth.getUser(); nome = (typeof APP !== "undefined" && APP?.perfil?.nome) || data?.user?.email || null; } catch { }
            const { error } = await supabaseClient.from(TABELA).insert({
                os_id: o.id, cliente: String(o.cli || "").slice(0, 160), cidade: String(o.cid || "").slice(0, 80), bairro: String(o.bai || "").slice(0, 120), assunto: String(o.ass || "").slice(0, 160),
                setor_atual: String(o.set || "").slice(0, 80) || null, agenda_atual: o.ag ? new Date(o.ag).toISOString() : null,
                dia, periodo: q("[data-per]").value, setor_id: setorId, setor_nome: (SETORES.find(s => s[0] === setorId) || [, ""])[1],
                tecnico: q("[data-tec]").value.trim() || null, mensagem: msg, prioridade: !!o.prioridade, ciente_terceira: !!(o.ag && o.terceira), criado_por_nome: nome });
            if (error) { e.currentTarget.disabled = false; erro.textContent = /um_aberto|duplicate/i.test(error.message) ? "Esta OS já está na fila." : "Não salvou: " + error.message; return; }
            fechar(); await carregarFila(); desenhar();
        };
    }
    function desenharFila() {
        let el = $("eaFila");
        const abertas = E.fila.filter(f => ["fila", "confirmado", "executando"].includes(f.status));
        const hoje = E.fila.filter(f => !["fila", "confirmado", "executando", "cancelado"].includes(f.status));
        if (!$("agendaAbertoConteudo") || $("agendaAbertoConteudo").hidden || (!abertas.length && !hoje.length)) { if (el) el.remove(); return; }
        if (!el) { el = document.createElement("div"); el.id = "eaFila"; document.body.appendChild(el); }
        const naFilaN = abertas.filter(f => f.status === "fila");
        const ST = { fila: "na fila", confirmado: "enviado", executando: "robô agendando", feito: "agendada", pulado: "pulada", erro: "erro" };
        el.innerHTML = `<div class="ea-fila"><b>Fila de agendamento</b> <span class="ea-suave" style="font-size:.8rem">${naFilaN.length} na fila${hoje.length ? ` · ${hoje.length} processada(s) hoje` : ""}</span>
            ${[...abertas, ...hoje.slice(-8)].map(f => `<div class="ea-fila-l" title="${esc(f.resultado || "")}"><b>${esc(f.os_id)}</b>
              <span class="ea-suave">${esc(f.bairro || "")} · ${dm(f.dia + "T12:00:00")} ${f.periodo === "manha" ? "manhã" : "tarde"} · ${esc(f.tecnico || f.setor_nome)}</span>
              <span class="ea-fila-st ${f.status}">${ST[f.status] || f.status}</span>
              ${f.status === "fila" ? `<button type="button" class="x" data-ea-tirar="${f.id}" title="Tirar da fila">×</button>` : ""}</div>`).join("")}
            ${naFilaN.length ? (E.aprovador ? `<div class="ea-rod" style="margin-top:8px"><span class="ea-suave" data-ea-fila-msg style="font-size:.78rem;margin-right:auto"></span><button type="button" class="ea-btn prim" data-ea-enviar>Confirmar e enviar ao robô (${naFilaN.length})</button></div>`
                : `<div class="ea-suave" style="font-size:.78rem;margin-top:6px">🔒 Só o Murillo confirma o envio ao robô.</div>`) : ""}
          </div>`;
        el.querySelectorAll("[data-ea-tirar]").forEach(b => b.onclick = async () => {
            b.disabled = true;
            const { error } = await supabaseClient.from(TABELA).update({ status: "cancelado" }).eq("id", +b.dataset.eaTirar).eq("status", "fila");
            if (error) alert("Não tirou: " + error.message);
            await carregarFila(); desenhar();
        });
        const env = el.querySelector("[data-ea-enviar]");
        if (env) env.onclick = async () => {
            if (!confirm(`Enviar ${naFilaN.length} agendamento(s) ao robô?\n\n${naFilaN.map(f => `${f.os_id} — ${dm(f.dia + "T12:00:00")} ${f.periodo === "manha" ? "manhã" : "tarde"} — ${f.tecnico || f.setor_nome}`).join("\n")}`)) return;
            env.disabled = true;
            const { data, error } = await supabaseClient.rpc("agenda_confirmar", { p_ids: naFilaN.map(f => f.id) });
            if (error) { el.querySelector("[data-ea-fila-msg]").textContent = "Não enviou: " + error.message; env.disabled = false; return; }
            E.msg = `Enviado ao robô: ${data && data.n} agendamento(s). Esta tela atualiza sozinha enquanto ele trabalha.`;
            setTimeout(() => { E.msg = ""; }, 20000);
            await carregarFila(); desenhar();
        };
    }

    function ligar(alvo) {
        const on = (sel, fn, ev = "click") => alvo.querySelectorAll(sel).forEach(el => el.addEventListener(ev, fn));
        on("[data-ea-cid]", e => { F.cidade = e.currentTarget.dataset.eaCid; F.bairro = ""; F.perto = null; F.limite = 40; desenhar(); });
        on("[data-ea-bai]", e => { F.bairro = e.currentTarget.dataset.eaBai; F.perto = null; F.limite = 40; desenhar(); $("eaDireita")?.scrollIntoView({ block: "start", behavior: "smooth" }); });
        on("[data-ea-tog]", e => { const k = e.currentTarget.dataset.eaTog; F[k] = !F[k]; F.bairro = ""; desenhar(); });
        on("[data-ea-idade]", e => { F.idade = +e.currentTarget.dataset.eaIdade; desenhar(); });
        on("[data-ea-setor]", e => { F.setor = e.target.value; desenhar(); }, "change");
        on("[data-ea-assunto]", e => { F.assunto = e.target.value; desenhar(); }, "change");
        on("[data-ea-agendar]", e => abrirAgendar(e.currentTarget.dataset.eaAgendar));
        on("[data-ea-perto]", e => { F.perto = e.currentTarget.dataset.eaPerto; desenhar(); });
        on("[data-ea-perto-sair]", () => { F.perto = null; desenhar(); });
        on("[data-ea-mais]", () => { F.limite += 60; desenhar(); });
        on("[data-ea-abrir]", e => { e.preventDefault(); if (typeof abrirTimelineIxc === "function") abrirTimelineIxc(e.currentTarget.dataset.eaAbrir, E.fonte); });
        on("[data-ea-recarregar]", async () => { await Promise.all([carregar(true), carregarFila()]); desenhar(); });
        const busca = alvo.querySelector("[data-ea-busca]"); let t;
        if (busca) busca.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { F.busca = busca.value; F.bairro = ""; const pos = busca.selectionStart; desenhar();
            const n = $("agendaAbertoConteudo")?.querySelector("[data-ea-busca]"); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }, 250); });
    }

    async function renderizarEmAberto(forcar = false) {
        const alvo = $("agendaAbertoConteudo"); if (!alvo) return;
        estilo();
        if (!E.os || forcar) { desenhar(); await Promise.all([carregar(forcar), carregarFila()]); }
        else carregarFila().then(desenhar);
        desenhar();
    }
    // troca a tela "Em aberto" (agendaixc.js chama renderizarAgendaBacklog ao abrir a sub-aba)
    if (typeof renderizarAgendaBacklog === "function") window._renderizarAgendaBacklogAntigo = renderizarAgendaBacklog;
    window.renderizarAgendaBacklog = renderizarEmAberto;
    try { renderizarAgendaBacklog = renderizarEmAberto; } catch { }
    // a fila flutuante some quando sai da sub-aba
    document.addEventListener("click", e => { if (e.target.closest && e.target.closest("[data-aba-agenda],[data-secao]")) setTimeout(desenharFila, 50); }, true);
    window.EmAberto = { renderizar: renderizarEmAberto, _estado: () => ({ F, E }) };
})();
