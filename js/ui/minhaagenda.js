// Tarefas > Minha agenda (03/12/2026)
// Pendências pessoais de cada usuário — PARTICULAR (tabela agenda_pessoal, RLS só do dono; database/agenda_pessoal.sql).
// Adição rápida em português ("ligar Technomais amanhã 14h", "relatório sexta !", "conferir lacres 05/12"),
// seções Atrasados / Hoje / Amanhã / Próximos / Sem data / Feitos (30 dias), lembrete no navegador na hora marcada.
// Os itens de hoje e atrasados entram no contador de Tarefas da engrenagem dourada (tarefas.js).
(function () {
    "use strict";
    const A = { itens: null, erro: null, semTabela: false, editando: null, verFeitos: false, alvo: null, rasc: "", carregando: false };
    const TIT_MAX = 300, NOTA_MAX = 2000;
    const esc = s => (typeof escaparHtml === "function" ? escaparHtml(s) : String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])));
    const z = n => String(n).padStart(2, "0");
    const isoDe = d => `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
    const hojeIso = () => isoDe(new Date());
    const maisDias = n => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return isoDe(d); };
    const hh = h => (h ? String(h).slice(0, 5) : "");
    const DIAS_SEM = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
    const rotDia = iso => {
        if (!iso) return "";
        if (iso === hojeIso()) return "hoje";
        if (iso === maisDias(1)) return "amanhã";
        if (iso === maisDias(-1)) return "ontem";
        const d = new Date(iso + "T12:00:00"), dif = Math.round((d - new Date(hojeIso() + "T12:00:00")) / 86400000);
        const br = `${z(d.getDate())}/${z(d.getMonth() + 1)}`;
        return dif > 1 && dif < 7 ? `${DIAS_SEM[d.getDay()]} ${br}` : br;
    };
    const eu = () => (typeof APP !== "undefined" && APP && APP.usuario && APP.usuario.id) || null;
    const semTabela = e => /agenda_pessoal|relation .* does not exist|PGRST205|42P01/i.test(String((e && (e.message || e.code)) || e));

    // ---------- adição rápida: tira data/hora/prioridade do texto ----------
    const SEM = [["domingo", 0], ["segunda(?:-feira)?", 1], ["ter[cç]a(?:-feira)?", 2], ["quarta(?:-feira)?", 3],
        ["quinta(?:-feira)?", 4], ["sexta(?:-feira)?", 5], ["s[aá]bado", 6]];
    function interpretar(txt) {
        let t = " " + txt + " ", dia = null, hora = null, alta = false;
        const tira = re => { const m = t.match(re); if (m) t = t.replace(re, " "); return m; };
        if (/!/.test(t)) { alta = true; t = t.replace(/!+/g, " "); }
        let m;
        if ((m = tira(/\s(?:[àa]s?\s+)?(\d{1,2})(?:h(\d{2})?|:(\d{2}))(?=\s)/i))) {
            const H = +m[1], M = +(m[2] || m[3] || 0);
            if (H < 24 && M < 60) hora = `${z(H)}:${z(M)}`;
        }
        if (tira(/\s(?:para\s+|pra\s+)?depois\s+de\s+amanh[ãa](?=\s)/i)) dia = maisDias(2);
        else if (tira(/\s(?:para\s+|pra\s+)?amanh[ãa](?=\s)/i)) dia = maisDias(1);
        else if (tira(/\s(?:para\s+|pra\s+)?hoje(?=\s)/i)) dia = hojeIso();
        else if ((m = tira(/\s(?:dia\s+|em\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?=\s)/))) {
            const hoje = new Date(); let a = m[3] ? +m[3] : hoje.getFullYear(); if (a < 100) a += 2000;
            const d = new Date(a, +m[2] - 1, +m[1], 12);
            if (!m[3] && d < new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate())) d.setFullYear(a + 1);
            if (d.getDate() === +m[1]) dia = isoDe(d);
        } else {
            for (const [re, wd] of SEM) {
                if (tira(new RegExp(`\\s(?:na\\s+|no\\s+|para\\s+|pra\\s+)?(?:pr[óo]xim[ao]\\s+)?${re}(?=\\s)`, "i"))) {
                    const d = new Date(); d.setHours(12, 0, 0, 0);
                    d.setDate(d.getDate() + ((wd - d.getDay() + 7) % 7));
                    dia = isoDe(d); break;
                }
            }
        }
        if (hora && !dia) dia = hojeIso();
        return { titulo: t.replace(/\s+/g, " ").trim(), dia, hora, prioridade: alta ? "alta" : "normal" };
    }

    // ---------- banco ----------
    async function carregar() {
        if (!eu() || typeof supabaseClient === "undefined" || A.carregando) return;
        A.carregando = true;
        try {
            const desde = new Date(Date.now() - 30 * 86400000).toISOString();
            const { data, error } = await supabaseClient.from("agenda_pessoal").select("*")
                .or(`feito_em.is.null,feito_em.gte.${desde}`).order("criado_em").limit(1000);
            if (error) throw error;
            A.itens = data || []; A.erro = null; A.semTabela = false;
        } catch (e) {
            A.semTabela = semTabela(e);
            A.erro = A.semTabela ? null : "Não consegui ler a agenda: " + (e.message || e);
            if (A.itens === null) A.itens = [];
        } finally {
            A.carregando = false;
            document.dispatchEvent(new CustomEvent("tarefas-atualizadas"));
        }
    }
    async function gravar(op) {
        const { error } = await op;
        if (error) { A.erro = (semTabela(error) ? "O banco ainda não tem a tabela da agenda — rodar database/agenda_pessoal.sql. " : "Não salvou: ") + error.message; return false; }
        A.erro = null; return true;
    }
    const tab = () => supabaseClient.from("agenda_pessoal");
    async function criar(v) {
        if (!v.titulo) return;
        if (await gravar(tab().insert({ titulo: v.titulo.slice(0, TIT_MAX), dia: v.dia || null, hora: v.hora || null, prioridade: v.prioridade || "normal", nota: v.nota || null })))
            await carregar();
        render();
    }
    async function alterar(id, campos) {
        const i = (A.itens || []).find(x => x.id === id);
        if (i) Object.assign(i, campos);          // otimista: a tela muda na hora
        render();
        if (await gravar(tab().update({ ...campos, atualizado_em: new Date().toISOString() }).eq("id", id))) await carregar();
        render();
    }
    async function excluir(id) {
        A.itens = (A.itens || []).filter(x => x.id !== id); render();
        await gravar(tab().delete().eq("id", id)); await carregar(); render();
    }

    // ---------- tela ----------
    const CSS = `
