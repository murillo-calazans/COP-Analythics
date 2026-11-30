// COP > Tarefas (30/11/2026)
// Admin e editor designam tarefas para os colaboradores; cada um vê só as suas e marca
// "em andamento" ou "concluída" (com retorno). Banco: tabela tarefas + funções tarefa_mudar_status
// e tarefas_pessoas (database/tarefas.sql). O selo na aba mostra quantas tarefas abertas a pessoa tem.
(function () {
    const T = { aba: null, lista: null, pessoas: null, erro: null, carregando: false, filtroResp: "", filtroStatus: "abertas", busca: "", form: false, retornoAberto: null, timer: null };
    const esc = s => (typeof escaparHtml === "function" ? escaparHtml(s) : String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])));
    const $ = id => document.getElementById(id);
    const gestor = () => typeof podeEditarOperacao === "function" && podeEditarOperacao();
    const eu = () => APP?.usuario?.id;
    const OBS_MAX = 500;
    const ST = { pendente: ["Pendente", "pend"], andamento: ["Em andamento", "and"], concluida: ["Concluída", "ok"], cancelada: ["Cancelada", "canc"] };
    const PRI = { alta: "Alta", normal: "Normal", baixa: "Baixa" };
    const hojeIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    const dataBR = iso => iso ? iso.slice(0, 10).split("-").reverse().join("/") : "";
    const quando = ts => ts ? new Date(ts).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
    const atrasada = t => t.prazo && t.prazo < hojeIso() && (t.status === "pendente" || t.status === "andamento");
    const aberta = t => t.status === "pendente" || t.status === "andamento";
    const semTabela = e => /tarefas|PGRST20[25]|42P01|42883/.test(`${e?.code || ""} ${e?.message || ""}`) && /exist|find|schema cache|not found/i.test(e?.message || "");

    function estilo() {
        if ($("estilo-tarefas")) return;
        const s = document.createElement("style");
        s.id = "estilo-tarefas";
        s.textContent = `
#tarefasConteudo{display:flex;flex-direction:column;gap:14px}
.tf-topo{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}
.tf-abas{display:flex;gap:6px;flex-wrap:wrap}
.tf-abas button,.tf-btn{border:1px solid var(--cor-borda);background:var(--cor-fundo-card);color:var(--cor-texto);border-radius:999px;padding:7px 15px;font:inherit;font-size:.88rem;cursor:pointer}
.tf-abas button.on{background:var(--cor-primaria);border-color:var(--cor-primaria);color:#fff;font-weight:600}
.tf-btn.prim{background:var(--cor-primaria);border-color:var(--cor-primaria);color:#fff;font-weight:600}
.tf-btn.ok{border-color:#16a34a;color:#15803d} .tf-btn.and{border-color:#2563eb;color:#1d4ed8} .tf-btn.perigo{border-color:#dc2626;color:#b91c1c}
.tf-btn:disabled{opacity:.55;cursor:default}
.tf-btn.peq{padding:4px 11px;font-size:.8rem}
.tf-card{border:1px solid var(--cor-borda);border-radius:16px;background:var(--cor-fundo-card);padding:14px 16px}
.tf-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px}
.tf-kpi{border:1px solid var(--cor-borda);border-radius:14px;background:var(--cor-fundo-card);padding:12px 16px}
.tf-kpi span{display:block;font-size:.8rem;color:var(--cor-texto-suave)} .tf-kpi b{font-size:1.5rem}
.tf-kpi.alerta b{color:#dc2626} .tf-kpi.and b{color:#2563eb} .tf-kpi.ok b{color:#16a34a}
.tf-colunas{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;align-items:start}
.tf-col h3{margin:0 0 10px;font-size:1rem;display:flex;align-items:center;gap:8px}
.tf-col h3 .n{font-size:.78rem;padding:1px 9px;border-radius:999px;background:var(--cor-fundo);border:1px solid var(--cor-borda)}
.tf-item{border:1px solid var(--cor-borda);border-left:4px solid #94a3b8;border-radius:12px;padding:11px 13px;margin-bottom:10px;background:var(--cor-fundo-card)}
.tf-item.pri-alta{border-left-color:#dc2626} .tf-item.pri-normal{border-left-color:#2563eb} .tf-item.pri-baixa{border-left-color:#94a3b8}
.tf-item.st-concluida{opacity:.75}
.tf-tit{font-weight:700;font-size:.95rem;line-height:1.3}
.tf-desc{font-size:.85rem;margin-top:5px;white-space:pre-wrap;color:var(--cor-texto)}
.tf-meta{display:flex;flex-wrap:wrap;gap:5px 10px;font-size:.76rem;color:var(--cor-texto-suave);margin-top:7px}
.tf-meta .atras{color:#dc2626;font-weight:700}
.tf-ret{font-size:.8rem;margin-top:7px;padding:6px 9px;border-radius:8px;background:var(--cor-fundo);border:1px dashed var(--cor-borda)}
.tf-acoes{display:flex;flex-wrap:wrap;gap:6px;margin-top:9px}
.tf-pill{display:inline-block;padding:2px 9px;border-radius:999px;font-size:.74rem;font-weight:600;white-space:nowrap}
.tf-pill.pend{background:#f1f5f9;color:#475569} .tf-pill.and{background:#dbeafe;color:#1d4ed8} .tf-pill.ok{background:#dcfce7;color:#15803d} .tf-pill.canc{background:#fee2e2;color:#b91c1c}
.tf-pill.alta{background:#fee2e2;color:#b91c1c}
.tf-form{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.tf-form label{display:flex;flex-direction:column;gap:5px;font-size:.84rem;font-weight:600}
.tf-form input,.tf-form select,.tf-form textarea,.tf-ret-box textarea,.tf-filtros input,.tf-filtros select{font:inherit;font-weight:400;font-size:.9rem;padding:8px 11px;border:1px solid var(--cor-borda);border-radius:10px;background:var(--cor-fundo);color:var(--cor-texto)}
.tf-form textarea{min-height:80px;resize:vertical}
.tf-form .lg{grid-column:1/-1}
.tf-pessoas{max-height:210px;overflow:auto;border:1px solid var(--cor-borda);border-radius:10px;padding:6px 8px;display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:2px 10px}
.tf-pessoas label{flex-direction:row;align-items:center;gap:7px;font-weight:400;padding:3px 2px;cursor:pointer}
.tf-pessoas small{color:var(--cor-texto-suave)}
.tf-form-acoes{grid-column:1/-1;display:flex;gap:8px;justify-content:flex-end;align-items:center}
.tf-ret-box{display:flex;flex-direction:column;gap:6px;margin-top:9px}
.tf-ret-box textarea{min-height:54px;resize:vertical}
.tf-filtros{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px}
.tf-filtros input{flex:1;min-width:180px;border-radius:999px}
.tf-tab-wrap{overflow-x:auto}
.tf-tab{width:100%;border-collapse:collapse;font-size:.86rem}
.tf-tab th{text-align:left;font-size:.76rem;color:var(--cor-texto-suave);font-weight:600;padding:7px 8px;border-bottom:1px solid var(--cor-borda);white-space:nowrap}
.tf-tab td{padding:8px;border-bottom:1px solid var(--cor-borda);vertical-align:top}
.tf-suave{color:var(--cor-texto-suave);font-size:.8rem}
.tf-vazio{text-align:center;color:var(--cor-texto-suave);padding:22px}
.tf-aviso{padding:10px 14px;border-radius:12px;background:#fef3c7;color:#92400e;font-size:.88rem}
.tf-aviso.erro{background:#fee2e2;color:#b91c1c}
html[data-tema="dark"] .tf-aviso{background:#422006;color:#fde68a}
.tf-selo{margin-left:6px;background:#dc2626;color:#fff;font-size:11px;font-weight:700;padding:1px 7px;border-radius:999px}
@media (max-width:640px){.tf-form{grid-template-columns:1fr}}
`;
        document.head.appendChild(s);
    }

    async function carregar() {
        T.carregando = true; T.erro = null;
        try {
            let q = supabaseClient.from("tarefas").select("*").order("criado_em", { ascending: false }).limit(1000);
            if (!gestor()) q = q.eq("responsavel_id", eu());
            const { data, error } = await q;
            if (error) throw error;
            T.lista = data || [];
            if (gestor() && !T.pessoas) {
                const r = await supabaseClient.rpc("tarefas_pessoas");
                if (r.error) throw r.error;
                T.pessoas = r.data || [];
            }
        } catch (e) {
            console.error("Tarefas:", e);
            T.erro = semTabela(e) ? "O banco ainda não tem a tabela de tarefas — rodar database/tarefas.sql no SQL Editor do Supabase." : (e.message || String(e));
            T.lista = T.lista || [];
        } finally {
            T.carregando = false;
            atualizarSelo();
            document.dispatchEvent(new CustomEvent("tarefas-atualizadas"));   // quadro de notificações (notificacoes.js)
        }
    }
    // 30/11: as minhas tarefas em aberto, para o quadro de notificações do canto
    window.tarefasMinhasAbertas = () => (T.lista || []).filter(t => t.responsavel_id === eu() && aberta(t))
        .sort((a, b) => (atrasada(b) - atrasada(a)) || String(a.prazo || "9999").localeCompare(String(b.prazo || "9999")));
    window.tarefaAtrasada = atrasada;

    function atualizarSelo() {
        const n = (T.lista || []).filter(t => t.responsavel_id === eu() && aberta(t)).length;
        document.querySelectorAll('[data-secao="tarefas"]').forEach(b => {
            let s = b.querySelector(".tf-selo");
            if (!n) { if (s) s.remove(); return; }
            if (!s) { s = document.createElement("span"); s.className = "tf-selo"; b.appendChild(s); }
            s.textContent = n;
            s.title = `${n} tarefa${n > 1 ? "s" : ""} sua${n > 1 ? "s" : ""} em aberto`;
        });
    }

    // ---------- tela ----------
    function render() {
        const alvo = $("tarefasConteudo");
        if (!alvo) return;
        estilo();
        if (!APP?.usuario) { alvo.innerHTML = `<div class="tf-card tf-vazio">Entre no site para ver suas tarefas.</div>`; return; }
        if (T.lista === null) { alvo.innerHTML = `<div class="tf-card tf-vazio">Carregando as tarefas…</div>`; return; }
        if (!gestor()) T.aba = "minhas";
        else if (T.aba === null) T.aba = "equipe";      // admin/editor abrem no acompanhamento da equipe
        const abas = gestor() ? `<div class="tf-abas">
              <button type="button" class="${T.aba === "minhas" ? "on" : ""}" data-tf-aba="minhas">Minhas tarefas</button>
              <button type="button" class="${T.aba === "equipe" ? "on" : ""}" data-tf-aba="equipe">Designar e acompanhar</button>
            </div>` : `<b>Minhas tarefas</b>`;
        alvo.innerHTML = `
          ${T.erro ? `<div class="tf-aviso erro">${esc(T.erro)}</div>` : ""}
          <div class="tf-topo">${abas}
            <div style="display:flex;gap:8px;align-items:center">
              ${gestor() ? `<button type="button" class="tf-btn prim" data-tf-nova>+ Nova tarefa</button>` : ""}
              <button type="button" class="tf-btn" data-tf-recarregar title="Buscar de novo">↻</button>
            </div>
          </div>
          ${T.form && gestor() ? htmlForm() : ""}
          ${T.aba === "equipe" && gestor() ? htmlEquipe() : htmlMinhas()}`;
        ligar(alvo);
    }

    function htmlItem(t, comResp) {
        const [stTxt, stCls] = ST[t.status] || [t.status, ""];
        const minha = t.responsavel_id === eu();
        const podeMexer = minha || gestor();
        let acoes = "";
        if (podeMexer && t.status !== "cancelada") {
            if (t.status === "pendente") acoes += `<button type="button" class="tf-btn peq and" data-tf-st="andamento" data-tf-id="${t.id}">▶ Em andamento</button>`;
            if (aberta(t)) acoes += `<button type="button" class="tf-btn peq" data-tf-obs="${t.id}">📝 Observação</button>`;
            if (t.status !== "concluida") acoes += `<button type="button" class="tf-btn peq ok" data-tf-concluir="${t.id}">✓ Concluir</button>`;
            if (t.status === "andamento") acoes += `<button type="button" class="tf-btn peq" data-tf-st="pendente" data-tf-id="${t.id}">Voltar p/ pendente</button>`;
            if (t.status === "concluida") acoes += `<button type="button" class="tf-btn peq" data-tf-st="andamento" data-tf-id="${t.id}">Reabrir</button>`;
        }
        // 30/11: observação de até 500 caracteres (a qualquer momento, ou ao concluir)
        const obsModo = T.retornoAberto === t.id ? T.retornoModo : null;
        const caixa = obsModo ? `<div class="tf-ret-box">
              <textarea data-tf-ret-txt maxlength="${OBS_MAX}" placeholder="${obsModo === "concluir" ? "Observação (opcional): o que foi feito…" : "Observação: andamento, dificuldade, o que falta…"}">${esc(t.retorno || "")}</textarea>
              <span class="tf-suave" data-tf-cont style="text-align:right">${(t.retorno || "").length}/${OBS_MAX}</span>
              <div class="tf-acoes" style="margin-top:0">${obsModo === "concluir"
                  ? `<button type="button" class="tf-btn peq ok" data-tf-st="concluida" data-tf-id="${t.id}">✓ Confirmar conclusão</button>`
                  : `<button type="button" class="tf-btn peq prim" data-tf-st="${esc(t.status)}" data-tf-id="${t.id}">Salvar observação</button>`}<button type="button" class="tf-btn peq" data-tf-ret-cancelar>Cancelar</button></div>
            </div>` : "";
        return `<div class="tf-item pri-${esc(t.prioridade)} st-${esc(t.status)}">
            <div class="tf-tit">${esc(t.titulo)}</div>
            ${t.descricao ? `<div class="tf-desc">${esc(t.descricao)}</div>` : ""}
            <div class="tf-meta">
              <span class="tf-pill ${stCls}">${stTxt}</span>
              ${t.prioridade === "alta" ? `<span class="tf-pill alta">Prioridade alta</span>` : ""}
              ${t.prazo ? `<span class="${atrasada(t) ? "atras" : ""}">Prazo ${dataBR(t.prazo)}${atrasada(t) ? " · atrasada" : ""}</span>` : ""}
              ${comResp ? `<span>Para <b>${esc(t.responsavel_nome || "—")}</b></span>` : ""}
              <span>de ${esc(t.criado_por_nome || "—")} · ${quando(t.criado_em)}</span>
              ${t.concluido_em ? `<span>concluída ${quando(t.concluido_em)}</span>` : t.iniciado_em ? `<span>iniciada ${quando(t.iniciado_em)}</span>` : ""}
            </div>
            ${t.retorno && !obsModo ? `<div class="tf-ret">📝 ${esc(t.retorno)}</div>` : ""}
            ${caixa || (acoes ? `<div class="tf-acoes">${acoes}</div>` : "")}
          </div>`;
    }

    function htmlMinhas() {
        const minhas = (T.lista || []).filter(t => t.responsavel_id === eu() && t.status !== "cancelada");
        const ordem = (a, b) => (atrasada(b) - atrasada(a)) || ((b.prioridade === "alta") - (a.prioridade === "alta")) || String(a.prazo || "9999").localeCompare(String(b.prazo || "9999"));
        const pend = minhas.filter(t => t.status === "pendente").sort(ordem);
        const and = minhas.filter(t => t.status === "andamento").sort(ordem);
        const ok = minhas.filter(t => t.status === "concluida").sort((a, b) => String(b.concluido_em).localeCompare(String(a.concluido_em))).slice(0, 20);
        const col = (tit, arr, vazio) => `<div class="tf-col"><h3>${tit} <span class="n">${arr.length}</span></h3>${arr.map(t => htmlItem(t, false)).join("") || `<div class="tf-card tf-vazio">${vazio}</div>`}</div>`;
        return `<div class="tf-colunas">
            ${col("A fazer", pend, "Nenhuma tarefa pendente 🎉")}
            ${col("Em andamento", and, "Nada em andamento.")}
            ${col("Concluídas", ok, "Nenhuma concluída ainda.")}
          </div>`;
    }

    function htmlEquipe() {
        const todas = T.lista || [];
        const k = {
            pend: todas.filter(t => t.status === "pendente").length, and: todas.filter(t => t.status === "andamento").length,
            atras: todas.filter(atrasada).length, hoje: todas.filter(t => t.status === "concluida" && t.concluido_em && t.concluido_em.slice(0, 10) === hojeIso()).length
        };
        const b = (T.busca || "").toLowerCase();
        const lista = todas.filter(t => (!T.filtroResp || t.responsavel_id === T.filtroResp)
            && (T.filtroStatus === "todas" || (T.filtroStatus === "abertas" ? aberta(t) : T.filtroStatus === "atrasadas" ? atrasada(t) : t.status === T.filtroStatus))
            && (!b || `${t.titulo} ${t.descricao || ""} ${t.responsavel_nome || ""} ${t.retorno || ""}`.toLowerCase().includes(b)));
        const resp = [...new Map(todas.map(t => [t.responsavel_id, t.responsavel_nome || "—"])).entries()].sort((x, y) => x[1].localeCompare(y[1], "pt-BR"));
        // resumo por pessoa
        const porPessoa = resp.map(([id, nome]) => {
            const d = todas.filter(t => t.responsavel_id === id);
            return { id, nome, pend: d.filter(t => t.status === "pendente").length, and: d.filter(t => t.status === "andamento").length, atras: d.filter(atrasada).length, ok: d.filter(t => t.status === "concluida").length };
        }).filter(p => p.pend + p.and + p.ok > 0);
        const kpi = (rot, v, cls) => `<div class="tf-kpi ${cls}"><span>${rot}</span><b>${v}</b></div>`;
        return `
          <div class="tf-kpis">
            ${kpi("Pendentes", k.pend, "")}${kpi("Em andamento", k.and, "and")}${kpi("Atrasadas", k.atras, k.atras ? "alerta" : "")}${kpi("Concluídas hoje", k.hoje, "ok")}
          </div>
          ${porPessoa.length ? `<div class="tf-card"><div class="tf-tab-wrap"><table class="tf-tab">
            <thead><tr><th>Colaborador</th><th>Pendentes</th><th>Em andamento</th><th>Atrasadas</th><th>Concluídas</th></tr></thead>
            <tbody>${porPessoa.map(p => `<tr style="cursor:pointer" data-tf-pessoa="${esc(p.id)}" title="Ver as tarefas desta pessoa"><td><b>${esc(p.nome)}</b></td><td>${p.pend || "—"}</td><td>${p.and || "—"}</td><td>${p.atras ? `<b style="color:#dc2626">${p.atras}</b>` : "—"}</td><td>${p.ok || "—"}</td></tr>`).join("")}</tbody>
          </table></div></div>` : ""}
          <div class="tf-card">
            <div class="tf-filtros">
              <select data-tf-f-resp aria-label="Colaborador"><option value="">Todos os colaboradores</option>${resp.map(([id, nome]) => `<option value="${esc(id)}" ${T.filtroResp === id ? "selected" : ""}>${esc(nome)}</option>`).join("")}</select>
              <select data-tf-f-st aria-label="Situação">${[["abertas", "Em aberto"], ["atrasadas", "Atrasadas"], ["pendente", "Pendentes"], ["andamento", "Em andamento"], ["concluida", "Concluídas"], ["cancelada", "Canceladas"], ["todas", "Todas"]].map(([v, r]) => `<option value="${v}" ${T.filtroStatus === v ? "selected" : ""}>${r}</option>`).join("")}</select>
              <input data-tf-busca placeholder="Buscar tarefa, pessoa, observação…" value="${esc(T.busca)}">
            </div>
            <div class="tf-tab-wrap"><table class="tf-tab">
              <thead><tr><th>Tarefa</th><th>Para</th><th>Situação</th><th>Prazo</th><th>Criada</th><th>Observação</th><th></th></tr></thead>
              <tbody>${lista.map(t => `<tr>
                  <td><b>${esc(t.titulo)}</b>${t.prioridade === "alta" ? ` <span class="tf-pill alta">alta</span>` : ""}${t.descricao ? `<div class="tf-suave">${esc(t.descricao.length > 140 ? t.descricao.slice(0, 140) + "…" : t.descricao)}</div>` : ""}</td>
                  <td>${esc(t.responsavel_nome || "—")}</td>
                  <td><span class="tf-pill ${(ST[t.status] || [])[1] || ""}">${(ST[t.status] || [t.status])[0]}</span>${t.concluido_em ? `<div class="tf-suave">${quando(t.concluido_em)}</div>` : t.iniciado_em ? `<div class="tf-suave">desde ${quando(t.iniciado_em)}</div>` : ""}</td>
                  <td>${t.prazo ? `<span style="${atrasada(t) ? "color:#dc2626;font-weight:700" : ""}">${dataBR(t.prazo)}</span>` : "—"}</td>
                  <td class="tf-suave">${quando(t.criado_em)}<div>${esc(t.criado_por_nome || "")}</div></td>
                  <td class="tf-suave">${esc(t.retorno || "")}</td>
                  <td style="white-space:nowrap">${T.confirmar && T.confirmar.id === t.id
                      ? `<button type="button" class="tf-btn peq perigo" data-tf-sim="${t.id}">${T.confirmar.acao === "excluir" ? "Confirmar exclusão" : "Confirmar cancelamento"}</button> <button type="button" class="tf-btn peq" data-tf-nao>Voltar</button>`
                      : `${t.status !== "cancelada" && t.status !== "concluida" ? `<button type="button" class="tf-btn peq" data-tf-cancelar="${t.id}" title="Cancelar a tarefa (some da lista da pessoa)">Cancelar</button> ` : ""}<button type="button" class="tf-btn peq perigo" data-tf-excluir="${t.id}" title="Excluir de vez">Excluir</button>`}</td>
                </tr>`).join("") || `<tr><td colspan="7" class="tf-vazio">Nenhuma tarefa neste filtro.</td></tr>`}</tbody>
            </table></div>
          </div>`;
    }

    function htmlForm() {
        const pessoas = T.pessoas || [];
        return `<form class="tf-card tf-form" data-tf-form>
            <label class="lg">Tarefa<input name="titulo" required maxlength="200" placeholder="Ex.: Conferir as OS reagendadas de Petrópolis"></label>
            <label class="lg">Detalhes<textarea name="descricao" placeholder="O que precisa ser feito, onde, observações…"></textarea></label>
            <label>Prazo<input type="date" name="prazo" min="${hojeIso()}"></label>
            <label>Prioridade<select name="prioridade"><option value="normal">Normal</option><option value="alta">Alta</option><option value="baixa">Baixa</option></select></label>
            <div class="lg"><label style="margin-bottom:5px">Para quem <span class="tf-suave" style="font-weight:400">(marque uma ou mais pessoas — cada uma recebe a sua)</span></label>
              <input data-tf-filtro-pessoa placeholder="Filtrar nome…" style="margin-bottom:6px;width:100%;box-sizing:border-box">
              <div class="tf-pessoas">${pessoas.map(p => `<label data-nome="${esc((p.nome + " " + p.email).toLowerCase())}"><input type="checkbox" name="resp" value="${esc(p.id)}" data-nome-resp="${esc(p.nome)}"> ${esc(p.nome)} <small>${esc(p.papel || "")}</small></label>`).join("") || `<span class="tf-suave">Nenhum usuário encontrado.</span>`}</div>
            </div>
            <div class="tf-form-acoes"><span class="tf-suave" data-tf-form-msg></span><button type="button" class="tf-btn" data-tf-fechar>Cancelar</button><button type="submit" class="tf-btn prim">Designar tarefa</button></div>
          </form>`;
    }

    // ---------- ações ----------
    async function mudarStatus(id, status, retorno) {
        const { error } = await supabaseClient.rpc("tarefa_mudar_status", { p_id: Number(id), p_status: status, p_retorno: retorno ?? null });
        T.retornoAberto = null;
        await carregar();
        if (error) T.erro = "Não consegui atualizar a tarefa: " + error.message;
        render();
    }

    function ligar(alvo) {
        const on = (sel, ev, fn) => alvo.querySelectorAll(sel).forEach(el => el.addEventListener(ev, fn));
        on("[data-tf-aba]", "click", e => { T.aba = e.currentTarget.dataset.tfAba; render(); });
        on("[data-tf-recarregar]", "click", async () => { T.pessoas = null; await carregar(); render(); });
        on("[data-tf-nova]", "click", () => { T.form = !T.form; render(); if (T.form) alvo.querySelector('[name="titulo"]')?.focus(); });
        on("[data-tf-fechar]", "click", () => { T.form = false; render(); });
        on("[data-tf-st]", "click", e => {
            const b = e.currentTarget, txt = alvo.querySelector("[data-tf-ret-txt]");
            b.disabled = true;
            mudarStatus(b.dataset.tfId, b.dataset.tfSt, txt ? txt.value.slice(0, OBS_MAX) : null);
        });
        on("[data-tf-concluir]", "click", e => { T.retornoAberto = Number(e.currentTarget.dataset.tfConcluir); T.retornoModo = "concluir"; render(); alvo.querySelector("[data-tf-ret-txt]")?.focus(); });
        on("[data-tf-obs]", "click", e => { T.retornoAberto = Number(e.currentTarget.dataset.tfObs); T.retornoModo = "obs"; render(); alvo.querySelector("[data-tf-ret-txt]")?.focus(); });
        on("[data-tf-ret-txt]", "input", e => { const c = alvo.querySelector("[data-tf-cont]"); if (c) c.textContent = `${e.target.value.length}/${OBS_MAX}`; });
        on("[data-tf-ret-cancelar]", "click", () => { T.retornoAberto = null; render(); });
        on("[data-tf-f-resp]", "change", e => { T.filtroResp = e.target.value; render(); });
        on("[data-tf-f-st]", "change", e => { T.filtroStatus = e.target.value; render(); });
        on("[data-tf-pessoa]", "click", e => { T.filtroResp = e.currentTarget.dataset.tfPessoa; T.filtroStatus = "todas"; render(); });
        on("[data-tf-busca]", "input", e => {
            T.busca = e.target.value; const pos = e.target.selectionStart; render();
            const i = alvo.querySelector("[data-tf-busca]"); if (i) { i.focus(); i.setSelectionRange(pos, pos); }
        });
        on("[data-tf-filtro-pessoa]", "input", e => {
            const f = e.target.value.toLowerCase();
            alvo.querySelectorAll(".tf-pessoas label").forEach(l => { l.hidden = !!f && !l.dataset.nome.includes(f); });
        });
        // 30/11: confirmação na própria linha (o confirm() do navegador não abre em alguns navegadores)
        on("[data-tf-cancelar]", "click", e => { T.confirmar = { acao: "cancelar", id: Number(e.currentTarget.dataset.tfCancelar) }; render(); });
        on("[data-tf-excluir]", "click", e => { T.confirmar = { acao: "excluir", id: Number(e.currentTarget.dataset.tfExcluir) }; render(); });
        on("[data-tf-nao]", "click", () => { T.confirmar = null; render(); });
        on("[data-tf-sim]", "click", async e => {
            const { acao, id } = T.confirmar || {};
            if (!id) return;
            e.currentTarget.disabled = true;
            const tab = supabaseClient.from("tarefas");
            const { data, error } = acao === "excluir"
                ? await tab.delete().eq("id", id).select("id")
                : await tab.update({ status: "cancelada", atualizado_em: new Date().toISOString() }).eq("id", id).select("id");
            T.confirmar = null;
            T.erro = error ? `Não consegui ${acao === "excluir" ? "excluir" : "cancelar"}: ${error.message}`
                : !data || !data.length ? `O banco não deixou ${acao === "excluir" ? "excluir" : "cancelar"} a tarefa (seu login precisa ser admin ou editor).` : null;
            const msg = T.erro;
            await carregar(); if (msg) T.erro = msg; render();
        });
        on("[data-tf-form]", "submit", async e => {
            e.preventDefault();
            const f = e.currentTarget, msg = f.querySelector("[data-tf-form-msg]");
            const marcados = [...f.querySelectorAll('[name="resp"]:checked')];
            const titulo = f.titulo.value.trim();
            if (!titulo) { msg.textContent = "Escreva a tarefa."; return; }
            if (!marcados.length) { msg.textContent = "Marque para quem é a tarefa."; return; }
            const base = { titulo, descricao: f.descricao.value.trim() || null, prazo: f.prazo.value || null, prioridade: f.prioridade.value,
                criado_por: eu(), criado_por_nome: typeof nomeCurtoUsuario === "function" ? nomeCurtoUsuario() : (APP.usuario.nome || APP.usuario.email) };
            const linhas = marcados.map(c => ({ ...base, responsavel_id: c.value, responsavel_nome: c.dataset.nomeResp }));
            f.querySelector('[type="submit"]').disabled = true; msg.textContent = "Salvando…";
            const { error } = await supabaseClient.from("tarefas").insert(linhas);
            if (error) { msg.textContent = "Erro: " + error.message; f.querySelector('[type="submit"]').disabled = false; return; }
            T.form = false; T.aba = "equipe"; T.filtroStatus = "abertas";
            await carregar(); render();
        });
    }

    // aba aberta: atualiza de 2 em 2 min; fora dela, o selo atualiza de 5 em 5 min
    async function renderizarTarefas() {
        render();
        await carregar();
        render();
        clearInterval(T.timer);
        T.timer = setInterval(async () => {
            if (!$("secao-tarefas")?.classList.contains("ativa")) { clearInterval(T.timer); return; }
            if (T.retornoAberto || T.form) return;      // não atrapalha quem está digitando
            await carregar(); render();
        }, 120000);
    }
    window.renderizarTarefas = renderizarTarefas;

    // selo da aba: primeira leitura logo depois do login e depois a cada 5 min
    let seloTimer = null;
    function seloLoop() {
        if (seloTimer) return;
        const tick = async () => { if (APP?.usuario?.id && typeof supabaseClient !== "undefined") { await carregar(); if ($("secao-tarefas")?.classList.contains("ativa")) render(); } };
        const esperaLogin = setInterval(() => { if (APP?.usuario?.id) { clearInterval(esperaLogin); tick(); } }, 1500);
        seloTimer = setInterval(tick, 300000);
    }
    seloLoop();
})();
