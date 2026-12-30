// Gestão de Ordens > "Roteiro interno" (30/12/2026) — substitui o "Pré-agend. interno" (nunca publicado).
// Murillo: "Preciso daquela aba de roteirização pronta". Ata: Escritório\Reuniões\2026-12-21-roteiro-interno.md;
// protótipo aprovado ("Ficou top"): C:\cop-robo\prototipos\roteiro-interno\index-v2.html.
// Contrato (tabelas, fluxo, robô): previas\roteiro-interno\CONTRATO-roteiro.md · SQL: database\roteiro_interno.sql.
//
// Uma aba por cidade; o ROBÔ propõe (roteiro_dia + roteiro_item), o roteirista ajusta aqui (Manter / Retirar D+2 / trocar
// técnico / hora / observação / + Adicionar / + Incluir dos que ficaram de fora) e configura cada técnico (bairros pelo
// histórico + máximo de OS/dia). "Começar agendamento" (perfil admin ou o Murillo) chama roteiro_aprovar: o banco reserva
// as OS e manda linhas já confirmadas para agenda_pedidos, que o robô (C:\cop-robo\agenda-pedidos) grava no IXC.
// O site NUNCA grava no IXC.
//
// Supabase (poupar): roteiro_dia do dia (12 linhas) ao abrir; itens + config SÓ da cidade aberta; mensagens da OS do
// arquivo do R2 (buscarOsPendentesCacheado, já em cache) só ao clicar; a cada 15 s só status/versão e SÓ enquanto o robô
// trabalha (gerar/gerando/aprovado/executando). Sem realtime.
// Prévia: previas\roteiro-interno\previa.html injeta window.ROTEIRO_API (dados fictícios) no lugar do Supabase.
(function () {
    "use strict";

    const SEC = "secao-agenda-roteiro";
    const ALVO = "agendaRoteiroConteudo";
    const HORAS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
    const DIAS = ["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SÁB"];
    // Padrão das cidades (decisão do Murillo 21/12). O admin pode sobrescrever em configuracoes_app, chave "roteiro_interno".
    const CIDADES_PADRAO = [
        { id: "rio-das-ostras", nome: "Rio das Ostras", subs: ["Rio das Ostras", "Macaé"] },
        { id: "nova-friburgo", nome: "Nova Friburgo", subs: ["Centro", "Rural"] },
        { id: "cachoeiras", nome: "Cachoeiras de Macacu", subs: ["Papucaia", "Japuíba", "Rural", "Agro Brasil", "Centro"] },
        { id: "cabo-frio", nome: "Cabo Frio", subs: [], so_internos: true },
        { id: "rio-bonito", nome: "Rio Bonito", subs: ["Rio Bonito", "Boa Esperança"] },
        { id: "silva-jardim", nome: "Silva Jardim", subs: [], so_internos: true },
        { id: "guaratingueta", nome: "Guaratinguetá", subs: [] },
        { id: "cruzeiro", nome: "Cruzeiro", subs: ["Cruzeiro", "Lavrinhas", "Queluz"] },
        { id: "guapimirim", nome: "Guapimirim", subs: ["Guapimirim", "Magé"] },
        { id: "petropolis", nome: "Petrópolis", subs: ["Petrópolis", "Itaipava"], so_internos: true },
        { id: "teresopolis", nome: "Teresópolis", subs: [], so_internos: true },
        { id: "bom-jardim", nome: "Bom Jardim", subs: ["Bom Jardim", "Duas Barras", "Monerat"] },
        // 30/12 Murillo: Casimiro de Abreu e Saquarema "colocar em cidades fora" — e qualquer outra cidade sem aba própria
        { id: "cidades-fora", nome: "Cidades fora", subs: ["Casimiro de Abreu", "Saquarema"] }
    ];
    // máximo padrão por técnico (Murillo 30/12): 6 manutenção / 4 quem é só de instalação
    const maxPadrao = setores => (setores && setores.length && setores.every(s => +s === 7)) ? 4 : 6;
    const SETORES = { 4: "Manutenção", 7: "Instalação", 34: "Recolhimento interno" };
    const ST = {
        gerar: ["Pedido enviado – aguardando o robô", "vai"], gerando: ["Robô montando o roteiro…", "vai"],
        rascunho: ["Aguardando revisão", ""], aprovado: ["Aprovado – na fila do robô", "vai"],
        executando: ["Robô agendando no IXC…", "vai"], feito: ["Gravado no IXC", "ok"], erro: ["Erro – ver com o COP", "erro"]
    };
    const ESPERA = ["gerar", "gerando", "aprovado", "executando"];
    const ITEM_COLS = "id, roteiro_id, os_id, sub_area, bairro, cliente, assunto, id_assunto, tipo, setor_id, abertura, prio_rank, prio_rotulo, pediu_cliente, ja_agendada, agenda_atual, tecnico_atual_id, tecnico_atual_nome, terceira, aviso, prop_acao, prop_tecnico_id, prop_hora, acao, tecnico_id, tecnico_nome, hora, motivo_fora, obs, origem, editado_por, editado_em, status_exec, resultado";
    const DIA_COLS = "id, dia, cidade, status, versao, tecnicos, capacidades, resumo, gerado_em, pedido_por, pedido_em, editando_por, editando_em, aprovado_por_nome, aprovado_em, progresso, resultado, atualizado_em";

    const $ = id => document.getElementById(id);
    const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const z = n => String(n).padStart(2, "0");
    const iso = d => `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
    const deIso = s => new Date(String(s).slice(0, 10) + "T12:00:00");
    const dm = s => { const d = s instanceof Date ? s : deIso(s); return `${z(d.getDate())}/${z(d.getMonth() + 1)}`; };
    const rotDia = s => { const d = deIso(s); return `${DIAS[d.getDay()]} ${dm(d)}`; };
    const hh = t => t ? String(t).slice(0, 2) + "h" : "–";
    const hInt = t => t ? parseInt(String(t).slice(0, 2), 10) : null;
    const hTime = h => `${z(h)}:00:00`;
    const N = t => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toUpperCase();
    const MOCK = typeof window !== "undefined" && !!window.ROTEIRO_API;

    // ---------- acesso a dados (Supabase; a prévia troca por window.ROTEIRO_API) ----------
    const SB = {
        async cidades() {
            try { const { data } = await supabaseClient.from("configuracoes_app").select("valor").eq("chave", "roteiro_interno").maybeSingle();
                  return data?.valor || null; } catch { return null; }
        },
        async acesso() {
            const admin = typeof ehAdmin === "function" && ehAdmin(), editor = typeof podeEditarOperacao === "function" && podeEditarOperacao();
            let aprovador = false;
            try { const { data } = await supabaseClient.rpc("ixc_meu_acesso"); aprovador = !!(data && (data.aprovador || data.admin)); } catch { }
            return { editar: editor, aprovar: admin || aprovador, nome: (typeof APP !== "undefined" && (APP?.perfil?.nome || APP?.usuario?.nome)) || "" };
        },
        async dias(dia) {
            const { data, error } = await supabaseClient.from("roteiro_dia").select(DIA_COLS).eq("dia", dia);
            if (error) throw error; return data || [];
        },
        async statusDia(id) {
            const { data, error } = await supabaseClient.from("roteiro_dia").select("id, status, versao, progresso, resultado, atualizado_em").eq("id", id).maybeSingle();
            if (error) throw error; return data;
        },
        async itens(rid) {
            const { data, error } = await supabaseClient.from("roteiro_item").select(ITEM_COLS).eq("roteiro_id", rid).order("hora", { ascending: true, nullsFirst: false }).limit(400);
            if (error) throw error; return data || [];
        },
        async cfg(cidade) {
            const { data, error } = await supabaseClient.from("roteiro_tecnico_cfg").select("id, cidade, tecnico_id, tecnico_nome, escala_nome, bairros, bairros_hist, sub_areas, max_os, setores, ativo").eq("cidade", cidade);
            if (error) throw error; return data || [];
        },
        async salvarItem(id, patch) { const { error } = await supabaseClient.from("roteiro_item").update(patch).eq("id", id); if (error) throw error; },
        async novoItem(row) { const { data, error } = await supabaseClient.from("roteiro_item").insert(row).select(ITEM_COLS).single(); if (error) throw error; return data; },
        async apagarItem(id) { const { error } = await supabaseClient.from("roteiro_item").delete().eq("id", id); if (error) throw error; },
        async salvarDia(id, patch) { const { error } = await supabaseClient.from("roteiro_dia").update(patch).eq("id", id); if (error) throw error; },
        async salvarCfg(row) {
            const { id, cidade, escala_nome, ...upd } = row;   // cidade/escala_nome não mudam depois de criado (grant)
            const q = id ? supabaseClient.from("roteiro_tecnico_cfg").update(upd).eq("id", id) : supabaseClient.from("roteiro_tecnico_cfg").insert(row);
            const { error } = await q; if (error) throw error;
        },
        async pedir(dia, cidade) { const { data, error } = await supabaseClient.rpc("roteiro_pedir", { p_dia: dia, p_cidade: cidade }); if (error) throw error; return data; },
        async aprovar(id, versao) { const { data, error } = await supabaseClient.rpc("roteiro_aprovar", { p_roteiro_id: id, p_versao: versao }); if (error) throw error; return data; },
        async mensagens(osId) {
            if (typeof buscarOsPendentesCacheado !== "function") return [];
            const linhas = await buscarOsPendentesCacheado();
            const out = [];
            for (const l of linhas) { const r = l.dados || l; if (String(r["ID OS"] || "").trim() !== String(osId)) continue;
                const m = String(r.MENSAGEM || "").replace(/\s+/g, " ").trim(); if (m) out.push({ d: String(r.DATA || ""), m }); }
            return out.slice(-12);
        }
    };
    const API = () => window.ROTEIRO_API || SB;

    // ---------- estado ----------
    const E = {
        iniciado: false, ligado: false, carregando: false, erro: null, aviso: null, avisoTipo: "",
        cidades: CIDADES_PADRAO, acesso: { editar: false, aprovar: false, nome: "" },
        dia: null, dias: [], cidade: CIDADES_PADRAO[0].id, sub: "(Todas)",
        rot: null, itens: [], cfg: [], semTabela: false,
        abertos: new Set(), msgs: {}, editando: new Set(), incluindo: null, inc: null, foraAberto: false,
        confirmar: null, enviando: false, timer: null, marcouEditando: false, modal: null
    };
    const cid = () => E.cidades.find(c => c.id === E.cidade) || E.cidades[0];
    const editavel = () => !!(E.rot && E.rot.status === "rascunho" && E.acesso.editar);
    const visivel = i => E.sub === "(Todas)" || i.sub_area === E.sub;

    function proximosDias() {
        const out = []; const d = new Date(); d.setHours(12, 0, 0, 0);
        for (let k = 0; out.length < 7 && k < 10; k++) { if (d.getDay() !== 0) out.push(iso(d)); d.setDate(d.getDate() + 1); }
        return out;
    }
    function diaPadrao() { const l = proximosDias(); return l[1] || l[0]; }
    function d2(dia) { const d = deIso(dia); d.setDate(d.getDate() + 2); if (d.getDay() === 0) d.setDate(d.getDate() + 1); return iso(d); }

    // ---------- técnicos do dia (retrato do robô + configuração) ----------
    const chaveTec = t => t.tecnico_id ? "id:" + t.tecnico_id : "n:" + N(t.nome || t.tecnico_nome || t.escala_nome);
    function tecnicos() {
        const mapa = new Map();
        for (const t of (E.rot?.tecnicos || [])) mapa.set(chaveTec(t), { tecnico_id: t.tecnico_id || null, nome: t.nome, escala: t.escala || "Trabalha", max_os: t.max_os || null, cfg: null });
        for (const c of E.cfg) {
            if (c.ativo === false) continue;
            const k = c.tecnico_id ? "id:" + c.tecnico_id : "n:" + N(c.tecnico_nome || c.escala_nome);
            let t = mapa.get(k);
            if (!t) { for (const x of mapa.values()) if (N(x.nome) === N(c.tecnico_nome) || N(x.nome) === N(c.escala_nome)) { t = x; break; } }
            if (!t) { t = { tecnico_id: c.tecnico_id, nome: c.tecnico_nome || c.escala_nome, escala: E.rot?.tecnicos ? "Sem escala" : "Trabalha", max_os: null }; mapa.set(k, t); }
            t.cfg = c;
        }
        return [...mapa.values()];
    }
    const trabalha = t => t.escala === "Trabalha";
    const bateTec = (t, id, nome) => (id && t.tecnico_id && +id === +t.tecnico_id) || (!!nome && N(nome) === N(t.nome));
    function vagas(t) {
        const cap = E.rot?.capacidades || {}, k = t.tecnico_id ? String(t.tecnico_id) : t.nome;
        return +(cap[k] ?? t.cfg?.max_os ?? t.max_os ?? maxPadrao(t.cfg?.setores));
    }
    const conta = i => ["nova", "manter", "trocar"].includes(i.acao);
    function usadas(t) { return E.itens.filter(i => conta(i) && bateTec(t, i.tecnico_id, i.tecnico_nome)).length; }
    function bairrosDe(t) { const b = t.cfg?.bairros ?? t.cfg?.bairros_hist ?? []; return b.map(x => typeof x === "string" ? { b: x } : x); }
    // dono do card: já marcada = quem tinha a agenda; nova = o técnico proposto/atual
    function donoDe(i) { return i.ja_agendada ? { id: i.tecnico_atual_id ?? i.prop_tecnico_id, nome: i.tecnico_atual_nome } : { id: i.tecnico_id, nome: i.tecnico_nome }; }

    // ---------- carregar ----------
    async function iniciar() {
        if (E.iniciado) return; E.iniciado = true;
        E.dia = diaPadrao();
        const [c, a] = await Promise.all([API().cidades().catch(() => null), API().acesso().catch(() => E.acesso)]);
        if (c?.cidades?.length) E.cidades = c.cidades; E.ligado = !!c?.execucao_ligada; E.acesso = a || E.acesso;
        if (!E.cidades.some(x => x.id === E.cidade)) E.cidade = E.cidades[0].id;
    }
    function semTabela(e) { return /roteiro_(dia|item)|relation .* does not exist|schema cache|PGRST20[05]/i.test(e?.message || ""); }
    async function carregar() {
        if (E.carregando) return; E.carregando = true; E.erro = null; desenhar();
        try {
            await iniciar();
            E.dias = await API().dias(E.dia);
            await abrirCidade(true);
            E.semTabela = false;
        } catch (e) { if (semTabela(e)) E.semTabela = true; else E.erro = e.message || String(e); }
        finally { E.carregando = false; desenhar(); vigiar(); }
    }
    async function abrirCidade(semDesenho) {
        E.rot = E.dias.find(d => d.cidade === E.cidade) || null;
        E.itens = []; E.confirmar = null; E.incluindo = null; E.editando.clear(); E.marcouEditando = false;
        const [itens, cfg] = await Promise.all([E.rot ? API().itens(E.rot.id) : [], API().cfg(E.cidade)]);
        E.itens = itens; E.cfg = cfg;
        if (!semDesenho) desenhar();
    }
    function vigiar() {
        clearTimeout(E.timer);
        if (!E.rot || !ESPERA.includes(E.rot.status)) return;
        E.timer = setTimeout(async () => {
            const sec = $(SEC);
            if (!sec || sec.offsetParent === null || document.hidden) { vigiar(); return; }
            try {
                const s = await API().statusDia(E.rot.id);
                if (s && (s.status !== E.rot.status || s.atualizado_em !== E.rot.atualizado_em)) {
                    E.dias = await API().dias(E.dia); await abrirCidade(true); desenhar();
                }
            } catch { }
            vigiar();
        }, 15000);
    }

    // ---------- gravar (cada ajuste é um PATCH pequeno; a versão sobe no banco) ----------
    async function marcarEditando() {
        if (E.marcouEditando || !E.rot) return; E.marcouEditando = true;
        try { await API().salvarDia(E.rot.id, { editando_por: E.acesso.nome || "alguém", editando_em: new Date().toISOString() }); } catch { }
    }
    async function salvar(i, patch) {
        if (!editavel()) return;
        const antes = {}; for (const k in patch) antes[k] = i[k];
        Object.assign(i, patch, { editado_em: new Date().toISOString(), editado_por: E.acesso.nome || null });
        desenhar();
        try { await API().salvarItem(i.id, { ...patch, editado_em: i.editado_em, editado_por: i.editado_por }); marcarEditando(); }
        catch (e) { Object.assign(i, antes); aviso("Não gravou: " + (e.message || e), "erro"); }
    }
    function aviso(t, tipo) { E.aviso = t; E.avisoTipo = tipo || ""; desenhar(); if (tipo !== "erro") setTimeout(() => { if (E.aviso === t) { E.aviso = null; desenhar(); } }, 6000); }

    // ---------- estilo ----------
    function estilo() {
        if ($("estilo-roteiro")) return;
        const s = document.createElement("style"); s.id = "estilo-roteiro";
        const S = "#" + SEC;
        s.textContent = `
${S} .ri-topo{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;margin-bottom:14px}
${S} .ri-sub{color:var(--cor-texto-suave);font-size:12.5px}
${S} .ri-status{font-size:12.5px;font-weight:600;padding:5px 12px;border-radius:99px;background:#eff6ff;border:1px solid #bfdbfe;color:var(--cor-primaria)}
${S} .ri-status.ok{background:#f0fdf4;border-color:#bbf7d0;color:#16a34a} ${S} .ri-status.vai{background:#fffbeb;border-color:#fde68a;color:#b45309} ${S} .ri-status.erro{background:#fee2e2;border-color:#fecaca;color:#b91c1c}
${S} select,${S} input,.ri-modal select,.ri-modal input{font:inherit;color:var(--cor-texto);background:var(--cor-fundo-card);border:1px solid var(--cor-borda);border-radius:8px;padding:6px 8px}
.ri-btn{display:inline-flex;align-items:center;gap:6px;padding:7px 12px;border-radius:9px;cursor:pointer;border:1px solid var(--cor-borda);background:var(--cor-fundo-card);color:var(--cor-texto);font:inherit;font-size:13px;font-weight:600;white-space:nowrap}
.ri-btn:hover{border-color:var(--cor-primaria)} .ri-btn.prim{background:var(--cor-primaria);border-color:var(--cor-primaria);color:#fff} .ri-btn:disabled{opacity:.5;cursor:not-allowed}
${S} .ri-aviso{margin-bottom:12px;padding:9px 12px;border-radius:10px;font-size:13px;background:#dcfce7;color:#15803d}
${S} .ri-aviso.amarelo{background:#fef3c7;color:#92400e} ${S} .ri-aviso.erro{background:#fee2e2;color:#b91c1c} ${S} .ri-aviso.info{background:#eff6ff;color:#1d4ed8}
${S} .ri-abas{display:flex;gap:4px;border-bottom:1px solid var(--cor-borda);margin-bottom:14px;flex-wrap:wrap}
${S} .ri-aba{background:none;border:0;border-bottom:3px solid transparent;padding:9px 14px;font:inherit;font-weight:600;color:var(--cor-texto-suave);cursor:pointer}
${S} .ri-aba.ativa{color:var(--cor-primaria);border-bottom-color:var(--cor-primaria)}
${S} .ri-aba .n{font-size:11.5px;background:var(--cor-fundo-elevado);border:1px solid var(--cor-borda);border-radius:99px;padding:1px 8px;margin-left:6px}
${S} .ri-aba .n.ok{color:#16a34a;border-color:#bbf7d0} ${S} .ri-aba .n.vai{color:#b45309;border-color:#fde68a}
${S} .ri-subs{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:12px}
${S} .ri-subs button{border:1px solid var(--cor-borda);background:var(--cor-fundo-card);border-radius:99px;padding:4px 12px;font:inherit;font-size:12.5px;font-weight:600;color:var(--cor-texto-suave);cursor:pointer}
${S} .ri-subs button.on{background:#eff6ff;border-color:#bfdbfe;color:var(--cor-primaria)}
${S} .ri-add{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:14px} ${S} .ri-add input{width:150px}
${S} .ri-card{background:var(--cor-fundo-card);border:1px solid var(--cor-borda);border-radius:12px;margin-bottom:16px;overflow:hidden}
${S} .ri-card.fora-escala{opacity:.65}
${S} .ri-card-cab{display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid var(--cor-borda);flex-wrap:wrap}
${S} .ri-card-cab h3{margin:0;font-size:16px}
${S} .ri-vagas{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--cor-texto-suave)}
${S} .ri-vagas input{width:58px;text-align:center;font-weight:700;padding:4px 6px}
${S} .ri-barra{width:130px;height:8px;background:var(--cor-fundo-elevado);border:1px solid var(--cor-borda);border-radius:99px;overflow:hidden}
${S} .ri-barra i{display:block;height:100%;background:var(--cor-primaria)} ${S} .ri-barra.cheia i{background:#d97706} ${S} .ri-barra.estourou i{background:#dc2626}
${S} .ri-uso{font-weight:700;color:var(--cor-texto);font-variant-numeric:tabular-nums}
${S} .ri-alerta-t{font-size:12px;color:#d97706;font-weight:600}
${S} .ri-cfg{margin-left:auto}
${S} .ri-escala{font-size:12px;font-weight:700;padding:2px 9px;border-radius:99px;background:#f1f5f9;color:#475569}
${S} .ri-escala.ferias{background:#f5f3ff;color:#7c3aed}
${S} .ri-secao{padding:4px 16px 6px;font-size:11.5px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--cor-texto-suave);margin-top:10px}
${S} .ri-linha{display:grid;grid-template-columns:70px 82px minmax(110px,1.1fr) minmax(140px,1.5fr) minmax(150px,2fr) 250px;gap:10px;align-items:center;padding:8px 16px;border-top:1px solid var(--cor-borda);font-size:13.5px}
${S} .ri-linha.ja{background:var(--cor-fundo-elevado)}
${S} .ri-linha.ret{background:rgba(220,38,38,.06)} ${S} .ri-linha.ret .ri-os,${S} .ri-linha.ret .ri-bairro{text-decoration:line-through;color:var(--cor-texto-suave)}
${S} .ri-linha.trocada{background:rgba(8,145,178,.07)}
${S} .ri-os{font-weight:700;cursor:pointer;color:var(--cor-primaria);background:none;border:0;padding:0;text-align:left;font:inherit;font-weight:700}
${S} .ri-bairro{font-weight:600}
${S} .ri-cli{font-size:12.5px;color:var(--cor-texto-suave);overflow:hidden;text-overflow:ellipsis}
${S} .ri-chips{display:flex;gap:5px;flex-wrap:wrap}
${S} .ri-chip{font-size:11.5px;padding:2px 8px;border-radius:99px;background:var(--cor-fundo-elevado);border:1px solid var(--cor-borda)}
${S} .ri-chip.nm{color:#d97706;border-color:rgba(217,119,6,.35);font-weight:600}
${S} .ri-chip.terc{color:#fff;background:#b91c1c;border-color:#b91c1c;font-weight:700}
${S} .ri-chip.cop{color:#0c1630;background:#fde68a;border-color:#F5B335;font-weight:600}
${S} .ri-chip.troca{color:#fff;background:#0891b2;border-color:#0891b2;font-weight:700}
${S} .ri-chip.d2{color:#fff;background:#dc2626;border-color:#dc2626;font-weight:700}
${S} .ri-chip.prio{color:#fff;font-weight:700}
${S} .ri-chip.ped{color:#1d4ed8;background:#eff6ff;border-color:#93c5fd;font-weight:700}
${S} .ri-chip.man{color:#16a34a;border-color:rgba(22,163,74,.35);font-weight:600}
${S} .ri-abert{font-size:11.5px;color:var(--cor-texto-suave)}
${S} .ri-ordem{padding:2px 16px 0;font-size:11.5px;color:var(--cor-texto-suave)}
${S} .ri-ed-btn{border:1px solid var(--cor-borda);background:var(--cor-fundo-card);border-radius:8px;padding:3px 7px;cursor:pointer;font-size:13px;margin-left:4px}
${S} .ri-ed-btn.on{border-color:var(--cor-primaria);background:#eff6ff}
${S} .ri-ed{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:6px 0 2px}
${S} .ri-ed input[type=text]{flex:1;min-width:220px;background:var(--cor-fundo)}
${S} .ri-tog{display:inline-flex;border:1px solid var(--cor-borda);border-radius:8px;overflow:hidden;justify-self:end}
${S} .ri-tog button{border:0;background:var(--cor-fundo-card);padding:6px 11px;cursor:pointer;font:inherit;font-weight:600;font-size:12.5px;color:var(--cor-texto-suave)}
${S} .ri-tog button.on.m{background:#16a34a;color:#fff} ${S} .ri-tog button.on.r{background:#dc2626;color:#fff}
${S} .ri-res{justify-self:end;font-size:12.5px;font-weight:700;text-align:right}
${S} .ri-res.ok{color:#16a34a} ${S} .ri-res.erro{color:#dc2626} ${S} .ri-res.cinza{color:var(--cor-texto-suave)}
${S} .ri-msgs{grid-column:1/-1;background:var(--cor-fundo-elevado);border:1px solid var(--cor-borda);border-radius:8px;padding:8px 12px;font-size:12.5px;max-height:220px;overflow:auto}
${S} .ri-msgs b{color:var(--cor-texto-suave);font-weight:600;margin-right:6px}
${S} details.ri-fora{background:var(--cor-fundo-card);border:1px solid var(--cor-borda);border-radius:12px;margin-bottom:16px}
${S} details.ri-fora summary{padding:9px 16px;cursor:pointer;color:var(--cor-texto-suave);font-size:13px;font-weight:600}
${S} .ri-fora-l{display:flex;gap:10px;align-items:center;padding:5px 16px 5px 30px;font-size:13px;border-top:1px solid var(--cor-borda);flex-wrap:wrap}
${S} .ri-fora-l .mot{color:var(--cor-texto-suave);flex:1}
${S} .ri-alertas{background:var(--cor-fundo-card);border:1px solid rgba(217,119,6,.4);border-radius:12px;margin-bottom:16px;overflow:hidden}
${S} .ri-alertas h4{margin:0;padding:10px 16px;background:rgba(217,119,6,.08);color:#d97706;font-size:14px}
${S} .ri-al{padding:6px 16px;border-top:1px solid var(--cor-borda);font-size:13px} ${S} .ri-al .q{color:var(--cor-texto-suave)}
${S} .ri-rodape{position:sticky;bottom:0;background:var(--cor-fundo-card);border:1px solid var(--cor-borda);border-radius:12px;box-shadow:0 -4px 16px rgba(15,23,42,.08);padding:10px 16px;display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-top:8px;z-index:3}
${S} .ri-rodape .ri-btn.prim{margin-left:auto;padding:10px 20px;font-size:14.5px}
${S} .ri-vazio{background:var(--cor-fundo-card);border:1px dashed var(--cor-borda);border-radius:12px;padding:28px;text-align:center;color:var(--cor-texto-suave)}
${S} .ri-vazio .ri-btn{margin-top:12px}
.ri-fundo{position:fixed;inset:0;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;z-index:2000;padding:20px}
.ri-modal{background:var(--cor-fundo-card);color:var(--cor-texto);border-radius:12px;width:min(640px,100%);max-height:90vh;overflow:auto;padding:20px 22px}
.ri-modal h3{font-size:17px;margin:0} .ri-modal .ri-sub{color:var(--cor-texto-suave);font-size:12.5px}
.ri-campo{margin-top:14px} .ri-campo>b{display:block;font-size:13px;margin-bottom:6px}
.ri-bai{display:inline-flex;align-items:center;gap:6px;background:#eff6ff;border:1px solid #bfdbfe;color:#1d4ed8;border-radius:99px;padding:3px 5px 3px 10px;font-size:12.5px;font-weight:600;margin:0 6px 6px 0}
.ri-bai i{font-style:normal;font-weight:500;color:#3b82f6;font-size:11.5px} .ri-bai.manual{background:#f0fdf4;border-color:#bbf7d0;color:#16a34a}
.ri-bai button{border:0;background:none;cursor:pointer;color:inherit;font-weight:700}
.ri-rodape-m{display:flex;justify-content:flex-end;gap:8px;margin-top:18px}
.ri-tecl{display:flex;gap:10px;align-items:center;padding:7px 0;border-top:1px solid var(--cor-borda);font-size:13px}
@media (max-width:980px){ ${S} .ri-linha{grid-template-columns:1fr 1fr} }
`;
        document.head.appendChild(s);
    }

    // ---------- pedaços da tela ----------
    const CORES_PRIO = ["#7c3aed", "#db2777", "#dc2626", "#ea580c", "#b91c1c", "#64748b"];
    function chips(i, dono) {
        const c = [];
        if (i.prio_rotulo) { const k = Math.max(1, Math.min(6, i.prio_rank || 6)); c.push(`<span class="ri-chip prio" style="background:${CORES_PRIO[k - 1]};border-color:${CORES_PRIO[k - 1]}">${k}· ${esc(i.prio_rotulo)}</span>`); }
        if (i.terceira) c.push(`<span class="ri-chip terc" title="Está na programação da terceira; agendar aqui tira de lá">⚠️ já com ${esc(i.terceira)}</span>`);
        if (i.tipo === "I" && !cid().so_internos) c.push(`<span class="ri-chip nm">instalação: cidade com terceira</span>`);
        if (i.obs) c.push(`<span class="ri-chip cop">📝 ${esc(i.obs)}</span>`);
        if (dono && i.acao === "trocar" && !bateTec({ tecnico_id: dono.id, nome: dono.nome }, i.tecnico_id, i.tecnico_nome)) c.push(`<span class="ri-chip troca">➡️ trocar para ${esc(i.tecnico_nome || "?")}</span>`);
        else if (i.acao === "trocar") c.push(`<span class="ri-chip troca">🕑 nova hora ${hh(i.hora)}</span>`);
        if (i.acao === "retirar") c.push(`<span class="ri-chip d2">↪ reagendar p/ ${dm(d2(E.rot.dia))} (D+2)</span>`);
        if (i.pediu_cliente) c.push(`<span class="ri-chip ped">cliente pediu p/ ${dm(i.pediu_cliente)}</span>`);
        if (i.aviso && !i.terceira) c.push(`<span class="ri-chip nm">${esc(i.aviso)}</span>`);
        if (i.origem === "manual") c.push(`<span class="ri-chip man">incluída no site</span>`);
        return c.join("");
    }
    function resultado(i) {
        const s = i.status_exec;
        if (s === "feito") return `<span class="ri-res ok">✅ ${i.acao === "retirar" ? "reagendada D+2" : i.acao === "trocar" ? "alterada" : "agendada"}</span>`;
        if (s === "reservada") return `<span class="ri-res ok">✅ mantida</span>`;
        if (s === "pulado" || s === "erro" || s === "ja_reservada") return `<span class="ri-res erro">❌ ${esc(i.resultado || s)}</span>`;
        if (s === "enviado") return `<span class="ri-res cinza">⏳ na fila do robô</span>`;
        return `<span class="ri-res cinza">${conta(i) || i.acao === "retirar" ? "—" : "— fora"}</span>`;
    }
    function lado(i) {
        if (!editavel()) return resultado(i);
        const ret = i.acao === "retirar" || i.acao === "nao";
        return `<span class="ri-tog"><button class="m ${!ret ? "on" : ""}" data-ri-tog="${i.id}" data-v="1">Manter</button><button class="r ${ret ? "on" : ""}" data-ri-tog="${i.id}" data-v="0" title="${i.ja_agendada ? "Reagenda para D+2 (" + dm(d2(E.rot.dia)) + ")" : "Não agenda"}">${i.ja_agendada ? "Retirar (D+2)" : "Retirar"}</button><button class="ri-ed-btn ${E.editando.has(i.id) || i.obs || i.acao === "trocar" ? "on" : ""}" data-ri-ed="${i.id}" title="Observação / trocar técnico">📝</button></span>`;
    }
    function linha(i, dono) {
        const ret = i.acao === "retirar" || i.acao === "nao", troc = i.acao === "trocar";
        const hora = editavel() && !ret ? `<select data-ri-hora="${i.id}">${HORAS.map(x => `<option value="${x}" ${x === hInt(i.hora) ? "selected" : ""}>${z(x)}h</option>`).join("")}</select>` : `<span>${hh(i.hora)}</span>`;
        const ab = i.abertura ? new Date(i.abertura) : null, dias = ab ? Math.floor((Date.now() - ab) / 864e5) : null;
        let h = `<div class="ri-linha ${i.ja_agendada ? "ja" : ""} ${ret ? "ret" : ""} ${troc ? "trocada" : ""}">${hora}
          <button class="ri-os" data-ri-msg="${i.id}" title="ver mensagens">${esc(i.os_id)}</button>
          <span class="ri-bairro">${esc(i.bairro || "–")} <span class="ri-sub">${esc(i.sub_area || "")}</span></span>
          <span class="ri-cli">${esc(i.assunto || "")}${i.cliente ? " · " + esc(i.cliente) : ""}${ab ? `<br><span class="ri-abert">aberta ${dm(ab)} · ${dias} dia${dias === 1 ? "" : "s"}</span>` : ""}</span>
          <span class="ri-chips">${chips(i, dono)}</span>${lado(i)}`;
        if (E.editando.has(i.id) && editavel()) {
            const outros = tecnicos().filter(trabalha);
            const atual = outros.find(t => bateTec(t, i.tecnico_id, i.tecnico_nome));
            h += `<div class="ri-ed"><input type="text" maxlength="200" value="${esc(i.obs || "")}" placeholder="Observação para a OS (vai na mensagem do agendamento no IXC)" data-ri-obs="${i.id}">
              <label class="ri-sub" style="display:flex;gap:6px;align-items:center"><input type="checkbox" ${i.pediu_cliente ? "checked" : ""} data-ri-pediu="${i.id}"> a pedido do cliente (p/ ${dm(E.rot.dia)})</label>
              <select data-ri-tec="${i.id}">${outros.map(t => `<option value="${esc(chaveTec(t))}" ${t === atual ? "selected" : ""}>${t === atual ? "Com " : "Trocar para "}${esc(t.nome)} (${usadas(t)}/${vagas(t)})</option>`).join("")}</select></div>`;
        }
        if (E.abertos.has(i.id)) {
            const m = E.msgs[i.os_id];
            h += `<div class="ri-msgs">${!m ? "Carregando mensagens…" : m.length ? m.map(x => `<div><b>${esc(x.d)}</b>${esc(x.m)}</div>`).join("") : "Sem mensagens no arquivo de OS em aberto."}${i.motivo_fora ? `<div><b>robô</b>${esc(i.motivo_fora)}</div>` : ""}</div>`;
        }
        return h + `</div>`;
    }

    function desenhar() {
        const alvo = $(ALVO); if (!alvo) return;
        estilo();
        if (E.semTabela) { alvo.innerHTML = `<div class="ri-vazio">O banco ainda não tem as tabelas do Roteiro interno.<br>Falta rodar <b>database/roteiro_interno.sql</b> no Supabase.</div>`; return; }
        if (!E.dia) { alvo.innerHTML = `<div class="ri-vazio">Carregando o roteiro…</div>`; return; }
        const c = cid(), r = E.rot, st = r ? (ST[r.status] || [r.status, ""]) : ["Sem roteiro", ""];
        let h = `<div class="ri-topo"><select data-ri-dia>${proximosDias().map(d => `<option value="${d}" ${d === E.dia ? "selected" : ""}>${rotDia(d)}</option>`).join("")}</select>
          <b>Roteiro de ${rotDia(E.dia)}</b>
          <span class="ri-sub">${r?.gerado_em ? "proposta do robô " + new Date(r.gerado_em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "sem proposta ainda"}${r?.editando_por ? " · editando: " + esc(r.editando_por) : ""}${r?.aprovado_por_nome ? " · aprovado por " + esc(r.aprovado_por_nome) : ""}</span>
          <span class="ri-status ${st[1]}" style="margin-left:auto">${esc(st[0])}</span>
          ${E.acesso.editar && (!r || ["rascunho", "erro"].includes(r.status)) ? `<button class="ri-btn" data-ri-pedir>↻ Gerar de novo (${esc(c.nome)})</button>` : ""}
          <button class="ri-btn" data-ri-recarregar title="Recarregar">↻</button></div>`;
        if (E.aviso) h += `<div class="ri-aviso ${E.avisoTipo}">${esc(E.aviso)}</div>`;
        if (E.erro) h += `<div class="ri-aviso erro">Erro ao carregar: ${esc(E.erro)}</div>`;
        if (r && r.status === "feito" && r.resultado) { const x = r.resultado; h += `<div class="ri-aviso">✅ ${x.feito || 0} gravada(s) no IXC · ${x.reservada || 0} mantida(s) · ${(x.pulado || 0) + (x.erro || 0) + (x.ja_reservada || 0)} não feita(s) (motivo na linha).</div>`; }
        if (r && r.status === "executando" && r.resultado) { const x = r.resultado; h += `<div class="ri-aviso amarelo">Robô gravando no IXC: ${(x.feito || 0) + (x.pulado || 0) + (x.erro || 0)} de ${x.enviado || 0}.</div>`; }
        // abas por cidade (contagem pelo resumo do robô, sem ler os itens)
        h += `<div class="ri-abas">${E.cidades.map(x => { const d = E.dias.find(y => y.cidade === x.id), s = d ? ST[d.status] : null;
            const n = d ? (d.status === "feito" ? "✓ gravado" : (d.resumo?.nova ?? "–") + " p/ agendar") : "sem roteiro";
            return `<button class="ri-aba ${x.id === E.cidade ? "ativa" : ""}" data-ri-cid="${esc(x.id)}">${esc(x.nome)}<span class="n ${s ? s[1] : ""}">${esc(n)}</span></button>`; }).join("")}</div>`;
        h += `<div class="ri-subs">${c.subs && c.subs.length ? `<span class="ri-sub">Sub-área:</span>${["(Todas)", ...c.subs].map(s => `<button class="${E.sub === s ? "on" : ""}" data-ri-subarea="${esc(s)}">${esc(s)}</button>`).join("")}` : ""}
          <span class="ri-sub" style="margin-left:auto">Instalação nesta cidade: <b>${c.so_internos ? "equipe interna" : "terceira (aparece com aviso)"}</b> · <button class="ri-btn" data-ri-tecs>⚙️ Técnicos da cidade (${E.cfg.filter(x => x.ativo !== false).length})</button></span></div>`;

        if (E.carregando && !r) { alvo.innerHTML = h + `<div class="ri-vazio">Carregando…</div>`; return; }
        if (!r || r.status === "gerar" || r.status === "gerando") {
            const msg = !r ? `O robô ainda não montou o roteiro de <b>${esc(c.nome)}</b> para <b>${rotDia(E.dia)}</b>.`
                : r.status === "gerar" ? `Pedido enviado${r.pedido_por ? " por " + esc(r.pedido_por) : ""}. O robô pega em até 1 minuto…` : `O robô está montando o roteiro de ${esc(c.nome)}${r.progresso?.etapa ? " – " + esc(r.progresso.etapa) : ""}…`;
            h += `<div class="ri-vazio">${msg}${!r && E.acesso.editar ? `<br><button class="ri-btn prim" data-ri-pedir>Pedir o roteiro agora</button>` : ""}<br><span class="ri-sub">Os técnicos e os bairros de cada um ficam em "⚙️ Técnicos da cidade" e valem para as próximas propostas.</span></div>`;
            alvo.innerHTML = h; ligar(alvo); desenharModal(); return;
        }

        if (editavel()) {
            const tt = tecnicos().filter(trabalha);
            h += `<div class="ri-add"><input id="riAddId" placeholder="Nº da OS" inputmode="numeric"><select id="riAddTec">${tt.map(t => `<option value="${esc(chaveTec(t))}">${esc(t.nome)}</option>`).join("")}</select>
              <select id="riAddHora">${HORAS.map(x => `<option value="${x}">${z(x)}h</option>`).join("")}</select><button class="ri-btn" data-ri-add>+ Adicionar OS</button><span class="ri-sub">o robô confere a OS no IXC antes de agendar</span></div>`;
        }
        // alertas de terceira
        const comTerc = E.itens.filter(i => i.terceira && visivel(i));
        if (comTerc.length) {
            h += `<div class="ri-alertas"><h4>⚠️ Atenção – ${esc(c.nome)}: OS também com as terceiras</h4>${comTerc.map(i => i.acao === "fora"
                ? `<div class="ri-al">📌 <b>${esc(i.os_id)}</b> ${esc(i.bairro || "")} <span class="q">– ${esc(i.aviso || i.motivo_fora || "com " + i.terceira)} · ficou fora do roteiro (pode incluir em "Ficaram de fora")</span></div>`
                : `<div class="ri-al">🔀 <b>${esc(i.os_id)}</b> ${esc(i.bairro || "")} <span class="q">– está com a ${esc(i.terceira)} e está no roteiro de ${esc(i.tecnico_nome || "?")}. Manter aqui tira da terceira; Retirar deixa com ela.</span></div>`).join("")}</div>`;
        }
        // cards por técnico
        const tecs = tecnicos().sort((a, b) => (!trabalha(a)) - (!trabalha(b)) || String(a.nome).localeCompare(String(b.nome)));
        const usados = new Set();
        for (const t of tecs) {
            const cfgBtn = `<button class="ri-btn ri-cfg" data-ri-cfg="${esc(chaveTec(t))}">⚙️ Configurar</button>`;
            const meus = E.itens.filter(i => i.acao !== "fora" && visivel(i) && (() => { const d = donoDe(i); return bateTec(t, d.id, d.nome); })());
            meus.forEach(i => usados.add(i.id));
            if (!trabalha(t) && !meus.length) {
                h += `<section class="ri-card fora-escala"><div class="ri-card-cab"><h3>${esc(t.nome)}</h3><span class="ri-escala ${/f[eé]rias/i.test(t.escala) ? "ferias" : ""}">${esc(t.escala)} na Escala</span><span class="ri-sub">não recebe OS neste dia</span>${cfgBtn}</div></section>`;
                continue;
            }
            const cap = vagas(t), u = usadas(t), pct = cap ? Math.min(100, u / cap * 100) : 100, cls = u > cap ? "estourou" : u === cap ? "cheia" : "";
            const bai = bairrosDe(t);
            h += `<section class="ri-card"><div class="ri-card-cab"><h3>${esc(t.nome)}</h3>
              <span class="ri-vagas">máx. OS <input type="number" min="0" max="20" value="${cap}" ${editavel() ? "" : "disabled"} data-ri-cap="${esc(t.tecnico_id ? String(t.tecnico_id) : t.nome)}"></span>
              <span class="ri-vagas"><span class="ri-barra ${cls}"><i style="width:${pct}%"></i></span><span class="ri-uso">${u}/${cap}</span></span>
              ${u > cap ? `<span class="ri-alerta-t">passou ${u - cap} do máximo</span>` : u < cap ? `<span class="ri-sub">${cap - u} vaga(s) livre(s)</span>` : ""}
              ${!trabalha(t) ? `<span class="ri-escala">${esc(t.escala)} na Escala</span>` : ""}${cfgBtn}</div>
              <div class="ri-sub" style="padding:8px 16px 0">🗺️ Bairros: ${bai.length ? bai.slice(0, 6).map(b => esc(b.b)).join(", ") + (bai.length > 6 ? " +" + (bai.length - 6) : "") : "nenhum configurado (o robô usa o histórico)"}</div>`;
            const dono = { id: t.tecnico_id, nome: t.nome };
            const ja = meus.filter(i => i.ja_agendada).sort((a, b) => String(a.hora).localeCompare(String(b.hora)));
            const nov = meus.filter(i => !i.ja_agendada).sort((a, b) => (a.prio_rank || 9) - (b.prio_rank || 9) || String(a.hora).localeCompare(String(b.hora)));
            if (ja.length) { h += `<div class="ri-secao">Já marcadas (${ja.length}) – padrão Manter; Retirar reagenda para D+2</div>`; ja.forEach(i => h += linha(i, dono)); }
            h += `<div class="ri-secao">Para agendar (${nov.filter(i => i.acao === "nova").length} de ${nov.length})</div><div class="ri-ordem">ordem: 1 Comercial (PNE) › 2 Visita técnica prioritária › 3 Crítica / LOS › 4 Verificar conexão › 5 Atrasada › 6 Demais (empate: mais antiga primeiro)</div>`;
            if (!nov.length) h += `<div class="ri-linha" style="display:block;color:var(--cor-texto-suave)">Nenhuma OS nova para este técnico.</div>`;
            nov.forEach(i => h += linha(i, dono));
            h += `</section>`;
        }
        // itens sem card (técnico que não está na config nem no retrato)
        const orfas = E.itens.filter(i => i.acao !== "fora" && visivel(i) && !usados.has(i.id));
        if (orfas.length) { h += `<section class="ri-card"><div class="ri-card-cab"><h3>Sem técnico na configuração (${orfas.length})</h3><span class="ri-sub">confira em ⚙️ Técnicos da cidade</span></div>`; orfas.forEach(i => h += linha(i, donoDe(i))); h += `</section>`; }
        // ficaram de fora
        const fora = E.itens.filter(i => i.acao === "fora" && visivel(i));
        if (fora.length) {
            h += `<details class="ri-fora" ${E.foraAberto || E.incluindo ? "open" : ""} data-ri-fora><summary>🚫 Ficaram de fora (${fora.length}) – motivo${editavel() ? " e opção de incluir" : ""}</summary>`;
            for (const f of fora) {
                const ab = f.abertura ? new Date(f.abertura) : null;
                h += `<div class="ri-fora-l"><b>${esc(f.os_id)}</b> ${esc(f.bairro || "")} <span class="mot">– ${esc(f.motivo_fora || "fora")} · ${esc(f.assunto || "")}${ab ? " · aberta " + dm(ab) : ""}</span><span class="ri-chips">${chips(f, null)}</span>${editavel() && E.incluindo !== f.id ? `<button class="ri-btn" data-ri-incluir="${f.id}">+ Incluir</button>` : ""}</div>`;
                if (editavel() && E.incluindo === f.id) h += htmlIncluir(f);
            }
            h += `</details>`;
        }
        // rodapé
        let ag = 0, tr = 0, rt = 0, nao = 0, mt = 0;
        for (const i of E.itens) { if (i.acao === "nova") ag++; else if (i.acao === "trocar") tr++; else if (i.acao === "retirar") rt++; else if (i.acao === "nao") nao++; else if (i.acao === "manter") mt++; }
        const tot = ag + tr + rt;
        h += `<div class="ri-rodape"><span><b style="font-size:16px">${ag}</b> para agendar · <b>${tr}</b> troca(s) · <b>${rt}</b> reagendar D+2 · <b>${mt}</b> mantida(s) · <b>${nao}</b> retirada(s)</span>`;
        if (r.status !== "rascunho") h += `<span class="ri-sub">${r.status === "feito" ? "Agendamento concluído." : "Aguarde o robô…"}</span>`;
        else if (!E.ligado) h += `${E.acesso.editar ? `<button class="ri-btn" data-ri-pedir>↻ Recalcular com os máximos novos</button>` : ""}<span class="ri-sub" style="margin-left:auto">Gravar no IXC ainda não está ligado (fase 2): os ajustes ficam salvos.</span><button class="ri-btn prim" disabled>▶ Começar agendamento</button>`;
        else if (!E.acesso.aprovar) h += `<span class="ri-sub" style="margin-left:auto">Só o roteirista (perfil administrador) ou o Murillo começam o agendamento.</span>`;
        else if (E.confirmar) h += `<span class="ri-sub"><b>Confirma?</b> O robô agenda no IXC (usuário do Murillo) as ${tot} alterações de ${esc(c.nome)} para ${rotDia(E.dia)}: ${ag} novas, ${tr} trocas e ${rt} para D+2. As mantidas ficam reservadas e não mudam.</span>
              <button class="ri-btn prim" data-ri-sim ${E.enviando ? "disabled" : ""}>${E.enviando ? "Enviando…" : "✓ Sim, começar agendamento"}</button><button class="ri-btn" data-ri-voltar>Voltar</button>`;
        else h += `${E.acesso.editar ? `<button class="ri-btn" data-ri-pedir>↻ Recalcular com os máximos novos</button>` : ""}<button class="ri-btn prim" ${tot || mt ? "" : "disabled"} data-ri-comecar>▶ Começar agendamento</button>`;
        h += `</div>`;
        alvo.innerHTML = h;
        ligar(alvo);
        desenharModal();
    }

    function htmlIncluir(f) {
        const at = tecnicos().filter(trabalha), s = E.inc || {}, t = at.find(x => chaveTec(x) === s.tec) || at[0];
        if (!t) return `<div class="ri-fora-l">Nenhum técnico trabalhando neste dia.</div>`;
        const passa = usadas(t) + 1 > vagas(t), bate = bairrosDe(t).some(b => N(b.b) === N(f.bairro));
        return `<div class="ri-fora-l" style="background:#eff6ff"><span class="ri-sub">Incluir <b>${esc(f.os_id)}</b> com</span>
          <select data-ri-inc-tec>${at.map(x => `<option value="${esc(chaveTec(x))}" ${x === t ? "selected" : ""}>${esc(x.nome)} (${usadas(x)}/${vagas(x)})${bairrosDe(x).some(b => N(b.b) === N(f.bairro)) ? " · atende " + esc(f.bairro) : ""}</option>`).join("")}</select>
          <select data-ri-inc-hora>${HORAS.map(x => `<option value="${x}" ${x === (s.hora || 8) ? "selected" : ""}>${z(x)}h</option>`).join("")}</select>
          <button class="ri-btn prim" data-ri-inc-ok="${f.id}">✓ Incluir</button><button class="ri-btn" data-ri-inc-cancel>Cancelar</button>
          ${passa ? `<span class="ri-alerta-t">⚠️ ${esc(t.nome)} passa do máximo (${usadas(t) + 1}/${vagas(t)})</span>` : bate ? `<span class="ri-sub">sugerido: atende ${esc(f.bairro)}</span>` : `<span class="ri-sub">nenhum técnico livre atende ${esc(f.bairro || "o bairro")}</span>`}</div>`;
    }
    function sugerirTec(f) {
        const at = tecnicos().filter(trabalha); const folga = t => vagas(t) - usadas(t);
        const doBairro = at.filter(t => bairrosDe(t).some(b => N(b.b) === N(f.bairro))).sort((a, b) => folga(b) - folga(a));
        return (doBairro[0] || at.sort((a, b) => folga(b) - folga(a))[0]);
    }

    // ---------- janela: configuração do técnico / técnicos da cidade ----------
    function desenharModal() {
        let m = $("riModal"); if (!E.modal) { if (m) m.remove(); return; }
        if (!m) { m = document.createElement("div"); m.id = "riModal"; document.body.appendChild(m); }
        const c = cid(), M = E.modal;
        if (M.tipo === "tecs") {
            m.innerHTML = `<div class="ri-fundo" data-ri-fechar><div class="ri-modal"><h3>⚙️ Técnicos – ${esc(c.nome)}</h3><div class="ri-sub">Quem entra no roteiro desta cidade. O robô liga o nome da Escala ao técnico do IXC e sugere os bairros pelo histórico.</div>
              ${E.cfg.length ? E.cfg.map(x => `<div class="ri-tecl"><b style="flex:1">${esc(x.escala_nome)}</b><span class="ri-sub">${x.tecnico_id ? "IXC " + esc(x.tecnico_nome || "") + " (id " + x.tecnico_id + ")" : "IXC: o robô resolve"}</span><span class="ri-sub">máx. ${x.max_os}</span>${x.ativo === false ? `<span class="ri-escala">desligado</span>` : ""}<button class="ri-btn" data-ri-cfg="cfg:${x.id}">Configurar</button></div>`).join("") : `<div class="ri-sub" style="margin-top:12px">Nenhum técnico configurado ainda. O robô cadastra os da Escala na primeira proposta; você também pode incluir abaixo.</div>`}
              ${E.acesso.editar ? `<div class="ri-campo"><b>Incluir técnico (nome como está na Escala)</b><div style="display:flex;gap:8px"><input id="riNovoTec" maxlength="120" style="flex:1" placeholder="Ex.: João da Silva"><button class="ri-btn" data-ri-novotec>Incluir</button></div></div>` : ""}
              <div class="ri-rodape-m"><button class="ri-btn" data-ri-fechar-btn>Fechar</button></div></div></div>`;
            return;
        }
        const t = M.tmp;
        const todos = new Set(); E.itens.forEach(i => i.bairro && todos.add(i.bairro)); (t.hist || []).forEach(b => todos.add(b.b));
        const falta = [...todos].filter(b => !t.bairros.some(x => N(x.b) === N(b))).sort();
        const ro = !E.acesso.editar ? "disabled" : "";
        m.innerHTML = `<div class="ri-fundo" data-ri-fechar><div class="ri-modal"><h3>⚙️ ${esc(t.escala_nome)} – ${esc(c.nome)}</h3><div class="ri-sub">Usado pelo robô para montar o roteiro dos próximos dias</div>
          <div class="ri-campo"><b>Vínculo</b><span class="ri-sub">IXC: ${t.tecnico_id ? esc(t.tecnico_nome || "") + " (id " + t.tecnico_id + ")" : "o robô liga pelo nome na próxima proposta"} · Escala: ${esc(t.escala_nome)}${t.escalaHoje ? " · " + rotDia(E.dia) + ": " + esc(t.escalaHoje) : ""}</span></div>
          <div class="ri-campo"><b>Bairros onde costuma atuar</b>
            ${t.bairros.map((b, k) => `<span class="ri-bai ${b.auto === false ? "manual" : ""}">${esc(b.b)} <i>${b.auto === false ? "incluído à mão" : (b.n ? b.n + " OS em 90 dias" : "histórico")}</i>${ro ? "" : `<button data-ri-baix="${k}">×</button>`}</span>`).join("") || `<span class="ri-sub">nenhum</span>`}
            ${ro ? "" : `<div style="margin-top:6px;display:flex;gap:8px;flex-wrap:wrap"><input id="riNovoBairro" list="riBairrosLista" placeholder="+ bairro…" maxlength="80"><datalist id="riBairrosLista">${falta.map(b => `<option value="${esc(b)}">`).join("")}</datalist>
            <button class="ri-btn" data-ri-baiadd>Adicionar</button><button class="ri-btn" data-ri-baihist>↻ Refazer pelo histórico</button></div>`}
            <div class="ri-sub" style="margin-top:6px">Azul = pré-preenchido pelo histórico de OS que ele atendeu. Verde = incluído à mão.</div></div>
          <div class="ri-campo"><b>Máximo de OS por dia</b><input id="riMax" type="number" min="1" max="20" value="${t.max_os}" style="width:80px" ${ro}></div>
          <div class="ri-campo"><b>Setores</b>${Object.entries(SETORES).map(([k, v]) => `<label style="margin-right:14px"><input type="checkbox" data-ri-setor="${k}" ${t.setores.includes(+k) ? "checked" : ""} ${ro}> ${esc(v)}</label>`).join("")}
            ${!c.so_internos ? `<div class="ri-sub">Nesta cidade a instalação é da terceira: ela aparece com aviso e não é distribuída.</div>` : ""}</div>
          <div class="ri-campo"><label><input type="checkbox" id="riAtivo" ${t.ativo !== false ? "checked" : ""} ${ro}> Entra no roteiro desta cidade</label></div>
          <div class="ri-rodape-m"><button class="ri-btn" data-ri-fechar-btn>${ro ? "Fechar" : "Cancelar"}</button>${ro ? "" : `<button class="ri-btn prim" data-ri-cfgsalvar>Salvar</button>`}</div></div></div>`;
    }
    function abrirCfg(chave) {
        let c = null, t = null;
        if (chave.startsWith("cfg:")) c = E.cfg.find(x => String(x.id) === chave.slice(4));
        else { t = tecnicos().find(x => chaveTec(x) === chave); c = t?.cfg || null; }
        const hist = (c?.bairros_hist || []).map(b => typeof b === "string" ? { b } : b);
        const base = c?.bairros ? c.bairros.map(b => typeof b === "string" ? { b } : { ...b }) : hist.map(b => ({ ...b, auto: true }));
        E.modal = { tipo: "cfg", tmp: { id: c?.id || null, escala_nome: c?.escala_nome || t?.nome || "", tecnico_id: c?.tecnico_id ?? t?.tecnico_id ?? null, tecnico_nome: c?.tecnico_nome || t?.nome || null,
            bairros: base, hist, max_os: c?.max_os || t?.max_os || maxPadrao(c?.setores), setores: c?.setores || [4, 7, 34], ativo: c ? c.ativo !== false : true, escalaHoje: t?.escala || null } };
        desenharModal();
    }
    async function salvarCfg() {
        const t = E.modal.tmp, mx = +($("riMax")?.value || t.max_os);
        const row = { cidade: E.cidade, escala_nome: t.escala_nome, tecnico_id: t.tecnico_id, tecnico_nome: t.tecnico_nome, bairros: t.bairros.length ? t.bairros : null,
            setores: [...document.querySelectorAll("[data-ri-setor]")].filter(x => x.checked).map(x => +x.dataset.riSetor),
            ativo: !!$("riAtivo")?.checked, atualizado_por: E.acesso.nome || null, atualizado_em: new Date().toISOString() };
        row.max_os = Math.max(1, Math.min(20, mx || maxPadrao(row.setores)));
        if (t.id) row.id = t.id;
        if (t.resetHist) row.bairros = null;
        try { await API().salvarCfg(row); E.cfg = await API().cfg(E.cidade); E.modal = null; aviso("Configuração salva. Vale a partir da próxima proposta (ou use ↻ Recalcular)."); }
        catch (e) { aviso("Não salvou: " + (e.message || e), "erro"); }
    }

    // ---------- eventos ----------
    function achar(id) { return E.itens.find(i => String(i.id) === String(id)); }
    function ligar(alvo) {
        alvo.onclick = async ev => {
            const b = ev.target.closest("button"); if (!b) return;
            const d = b.dataset;
            if (d.riCid !== undefined) { E.cidade = d.riCid; E.aviso = null; E.sub = "(Todas)"; clearTimeout(E.timer); try { await abrirCidade(); } catch (e) { E.erro = e.message; } desenhar(); vigiar(); }
            else if (d.riSubarea !== undefined) { E.sub = d.riSubarea; desenhar(); }
            else if (d.riRecarregar !== undefined) carregar();
            else if (d.riPedir !== undefined) {
                try {
                    if (E.rot && E.rot.status === "rascunho" && E.rot.capacidades) await API().salvarDia(E.rot.id, { capacidades: E.rot.capacidades });
                    await API().pedir(E.dia, E.cidade); aviso("Pedido enviado ao robô. A proposta chega em cerca de 1 minuto; o que você já ajustou fica.", "info");
                    E.dias = await API().dias(E.dia); await abrirCidade(true); desenhar(); vigiar();
                } catch (e) { aviso("Não deu para pedir: " + (e.message || e), "erro"); }
            }
            else if (d.riTog !== undefined) {
                const i = achar(d.riTog); if (!i) return; const manter = d.v === "1";
                if (i.ja_agendada) salvar(i, manter ? (bateTec({ tecnico_id: i.tecnico_atual_id, nome: i.tecnico_atual_nome }, i.tecnico_id, i.tecnico_nome) && String(i.hora) === String(i.prop_hora ?? i.hora) ? { acao: "manter" } : { acao: "trocar" }) : { acao: "retirar" });
                else salvar(i, { acao: manter ? "nova" : "nao" });
            }
            else if (d.riEd !== undefined) { const k = +d.riEd; E.editando.has(k) ? E.editando.delete(k) : E.editando.add(k); desenhar(); }
            else if (d.riMsg !== undefined) {
                const i = achar(d.riMsg); if (!i) return; const k = i.id;
                if (E.abertos.has(k)) { E.abertos.delete(k); desenhar(); return; }
                E.abertos.add(k); desenhar();
                if (!E.msgs[i.os_id]) { try { E.msgs[i.os_id] = await API().mensagens(i.os_id); } catch { E.msgs[i.os_id] = []; } desenhar(); }
            }
            else if (d.riAdd !== undefined) {
                const os = ($("riAddId")?.value || "").replace(/\D/g, ""); if (!os) return;
                if (E.itens.some(i => i.os_id === os)) { aviso(`A OS ${os} já está neste roteiro.`, "amarelo"); return; }
                const t = tecnicos().find(x => chaveTec(x) === $("riAddTec").value); const hora = +$("riAddHora").value;
                try {
                    const novo = await API().novoItem({ roteiro_id: E.rot.id, os_id: os, acao: "nova", tecnico_id: t?.tecnico_id || null, tecnico_nome: t?.nome || null, hora: hTime(hora), origem: "manual", editado_por: E.acesso.nome || null, editado_em: new Date().toISOString() });
                    E.itens.push(novo); marcarEditando(); desenhar();
                } catch (e) { aviso("Não incluiu: " + (e.message || e), "erro"); }
            }
            else if (d.riIncluir !== undefined) { const f = achar(d.riIncluir); const t = sugerirTec(f); E.incluindo = f.id; E.inc = { tec: t ? chaveTec(t) : null, hora: hInt(f.prop_hora) || 8 }; desenhar(); }
            else if (d.riIncCancel !== undefined) { E.incluindo = null; desenhar(); }
            else if (d.riIncOk !== undefined) {
                const f = achar(d.riIncOk), t = tecnicos().find(x => chaveTec(x) === E.inc.tec); if (!f || !t) return;
                E.incluindo = null; salvar(f, { acao: f.ja_agendada ? "trocar" : "nova", tecnico_id: t.tecnico_id || null, tecnico_nome: t.nome, hora: hTime(E.inc.hora) });
            }
            else if (d.riComecar !== undefined) {
                // relê antes de confirmar: a versão enviada é a que o roteirista está vendo agora
                try { E.dias = await API().dias(E.dia); await abrirCidade(true); } catch { }
                E.confirmar = E.rot?.status === "rascunho" ? 1 : null; desenhar();
            }
            else if (d.riVoltar !== undefined) { E.confirmar = null; desenhar(); }
            else if (d.riSim !== undefined) {
                E.enviando = true; desenhar();
                try {
                    const r = await API().aprovar(E.rot.id, E.rot.versao);
                    E.confirmar = null; aviso(`Enviado ao robô: ${r?.enviados ?? 0} para gravar no IXC, ${r?.mantidas ?? 0} mantidas${r?.conflitos ? `, ${r.conflitos} já reservada(s) por outra programação` : ""}. Ele começa em até 1 minuto.`);
                    E.dias = await API().dias(E.dia); await abrirCidade(true);
                } catch (e) { aviso("Não começou: " + (e.message || e), "erro"); }
                finally { E.enviando = false; desenhar(); vigiar(); }
            }
            else if (d.riCfg !== undefined) abrirCfg(d.riCfg);
            else if (d.riTecs !== undefined) { E.modal = { tipo: "tecs" }; desenharModal(); }
        };
        alvo.onchange = async ev => {
            const el = ev.target, d = el.dataset;
            if (d.riDia !== undefined) { E.dia = el.value; carregar(); }
            else if (d.riHora !== undefined) {
                const i = achar(d.riHora); if (!i) return; const hora = hTime(+el.value);
                salvar(i, i.ja_agendada ? { hora, acao: String(hora) === String(i.prop_hora ?? "") && bateTec({ tecnico_id: i.tecnico_atual_id, nome: i.tecnico_atual_nome }, i.tecnico_id, i.tecnico_nome) ? "manter" : "trocar" } : { hora });
            }
            else if (d.riObs !== undefined) { const i = achar(d.riObs); if (i) salvar(i, { obs: el.value.trim().slice(0, 200) || null }); }
            else if (d.riPediu !== undefined) { const i = achar(d.riPediu); if (i) salvar(i, { pediu_cliente: el.checked ? E.rot.dia : null }); }
            else if (d.riTec !== undefined) {
                const i = achar(d.riTec), t = tecnicos().find(x => chaveTec(x) === el.value); if (!i || !t) return;
                const volta = i.ja_agendada && bateTec(t, i.tecnico_atual_id, i.tecnico_atual_nome);
                salvar(i, { tecnico_id: t.tecnico_id || null, tecnico_nome: t.nome, ...(i.ja_agendada ? { acao: volta ? "manter" : "trocar" } : {}) });
            }
            else if (d.riCap !== undefined) {
                const cap = { ...(E.rot.capacidades || {}) }; cap[d.riCap] = Math.max(0, Math.min(20, +el.value || 0)); E.rot.capacidades = cap; desenhar();
                try { await API().salvarDia(E.rot.id, { capacidades: cap }); } catch (e) { aviso("Não gravou o máximo: " + (e.message || e), "erro"); }
            }
            else if (d.riIncTec !== undefined) { E.inc.tec = el.value; desenhar(); }
            else if (d.riIncHora !== undefined) { E.inc.hora = +el.value; }
        };
        const det = alvo.querySelector("[data-ri-fora]"); if (det) det.ontoggle = () => { E.foraAberto = det.open; };
    }
    // eventos da janela (fica fora da seção)
    document.addEventListener("click", async ev => {
        const m = $("riModal"); if (!m || !m.contains(ev.target) || !E.modal) return;
        const b = ev.target.closest("button"), d = b ? b.dataset : {};
        if ((ev.target.dataset && ev.target.dataset.riFechar !== undefined) || d.riFecharBtn !== undefined) { E.modal = null; desenharModal(); return; }
        if (!b) return;
        const t = E.modal.tmp;
        if (d.riCfg !== undefined) abrirCfg(d.riCfg);
        else if (d.riBaix !== undefined) { t.bairros.splice(+d.riBaix, 1); desenharModal(); }
        else if (d.riBaiadd !== undefined) { const v = ($("riNovoBairro")?.value || "").trim(); if (v && !t.bairros.some(x => N(x.b) === N(v))) { t.bairros.push({ b: v, auto: false }); t.resetHist = false; } desenharModal(); }
        else if (d.riBaihist !== undefined) { t.bairros = (t.hist || []).map(b => ({ ...b, auto: true })); t.resetHist = true; desenharModal(); }
        else if (d.riCfgsalvar !== undefined) salvarCfg();
        else if (d.riNovotec !== undefined) {
            const nome = ($("riNovoTec")?.value || "").trim(); if (nome.length < 2) return;
            if (E.cfg.some(x => N(x.escala_nome) === N(nome))) { aviso("Esse técnico já está na lista.", "amarelo"); return; }
            try { await API().salvarCfg({ cidade: E.cidade, escala_nome: nome, max_os: 6, setores: [4, 7, 34], ativo: true, atualizado_por: E.acesso.nome || null, atualizado_em: new Date().toISOString() });
                  E.cfg = await API().cfg(E.cidade); desenharModal(); desenhar(); } catch (e) { aviso("Não incluiu: " + (e.message || e), "erro"); }
        }
    });

    // ---------- entrada ----------
    window.renderizarRoteiroInterno = function () { carregar(); };
    if (MOCK) window.__roteiro = E;
})();
