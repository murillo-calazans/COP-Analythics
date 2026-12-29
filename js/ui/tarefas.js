// COP > Tarefas (30/11/2026)
// Admin e editor designam tarefas para os colaboradores; cada um vê só as suas e marca
// "em andamento" ou "concluída" (com retorno). Banco: tabela tarefas + funções tarefa_mudar_status
// e tarefas_pessoas (database/tarefas.sql). O selo na aba mostra quantas tarefas abertas a pessoa tem.
(function () {
    const T = { aba: null, lista: null, pessoas: null, erro: null, carregando: false, filtroResp: "", filtroStatus: "abertas", busca: "", periodo: "hoje", dia: "", exp: new Set(), form: false, retornoAberto: null, timer: null,
        msgs: new Map(), rasc: {}, naoLidas: new Set(), chatFoco: null, chatErro: null, chatTimer: null };
    // 02/12: conversa do pedido com o comercial (tabela pedidos_mensagens, database/pedidos_mensagens.sql)
    const CHAT_MAX = 1000;
    const esc = s => (typeof escaparHtml === "function" ? escaparHtml(s) : String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])));
    const $ = id => document.getElementById(id);
    // 30/11: designar/cancelar/excluir = só admin + quem o admin marcar (tabela tarefas_gestores, função tarefas_eh_gestor).
    // Sem a função no banco ainda: só o admin.
    const ehAdminT = () => typeof ehAdmin === "function" && ehAdmin();
    const gestor = () => T.gestor === true || (T.gestor == null && ehAdminT());
    const eu = () => APP?.usuario?.id;
    const OBS_MAX = 500;
    const ST = { pendente: ["Pendente", "pend"], andamento: ["Em andamento", "and"], concluida: ["Concluída", "ok"], cancelada: ["Cancelada", "canc"] };
    const PRI = { alta: "Alta", normal: "Normal", baixa: "Baixa" };
    const hojeIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    const dataBR = iso => iso ? iso.slice(0, 10).split("-").reverse().join("/") : "";
    const quando = ts => ts ? new Date(ts).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
    const atrasada = t => t.prazo && t.prazo < hojeIso() && (t.status === "pendente" || t.status === "andamento");
    const aberta = t => t.status === "pendente" || t.status === "andamento";
    // 30/11: pedidos do comercial chegam como tarefa sem responsável (quem colocar em andamento assume)
    const semDono = t => !t.responsavel_id;
    const ehCom = t => t.origem === "comercial";
    const doPool = t => semDono(t) && aberta(t);
    // 30/11: filtro de data. Uma tarefa entra no período se foi criada nele, se foi fechada nele
    // (concluída/cancelada) ou se ainda está em aberto e o período chega até hoje.
    const isoLocal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const diaDe = ts => ts ? isoLocal(new Date(ts)) : "";
    const menosDias = n => { const d = new Date(); d.setDate(d.getDate() - n); return isoLocal(d); };
    const PERIODOS = [["hoje", "Hoje"], ["ontem", "Ontem"], ["7d", "Últimos 7 dias"], ["mes", "Este mês"], ["dia", "Escolher dia…"], ["tudo", "Todas as datas"]];
    function faixa() {
        const h = hojeIso();
        switch (T.periodo) {
            case "ontem": return [menosDias(1), menosDias(1)];
            case "7d": return [menosDias(6), h];
            case "mes": return [h.slice(0, 8) + "01", h];
            case "dia": return T.dia ? [T.dia, T.dia] : [h, h];
            case "tudo": return null;
            default: return [h, h];
        }
    }
    function noPeriodo(t) {
        const f = faixa();
        if (!f) return true;
        const dentro = d => d && d >= f[0] && d <= f[1];
        if (aberta(t)) return f[1] >= hojeIso() || dentro(diaDe(t.criado_em));
        return dentro(diaDe(t.criado_em)) || dentro(diaDe(t.concluido_em || t.atualizado_em));
    }
    const rotuloPeriodo = () => T.periodo === "dia" && T.dia ? dataBR(T.dia) : ((PERIODOS.find(x => x[0] === T.periodo) || [])[1] || "Hoje").toLowerCase();
    // 28/12: Solicitações IXC (auditoria / conferência / transferência) — js/ui/solicitacoesixc.js, carregado aqui
    // (sem mexer no index.html). Sem o SQL rodado, o botão e a aba não aparecem.
    const SX = () => window.SolicitacoesIxc || null;
    if (!window.SolicitacoesIxc && !document.querySelector('script[data-sx]')) {
        const sc = document.createElement("script");
        sc.src = "js/ui/solicitacoesixc.js?v=2"; sc.dataset.sx = "1";
        sc.onload = () => { if (document.getElementById("secao-tarefas")?.classList.contains("ativa") && APP?.usuario) carregar().then(render); };
        document.head.appendChild(sc);
    }
    const sxDisp = () => !!(SX() && SX().disponivel());
    const ehIxc = t => t.origem === "ixc";
    // 28/12 (Murillo: "liberar somente a visualização das finalizadas"): colaborador do COP vê as concluídas da equipe, só leitura
    const ehCop = () => !!(SX() && SX().acesso().cop);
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
.tf-gestores summary{cursor:pointer}
.tf-cab{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:6px}
.tf-cidade{font-size:.82rem;font-weight:800;padding:3px 10px;border-radius:999px;background:#0c1630;color:#fff;letter-spacing:.01em}
html[data-tema="dark"] .tf-cidade{background:#1b3577}
.tf-pill.com{background:#fef3c7;color:#92400e} .tf-pill.livre{background:#fee2e2;color:#b91c1c}
html[data-tema="dark"] .tf-pill.com{background:#422006;color:#fde68a}
.tf-pool{border-color:#F5B335;border-width:2px}
.tf-pool-topo{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;margin-bottom:10px}
.tf-pool-topo h3{margin:0;font-size:1rem;display:flex;align-items:center;gap:8px}
.tf-pool-topo h3 .n{font-size:.78rem;padding:1px 9px;border-radius:999px;background:#F5B335;color:#0c1630}
.tf-pool-topo select,.tf-designar,.tf-resp select,.tf-resp input{font:inherit;font-size:.84rem;padding:5px 10px;border:1px solid var(--cor-borda);border-radius:999px;background:var(--cor-fundo);color:var(--cor-texto)}
.tf-pool-grade{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:6px}
.tf-pool-grade .tf-item{margin-bottom:0}
.tf-resp-op{display:flex;gap:16px} .tf-resp-op label{display:flex;gap:6px;align-items:center;cursor:pointer}
.tf-resp-lin{display:flex;flex-wrap:wrap;gap:8px}
.tf-resp label{display:flex;flex-direction:column;gap:3px;font-size:.78rem;font-weight:600}
.tf-resp input,.tf-resp select{border-radius:8px}
.tf-selo{margin-left:6px;background:#dc2626;color:#fff;font-size:11px;font-weight:700;padding:1px 7px;border-radius:999px}
.tf-item.fechado{padding:7px 11px;margin-bottom:6px}
.tf-linha{display:flex;align-items:center;gap:8px;cursor:pointer;user-select:none;min-width:0}
.tf-linha:focus-visible{outline:2px solid var(--cor-primaria);outline-offset:2px;border-radius:6px}
.tf-seta{font-size:.75rem;color:var(--cor-texto-suave);width:10px;flex:none}
.tf-nome{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.92rem}
.tf-cidade.mini{font-size:.7rem;padding:1px 8px;flex:none}
.tf-linha .tf-pill{flex:none}
.tf-hora{font-size:.74rem;color:var(--cor-texto-suave);white-space:nowrap;flex:none}
.tf-hora.atras{color:#dc2626;font-weight:700}
.tf-corpo{margin-top:8px;padding-top:8px;border-top:1px dashed var(--cor-borda)}
.tf-chat{margin-top:9px;border:1px solid var(--cor-borda);border-radius:12px;overflow:hidden}
.tf-chat-cab{font-size:.75rem;color:var(--cor-texto-suave);padding:6px 10px;background:var(--cor-fundo-elevado,var(--cor-fundo));border-bottom:1px solid var(--cor-borda)}
.tf-chat-msgs{display:flex;flex-direction:column;gap:6px;padding:9px 10px;max-height:300px;overflow-y:auto;background:var(--cor-fundo-elevado,var(--cor-fundo))}
.tf-chat-vazio{font-size:.78rem;color:var(--cor-texto-suave);text-align:center;padding:4px 0}
.tf-msg{max-width:85%;padding:6px 10px;border-radius:12px;font-size:.84rem;white-space:pre-wrap;word-wrap:break-word}
.tf-msg .q{font-size:.68rem;font-weight:700;opacity:.85;margin-bottom:1px}
.tf-msg .h{font-size:.66rem;opacity:.7;text-align:right;margin-top:2px}
.tf-msg.cop{align-self:flex-end;background:var(--cor-primaria);color:#fff;border-bottom-right-radius:4px}
.tf-msg.com{align-self:flex-start;background:var(--cor-fundo-card);border:1px solid var(--cor-borda);border-bottom-left-radius:4px}
.tf-msg.nova{box-shadow:0 0 0 2px #F5B335}
.tf-chat-env{display:flex;gap:6px;padding:8px;border-top:1px solid var(--cor-borda);background:var(--cor-fundo-card)}
.tf-chat-env textarea{flex:1;resize:none;min-height:38px;max-height:120px;padding:7px 10px;border:1px solid var(--cor-borda);border-radius:9px;background:var(--cor-fundo);color:var(--cor-texto);font:inherit;font-size:.84rem}
.tf-chat-nota{font-size:.75rem;color:var(--cor-texto-suave);padding:7px 10px;border-top:1px solid var(--cor-borda);background:var(--cor-fundo-card)}
.tf-pill.msg{background:#F5B335;color:#0c1630}
.tf-recolher{background:none;border:0;color:var(--cor-texto-suave);font:inherit;font-size:.78rem;cursor:pointer;padding:4px 0 0;text-decoration:underline}
.tf-exp-t{cursor:pointer}
@media (max-width:640px){.tf-form{grid-template-columns:1fr}}
`;
        document.head.appendChild(s);
    }

    async function carregar() {
        T.carregando = true; T.erro = null;
        try {
            if (T.gestor == null || T.gestorDe !== eu()) {
                const g = await supabaseClient.rpc("tarefas_eh_gestor");
                T.gestor = g.error ? ehAdminT() : !!g.data;
                T.gestorDe = eu();
            }
            if (SX()) {
                await SX().garantirAcesso(eu());
                if (T.aba === "ixc" && $("secao-tarefas")?.classList.contains("ativa")) await SX().carregar();
            }
            let q = supabaseClient.from("tarefas").select("*").order("criado_em", { ascending: false }).limit(1000);
            const f = faixa();
            if (f) q = q.or(`status.in.(pendente,andamento),atualizado_em.gte.${new Date(f[0] + "T00:00:00").toISOString()}`);
            const { data, error } = await q;
            if (error) throw error;
            T.lista = data || [];
            T.abertas = T.lista.filter(aberta);
            await carregarNaoLidas();
            const abertosCom = T.lista.filter(t => T.exp.has(t.id) && t.pedido_id).map(t => t.pedido_id);
            if (abertosCom.length) await carregarMsgs(abertosCom);
            if (gestor() && !T.pessoas) {
                const r = await supabaseClient.rpc("tarefas_pessoas");
                if (r.error) throw r.error;
                T.pessoas = r.data || [];
            }
            if (ehAdminT()) {
                const r = await supabaseClient.from("tarefas_gestores").select("user_id");
                T.gestores = r.error ? null : new Set((r.data || []).map(x => x.user_id));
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
    // selo e notificações: só as abertas, poucas colunas (a aba fechada não baixa a lista inteira)
    async function carregarLeve() {
        try {
            const { data, error } = await supabaseClient.from("tarefas")
                .select("id,titulo,status,prazo,prioridade,responsavel_id,criado_por_nome,origem")
                .in("status", ["pendente", "andamento"]).limit(500);
            if (!error) T.abertas = data || [];
            await carregarNaoLidas();
        } finally {
            atualizarSelo();
            document.dispatchEvent(new CustomEvent("tarefas-atualizadas"));
        }
    }
    // 30/11: as minhas tarefas em aberto, para o quadro de notificações do canto
    // 03/12: + os itens de hoje/atrasados da Minha agenda (js/ui/minhaagenda.js)
    window.tarefasMinhasAbertas = () => [...(T.abertas || []).filter(t => (t.responsavel_id === eu() && aberta(t)) || doPool(t)),
        ...(window.MinhaAgenda ? window.MinhaAgenda.pendentes() : [])]
        .sort((a, b) => (atrasada(b) - atrasada(a)) || String(a.prazo || "9999").localeCompare(String(b.prazo || "9999")));
    window.tarefaAtrasada = atrasada;

    // ---------- conversa do pedido (02/12) ----------
    const semTabelaMsg = e => /pedidos_mensagens|pedido_mensagem/.test(String(e && (e.message || e.details || e.hint) || "")) && /exist|find|schema/i.test(String(e && e.message || ""));
    async function carregarNaoLidas() {
        if (!(T.abertas || []).some(ehCom) && !(T.lista || []).some(ehCom)) { T.naoLidas = new Set(); return; }
        const { data, error } = await supabaseClient.from("pedidos_mensagens").select("pedido_id")
            .eq("origem", "comercial").is("lida_em", null).limit(300);
        if (error) { if (semTabelaMsg(error)) T.chatErro = "sem-tabela"; return; }
        T.naoLidas = new Set((data || []).map(x => x.pedido_id));
    }
    async function carregarMsgs(pedidos) {
        const ids = [...new Set(pedidos.filter(Boolean))];
        if (!ids.length) return false;
        const { data, error } = await supabaseClient.from("pedidos_mensagens")
            .select("id,pedido_id,origem,autor_nome,texto,criado_em,lida_em,envio_pendente,envio_erro")
            .in("pedido_id", ids).order("criado_em").limit(500);
        if (error) { T.chatErro = semTabelaMsg(error) ? "sem-tabela" : (error.message || String(error)); return false; }
        T.chatErro = null;
        let mudou = false;
        for (const id of ids) {
            const novas = (data || []).filter(m => m.pedido_id === id);
            const velhas = T.msgs.get(id) || [];
            if (novas.length !== velhas.length || novas.some((m, i) => m.id !== velhas[i].id || m.envio_pendente !== velhas[i].envio_pendente)) mudou = true;
            T.msgs.set(id, novas);
        }
        return mudou;
    }
    const podeConversar = t => !semDono(t) && (t.responsavel_id === eu() || gestor());
    async function marcarLidas(t) {
        if (!t.pedido_id || !podeConversar(t) || !T.naoLidas.has(t.pedido_id)) return;
        const { error } = await supabaseClient.rpc("pedido_mensagens_lidas", { p_tarefa: t.id });
        if (!error) { T.naoLidas.delete(t.pedido_id); atualizarSelo(); document.dispatchEvent(new CustomEvent("tarefas-atualizadas")); }
    }
    window.tarefasMensagensNovas = () => T.naoLidas.size;
    function htmlChat(t) {
        if (!ehCom(t) || !t.pedido_id) return "";
        if (T.chatErro === "sem-tabela") return "";
        const lista = T.msgs.get(t.pedido_id);
        const hora = ts => new Date(ts).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
        const msgs = !lista ? `<div class="tf-chat-vazio">Carregando a conversa…</div>`
            : !lista.length ? `<div class="tf-chat-vazio">Nenhuma mensagem ainda. O pedido continua aberto enquanto vocês conversam.</div>`
            : lista.map(m => `<div class="tf-msg ${m.origem === "cop" ? "cop" : "com"} ${m.origem === "comercial" && !m.lida_em ? "nova" : ""}">
                <div class="q">${esc(m.autor_nome || (m.origem === "cop" ? "COP" : "Comercial"))}${m.origem === "comercial" ? " · Comercial" : ""}</div>${esc(m.texto)}
                <div class="h">${hora(m.criado_em)}${m.origem === "cop" ? (m.envio_pendente ? (m.envio_erro ? " · ⚠ ainda não entregue" : " · enviando…") : " · ✓✓ entregue") : ""}</div></div>`).join("");
        let rodape;
        if (!aberta(t)) rodape = `<div class="tf-chat-nota">Pedido respondido — conversa encerrada.</div>`;
        else if (semDono(t)) rodape = `<div class="tf-chat-nota">Assuma o pedido para conversar com o vendedor.</div>`;
        else if (!podeConversar(t)) rodape = `<div class="tf-chat-nota">Só ${esc(t.responsavel_nome || "o responsável")} (ou quem designa) conversa com o vendedor.</div>`;
        else rodape = `<div class="tf-chat-env"><textarea data-tf-chat-in="${t.id}" maxlength="${CHAT_MAX}" rows="1" placeholder="Escreva para o vendedor… (Enter envia, Shift+Enter quebra linha)">${esc(T.rasc[t.id] || "")}</textarea>
              <button type="button" class="tf-btn peq prim" data-tf-chat-env="${t.id}">Enviar</button></div>`;
        return `<div class="tf-chat"><div class="tf-chat-cab">💬 Conversa com o comercial${t.dados && t.dados.solicitante ? ` · ${esc(t.dados.solicitante)}` : ""}</div>
            <div class="tf-chat-msgs" data-tf-chat-msgs="${t.id}">${msgs}</div>${rodape}</div>`;
    }
    async function enviarMsg(id, alvo) {
        const t = (T.lista || []).find(x => x.id === id); if (!t) return;
        const texto = String(T.rasc[id] || "").trim();
        if (!texto) return;
        const b = alvo.querySelector(`[data-tf-chat-env="${id}"]`); if (b) b.disabled = true;
        const { data, error } = await supabaseClient.rpc("pedido_mensagem_enviar", { p_tarefa: id, p_texto: texto.slice(0, CHAT_MAX) });
        if (error) { T.erro = "Mensagem não enviada: " + error.message; render(); return; }
        T.rasc[id] = "";
        T.msgs.set(t.pedido_id, [...(T.msgs.get(t.pedido_id) || []), data]);
        T.chatFoco = id; render();
    }
    // com algum pedido do comercial aberto na tela: confere a conversa a cada 20 s (poucas linhas)
    function chatLoop() {
        clearInterval(T.chatTimer);
        T.chatTimer = setInterval(async () => {
            if (!$("secao-tarefas")?.classList.contains("ativa") || document.hidden) return;
            const abertos = (T.lista || []).filter(t => T.exp.has(t.id) && t.pedido_id);
            const antes = T.naoLidas.size;
            await carregarNaoLidas();
            const mudou = abertos.length ? await carregarMsgs(abertos.map(t => t.pedido_id)) : false;
            for (const t of abertos) await marcarLidas(t);
            if (mudou || antes !== T.naoLidas.size) { T.chatFoco = T.chatFoco || (document.activeElement && document.activeElement.dataset && Number(document.activeElement.dataset.tfChatIn)) || null; render(); }
        }, 20000);
    }

    function atualizarSelo() {
        const n = (T.abertas || []).filter(t => (t.responsavel_id === eu() && aberta(t)) || doPool(t)).length;
        document.querySelectorAll('[data-secao="tarefas"]').forEach(b => {
            let s = b.querySelector(".tf-selo");
            if (!n) { if (s) s.remove(); return; }
            if (!s) { s = document.createElement("span"); s.className = "tf-selo"; b.appendChild(s); }
            s.textContent = n;
            s.title = `${n} tarefa${n > 1 ? "s" : ""} em aberto (suas + pedidos do comercial sem responsável)`;
        });
    }

    // ---------- tela ----------
    function render() {
        const alvo = $("tarefasConteudo");
        if (!alvo) return;
        estilo();
        if (SX()) SX().estilo();
        if (!APP?.usuario) { alvo.innerHTML = `<div class="tf-card tf-vazio">Entre no site para ver suas tarefas.</div>`; return; }
        if (T.lista === null) { alvo.innerHTML = `<div class="tf-card tf-vazio">Carregando as tarefas…</div>`; return; }
        if (T.aba === "ixc" && !sxDisp()) T.aba = null;
        if (!gestor() && T.aba !== "agenda" && T.aba !== "ixc") T.aba = "minhas";
        else if (T.aba === null) T.aba = "equipe";      // admin/editor abrem no acompanhamento da equipe
        // 03/12: aba Minha agenda (pessoal, só o próprio usuário vê) para todo mundo
        const nAg = window.MinhaAgenda ? window.MinhaAgenda.pendentes().length : 0;
        // 28/12: aba Solicitações IXC — selo = solicitações em aberto que são do Murillo (tarefas origem ixc em aberto)
        const nIxc = sxDisp() ? (T.lista || []).filter(t => ehIxc(t) && aberta(t) && t.responsavel_id === eu()).length : 0;
        const btnSol = sxDisp() && SX().podeSolicitar() ? `<button type="button" class="tf-btn sol" data-tf-solicitar title="Pedir auditoria, conferência de equipamentos, transferência de equipamento ou reabertura de OS — vai para o Murillo">📋 Solicitar auditoria / conferência / reabertura</button>` : "";
        const abas = `<div class="tf-abas">
              <button type="button" class="${T.aba === "minhas" ? "on" : ""}" data-tf-aba="minhas">Minhas tarefas</button>
              <button type="button" class="${T.aba === "agenda" ? "on" : ""}" data-tf-aba="agenda" title="Suas pendências pessoais — só você vê">Minha agenda${nAg ? ` <b>${nAg}</b>` : ""}</button>
              ${gestor() ? `<button type="button" class="${T.aba === "equipe" ? "on" : ""}" data-tf-aba="equipe">Designar e acompanhar</button>
              <button type="button" class="${T.aba === "auditoria" ? "on" : ""}" data-tf-aba="auditoria" title="Tempo de resposta aos pedidos do comercial">Auditoria comercial</button>` : ""}
              ${sxDisp() ? `<button type="button" class="${T.aba === "ixc" ? "on" : ""}" data-tf-aba="ixc" title="Auditoria, conferência de equipamentos e transferência de equipamento">Solicitações IXC${nIxc ? ` <b>${nIxc}</b>` : ""}</button>` : ""}
            </div>`;
        if (T.aba === "agenda") {
            alvo.innerHTML = `<div class="tf-topo">${abas}</div><div id="tfAgendaAlvo"></div>`;
            alvo.querySelectorAll("[data-tf-aba]").forEach(b => b.addEventListener("click", e => { T.aba = e.currentTarget.dataset.tfAba; render(); }));
            if (window.MinhaAgenda) window.MinhaAgenda.render($("tfAgendaAlvo"));
            else $("tfAgendaAlvo").innerHTML = `<div class="tf-card tf-vazio">A agenda não carregou — recarregue a página.</div>`;
            return;
        }
        alvo.innerHTML = `
          ${T.erro ? `<div class="tf-aviso erro">${esc(T.erro)}</div>` : ""}
          <div class="tf-topo">${abas}
            <div class="tf-filtros" style="margin:0">
              <select data-tf-periodo aria-label="Data" title="Criadas ou fechadas no período (as em aberto aparecem quando o período chega até hoje)">${PERIODOS.map(([v, r]) => `<option value="${v}" ${T.periodo === v ? "selected" : ""}>📅 ${r}</option>`).join("")}</select>
              ${T.periodo === "dia" ? `<input type="date" data-tf-dia value="${esc(T.dia || hojeIso())}" max="${hojeIso()}" aria-label="Dia" style="flex:none;min-width:0">` : ""}
              ${gestor() ? `<button type="button" class="tf-btn prim" data-tf-nova>+ Nova tarefa</button>` : ""}
              ${btnSol}
              <button type="button" class="tf-btn" data-tf-recarregar title="Buscar de novo">↻</button>
            </div>
          </div>
          ${T.form && gestor() ? htmlForm() : ""}
          ${T.aba === "ixc" && sxDisp() ? `<div data-sx-alvo>${SX().html()}</div>` : T.aba === "equipe" && gestor() ? htmlEquipe() : T.aba === "auditoria" && gestor() ? htmlAuditoria() : htmlMinhas()}`;
        ligar(alvo);
        if (T.aba === "ixc" && sxDisp()) {
            const sxAlvo = alvo.querySelector("[data-sx-alvo]");
            // a aba das solicitações se redesenha sozinha; depois de fechar/confirmar, recarrega as tarefas (selo/contagens)
            const redesenhar = async recarregarTarefas => {
                if (recarregarTarefas) { await carregar(); render(); return; }
                sxAlvo.innerHTML = SX().html(); SX().ligar(sxAlvo, redesenhar);
            };
            SX().ligar(sxAlvo, redesenhar);
        }
        alvo.querySelectorAll("[data-tf-chat-msgs]").forEach(el => { el.scrollTop = el.scrollHeight; });
        if (T.chatFoco) {
            const i = alvo.querySelector(`[data-tf-chat-in="${T.chatFoco}"]`);
            if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
            T.chatFoco = null;
        }
    }

    function htmlItem(t, comResp) {
        const [stTxt, stCls] = ST[t.status] || [t.status, ""];
        const minha = t.responsavel_id === eu();
        // 28/12: finalizada é só leitura para quem não designa; solicitação IXC só muda pela aba Solicitações IXC
        const podeMexer = !ehIxc(t) && ((minha && aberta(t)) || gestor() || semDono(t));
        let acoes = ehIxc(t) ? `<button type="button" class="tf-btn peq" data-tf-abrir-ixc="${t.id}">🔎 Abrir em Solicitações IXC</button>` : "";
        if (podeMexer && t.status !== "cancelada") {
            if (t.status === "pendente") acoes += semDono(t)
                ? `<button type="button" class="tf-btn peq and" data-tf-st="andamento" data-tf-id="${t.id}" title="Você vira o responsável">▶ Assumir (em andamento)</button>`
                : `<button type="button" class="tf-btn peq and" data-tf-st="andamento" data-tf-id="${t.id}">▶ Em andamento</button>`;
            if (aberta(t)) acoes += `<button type="button" class="tf-btn peq" data-tf-obs="${t.id}">📝 Observação</button>`;
            if (t.status !== "concluida") acoes += ehCom(t)
                ? `<button type="button" class="tf-btn peq ok" data-tf-responder="${t.id}">✓ Responder ao comercial</button>`
                : `<button type="button" class="tf-btn peq ok" data-tf-concluir="${t.id}">✓ Concluir</button>`;
            if (t.status === "andamento") acoes += `<button type="button" class="tf-btn peq" data-tf-st="pendente" data-tf-id="${t.id}">Voltar p/ pendente</button>`;
            if (t.status === "concluida" && !ehCom(t)) acoes += `<button type="button" class="tf-btn peq" data-tf-st="andamento" data-tf-id="${t.id}">Reabrir</button>`;
        }
        // quem designa pode passar a tarefa em aberto para alguém
        if (gestor() && aberta(t) && T.pessoas && !ehIxc(t)) acoes += htmlDesignar(t);
        // 30/11: observação de até 500 caracteres (a qualquer momento, ou ao concluir)
        const obsModo = T.retornoAberto === t.id ? T.retornoModo : null;
        const caixa = obsModo === "comercial" ? htmlResposta(t) : obsModo ? `<div class="tf-ret-box">
              <textarea data-tf-ret-txt maxlength="${OBS_MAX}" placeholder="${obsModo === "concluir" ? "Observação (opcional): o que foi feito…" : "Observação: andamento, dificuldade, o que falta…"}">${esc(t.retorno || "")}</textarea>
              <span class="tf-suave" data-tf-cont style="text-align:right">${(t.retorno || "").length}/${OBS_MAX}</span>
              <div class="tf-acoes" style="margin-top:0">${obsModo === "concluir"
                  ? `<button type="button" class="tf-btn peq ok" data-tf-st="concluida" data-tf-id="${t.id}">✓ Confirmar conclusão</button>`
                  : `<button type="button" class="tf-btn peq prim" data-tf-st="${esc(t.status)}" data-tf-id="${t.id}">Salvar observação</button>`}<button type="button" class="tf-btn peq" data-tf-ret-cancelar>Cancelar</button></div>
            </div>` : "";
        const exp = T.exp.has(t.id) || !!obsModo;
        const nome = ehCom(t) ? ((t.dados && t.dados.cliente) || t.titulo.split(" — ").slice(1).join(" — ") || t.titulo) : t.titulo;
        const tipo = ehCom(t) ? (/^Agendar hoje/.test(t.titulo) ? "Hoje" : /^Antecipar/.test(t.titulo) ? "Antecipar" : "Comercial") : "";
        const hora = ts => ts ? new Date(ts).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "";
        const resumo = t.status === "concluida" ? `✓ ${quando(t.concluido_em)}` : t.status === "cancelada" ? "cancelada"
            : atrasada(t) ? `atrasada · ${dataBR(t.prazo)}` : semDono(t) ? `chegou ${hora(t.criado_em)}` : t.status === "andamento" ? `em andamento` : t.prazo ? `prazo ${dataBR(t.prazo)}` : "";
        const linha = `<div class="tf-linha" data-tf-exp="${t.id}" role="button" tabindex="0" aria-expanded="${exp}" title="${exp ? "Recolher" : "Ver detalhes"}">
              <span class="tf-seta">${exp ? "▾" : "▸"}</span>
              ${t.cidade ? `<span class="tf-cidade mini">${esc(t.cidade)}</span>` : ""}
              <b class="tf-nome">${esc(nome)}</b>
              ${t.pedido_id && T.naoLidas.has(t.pedido_id) ? `<span class="tf-pill msg" title="Mensagem nova do comercial">💬 nova</span>` : ""}
              ${tipo ? `<span class="tf-pill com">${tipo}</span>` : t.prioridade === "alta" && aberta(t) ? `<span class="tf-pill alta">alta</span>` : ""}
              <span class="tf-hora ${atrasada(t) ? "atras" : ""}">${resumo}</span>
            </div>`;
        if (!exp) return `<div class="tf-item fechado pri-${esc(t.prioridade)} st-${esc(t.status)}">${linha}</div>`;
        return `<div class="tf-item pri-${esc(t.prioridade)} st-${esc(t.status)}">${linha}<div class="tf-corpo">
            ${t.cidade || ehCom(t) ? `<div class="tf-cab">${t.cidade ? `<span class="tf-cidade">📍 ${esc(t.cidade)}</span>` : ""}${ehCom(t) ? `<span class="tf-pill com">🏢 Comercial</span>` : ""}${semDono(t) && aberta(t) ? `<span class="tf-pill livre">Sem responsável</span>` : ""}</div>` : ""}
            <div class="tf-tit">${esc(t.titulo)}</div>
            ${t.descricao ? `<div class="tf-desc">${esc(t.descricao)}</div>` : ""}
            <div class="tf-meta">
              <span class="tf-pill ${stCls}">${stTxt}</span>
              ${t.prioridade === "alta" ? `<span class="tf-pill alta">Prioridade alta</span>` : ""}
              ${t.prazo ? `<span class="${atrasada(t) ? "atras" : ""}">Prazo ${dataBR(t.prazo)}${atrasada(t) ? " · atrasada" : ""}</span>` : ""}
              ${comResp || (ehCom(t) && !semDono(t) && t.responsavel_id !== eu()) ? `<span>Com <b>${esc(t.responsavel_nome || "—")}</b></span>` : ""}
              <span>de ${esc(t.criado_por_nome || "—")} · ${quando(t.criado_em)}</span>
              ${t.concluido_em ? `<span>concluída ${quando(t.concluido_em)}</span>` : t.iniciado_em ? `<span>iniciada ${quando(t.iniciado_em)}</span>` : ""}
            </div>
            ${t.retorno && !obsModo ? `<div class="tf-ret">📝 ${esc(t.retorno)}</div>` : ""}
            ${htmlChat(t)}
            ${caixa || (acoes ? `<div class="tf-acoes">${acoes}</div>` : "")}
            ${caixa ? "" : `<button type="button" class="tf-recolher" data-tf-exp="${t.id}">▴ Recolher</button>`}
          </div></div>`;
    }

    function htmlDesignar(t) {
        return `<select class="tf-designar" data-tf-designar="${t.id}" aria-label="Designar para" title="Designar para alguém">
            <option value="">${semDono(t) ? "Designar para…" : "Passar para…"}</option>
            ${(T.pessoas || []).filter(p => p.id !== t.responsavel_id).map(p => `<option value="${esc(p.id)}">${esc(p.nome)}</option>`).join("")}
          </select>`;
    }
    // resposta ao pedido do comercial: Agendado (data + período) ou Recusado (motivo) — volta para o sistema deles
    function htmlResposta(t) {
        const d = t.dados || {}, f = T.respForm || {};
        const st = f.status || "agendado";
        return `<div class="tf-ret-box tf-resp" data-tf-resp-box="${t.id}">
            <div class="tf-resp-op">
              <label><input type="radio" name="tfRespSt" value="agendado" ${st === "agendado" ? "checked" : ""}> <b>Agendado</b></label>
              <label><input type="radio" name="tfRespSt" value="recusado" ${st === "recusado" ? "checked" : ""}> <b>Recusado</b></label>
            </div>
            ${st === "agendado" ? `<div class="tf-resp-lin">
                <label>Data<input type="date" data-tf-r="data" value="${esc(f.data || d.data_desejada || hojeIso())}"></label>
                <label>Período<select data-tf-r="periodo"><option value="">—</option><option value="manha" ${f.periodo === "manha" ? "selected" : ""}>Manhã</option><option value="tarde" ${f.periodo === "tarde" ? "selected" : ""}>Tarde</option></select></label>
                <label>OS no IXC<input data-tf-r="os" maxlength="20" value="${esc(f.os || d.os || "")}" placeholder="nº da OS"></label>
              </div>` : `<label>Motivo da recusa (vai para o vendedor)<input data-tf-r="motivo" maxlength="300" value="${esc(f.motivo || "")}" placeholder="Ex.: sem vaga na agenda de hoje na região"></label>`}
            <textarea data-tf-ret-txt maxlength="${OBS_MAX}" placeholder="Observação interna (opcional)">${esc(f.obs || "")}</textarea>
            <div class="tf-acoes" style="margin-top:0"><span class="tf-suave" data-tf-resp-msg></span>
              <button type="button" class="tf-btn peq ok" data-tf-resp-enviar="${t.id}">Enviar resposta ao comercial</button>
              <button type="button" class="tf-btn peq" data-tf-ret-cancelar>Cancelar</button></div>
          </div>`;
    }
    function lerResposta(alvo) {
        const box = alvo.querySelector("[data-tf-resp-box]");
        if (!box) return {};
        const v = k => (box.querySelector(`[data-tf-r="${k}"]`) || {}).value;
        const st = (box.querySelector('[name="tfRespSt"]:checked') || {}).value || "agendado";
        return { status: st, data: v("data"), periodo: v("periodo"), os: v("os"), motivo: v("motivo"), obs: (box.querySelector("[data-tf-ret-txt]") || {}).value };
    }

    function htmlMinhas() {
        const minhas = (T.lista || []).filter(t => t.responsavel_id === eu() && t.status !== "cancelada" && noPeriodo(t));
        const ordem = (a, b) => (atrasada(b) - atrasada(a)) || ((b.prioridade === "alta") - (a.prioridade === "alta")) || String(a.prazo || "9999").localeCompare(String(b.prazo || "9999"));
        const pend = minhas.filter(t => t.status === "pendente").sort(ordem);
        const and = minhas.filter(t => t.status === "andamento").sort(ordem);
        const ok = minhas.filter(t => t.status === "concluida").sort((a, b) => String(b.concluido_em).localeCompare(String(a.concluido_em))).slice(0, 20);
        const verFechadas = gestor();
        const col = (tit, arr, vazio, comResp) => `<div class="tf-col"><h3>${tit} <span class="n">${arr.length}</span></h3>${arr.map(t => htmlItem(t, !!comResp)).join("") || `<div class="tf-card tf-vazio">${vazio}</div>`}</div>`;
        // 28/12: colaborador do COP (não gestor) vê as concluídas da equipe no período, só leitura
        const okEquipe = !verFechadas && ehCop()
            ? (T.lista || []).filter(t => t.status === "concluida" && noPeriodo(t)).sort((a, b) => String(b.concluido_em).localeCompare(String(a.concluido_em))).slice(0, 50) : null;
        const pool = (T.lista || []).filter(doPool).sort(ordem);
        const cidadesPool = [...new Set(pool.map(t => t.cidade).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
        const poolVis = pool.filter(t => !T.poolCidade || t.cidade === T.poolCidade);
        const htmlPool = pool.length ? `<div class="tf-card tf-pool">
            <div class="tf-pool-topo"><h3>📥 Pedidos do comercial em aberto <span class="n">${pool.length}</span></h3>
              <span class="tf-suave">Quem clicar em <b>Assumir</b> fica responsável.</span>
              ${cidadesPool.length > 1 ? `<select data-tf-pool-cidade aria-label="Cidade"><option value="">Todas as cidades</option>${cidadesPool.map(c => `<option ${T.poolCidade === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>` : ""}</div>
            <div class="tf-pool-grade">${poolVis.map(t => htmlItem(t, false)).join("") || `<div class="tf-vazio">Nenhum pedido nesta cidade.</div>`}</div>
          </div>` : "";
        return `${htmlPool}<div class="tf-colunas">
            ${col("A fazer", pend, "Nenhuma tarefa pendente 🎉")}
            ${col("Em andamento", and, "Nada em andamento.")}
            ${verFechadas ? col(`Concluídas · ${rotuloPeriodo()}`, ok, "Nenhuma concluída no período.")
              : okEquipe ? col(`Concluídas da equipe · ${rotuloPeriodo()} <span class="tf-suave" style="font-weight:400">(só leitura)</span>`, okEquipe, "Nenhuma concluída no período.", true) : ""}
          </div>`;
    }

    // ---------- auditoria dos pedidos do comercial ----------
    const LIM_ASSUMIR = 10, LIM_RESPOSTA = 20;      // minutos
    const minEntre = (a, b) => a ? (new Date(b || Date.now()) - new Date(a)) / 60000 : null;
    const fmtMin = m => m == null ? "—" : m < 60 ? `${Math.max(0, Math.round(m))} min` : `${Math.floor(m / 60)}h${String(Math.round(m % 60)).padStart(2, "0")}`;
    // espera para assumir: da chegada até alguém colocar em andamento (aberta sem dono = conta até agora)
    const espera = t => minEntre(t.criado_em, t.iniciado_em || (aberta(t) ? null : t.concluido_em || t.atualizado_em));
    // tempo de resposta: de quando assumiu até responder ao comercial (em andamento = conta até agora)
    const tempoResp = t => t.iniciado_em ? minEntre(t.iniciado_em, t.concluido_em || (aberta(t) ? null : t.atualizado_em)) : null;
    function htmlAuditoria() {
        const peds = (T.lista || []).filter(t => ehCom(t) && t.status !== "cancelada" && noPeriodo(t));
        const semAssumir = peds.filter(t => espera(t) > LIM_ASSUMIR).sort((a, b) => espera(b) - espera(a));
        const semResp = peds.filter(t => t.iniciado_em && tempoResp(t) > LIM_RESPOSTA).sort((a, b) => tempoResp(b) - tempoResp(a));
        const agoraA = semAssumir.filter(t => !t.iniciado_em && aberta(t)).length;
        const agoraR = semResp.filter(t => aberta(t)).length;
        const pct = (n, d) => d ? `${Math.round(100 * n / d)}%` : "—";
        const assumidos = peds.filter(t => t.iniciado_em), respondidos = peds.filter(t => t.status === "concluida");
        const kpi = (rot, v, cls, sub) => `<div class="tf-kpi ${cls}"><span>${rot}</span><b>${v}</b>${sub ? `<span>${sub}</span>` : ""}</div>`;
        const media = arr => { const v = arr.map(tempoResp).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
        // por colaborador
        const pessoas = [...new Map(assumidos.map(t => [t.responsavel_id, t.responsavel_nome || "—"])).entries()].map(([id, nome]) => {
            const d = assumidos.filter(t => t.responsavel_id === id);
            return { nome, n: d.length, resp: d.filter(t => t.status === "concluida").length, med: media(d.filter(t => t.status === "concluida")), est: d.filter(t => tempoResp(t) > LIM_RESPOSTA).length };
        }).sort((a, b) => b.n - a.n);
        const agoraTag = `<span class="tf-pill canc">agora</span>`;
        const linhaA = t => `<tr>
            <td><b>${esc(t.titulo)}</b>${t.cidade ? `<div class="tf-suave">📍 ${esc(t.cidade)}</div>` : ""}</td>
            <td class="tf-suave">${quando(t.criado_em)}</td>
            <td>${t.iniciado_em ? quando(t.iniciado_em) : `<b style="color:#dc2626">ainda não</b>`}</td>
            <td>${t.responsavel_nome ? esc(t.responsavel_nome) : `<span class="tf-pill livre">Sem responsável</span>`}</td>
            <td><b style="color:#dc2626">${fmtMin(espera(t))}</b> ${!t.iniciado_em && aberta(t) ? agoraTag : ""}</td></tr>`;
        const linhaR = t => `<tr>
            <td><b>${esc(t.titulo)}</b>${t.cidade ? `<div class="tf-suave">📍 ${esc(t.cidade)}</div>` : ""}</td>
            <td>${esc(t.responsavel_nome || "—")}</td>
            <td class="tf-suave">${quando(t.iniciado_em)}</td>
            <td>${t.status === "concluida" ? quando(t.concluido_em) : `<b style="color:#dc2626">sem resposta</b>`}</td>
            <td><b style="color:#dc2626">${fmtMin(tempoResp(t))}</b> ${aberta(t) ? agoraTag : ""}</td>
            <td class="tf-suave">${esc(t.retorno || "")}</td></tr>`;
        const tabela = (tit, cab, linhas, vazio) => `<div class="tf-card"><h3 style="margin:0 0 10px;font-size:1rem">${tit}</h3>
            ${linhas ? `<div class="tf-tab-wrap"><table class="tf-tab"><thead><tr>${cab.map(c => `<th>${c}</th>`).join("")}</tr></thead><tbody>${linhas}</tbody></table></div>` : `<div class="tf-vazio">${vazio}</div>`}</div>`;
        return `<div class="tf-suave">Pedidos do comercial · ${rotuloPeriodo()}. Assumir = da chegada até alguém colocar em andamento (limite ${LIM_ASSUMIR} min). Resposta = de quando assumiu até responder ao comercial (limite ${LIM_RESPOSTA} min).</div>
          <div class="tf-kpis">
            ${kpi("Pedidos", peds.length, "")}
            ${kpi(`Mais de ${LIM_ASSUMIR} min sem assumir`, semAssumir.length, semAssumir.length ? "alerta" : "ok", agoraA ? `${agoraA} esperando agora` : `${pct(peds.length - semAssumir.length, peds.length)} no prazo`)}
            ${kpi(`Mais de ${LIM_RESPOSTA} min para responder`, semResp.length, semResp.length ? "alerta" : "ok", agoraR ? `${agoraR} em andamento estourado` : `${pct(assumidos.length - semResp.length, assumidos.length)} no prazo`)}
            ${kpi("Tempo médio de resposta", fmtMin(media(respondidos)), "and", `${respondidos.length} respondido${respondidos.length === 1 ? "" : "s"}`)}
          </div>
          ${tabela(`⏱️ Mais de ${LIM_ASSUMIR} min sem assumir <span class="tf-suave">(${semAssumir.length})</span>`, ["Pedido", "Chegou", "Assumido", "Quem", "Espera"], semAssumir.map(linhaA).join(""), `Nenhum pedido passou de ${LIM_ASSUMIR} min sem assumir 👏`)}
          ${tabela(`💬 Mais de ${LIM_RESPOSTA} min para dar resposta <span class="tf-suave">(${semResp.length})</span>`, ["Pedido", "Quem", "Assumiu", "Respondeu", "Tempo", "Resposta"], semResp.map(linhaR).join(""), `Nenhuma resposta passou de ${LIM_RESPOSTA} min 👏`)}
          ${pessoas.length ? tabela("Por colaborador", ["Colaborador", "Assumiu", "Respondeu", "Tempo médio", `Passou de ${LIM_RESPOSTA} min`],
              pessoas.map(p => `<tr><td><b>${esc(p.nome)}</b></td><td>${p.n}</td><td>${p.resp}</td><td>${fmtMin(p.med)}</td><td>${p.est ? `<b style="color:#dc2626">${p.est}</b>` : "—"}</td></tr>`).join(""), "") : ""}`;
    }

    function htmlEquipe() {
        const todas = (T.lista || []).filter(noPeriodo);
        const f = faixa();
        const k = {
            livre: todas.filter(doPool).length,
            pend: todas.filter(t => t.status === "pendente").length, and: todas.filter(t => t.status === "andamento").length,
            atras: todas.filter(atrasada).length, hoje: todas.filter(t => t.status === "concluida" && t.concluido_em && (!f || (diaDe(t.concluido_em) >= f[0] && diaDe(t.concluido_em) <= f[1]))).length
        };
        const b = (T.busca || "").toLowerCase();
        const lista = todas.filter(t => (!T.filtroResp || (T.filtroResp === "sem" ? semDono(t) : t.responsavel_id === T.filtroResp))
            && (T.filtroStatus === "todas" || (T.filtroStatus === "abertas" ? aberta(t) : T.filtroStatus === "atrasadas" ? atrasada(t) : t.status === T.filtroStatus))
            && (!b || `${t.titulo} ${t.descricao || ""} ${t.responsavel_nome || ""} ${t.retorno || ""} ${t.cidade || ""}`.toLowerCase().includes(b)));
        const resp = [...new Map(todas.filter(t => !semDono(t)).map(t => [t.responsavel_id, t.responsavel_nome || "—"])).entries()].sort((x, y) => x[1].localeCompare(y[1], "pt-BR"));
        // resumo por pessoa
        const porPessoa = resp.map(([id, nome]) => {
            const d = todas.filter(t => t.responsavel_id === id);
            return { id, nome, pend: d.filter(t => t.status === "pendente").length, and: d.filter(t => t.status === "andamento").length, atras: d.filter(atrasada).length, ok: d.filter(t => t.status === "concluida").length };
        }).filter(p => p.pend + p.and + p.ok > 0);
        const kpi = (rot, v, cls) => `<div class="tf-kpi ${cls}"><span>${rot}</span><b>${v}</b></div>`;
        const quem = ehAdminT() && T.gestores && T.pessoas ? `<details class="tf-card tf-gestores">
            <summary><b>Quem pode designar tarefas</b> <span class="tf-suave">— além de você (admin): ${esc((T.pessoas || []).filter(p => T.gestores.has(p.id)).map(p => p.nome).join(", ") || "ninguém")}</span></summary>
            <div class="tf-pessoas" style="margin-top:10px">${(T.pessoas || []).filter(p => p.id !== eu()).map(p => `<label><input type="checkbox" data-tf-gestor="${esc(p.id)}" ${T.gestores.has(p.id) ? "checked" : ""}> ${esc(p.nome)} <small>${esc(p.papel || "")}</small></label>`).join("")}</div>
            <p class="tf-suave" style="margin:8px 0 0">Quem está marcado cria, cancela e exclui tarefas e vê as de todos. Os demais só veem e marcam as próprias.</p>
          </details>` : "";
        return `${quem}
          <div class="tf-kpis">
            ${kpi("Sem responsável", k.livre, k.livre ? "alerta" : "")}${kpi("Pendentes", k.pend, "")}${kpi("Em andamento", k.and, "and")}${kpi("Atrasadas", k.atras, k.atras ? "alerta" : "")}${kpi(`Concluídas · ${rotuloPeriodo()}`, k.hoje, "ok")}
          </div>
          ${porPessoa.length ? `<div class="tf-card"><div class="tf-tab-wrap"><table class="tf-tab">
            <thead><tr><th>Colaborador</th><th>Pendentes</th><th>Em andamento</th><th>Atrasadas</th><th>Concluídas</th></tr></thead>
            <tbody>${porPessoa.map(p => `<tr style="cursor:pointer" data-tf-pessoa="${esc(p.id)}" title="Ver as tarefas desta pessoa"><td><b>${esc(p.nome)}</b></td><td>${p.pend || "—"}</td><td>${p.and || "—"}</td><td>${p.atras ? `<b style="color:#dc2626">${p.atras}</b>` : "—"}</td><td>${p.ok || "—"}</td></tr>`).join("")}</tbody>
          </table></div></div>` : ""}
          <div class="tf-card">
            <div class="tf-filtros">
              <select data-tf-f-resp aria-label="Colaborador"><option value="">Todos os colaboradores</option><option value="sem" ${T.filtroResp === "sem" ? "selected" : ""}>— Sem responsável —</option>${resp.map(([id, nome]) => `<option value="${esc(id)}" ${T.filtroResp === id ? "selected" : ""}>${esc(nome)}</option>`).join("")}</select>
              <select data-tf-f-st aria-label="Situação">${[["abertas", "Em aberto"], ["atrasadas", "Atrasadas"], ["pendente", "Pendentes"], ["andamento", "Em andamento"], ["concluida", "Concluídas"], ["cancelada", "Canceladas"], ["todas", "Todas"]].map(([v, r]) => `<option value="${v}" ${T.filtroStatus === v ? "selected" : ""}>${r}</option>`).join("")}</select>
              <input data-tf-busca placeholder="Buscar tarefa, pessoa, observação…" value="${esc(T.busca)}">
            </div>
            <div class="tf-tab-wrap"><table class="tf-tab">
              <thead><tr><th>Tarefa</th><th>Para</th><th>Situação</th><th>Prazo</th><th>Criada</th><th>Observação</th><th></th></tr></thead>
              <tbody>${lista.map(t => `<tr>
                  <td><b class="tf-exp-t" data-tf-exp="${t.id}" title="${T.exp.has(t.id) ? "Recolher" : "Ver detalhes"}">${T.exp.has(t.id) ? "▾" : "▸"} ${esc(t.titulo)}</b>${t.prioridade === "alta" ? ` <span class="tf-pill alta">alta</span>` : ""}${t.descricao && T.exp.has(t.id) ? `<div class="tf-desc">${esc(t.descricao)}</div>` : ""}</td>
                  <td>${semDono(t) ? `<span class="tf-pill livre">Sem responsável</span>` : esc(t.responsavel_nome || "—")}${t.cidade ? `<div class="tf-suave">📍 ${esc(t.cidade)}</div>` : ""}${aberta(t) && T.pessoas && !ehIxc(t) ? `<div>${htmlDesignar(t)}</div>` : ""}</td>
                  <td><span class="tf-pill ${(ST[t.status] || [])[1] || ""}">${(ST[t.status] || [t.status])[0]}</span>${t.concluido_em ? `<div class="tf-suave">${quando(t.concluido_em)}</div>` : t.iniciado_em ? `<div class="tf-suave">desde ${quando(t.iniciado_em)}</div>` : ""}</td>
                  <td>${t.prazo ? `<span style="${atrasada(t) ? "color:#dc2626;font-weight:700" : ""}">${dataBR(t.prazo)}</span>` : "—"}</td>
                  <td class="tf-suave">${quando(t.criado_em)}<div>${esc(t.criado_por_nome || "")}</div></td>
                  <td class="tf-suave">${esc(t.retorno || "")}</td>
                  <td style="white-space:nowrap">${ehIxc(t) ? `<button type="button" class="tf-btn peq" data-tf-abrir-ixc="${t.id}" title="Solicitação IXC: fecha pela aba Solicitações IXC">🔎 Abrir</button>` : T.confirmar && T.confirmar.id === t.id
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
        on("[data-tf-aba]", "click", async e => {
            T.aba = e.currentTarget.dataset.tfAba; render();
            if (T.aba === "ixc" && SX()) { await SX().carregar(); render(); }
        });
        on("[data-tf-solicitar]", "click", async () => {
            const ja = T.aba === "ixc";
            T.aba = "ixc"; T.form = false; SX().abrirForm(); render();
            alvo.querySelector('[data-sx-form] [name="cliente_nome"]')?.focus();
            if (!ja) { await SX().carregar(); render(); }
        });
        on("[data-tf-abrir-ixc]", "click", async e => {
            e.stopPropagation(); T.aba = "ixc"; render();
            if (SX()) { await SX().carregar(); render(); }
        });
        on("[data-tf-recarregar]", "click", async () => { T.pessoas = null; await carregar(); render(); });
        on("[data-tf-nova]", "click", () => { T.form = !T.form; render(); if (T.form) alvo.querySelector('[name="titulo"]')?.focus(); });
        on("[data-tf-fechar]", "click", () => { T.form = false; render(); });
        on("[data-tf-st]", "click", e => {
            const b = e.currentTarget, txt = alvo.querySelector("[data-tf-ret-txt]");
            b.disabled = true;
            mudarStatus(b.dataset.tfId, b.dataset.tfSt, txt ? txt.value.slice(0, OBS_MAX) : null);
        });
        // 30/11: comercial — responder, designar, filtro de cidade do bloco de pedidos
        on("[data-tf-responder]", "click", e => { T.retornoAberto = Number(e.currentTarget.dataset.tfResponder); T.retornoModo = "comercial"; T.respForm = null; render(); });
        on('[name="tfRespSt"]', "change", () => { T.respForm = lerResposta(alvo); render(); });
        on("[data-tf-resp-enviar]", "click", async e => {
            const f = lerResposta(alvo), msg = alvo.querySelector("[data-tf-resp-msg]"), b = e.currentTarget;
            const erro = f.status === "agendado" && !f.data ? "Informe a data." : f.status === "recusado" && !String(f.motivo || "").trim() ? "Informe o motivo da recusa." : "";
            if (erro) { msg.textContent = erro; return; }
            b.disabled = true; msg.textContent = "Enviando…";
            const { error } = await supabaseClient.rpc("tarefa_responder_comercial", { p_id: Number(b.dataset.tfRespEnviar), p_status: f.status,
                p_data: f.status === "agendado" ? f.data : null, p_periodo: f.status === "agendado" ? (f.periodo || null) : null,
                p_motivo: f.status === "recusado" ? f.motivo.trim() : null, p_os: f.os || null, p_retorno: (f.obs || "").slice(0, OBS_MAX) || null });
            if (error) { msg.textContent = "Não enviou: " + error.message; b.disabled = false; return; }
            T.retornoAberto = null; T.respForm = null;
            await carregar(); render();
        });
        on("[data-tf-designar]", "change", async e => {
            const sel = e.target, id = sel.value, p = (T.pessoas || []).find(x => x.id === id);
            if (!p) return;
            sel.disabled = true;
            const { error } = await supabaseClient.from("tarefas").update({ responsavel_id: p.id, responsavel_nome: p.nome, atualizado_em: new Date().toISOString() }).eq("id", Number(sel.dataset.tfDesignar)).select("id");
            if (error) T.erro = "Não consegui designar: " + error.message;
            await carregar(); render();
        });
        on("[data-tf-pool-cidade]", "change", e => { T.poolCidade = e.target.value; render(); });
        const alternar = async id => {
            if (T.exp.has(id)) { T.exp.delete(id); if (T.retornoAberto === id) T.retornoAberto = null; render(); return; }
            T.exp.add(id); render();
            const t = (T.lista || []).find(x => x.id === id);
            if (t && t.pedido_id) { await carregarMsgs([t.pedido_id]); render(); await marcarLidas(t); render(); }
        };
        on("[data-tf-chat-in]", "input", e => { T.rasc[e.target.dataset.tfChatIn] = e.target.value; });
        on("[data-tf-chat-in]", "keydown", e => {
            if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); enviarMsg(Number(e.target.dataset.tfChatIn), alvo); }
        });
        on("[data-tf-chat-env]", "click", e => enviarMsg(Number(e.currentTarget.dataset.tfChatEnv), alvo));
        on("[data-tf-exp]", "click", e => alternar(Number(e.currentTarget.dataset.tfExp)));
        on("[data-tf-exp]", "keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); alternar(Number(e.currentTarget.dataset.tfExp)); } });
        on("[data-tf-periodo]", "change", async e => { T.periodo = e.target.value; if (T.periodo === "dia" && !T.dia) T.dia = menosDias(1); render(); await carregar(); render(); });
        on("[data-tf-dia]", "change", async e => { T.dia = e.target.value || hojeIso(); render(); await carregar(); render(); });
        on("[data-tf-concluir]", "click", e => { T.retornoAberto = Number(e.currentTarget.dataset.tfConcluir); T.retornoModo = "concluir"; render(); alvo.querySelector("[data-tf-ret-txt]")?.focus(); });
        on("[data-tf-obs]", "click", e => { T.retornoAberto = Number(e.currentTarget.dataset.tfObs); T.retornoModo = "obs"; render(); alvo.querySelector("[data-tf-ret-txt]")?.focus(); });
        on("[data-tf-ret-txt]", "input", e => { const c = alvo.querySelector("[data-tf-cont]"); if (c) c.textContent = `${e.target.value.length}/${OBS_MAX}`; });
        on("[data-tf-ret-cancelar]", "click", () => { T.retornoAberto = null; render(); });
        on("[data-tf-f-resp]", "change", e => { T.filtroResp = e.target.value; render(); });
        on("[data-tf-f-st]", "change", e => { T.filtroStatus = e.target.value; render(); });
        on("[data-tf-gestor]", "change", async e => {
            const c = e.target, id = c.dataset.tfGestor;
            c.disabled = true;
            const tab = supabaseClient.from("tarefas_gestores");
            const { error } = c.checked ? await tab.insert({ user_id: id }) : await tab.delete().eq("user_id", id);
            if (error) T.erro = "Não consegui mudar a permissão: " + error.message;
            await carregar(); render();
            const d = alvo.querySelector(".tf-gestores"); if (d) d.open = true;
        });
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
        chatLoop();
        clearInterval(T.timer);
        T.timer = setInterval(async () => {
            if (!$("secao-tarefas")?.classList.contains("ativa")) { clearInterval(T.timer); clearInterval(T.chatTimer); return; }
            if (document.hidden) return;            // 16/12 (cota do Supabase): aba do navegador escondida não consulta
            if (T.retornoAberto || T.form || T.aba === "agenda" || document.activeElement?.dataset?.tfChatIn || (T.aba === "ixc" && SX() && SX().formAberto())) return;      // não atrapalha quem está digitando (a agenda se atualiza sozinha)
            await carregar(); render();
        }, 300000);   // 5 min (economia de egress)
    }
    window.renderizarTarefas = renderizarTarefas;

    // selo da aba: primeira leitura logo depois do login e depois a cada 5 min
    let seloTimer = null, seloConferidoEm = 0;
    function seloLoop() {
        if (seloTimer) return;
        const tick = async () => {
            if (!APP?.usuario?.id || typeof supabaseClient === "undefined") return;
            if (document.hidden) return;            // 16/12 (cota do Supabase): aba escondida não consulta; confere ao voltar
            seloConferidoEm = Date.now();
            if ($("secao-tarefas")?.classList.contains("ativa")) { if (T.aba === "ixc" && SX() && SX().formAberto()) return; await carregar(); if (T.aba !== "agenda") render(); }
            else await carregarLeve();
        };
        const esperaLogin = setInterval(() => { if (APP?.usuario?.id) { clearInterval(esperaLogin); tick(); } }, 1500);
        seloTimer = setInterval(tick, 300000);
        document.addEventListener("visibilitychange", () => {
            if (!document.hidden && seloConferidoEm && Date.now() - seloConferidoEm >= 300000) tick();
        });
    }
    seloLoop();
})();
