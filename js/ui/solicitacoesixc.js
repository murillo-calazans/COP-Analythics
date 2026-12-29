// COP > Tarefas > Solicitações IXC (28/12/2026)
// Murillo: "um botão ao lado de nova tarefa com o nome solicitar auditoria / conferencia ... todas elas vão ser
// abertas para mim. Adm também terá como visualizar ... a analise vai ser feita sozinha e depois vai abrir um campo
// com o que foi analisado e um botão para confirmar a alteração, ou alteração já realizada."
// Tipos: Auditoria (abre OS 497), Conferência de equipamentos (audita a OS em que o equipamento foi retirado — nunca
// avulsa) e Transferência de equipamento (entre almoxarifados). Todo colaborador do COP pede; quem pede vê a análise.
// "Confirmar alteração" e o fechamento manual só valem para o login do Murillo (conferido no banco, ixc_config).
// Banco: database/solicitacoes_auditoria.sql (funções ixc_*; o site não lê a tabela tarefas_ixc direto).
// 29/12: tipo REABERTURA (Murillo: "nas solicitações do analytics, colocar 'REABERTURA'") — OS + motivo + o que fazer;
// banco: database/solicitacoes_reabertura.sql (coluna motivo, p_motivo). Robô: falta analisar/executar-reabertura.js.
// Carregado por js/ui/tarefas.js. Sem o SQL rodado, o botão e a aba simplesmente não aparecem.
(function () {
    const S = { acesso: null, acessoDe: null, lista: null, erro: null, form: false, tipo: "auditoria", rasc: {}, exp: new Set(),
        acao: null, msgForm: "", enviando: false, ok: null, filtro: "abertas" };
    const esc = s => (typeof escaparHtml === "function" ? escaparHtml(s) : String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])));
    const quando = ts => ts ? new Date(ts).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
    const TIPOS = {
        auditoria: { rot: "Auditoria", dica: "Fechamento errado: comodato, materiais, fotos, diagnóstico. Abre a OS de auditoria." },
        conferencia: { rot: "Conferência de equipamentos", dica: "Equipamento retirado sem gerar conferência. A OS de retirada é auditada e refechada com a conferência." },
        transferencia_equipamento: { rot: "Transferência de equipamento", dica: "Entre almoxarifados (Estoque › Transferências)." },
        reabertura: { rot: "Reabertura", dica: "Reabrir uma OS finalizada. Diga o motivo e o que precisa ser feito; a data final segue a regra do motivo." }
    };
    // motivos da reabertura (código gravado no banco → rótulo e regra da data final; ver memória reabertura_data_regra)
    const MOTIVOS_REAB = {
        refazer: ["Refazer serviço (não executado / problema voltou)", "data final = novo fechamento"],
        diagnostico: ["Acerto de diagnóstico", "data final = novo fechamento"],
        nao_concluida: ["OS não concluída / finalizada por engano", "data final = novo fechamento"],
        fluxo: ["Acerto de fluxo (próxima tarefa errada)", "manter a data que o técnico colocou"],
        texto_fotos: ["Correção de texto, fotos ou anexos", "manter a data que o técnico colocou"],
        outro: ["Outro (descrever)", "o Murillo decide a data"]
    };
    const ST = {
        recebido: ["Recebido", "rec"], em_analise: ["Em análise", "ana"], aguardando_ok: ["Aguardando OK do Murillo", "agu"],
        confirmado: ["Confirmado — executando", "exe"], executando: ["Executando", "exe"], executado: ["Executado", "ok"],
        feito_manual: ["Alteração já realizada", "ok"], recusado: ["Não será feita", "nao"], cancelado: ["Cancelado", "canc"], erro: ["Erro na execução", "nao"]
    };
    const ABERTOS = ["recebido", "em_analise", "aguardando_ok", "confirmado", "executando"];
    const aberto = x => ABERTOS.includes(x.status);
    const semFuncao = e => /ixc_|PGRST202|42883|tarefas_ixc|ixc_config/.test(`${e?.code || ""} ${e?.message || ""}`) && /exist|find|schema cache|not found|Could not/i.test(e?.message || "");

    function estilo() {
        if (document.getElementById("estilo-solicitacoesixc")) return;
        const s = document.createElement("style");
        s.id = "estilo-solicitacoesixc";
        s.textContent = `
.tf-btn.sol{border-color:#7c3aed;color:#6d28d9;font-weight:600} html[data-tema="dark"] .tf-btn.sol{color:#c4b5fd}
.sx-seg{display:flex;flex-wrap:wrap;border:1px solid var(--cor-borda);border-radius:12px;overflow:hidden;width:max-content;max-width:100%}
.sx-seg button{border:0;border-right:1px solid var(--cor-borda);background:var(--cor-fundo);color:var(--cor-texto);padding:8px 14px;font:inherit;font-size:.88rem;cursor:pointer}
.sx-seg button:last-child{border-right:0} .sx-seg button.on{background:#7c3aed;color:#fff;font-weight:600}
.sx-form{display:grid;grid-template-columns:2fr 1fr 1fr;gap:10px 12px}
.sx-form label{display:flex;flex-direction:column;gap:5px;font-size:.82rem;font-weight:600}
.sx-form input,.sx-form textarea,.sx-acao textarea{font:inherit;font-weight:400;font-size:.9rem;padding:8px 11px;border:1px solid var(--cor-borda);border-radius:10px;background:var(--cor-fundo);color:var(--cor-texto)}
.sx-form textarea{min-height:60px;resize:vertical} .sx-form .lg{grid-column:1/-1}
.sx-nota{font-size:.8rem;padding:7px 10px;border-radius:10px;background:var(--cor-fundo);border:1px dashed var(--cor-borda);color:var(--cor-texto-suave)}
.sx-item{border:1px solid var(--cor-borda);border-left:4px solid #7c3aed;border-radius:12px;padding:9px 12px;margin-bottom:8px;background:var(--cor-fundo-card)}
.sx-linha{display:flex;align-items:center;gap:8px;cursor:pointer;user-select:none;min-width:0;flex-wrap:wrap}
.sx-nome{flex:1;min-width:160px;font-size:.92rem}
.sx-pill{display:inline-block;padding:2px 9px;border-radius:999px;font-size:.74rem;font-weight:600;white-space:nowrap}
.sx-pill.tipo{background:#ede9fe;color:#6d28d9} .sx-pill.rec{background:#f1f5f9;color:#475569} .sx-pill.ana{background:#dbeafe;color:#1d4ed8}
.sx-pill.agu{background:#fef3c7;color:#92400e} .sx-pill.exe{background:#ede9fe;color:#6d28d9} .sx-pill.ok{background:#dcfce7;color:#15803d}
.sx-pill.nao{background:#fee2e2;color:#b91c1c} .sx-pill.canc{background:#f1f5f9;color:#94a3b8;text-decoration:line-through}
html[data-tema="dark"] .sx-pill.tipo,html[data-tema="dark"] .sx-pill.exe{background:rgba(124,58,237,.2);color:#c4b5fd}
html[data-tema="dark"] .sx-pill.agu{background:#422006;color:#fde68a} html[data-tema="dark"] .sx-pill.rec,html[data-tema="dark"] .sx-pill.canc{background:rgba(255,255,255,.07);color:#9ca3af}
html[data-tema="dark"] .sx-pill.ana{background:rgba(59,130,246,.18);color:#93c5fd} html[data-tema="dark"] .sx-pill.ok{background:rgba(34,197,94,.15);color:#86efac}
html[data-tema="dark"] .sx-pill.nao{background:rgba(220,38,38,.18);color:#fca5a5}
.sx-corpo{margin-top:8px;padding-top:8px;border-top:1px dashed var(--cor-borda);font-size:.86rem}
.sx-meta{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:.78rem;color:var(--cor-texto-suave)}
.sx-trilha{display:flex;margin:8px 0 10px}
.sx-passo{flex:1;text-align:center;position:relative;font-size:.74rem;color:var(--cor-texto-suave)}
.sx-passo .b{width:22px;height:22px;border-radius:50%;margin:0 auto 4px;display:grid;place-items:center;background:var(--cor-fundo);border:2px solid var(--cor-borda);font-weight:700;font-size:.7rem;position:relative;z-index:1}
.sx-passo::before{content:"";position:absolute;top:11px;left:-50%;width:100%;height:2px;background:var(--cor-borda)} .sx-passo:first-child::before{display:none}
.sx-passo.feito .b{background:#16a34a;border-color:#16a34a;color:#fff} .sx-passo.feito::before,.sx-passo.atual::before{background:#16a34a}
.sx-passo.atual .b{background:#fef3c7;border-color:#d97706;color:#92400e} .sx-passo.feito,.sx-passo.atual{color:var(--cor-texto)}
.sx-passo.ruim .b{background:#dc2626;border-color:#dc2626;color:#fff}
.sx-analise{margin-top:8px;border:1px solid var(--cor-borda);border-radius:12px;background:var(--cor-fundo);padding:10px 12px;line-height:1.5}
.sx-analise ul{margin:3px 0 8px;padding-left:18px}
.sx-ok{margin-top:10px;border:2px solid #16a34a;border-radius:12px;padding:10px 12px}
.sx-ok .tf-btn.okf{background:#16a34a;border-color:#16a34a;color:#fff;font-weight:700}
.sx-trava{margin-top:10px;border:1px dashed var(--cor-borda);border-radius:12px;padding:8px 12px;font-size:.8rem;color:var(--cor-texto-suave)}
.sx-acao{display:flex;flex-direction:column;gap:6px;margin-top:8px} .sx-acao textarea{min-height:48px;resize:vertical}
.sx-filtros{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;align-items:center}
.sx-filtros select{font:inherit;font-size:.84rem;padding:6px 12px;border:1px solid var(--cor-borda);border-radius:999px;background:var(--cor-fundo);color:var(--cor-texto)}
@media (max-width:700px){.sx-form{grid-template-columns:1fr}}
`;
        document.head.appendChild(s);
    }

    // ---------- banco ----------
    async function garantirAcesso(uid) {
        if (S.acessoDe === uid && S.acesso) return S.acesso;
        if (S.acessoDe !== uid) { S.lista = null; S.exp = new Set(); S.acao = null; S.form = false; S.rasc = {}; }
        S.acessoDe = uid;
        try {
            const { data, error } = await supabaseClient.rpc("ixc_meu_acesso");
            S.acesso = error ? { cop: false, admin: false, aprovador: false, configurado: false, semBanco: semFuncao(error) } : (data || {});
        } catch { S.acesso = { cop: false, admin: false, aprovador: false, configurado: false }; }
        return S.acesso;
    }
    const ac = () => S.acesso || {};
    const disponivel = () => !!(ac().cop || ac().admin || ac().aprovador);
    async function carregar() {
        if (!disponivel()) return;
        const desde = new Date(Date.now() - 90 * 86400000).toISOString();
        const { data, error } = await supabaseClient.rpc("ixc_solicitacoes", { p_desde: desde });
        if (error) { S.erro = semFuncao(error) ? "O banco ainda não tem as solicitações — rodar database/solicitacoes_auditoria.sql." : error.message; S.lista = S.lista || []; return; }
        S.erro = null; S.lista = data || [];
    }
    const aguardandoMeuOk = () => ac().aprovador ? (S.lista || []).filter(x => x.status === "aguardando_ok").length : 0;

    // ---------- tela ----------
    function htmlForm() {
        const t = S.tipo, r = S.rasc;
        const v = k => esc(r[k] || "");
        const osRot = t === "auditoria" ? "ID da OS (se houver)" : t === "conferencia" ? "OS em que o equipamento foi retirado *" : t === "reabertura" ? "ID da OS a reabrir *" : "OS que gerou o movimento *";
        const mot = MOTIVOS_REAB[r.motivo];
        return `<form class="tf-card" data-sx-form style="display:flex;flex-direction:column;gap:10px">
            <div><b>Solicitar auditoria / conferência / reabertura</b> <span class="tf-suave">— vai para o Murillo; a análise no IXC começa sozinha e nada muda no IXC sem o OK dele.</span></div>
            <div class="sx-seg" role="group" aria-label="Tipo">${Object.entries(TIPOS).map(([k, x]) => `<button type="button" class="${t === k ? "on" : ""}" data-sx-tipo="${k}">${x.rot}</button>`).join("")}</div>
            <div class="tf-suave">${esc(TIPOS[t].dica)}</div>
            <div class="sx-form">
              <label>Nome do cliente *<input name="cliente_nome" maxlength="120" value="${v("cliente_nome")}" placeholder="Ex.: GABRIELA NUNES DE LUCENA CARVALHO" autocomplete="off"></label>
              <label>ID do cliente *<input name="cliente_id" maxlength="9" inputmode="numeric" value="${v("cliente_id")}" placeholder="Ex.: 9980" autocomplete="off"></label>
              <label>${osRot}<input name="os_id" maxlength="10" inputmode="numeric" value="${v("os_id")}" placeholder="Ex.: 2107265" autocomplete="off"></label>
              ${t === "conferencia" || t === "transferencia_equipamento" ? `<label${t === "conferencia" ? ' class="lg"' : ""}>Equipamento — patrimônio ou SN/MAC${t === "transferencia_equipamento" ? " *" : " (opcional)"}<input name="equipamento" maxlength="60" value="${v("equipamento")}" placeholder="Ex.: 81657 ou 48575443EF54E8B5" autocomplete="off"></label>` : ""}
              ${t === "reabertura" ? `<label class="lg">Motivo da reabertura *<select name="motivo" style="font:inherit;font-weight:400;font-size:.9rem;padding:8px 11px;border:1px solid var(--cor-borda);border-radius:10px;background:var(--cor-fundo);color:var(--cor-texto)"><option value="">— escolha —</option>${Object.entries(MOTIVOS_REAB).map(([k, m]) => `<option value="${k}" ${r.motivo === k ? "selected" : ""}>${esc(m[0])}</option>`).join("")}</select>${mot ? `<span class="tf-suave" style="font-weight:400">Data final: ${esc(mot[1])}.</span>` : ""}</label>` : ""}
              ${t === "transferencia_equipamento" ? `<label class="lg" style="grid-column:2/-1">Almoxarifado de destino (opcional)<input name="almox_destino" maxlength="80" value="${v("almox_destino")}" placeholder="Se não souber, o executor sugere" autocomplete="off"></label>` : ""}
              <label class="lg">${t === "transferencia_equipamento" ? "Motivo *" : t === "reabertura" ? "O que precisa ser feito na OS reaberta *" : "Observação (opcional)"}<textarea name="obs" maxlength="500" placeholder="${t === "transferencia_equipamento" ? "Por que transferir, de onde para onde…" : t === "reabertura" ? "Ex.: cliente sem sinal de novo no dia seguinte; voltar com o mesmo técnico" : "Ex.: técnico trocou a ONU e não lançou o comodato"}">${v("obs")}</textarea></label>
            </div>
            <div class="sx-nota">Sem prazo e sem prioridade. Responsável: <b>Murillo</b>. ${t === "reabertura" ? "Um pedido por OS de cada vez." : "Um pedido por cliente e tipo de cada vez."}</div>
            <div style="display:flex;gap:8px;align-items:center;justify-content:flex-end;flex-wrap:wrap">
              <span class="tf-suave" data-sx-msg>${esc(S.msgForm)}</span>
              <button type="button" class="tf-btn" data-sx-fechar>Cancelar</button>
              <button type="submit" class="tf-btn prim" ${S.enviando ? "disabled" : ""}>${S.enviando ? "Enviando…" : "Enviar solicitação"}</button>
            </div>
          </form>`;
    }

    function trilha(x) {
        const fim = !aberto(x);
        const ruim = ["recusado", "cancelado", "erro"].includes(x.status);
        const i = { recebido: 0, em_analise: 1, aguardando_ok: 2, confirmado: 3, executando: 3 }[x.status];
        const rot = ["Recebido", "Em análise", "Aguardando OK", fim ? (ST[x.status] || [x.status])[0] : x.status === "recebido" || x.status === "em_analise" || x.status === "aguardando_ok" ? "Concluída" : "Executando"];
        return `<div class="sx-trilha">${rot.map((r, k) => {
            let c;
            if (!fim) c = k < i ? "feito" : k === i ? "atual" : "";
            else if (k === 3) c = ruim ? "ruim" : "feito";
            else c = x.status === "cancelado" ? (k === 0 ? "feito" : "") : "feito";
            return `<div class="sx-passo ${c}"><div class="b">${c === "feito" ? "✓" : c === "ruim" ? "×" : k + 1}</div>${esc(r)}</div>`;
        }).join("")}</div>`;
    }

    function htmlAnalise(x) {
        const a = x.analise;
        if (!a) return x.status === "recebido" ? `<div class="tf-suave">Aguardando a análise automática começar.</div>`
            : x.status === "em_analise" ? `<div class="tf-suave">🔎 Analisando o cliente no IXC (contrato, OS, comodato, fotos, materiais)…</div>` : "";
        const lista = arr => Array.isArray(arr) && arr.length ? `<ul>${arr.map(s => `<li>${esc(s)}</li>`).join("")}</ul>` : "";
        return `<div class="sx-analise"><b>🔎 Análise automática</b>
            ${a.resumo ? `<div>${esc(a.resumo)}</div>` : ""}
            ${a.achados && a.achados.length ? `<b>Achados</b>${lista(a.achados)}` : ""}
            ${a.acoes && a.acoes.length ? `<b>Alteração proposta no IXC</b>${lista(a.acoes)}` : ""}
            ${x.codigo_ok ? `<div class="tf-suave">Código do OK <b>${esc(x.codigo_ok)}</b>${x.valido_ate ? ` · vale até ${quando(x.valido_ate)}` : ""}</div>` : ""}
          </div>`;
    }

    function htmlAcoes(x) {
        const id = x.tarefa_id, a = S.acao && S.acao.id === id ? S.acao : null;
        if (a) {
            const tit = a.tipo === "confirmar" ? "Confirmar a alteração no IXC? O robô executa exatamente a prévia analisada."
                : a.tipo === "manual" ? "Marcar como alteração já realizada (você fez no IXC). Nada será executado."
                : a.tipo === "recusar" ? "Não fazer. A solicitação fecha como “não será feita”." : "Cancelar o seu pedido?";
            return `<div class="sx-acao"><b>${esc(tit)}</b>
                ${a.tipo === "manual" || a.tipo === "recusar" ? `<textarea data-sx-obs maxlength="500" placeholder="${a.tipo === "recusar" ? "Motivo (aparece para quem pediu)" : "Observação (opcional): o que foi feito"}"></textarea>` : ""}
                <div class="tf-acoes" style="margin-top:0"><span class="tf-suave" data-sx-acao-msg>${esc(a.msg || "")}</span>
                  <button type="button" class="tf-btn peq ${a.tipo === "recusar" || a.tipo === "cancelar" ? "perigo" : "ok"}" data-sx-sim="${id}">${a.tipo === "confirmar" ? "✓ Sim, confirmar" : a.tipo === "cancelar" ? "Cancelar pedido" : "Confirmar"}</button>
                  <button type="button" class="tf-btn peq" data-sx-nao>Voltar</button></div></div>`;
        }
        if (ac().aprovador) {
            if (x.status === "aguardando_ok") return `<div class="sx-ok"><b>Seu OK</b> <span class="tf-suave">— também vale "OK ${esc(x.codigo_ok || "")}" no WhatsApp ou Aprovar no Escritório MC (vale o primeiro)</span>
                <div class="tf-acoes">${x.previa_hash ? `<button type="button" class="tf-btn okf" data-sx-acao="confirmar" data-sx-id="${id}">✓ Confirmar alteração</button>` : ""}
                  <button type="button" class="tf-btn ok" data-sx-acao="manual" data-sx-id="${id}">Alteração já realizada</button>
                  <button type="button" class="tf-btn peq perigo" data-sx-acao="recusar" data-sx-id="${id}">Não fazer</button></div></div>`;
            if (["recebido", "em_analise", "erro"].includes(x.status)) return `<div class="tf-acoes">
                <button type="button" class="tf-btn peq ok" data-sx-acao="manual" data-sx-id="${id}">Alteração já realizada</button>
                <button type="button" class="tf-btn peq perigo" data-sx-acao="recusar" data-sx-id="${id}">Não fazer</button></div>`;
            return "";
        }
        let h = "";
        if (x.status === "aguardando_ok") h += `<div class="sx-trava">🔒 Aguardando o OK do Murillo (site, Escritório MC ou WhatsApp). Só o login dele confirma alteração no IXC.</div>`;
        if (x.status === "recebido" && (x.minha || ac().admin)) h += `<div class="tf-acoes"><button type="button" class="tf-btn peq" data-sx-acao="cancelar" data-sx-id="${id}">Cancelar pedido</button></div>`;
        return h;
    }

    function htmlItem(x) {
        const [stTxt, stCls] = ST[x.status] || [x.status, "rec"];
        const exp = S.exp.has(x.tarefa_id) || (S.acao && S.acao.id === x.tarefa_id);
        const tipo = (TIPOS[x.tipo] || {}).rot || x.tipo;
        const linha = `<div class="sx-linha" data-sx-exp="${x.tarefa_id}" role="button" tabindex="0" aria-expanded="${exp}">
            <span class="tf-seta">${exp ? "▾" : "▸"}</span><span class="sx-pill tipo">${esc(tipo)}</span>
            <b class="sx-nome">${x.tipo === "reabertura" && x.os_id ? `OS ${esc(x.os_id)} · ` : ""}${esc(x.cliente_id)} — ${esc(x.cliente_nome)}</b>
            ${x.os_criada ? `<span class="sx-pill ok">OS ${esc(x.os_criada)}</span>` : x.status === "aguardando_ok" && x.codigo_ok ? `<span class="sx-pill agu">${esc(x.codigo_ok)}</span>` : ""}
            <span class="sx-pill ${stCls}">${esc(stTxt)}</span><span class="tf-hora">${quando(x.criado_em)}</span></div>`;
        if (!exp) return `<div class="sx-item">${linha}</div>`;
        return `<div class="sx-item">${linha}<div class="sx-corpo">${trilha(x)}
            <div class="sx-meta"><span>Cliente <b>${esc(x.cliente_id)}</b> ${esc(x.cliente_nome)}</span>
              ${x.os_id ? `<span>OS ${esc(x.os_id)}</span>` : ""}${x.motivo ? `<span>Motivo <b>${esc((MOTIVOS_REAB[x.motivo] || [x.motivo])[0])}</b></span>` : ""}${x.equipamento ? `<span>Equipamento ${esc(x.equipamento)}</span>` : ""}
              ${x.almox_destino ? `<span>Destino ${esc(x.almox_destino)}</span>` : ""}
              <span>de ${esc(x.solicitante_nome || "—")} · ${quando(x.criado_em)}</span><span>Com <b>Murillo</b></span>
              ${x.canal_ok ? `<span>OK pelo ${esc({ escritorio: "Escritório MC", whatsapp: "WhatsApp", site: "site" }[x.canal_ok] || x.canal_ok)}</span>` : ""}</div>
            ${x.obs ? `<div class="tf-desc">${esc(x.obs)}</div>` : ""}
            ${htmlAnalise(x)}
            ${x.os_criada ? `<div style="margin-top:6px"><b>OS criada:</b> ${esc(x.os_criada)}</div>` : ""}
            ${x.fechado_obs ? `<div class="tf-ret">📝 ${esc(x.fechado_obs)}</div>` : ""}
            ${x.erro ? `<div class="tf-aviso erro" style="margin-top:6px">${esc(x.erro)}</div>` : ""}
            ${htmlAcoes(x)}
          </div></div>`;
    }

    function html() {
        estilo();
        if (!disponivel()) return `<div class="tf-card tf-vazio">${ac().semBanco ? "As solicitações ainda não estão ativas no banco." : "Solicitações IXC são para os colaboradores do COP."}</div>`;
        const todas = S.lista;
        if (todas === null) return `${S.form ? htmlForm() : ""}<div class="tf-card tf-vazio">Carregando as solicitações…</div>`;
        const vis = todas.filter(x => S.filtro === "todas" || (S.filtro === "abertas" ? aberto(x) : x.tipo === S.filtro));
        const verTodas = ac().admin || ac().aprovador;
        const nAb = todas.filter(aberto).length;
        return `${S.erro ? `<div class="tf-aviso erro">${esc(S.erro)}</div>` : ""}
          ${S.ok ? `<div class="tf-aviso" style="background:#dcfce7;color:#15803d">${esc(S.ok)}</div>` : ""}
          ${S.form ? htmlForm() : ""}
          <div class="tf-card">
            <div class="sx-filtros"><b style="flex:1">${verTodas ? "Solicitações de auditoria / conferência / transferência / reabertura" : "Minhas solicitações"}</b>
              <select data-sx-filtro aria-label="Filtro">${[["abertas", `Em aberto (${nAb})`], ["todas", "Todas (90 dias)"], ...Object.entries(TIPOS).map(([k, x]) => [k, x.rot])].map(([v, r]) => `<option value="${v}" ${S.filtro === v ? "selected" : ""}>${esc(r)}</option>`).join("")}</select></div>
            ${vis.map(htmlItem).join("") || `<div class="tf-vazio">${S.filtro === "abertas" ? "Nenhuma solicitação em aberto." : "Nenhuma solicitação neste filtro."}</div>`}
          </div>`;
    }

    // ---------- ações ----------
    function lerForm(f) {
        ["cliente_nome", "cliente_id", "os_id", "equipamento", "almox_destino", "obs", "motivo"].forEach(k => { if (f[k]) S.rasc[k] = f[k].value; });
    }
    function validar() {
        const r = S.rasc, t = S.tipo, txt = k => String(r[k] || "").trim();
        if (txt("cliente_nome").length < 2) return "Informe o nome do cliente.";
        if (!/^\d{1,9}$/.test(txt("cliente_id"))) return "ID do cliente: só números.";
        if (txt("os_id") && !/^\d{1,10}$/.test(txt("os_id"))) return "ID da OS: só números.";
        if (t !== "auditoria" && !txt("os_id")) return t === "conferencia" ? "Informe a OS em que o equipamento foi retirado." : t === "reabertura" ? "Informe o ID da OS a reabrir." : "Informe a OS que gerou o movimento.";
        if (t === "reabertura" && !MOTIVOS_REAB[txt("motivo")]) return "Escolha o motivo da reabertura.";
        if (t === "reabertura" && txt("obs").length < 5) return "Descreva o que precisa ser feito na OS reaberta.";
        if (t === "transferencia_equipamento" && !txt("equipamento")) return "Informe o patrimônio ou SN/MAC do equipamento.";
        if (t === "transferencia_equipamento" && txt("obs").length < 5) return "Informe o motivo da transferência.";
        return "";
    }

    function ligar(alvo, rerender) {
        const on = (sel, ev, fn) => alvo.querySelectorAll(sel).forEach(el => el.addEventListener(ev, fn));
        const form = alvo.querySelector("[data-sx-form]");
        on("[data-sx-tipo]", "click", e => { if (form) lerForm(form); S.tipo = e.currentTarget.dataset.sxTipo; S.msgForm = ""; rerender(); });
        on("[data-sx-fechar]", "click", () => { S.form = false; S.msgForm = ""; rerender(); });
        on("[data-sx-form]", "submit", async e => {
            e.preventDefault();
            lerForm(e.currentTarget);
            const erro = validar();
            if (erro) { S.msgForm = erro; rerender(); return; }
            const r = S.rasc, t = S.tipo;
            S.enviando = true; S.msgForm = ""; rerender();
            const params = {
                p_tipo: t, p_cliente_id: String(r.cliente_id).trim(), p_cliente_nome: String(r.cliente_nome).trim(),
                p_os_id: String(r.os_id || "").trim() || null, p_equipamento: t === "auditoria" || t === "reabertura" ? null : (String(r.equipamento || "").trim() || null),
                p_almox_destino: t === "transferencia_equipamento" ? (String(r.almox_destino || "").trim() || null) : null,
                p_obs: String(r.obs || "").trim().slice(0, 500) || null };
            if (t === "reabertura") params.p_motivo = String(r.motivo || "").trim(); // só a reabertura manda (os outros tipos funcionam com ou sem o SQL novo)
            const { data, error } = await supabaseClient.rpc("ixc_solicitar", params);
            S.enviando = false;
            if (error) { S.msgForm = "Não enviou: " + (error.message || error); rerender(); return; }
            S.ok = `Solicitação enviada (tarefa #${data}) — ${TIPOS[t].rot}, cliente ${String(r.cliente_id).trim()}. Vai para o Murillo.`;
            S.form = false; S.rasc = {}; S.filtro = "abertas";
            if (data) S.exp.add(Number(data));
            await carregar(); rerender();
            setTimeout(() => { S.ok = null; }, 15000);
        });
        on("[data-sx-form] select[name=motivo]", "change", () => { if (form) lerForm(form); rerender(); });
        on("[data-sx-filtro]", "change", e => { S.filtro = e.target.value; rerender(); });
        const alternar = id => { if (form) lerForm(form); if (S.exp.has(id)) S.exp.delete(id); else S.exp.add(id); if (S.acao && S.acao.id === id) S.acao = null; rerender(); };
        on("[data-sx-exp]", "click", e => alternar(Number(e.currentTarget.dataset.sxExp)));
        on("[data-sx-exp]", "keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); alternar(Number(e.currentTarget.dataset.sxExp)); } });
        on("[data-sx-acao]", "click", e => { S.acao = { id: Number(e.currentTarget.dataset.sxId), tipo: e.currentTarget.dataset.sxAcao }; S.exp.add(S.acao.id); rerender(); });
        on("[data-sx-nao]", "click", () => { S.acao = null; rerender(); });
        on("[data-sx-sim]", "click", async e => {
            const a = S.acao; if (!a) return;
            const x = (S.lista || []).find(y => y.tarefa_id === a.id); if (!x) return;
            const obs = (alvo.querySelector("[data-sx-obs]") || {}).value || null;
            if (a.tipo === "recusar" && !String(obs || "").trim()) { a.msg = "Escreva o motivo."; rerender(); return; }
            e.currentTarget.disabled = true;
            const r = a.tipo === "confirmar" ? await supabaseClient.rpc("ixc_confirmar", { p_tarefa_id: a.id, p_hash: x.previa_hash })
                : a.tipo === "cancelar" ? await supabaseClient.rpc("ixc_cancelar", { p_tarefa_id: a.id })
                : await supabaseClient.rpc("ixc_fechar", { p_tarefa_id: a.id, p_como: a.tipo === "manual" ? "feito_manual" : "recusado", p_obs: obs });
            if (r.error) { a.msg = r.error.message || String(r.error); await carregar(); rerender(); return; }
            S.acao = null;
            await carregar(); rerender(true);
        });
    }

    window.SolicitacoesIxc = {
        garantirAcesso, carregar, html, ligar, aguardandoMeuOk, estilo,
        acesso: ac, disponivel, podeSolicitar: () => !!ac().cop,
        abrirForm() { S.form = true; S.msgForm = ""; S.ok = null; },
        formAberto: () => S.form || !!S.acao,
        limparUsuario() { S.acesso = null; S.acessoDe = null; S.lista = null; S.exp = new Set(); S.acao = null; S.form = false; }
    };
})();