.ag-add{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.ag-add input[type=text]{flex:1;min-width:240px;padding:10px 14px;border:1px solid var(--cor-borda);border-radius:12px;font:inherit;background:var(--cor-fundo);color:var(--cor-texto)}
.ag-add input[type=date],.ag-add input[type=time],.ag-edit input,.ag-edit textarea,.ag-edit select{padding:8px 10px;border:1px solid var(--cor-borda);border-radius:10px;font:inherit;font-size:.88rem;background:var(--cor-fundo);color:var(--cor-texto)}
.ag-dica{color:var(--cor-texto-suave);font-size:.8rem;margin:6px 2px 0}
.ag-prev{color:var(--cor-primaria);font-size:.8rem;margin:4px 2px 0;min-height:1em}
.ag-sec{margin-top:16px}
.ag-sec h4{margin:0 0 6px;font-size:.78rem;text-transform:uppercase;letter-spacing:.05em;color:var(--cor-texto-suave);display:flex;gap:8px;align-items:center}
.ag-sec.atras h4{color:#dc2626}
.ag-sec h4 b{background:var(--cor-fundo-elevado);border:1px solid var(--cor-borda);border-radius:999px;padding:0 8px;font-size:.75rem;color:var(--cor-texto)}
.ag-lista{list-style:none;margin:0;padding:0;border:1px solid var(--cor-borda);border-radius:14px;background:var(--cor-fundo-card);overflow:hidden}
.ag-item{display:flex;gap:10px;align-items:flex-start;padding:10px 14px;border-top:1px solid var(--cor-borda)}
.ag-item:first-child{border-top:0}
.ag-item input[type=checkbox]{width:18px;height:18px;margin-top:2px;accent-color:var(--cor-primaria);cursor:pointer;flex:none}
.ag-corpo{flex:1;min-width:0;cursor:pointer}
.ag-tit{font-weight:500;overflow-wrap:anywhere}
.ag-item.alta .ag-tit{font-weight:700}
.ag-item.feito .ag-tit{text-decoration:line-through;color:var(--cor-texto-suave);font-weight:400}
.ag-meta{display:flex;gap:6px;flex-wrap:wrap;margin-top:3px;font-size:.78rem;color:var(--cor-texto-suave)}
.ag-chip{border:1px solid var(--cor-borda);border-radius:999px;padding:0 8px}
.ag-chip.atras{border-color:#fca5a5;color:#dc2626}
.ag-chip.alta{border-color:#f59e0b;color:#b45309}
.ag-nota{white-space:pre-wrap;font-size:.84rem;color:var(--cor-texto-suave);margin-top:3px;overflow-wrap:anywhere}
.ag-acoes{display:flex;gap:4px;flex:none}
.ag-acoes button{border:0;background:none;cursor:pointer;color:var(--cor-texto-suave);font-size:.95rem;padding:2px 6px;border-radius:8px}
.ag-acoes button:hover{background:var(--cor-fundo-elevado);color:var(--cor-texto)}
.ag-edit{display:grid;gap:8px;flex:1}
.ag-edit-linha{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.ag-edit textarea{min-height:60px;resize:vertical}
.ag-vazio{color:var(--cor-texto-suave);padding:24px;text-align:center}
.ag-toast{position:fixed;left:16px;bottom:16px;z-index:9999;max-width:340px;background:var(--cor-fundo-card);border:1px solid var(--cor-primaria);border-radius:14px;padding:12px 14px;box-shadow:0 10px 30px #0003;font-size:.9rem}
.ag-toast b{display:block;margin-bottom:2px}
.ag-toast button{margin-top:8px}
html[data-tema="dark"] .ag-chip.atras{border-color:#7f1d1d;color:#fca5a5}`;
    function estilo() {
        if (document.getElementById("agCss")) return;
        const s = document.createElement("style"); s.id = "agCss"; s.textContent = CSS; document.head.appendChild(s);
    }

    function secoes() {
        const h = hojeIso(), am = maisDias(1);
        const abertos = (A.itens || []).filter(i => !i.feito_em);
        const ord = (a, b) => String(a.dia || "").localeCompare(String(b.dia || "")) || String(a.hora || "99").localeCompare(String(b.hora || "99"))
            || ((b.prioridade === "alta") - (a.prioridade === "alta")) || a.id - b.id;
        const g = (f) => abertos.filter(f).sort(ord);
        return [
            ["atras", "Atrasados", g(i => i.dia && i.dia < h)],
            ["hoje", "Hoje", g(i => i.dia === h)],
            ["amanha", "Amanhã", g(i => i.dia === am)],
            ["prox", "Próximos", g(i => i.dia && i.dia > am)],
            ["semdata", "Sem data", g(i => !i.dia)]
        ];
    }

    function htmlItem(i) {
        const h = hojeIso(), feito = !!i.feito_em, atras = !feito && i.dia && i.dia < h;
        if (A.editando === i.id) return `<li class="ag-item"><form class="ag-edit" data-ag-edit="${i.id}">
            <input name="titulo" maxlength="${TIT_MAX}" value="${esc(i.titulo)}" required aria-label="O que fazer">
            <textarea name="nota" maxlength="${NOTA_MAX}" placeholder="Anotação (opcional)" aria-label="Anotação">${esc(i.nota || "")}</textarea>
            <div class="ag-edit-linha">
              <input type="date" name="dia" value="${esc(i.dia || "")}" aria-label="Dia">
              <input type="time" name="hora" value="${esc(hh(i.hora))}" aria-label="Hora">
              <select name="prioridade" aria-label="Prioridade"><option value="normal">Normal</option><option value="alta" ${i.prioridade === "alta" ? "selected" : ""}>Importante</option></select>
              <span style="flex:1"></span>
              <button type="button" class="tf-btn" data-ag-cancelar>Cancelar</button>
              <button type="submit" class="tf-btn prim">Salvar</button>
            </div></form></li>`;
        const meta = [
            i.dia ? `<span class="ag-chip ${atras ? "atras" : ""}">📅 ${esc(rotDia(i.dia))}${i.hora ? ` · ${hh(i.hora)}` : ""}${atras ? " · atrasado" : ""}</span>` : "",
            i.prioridade === "alta" && !feito ? `<span class="ag-chip alta">importante</span>` : "",
            feito ? `<span>feito ${esc(new Date(i.feito_em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }))}</span>` : ""
        ].filter(Boolean).join("");
        return `<li class="ag-item ${i.prioridade === "alta" ? "alta" : ""} ${feito ? "feito" : ""}">
            <input type="checkbox" data-ag-feito="${i.id}" ${feito ? "checked" : ""} aria-label="${feito ? "Desmarcar" : "Marcar como feito"}: ${esc(i.titulo)}">
            <div class="ag-corpo" data-ag-editar="${i.id}" title="Clique para editar">
              <div class="ag-tit">${esc(i.titulo)}</div>
              ${meta ? `<div class="ag-meta">${meta}</div>` : ""}
              ${i.nota ? `<div class="ag-nota">${esc(i.nota)}</div>` : ""}
            </div>
            <div class="ag-acoes">${!feito ? `<button type="button" data-ag-adiar="${i.id}" title="Passar para amanhã">⏭</button>` : ""}<button type="button" data-ag-excluir="${i.id}" title="Excluir">🗑</button></div>
          </li>`;
    }

    function render(alvo) {
        if (alvo) A.alvo = alvo;
        const el = A.alvo;
        if (!el || !el.isConnected) return;
        estilo();
        if (A.itens === null) { el.innerHTML = `<div class="tf-card ag-vazio">Carregando a sua agenda…</div>`; carregar().then(() => render()); return; }
        if (A.semTabela) { el.innerHTML = `<div class="tf-aviso">A agenda pessoal ainda não foi ativada no banco — rodar <b>database/agenda_pessoal.sql</b> no SQL Editor do Supabase.</div>`; return; }
        const foco = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.agNovo : undefined;
        const secs = secoes(), total = secs.reduce((s, x) => s + x[2].length, 0);
        const feitos = (A.itens || []).filter(i => i.feito_em).sort((a, b) => String(b.feito_em).localeCompare(String(a.feito_em)));
        const prev = A.rasc ? interpretar(A.rasc) : null;
        el.innerHTML = `
          ${A.erro ? `<div class="tf-aviso erro">${esc(A.erro)}</div>` : ""}
          <div class="tf-card">
            <form class="ag-add" data-ag-form>
              <input type="text" data-ag-novo="1" maxlength="${TIT_MAX}" placeholder="O que você precisa fazer? Ex.: ligar Technomais amanhã 14h" value="${esc(A.rasc)}" aria-label="Nova pendência" autocomplete="off">
              <input type="date" data-ag-dia aria-label="Dia (opcional)" title="Dia (opcional)">
              <input type="time" data-ag-hora aria-label="Hora (opcional)" title="Hora (opcional)">
              <button type="submit" class="tf-btn prim">+ Adicionar</button>
            </form>
            <div class="ag-prev">${prev && prev.titulo && (prev.dia || prev.prioridade === "alta") ? `→ “${esc(prev.titulo)}”${prev.dia ? ` · ${esc(rotDia(prev.dia))}` : ""}${prev.hora ? ` às ${prev.hora}` : ""}${prev.prioridade === "alta" ? " · importante" : ""}` : ""}</div>
            <p class="ag-dica">Escreva a data no texto (hoje, amanhã, sexta, 05/12, 14h, 9:30) ou use os campos. Termine com <b>!</b> para marcar como importante. Só você vê esta lista.</p>
          </div>
          ${secs.filter(s => s[2].length).map(([k, rot, l]) => `<div class="ag-sec ${k}"><h4>${rot} <b>${l.length}</b></h4><ul class="ag-lista">${l.map(htmlItem).join("")}</ul></div>`).join("")
            || `<div class="tf-card ag-vazio" style="margin-top:16px">Nada pendente. 🎉</div>`}
          ${feitos.length ? `<div class="ag-sec"><h4><button type="button" class="tf-btn" data-ag-feitos>${A.verFeitos ? "▾" : "▸"} Feitos nos últimos 30 dias (${feitos.length})</button></h4>
            ${A.verFeitos ? `<ul class="ag-lista">${feitos.map(htmlItem).join("")}</ul>` : ""}</div>` : ""}`;
        ligar(el);
        if (foco) { const i = el.querySelector("[data-ag-novo]"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
        void total;
    }

    function ligar(el) {
        const on = (sel, ev, fn) => el.querySelectorAll(sel).forEach(x => x.addEventListener(ev, fn));
        on("[data-ag-novo]", "input", e => {
            A.rasc = e.target.value;
            const p = el.querySelector(".ag-prev"), v = A.rasc ? interpretar(A.rasc) : null;
            if (p) p.textContent = v && v.titulo && (v.dia || v.prioridade === "alta") ? `→ “${v.titulo}”${v.dia ? ` · ${rotDia(v.dia)}` : ""}${v.hora ? ` às ${v.hora}` : ""}${v.prioridade === "alta" ? " · importante" : ""}` : "";
        });
        on("[data-ag-form]", "submit", async e => {
            e.preventDefault();
            const f = e.currentTarget, txt = f.querySelector("[data-ag-novo]").value.trim();
            if (!txt) return;
            const v = interpretar(txt), d = f.querySelector("[data-ag-dia]").value, h = f.querySelector("[data-ag-hora]").value;
            if (d) v.dia = d;
            if (h) { v.hora = h; if (!v.dia) v.dia = hojeIso(); }
            if (!v.titulo) v.titulo = txt;
            A.rasc = "";
            await criar(v);
            const i = A.alvo && A.alvo.querySelector("[data-ag-novo]"); if (i) i.focus();
        });
        on("[data-ag-feito]", "change", e => alterar(Number(e.target.dataset.agFeito), { feito_em: e.target.checked ? new Date().toISOString() : null }));
        on("[data-ag-adiar]", "click", e => {
            const id = Number(e.currentTarget.dataset.agAdiar), i = (A.itens || []).find(x => x.id === id);
            const base = i && i.dia && i.dia >= hojeIso() ? new Date(i.dia + "T12:00:00") : new Date();
            base.setDate(base.getDate() + 1);
            alterar(id, { dia: isoDe(base) });
        });
        on("[data-ag-excluir]", "click", e => {
            const b = e.currentTarget;
            if (b.dataset.conf) { excluir(Number(b.dataset.agExcluir)); return; }
            b.dataset.conf = "1"; b.textContent = "Excluir?"; b.style.color = "#dc2626";
            setTimeout(() => { if (b.isConnected) { delete b.dataset.conf; b.textContent = "🗑"; b.style.color = ""; } }, 3000);
        });
        on("[data-ag-editar]", "click", e => { A.editando = Number(e.currentTarget.dataset.agEditar); render(); A.alvo.querySelector('[data-ag-edit] [name="titulo"]')?.focus(); });
        on("[data-ag-cancelar]", "click", () => { A.editando = null; render(); });
        on("[data-ag-edit]", "submit", e => {
            e.preventDefault();
            const f = e.currentTarget, id = Number(f.dataset.agEdit), titulo = f.titulo.value.trim();
            if (!titulo) return;
            A.editando = null;
            alterar(id, { titulo: titulo.slice(0, TIT_MAX), nota: f.nota.value.trim().slice(0, NOTA_MAX) || null, dia: f.dia.value || null, hora: f.hora.value || null, prioridade: f.prioridade.value });
        });
        on("[data-ag-feitos]", "click", () => { A.verFeitos = !A.verFeitos; render(); });
    }

    // ---------- lembrete na hora marcada (com o site aberto) ----------
    const avisados = new Set();
    function lembretes() {
        const h = hojeIso(), agora = new Date(), hm = `${z(agora.getHours())}:${z(agora.getMinutes())}`;
        for (const i of A.itens || []) {
            if (i.feito_em || i.dia !== h || !i.hora) continue;
            const k = `${i.id}|${i.dia}|${hh(i.hora)}`;
            if (avisados.has(k) || hh(i.hora) > hm) continue;
            avisados.add(k);
            // só avisa o que venceu há menos de 15 min (abrir o site às 16h não dispara tudo do dia)
            const [H, M] = hh(i.hora).split(":").map(Number);
            if ((agora.getHours() * 60 + agora.getMinutes()) - (H * 60 + M) > 15) continue;
            try { if ("Notification" in window && Notification.permission === "granted") new Notification("Minha agenda", { body: `${hh(i.hora)} · ${i.titulo}`, tag: "ag-" + i.id, icon: "img/logo.png" }); } catch { }
            const t = document.createElement("div");
            t.className = "ag-toast"; estilo();
            t.innerHTML = `<b>⏰ ${esc(hh(i.hora))} · Minha agenda</b>${esc(i.titulo)}<div><button type="button" class="tf-btn">Ok</button></div>`;
            t.querySelector("button").onclick = () => t.remove();
            document.body.appendChild(t);
            setTimeout(() => t.remove(), 120000);
        }
    }

    // itens de hoje e atrasados, no formato das tarefas (para a engrenagem dourada)
    function pendentes() {
        const h = hojeIso();
        return (A.itens || []).filter(i => !i.feito_em && i.dia && i.dia <= h)
            .map(i => ({ id: "ag" + i.id, titulo: i.titulo, status: "pendente", prazo: i.dia, prioridade: i.prioridade === "alta" ? "alta" : "normal", criado_por_nome: "minha agenda", agenda: true }));
    }

    window.MinhaAgenda = { render, carregar, pendentes };

    // primeira leitura depois do login; depois a cada 5 min (tabela pequena, só as linhas do próprio usuário)
    const esperaLogin = setInterval(() => {
        if (!eu() || typeof supabaseClient === "undefined") return;
        clearInterval(esperaLogin);
        let conferidoEm = Date.now();
        carregar().then(() => render());
        const atualizar = () => {
            if (document.hidden) return;            // 16/12 (cota do Supabase): aba escondida não consulta; confere ao voltar
            if (A.editando || (document.activeElement && document.activeElement.closest && document.activeElement.closest(".ag-add"))) return;
            conferidoEm = Date.now();
            carregar().then(() => render());
        };
        setInterval(atualizar, 300000);
        document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - conferidoEm >= 300000) atualizar(); });
        setInterval(lembretes, 30000);
    }, 1500);
})();
