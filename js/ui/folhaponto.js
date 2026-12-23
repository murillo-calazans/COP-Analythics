// Folha de ponto (06/12/2026 — PRÉVIA LOCAL, não publicada).
// Murillo: "o COP Analytics vai ser dos colaboradores, dá para colocar a folha de ponto lá e eles assinarem por lá"
// / "só os colaboradores do COP" / "para não ocupar o banco a folha pode ficar dentro do OneDrive, porque depois
// preciso mandar para o RH — uma pasta para cada colaborador com o ano e os meses e a folha por mês, e se teve atestado também".
//
// Os PDFs ficam no OneDrive:  ...\03 - ESPELHO DE PONTO\<Colaborador>\<AAAA>\MM - <Colaborador> COP.pdf  (+ atestados)
// (23/12: estrutura nova, por colaborador e ano; o pacote do RH fica em _RH\<AAAA>\MM - MÊS - COP - assinado.zip)
// 23/12 (Murillo): "Ao final eu tenho que assinar todos para poder mandar para o RH assinado por mim. Os que estão de
// férias somente eu assino." -> admin "Assinar como gestor" (um a um ou todas as prontas); férias pela Escala do COP
// (cop_ferias, metade ou mais do período 21→20) = só o gestor; o robô grava o comprovante e o pacote do RH.
// O banco (database/folha_ponto.sql) guarda só: quem assina, o índice dos arquivos (o robô varre a pasta) e a assinatura.
// O colaborador abre a pasta dele pelo link de compartilhamento do OneDrive (só ele tem acesso) e assina aqui.
//
// Teste: folha-ponto.html?mock=1 SÓ no servidor local (127.0.0.1/localhost) — dados de teste no navegador,
// "Ver como" troca entre admin e colaboradores. No site publicado o ?mock é ignorado (nada de dado falso em produção).
// Aberta dentro do index (aba COP > Folha de ponto) num iframe: esconde o cabeçalho e avisa a altura ao index.
(function () {
    "use strict";

    const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    const MOCK = LOCAL && new URLSearchParams(location.search).has("mock");
    const EMBUTIDA = window.self !== window.top;
    if (EMBUTIDA) document.documentElement.classList.add("fp-embutida");
    function avisarAltura() {
        if (!EMBUTIDA) return;
        try { window.parent.postMessage({ folhaPontoAltura: document.documentElement.scrollHeight }, location.origin); } catch { }
    }
    const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
    const $ = id => document.getElementById(id);
    const esc = t => String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const z = n => String(n).padStart(2, "0");
    const rotMes = c => { const [a, m] = c.split("-"); return `${MESES[+m - 1]}/${a}`; };
    const nomeFolha = (nome, c) => `${c.split("-")[1]} - ${nome} COP.pdf`;   // 23/12: <Colaborador>\<AAAA>\MM - <Colaborador> COP.pdf
    const pastaMes = (nome, c) => `${c.split("-")[0]} › ${nomeFolha(nome, c)}`;   // o link é a pasta dele (com os anos dentro)
    const dataHora = iso => { const d = new Date(iso); return `${d.toLocaleDateString("pt-BR")} às ${z(d.getHours())}:${z(d.getMinutes())}`; };
    const ultimosMeses = n => { const r = [], d = new Date(); d.setDate(1); for (let i = 0; i < n; i++) { r.push(`${d.getFullYear()}-${z(d.getMonth() + 1)}`); d.setMonth(d.getMonth() - 1); } return r; };
    // 06/12 (Murillo): a folha do mês fica disponível a partir do dia 22 e tem que estar assinada até o dia 05 do mês seguinte
    const DIA_LIBERA = 22, DIA_PRAZO = 5;
    const libera = c => { const [a, m] = c.split("-").map(Number); return new Date(a, m - 1, DIA_LIBERA); };
    const prazo = c => { const [a, m] = c.split("-").map(Number); return new Date(a, m, DIA_PRAZO, 23, 59, 59); };
    const dm = d => `${z(d.getDate())}/${z(d.getMonth() + 1)}`;
    const liberada = c => new Date() >= libera(c);
    const atrasada = c => new Date() > prazo(c);
    // período da folha (sistema de ponto): 21 do mês anterior até 20 do mês
    const periodo = c => { const [a, m] = c.split("-").map(Number); return { ini: new Date(a, m - 2, 21), fim: new Date(a, m - 1, 20) }; };
    const textoGestor = (c, nome, motivo) => motivo === "ferias"
        ? `Como gestor, conferi e assino a folha de ponto de ${nome} de ${rotMes(c)} (colaborador de férias no período).`
        : motivo === "dispensado" ? `Como gestor, conferi e assino a folha de ponto de ${nome} de ${rotMes(c)} sem a assinatura do colaborador.`
        : `Como gestor, conferi e assino a folha de ponto de ${nome} de ${rotMes(c)}, já assinada pelo colaborador.`;
    const textoAceite = (c, arq) => `Li e concordo com os registros da minha folha de ponto de ${rotMes(c)}${arq ? ` (arquivo ${arq})` : ""}.`;

    const est = { usuario: null, admin: false, colabs: [], arquivos: [], assin: [], gestor: [], escala: [], ferias: [], usuarios: [], mes: null, aviso: null, verComo: "admin" };

    // ======================= dados =======================
    // Prévia: tudo em localStorage. De verdade: Supabase (tabelas de database/folha_ponto.sql).
    const MOCK_KEY = "fp_mock_v1";
    function mockBase() {
        const [m0, m1] = ultimosMeses(3).slice(1);       // mês passado e retrasado
        const h = s => Array.from({ length: 64 }, (_, i) => "0123456789abcdef"[(s.charCodeAt(i % s.length) * (i + 7)) % 16]).join("");
        const usuarios = [
            { id: "u-adm", email: "murillo@exemplo", nome: "Murillo (admin)", papel: "admin" },
            { id: "u-1", email: "leticia@exemplo", nome: "Letícia Barroso", papel: "leitor" },
            { id: "u-2", email: "rayane@exemplo", nome: "Rayane Souza", papel: "leitor" },
            { id: "u-3", email: "rafael@exemplo", nome: "Rafael Lima", papel: "editor" },
            { id: "u-4", email: "guilherme@exemplo", nome: "Guilherme Alves", papel: "leitor" },
            { id: "u-5", email: "diego@exemplo", nome: "Diego (supervisão — não assina)", papel: "editor" }
        ];
        const escala = [{ id: 1, nome: "Letícia Barroso" }, { id: 2, nome: "Rayane Souza" }, { id: 3, nome: "Rafael Lima" }, { id: 4, nome: "Guilherme Alves" }];
        const colabs = usuarios.slice(1, 5).map((u, i) => ({ usuario: u.id, nome: u.nome, pasta: u.nome, link_pasta: "https://amotic-my.sharepoint.com/:f:/g/personal/exemplo", ativo: true, colaborador_id: i + 1 }));
        const p0 = periodo(m0), iso = d => d.toISOString().slice(0, 10);
        const ferias = [{ colaborador_id: 3, inicio: iso(new Date(p0.ini.getTime() + 5 * 864e5)), fim: iso(new Date(p0.fim.getTime() + 10 * 864e5)) }];   // Rafael: férias no mês
        const arquivos = [];
        for (const c of colabs) for (const comp of [m0, m1]) {
            if (c.usuario === "u-4" && comp === m0) continue;          // Guilherme: folha do mês ainda não está na pasta
            arquivos.push({ usuario: c.usuario, competencia: comp, tipo: "folha", nome_arquivo: nomeFolha(c.nome, comp), sha256: h(c.usuario + comp) });
        }
        arquivos.push({ usuario: "u-2", competencia: m0, tipo: "atestado", nome_arquivo: "Atestado 12-11.pdf", sha256: h("at1") });
        arquivos.push({ usuario: "u-3", competencia: m1, tipo: "atestado", nome_arquivo: "Atestado 03-10.jpg", sha256: h("at2") });
        const assin = [
            { usuario: "u-1", competencia: m1, arquivo_nome: nomeFolha("Letícia Barroso", m1), arquivo_sha256: h("u-1" + m1), assinado_em: new Date(Date.now() - 30 * 864e5).toISOString(), user_agent: "Chrome / Windows", ip: "177.0.0.1" },
            { usuario: "u-2", competencia: m1, arquivo_nome: nomeFolha("Rayane Souza", m1), arquivo_sha256: h("u-2" + m1), assinado_em: new Date(Date.now() - 29 * 864e5).toISOString(), user_agent: "Chrome / Android", ip: "177.0.0.2" },
            { usuario: "u-3", competencia: m1, arquivo_nome: nomeFolha("Rafael Lima", m1), arquivo_sha256: h("u-3" + m1), assinado_em: new Date(Date.now() - 28 * 864e5).toISOString(), user_agent: "Edge / Windows", ip: "177.0.0.3" },
            { usuario: "u-1", competencia: m0, arquivo_nome: nomeFolha("Letícia Barroso", m0), arquivo_sha256: h("u-1" + m0), assinado_em: new Date(Date.now() - 2 * 864e5).toISOString(), user_agent: "Chrome / Windows", ip: "177.0.0.1" }
        ];
        const gestor = ["u-1", "u-2", "u-3"].map((u, i) => ({ usuario: u, competencia: m1, gestor_nome: "Murillo (admin)", motivo: "colaborador_assinou", arquivo_sha256: h(u + m1), assinado_em: new Date(Date.now() - (20 - i) * 864e5).toISOString() }));
        return { usuarios, colabs, arquivos, assin, gestor, escala, ferias };
    }
    const mockLer = () => { try { return JSON.parse(localStorage.getItem(MOCK_KEY)) || mockBase(); } catch { return mockBase(); } };
    const mockGravar = d => localStorage.setItem(MOCK_KEY, JSON.stringify(d));

    const sb = () => { try { return supabaseClient; } catch { return null; } };
    const tabelaFalta = e => e && (e.code === "42P01" || e.code === "PGRST205" || /does not exist|schema cache/i.test(e.message || ""));

    const Dados = {
        async entrar() {
            if (MOCK) {
                const d = mockLer();
                const u = d.usuarios.find(x => x.id === (est.verComo === "admin" ? "u-adm" : est.verComo)) || d.usuarios[0];
                return { id: u.id, email: u.email, nome: u.nome, papel: u.papel };
            }
            const c = sb(); if (!c) throw new Error("Não carregou o Supabase.");
            const { data } = await c.auth.getSession();
            const s = data && data.session; if (!s) return null;
            const { data: p, error } = await c.from("perfis").select("papel, nome").eq("id", s.user.id).maybeSingle();
            if (error) throw error;
            if (!p) return null;
            return { id: s.user.id, email: s.user.email, nome: (p.nome || "").trim() || s.user.email, papel: p.papel };
        },
        async carregar() {
            if (MOCK) {
                const d = mockLer(), adm = est.admin;
                const meu = x => adm || x.usuario === est.usuario.id;
                est.colabs = d.colabs.filter(meu); est.arquivos = d.arquivos.filter(meu); est.assin = d.assin.filter(meu);
                est.gestor = (d.gestor || []).filter(meu); est.escala = d.escala || []; est.ferias = d.ferias || [];
                est.usuarios = adm ? d.usuarios : [];
                return;
            }
            const c = sb();
            // poucas linhas (colaboradores do COP × meses); cada um só recebe as próprias (RLS)
            const desde = ultimosMeses(13).pop();
            const [a, b, d] = await Promise.all([
                c.from("folha_ponto_colaboradores").select("usuario, nome, pasta, link_pasta, ativo, colaborador_id").order("nome"),
                c.from("folha_ponto_arquivos").select("usuario, competencia, tipo, nome_arquivo, sha256").gte("competencia", desde),
                c.from("folha_ponto_assinaturas").select("usuario, competencia, arquivo_nome, arquivo_sha256, assinado_em, user_agent, ip").gte("competencia", desde)
            ]);
            for (const r of [a, b, d]) if (r.error) throw r.error;
            est.colabs = a.data || []; est.arquivos = b.data || []; est.assin = d.data || [];
            // 23/12: assinatura do gestor + férias da Escala do COP (poucas linhas; colaborador só recebe as dele pelo RLS)
            const iniFerias = `${desde}-01`;
            const [g, e, f] = await Promise.all([
                c.from("folha_ponto_gestor").select("usuario, competencia, gestor_nome, motivo, observacao, arquivo_sha256, assinado_em").gte("competencia", desde),
                est.admin ? c.from("cop_colaboradores").select("id, nome").eq("ativo", true).order("ordem") : Promise.resolve({ data: [] }),
                c.from("cop_ferias").select("colaborador_id, inicio, fim").gte("fim", iniFerias)
            ]);
            est.gestor = g.error ? [] : (g.data || []); est.escala = e.error ? [] : (e.data || []); est.ferias = f.error ? [] : (f.data || []);
            if (g.error && !tabelaFalta(g.error)) throw g.error;
            if (est.admin) {
                const u = await c.rpc("admin_listar_usuarios");
                est.usuarios = u.error ? [] : (u.data || []);
            }
        },
        async assinar(comp, arq) {
            const reg = { competencia: comp, arquivo_nome: arq ? arq.nome_arquivo : null, arquivo_sha256: arq ? arq.sha256 : null,
                texto_aceite: textoAceite(comp, arq && arq.nome_arquivo), user_agent: navigator.userAgent.slice(0, 400) };
            if (MOCK) {
                const d = mockLer();
                if (d.assin.some(x => x.usuario === est.usuario.id && x.competencia === comp)) throw new Error("Este mês já está assinado.");
                d.assin.push({ ...reg, usuario: est.usuario.id, assinado_em: new Date().toISOString(), ip: "(prévia)" });
                mockGravar(d); return;
            }
            const { error } = await sb().from("folha_ponto_assinaturas").insert(reg);   // usuário, data/hora e IP: o banco carimba
            if (error) throw error;
        },
        async desfazer(usuario, comp) {
            if (MOCK) { const d = mockLer(); d.assin = d.assin.filter(x => !(x.usuario === usuario && x.competencia === comp)); d.gestor = (d.gestor || []).filter(x => !(x.usuario === usuario && x.competencia === comp && x.motivo === "colaborador_assinou")); mockGravar(d); return; }
            const { error } = await sb().from("folha_ponto_assinaturas").delete().eq("usuario", usuario).eq("competencia", comp);
            if (error) throw error;
        },
        async assinarGestor(usuario, comp, nome, motivo, observacao) {
            const f = folhaDe(usuario, comp);
            const reg = { usuario, competencia: comp, motivo: motivo || "colaborador_assinou", observacao: observacao || null,
                texto_aceite: textoGestor(comp, nome, motivo), user_agent: navigator.userAgent.slice(0, 400) };
            if (MOCK) {
                const d = mockLer(); d.gestor = d.gestor || [];
                if (d.gestor.some(x => x.usuario === usuario && x.competencia === comp)) throw new Error("Já assinada pelo gestor.");
                d.gestor.push({ ...reg, gestor_nome: est.usuario.nome, arquivo_sha256: f && f.sha256, assinado_em: new Date().toISOString() });
                mockGravar(d); return;
            }
            const { error } = await sb().from("folha_ponto_gestor").insert(reg);   // quem, hora, IP, arquivo e motivo: o banco confere e carimba
            if (error) throw error;
        },
        async desfazerGestor(usuario, comp) {
            if (MOCK) { const d = mockLer(); d.gestor = (d.gestor || []).filter(x => !(x.usuario === usuario && x.competencia === comp)); mockGravar(d); return; }
            const { error } = await sb().from("folha_ponto_gestor").delete().eq("usuario", usuario).eq("competencia", comp);
            if (error) throw error;
        },
        async salvarColab(c) {
            if (MOCK) { const d = mockLer(); d.colabs = d.colabs.filter(x => x.usuario !== c.usuario).concat([c]); mockGravar(d); return; }
            const { error } = await sb().from("folha_ponto_colaboradores").upsert({ ...c, atualizado_em: new Date().toISOString() });
            if (error) throw error;
        }
    };

    // ======================= modelo =======================
    const arqs = (u, c) => est.arquivos.filter(a => a.usuario === u && a.competencia === c);
    const folhaDe = (u, c) => arqs(u, c).find(a => a.tipo === "folha") || null;
    const assinDe = (u, c) => est.assin.find(a => a.usuario === u && a.competencia === c) || null;
    const gestorDe = (u, c) => est.gestor.find(a => a.usuario === u && a.competencia === c) || null;
    // férias (Escala do COP) que cobrem metade ou mais do período da folha = só o gestor assina (mesma regra do banco)
    function diasFerias(u, c) {
        const col = est.colabs.find(x => x.usuario === u);
        if (!col || !col.colaborador_id) return 0;
        const p = periodo(c); let n = 0;
        for (const f of est.ferias.filter(x => x.colaborador_id === col.colaborador_id)) {
            const i = new Date(Math.max(p.ini, new Date(f.inicio + "T00:00:00"))), fim = new Date(Math.min(p.fim, new Date(f.fim + "T00:00:00")));
            if (fim >= i) n += Math.round((fim - i) / 864e5) + 1;
        }
        return n;
    }
    const deFerias = (u, c) => { const p = periodo(c); return diasFerias(u, c) * 2 >= Math.round((p.fim - p.ini) / 864e5) + 1; };
    // pronta para o gestor: folha na pasta e (colaborador assinou a MESMA folha, ou férias) e o gestor ainda não assinou
    const prontaGestor = (u, c) => { const f = folhaDe(u, c), a = assinDe(u, c); return !!f && liberada(c) && !gestorDe(u, c) && ((a && a.arquivo_sha256 === f.sha256) || (!a && deFerias(u, c))); };
    const competencias = () => [...new Set([...est.arquivos.map(a => a.competencia), ...ultimosMeses(4).slice(liberada(ultimosMeses(1)[0]) ? 0 : 1)])].sort().reverse();

    // ======================= telas =======================
    function htmlVerComo() {
        if (!MOCK) return "";
        const d = mockLer();
        return `<div class="vercomo linha"><b>Prévia com dados de teste</b> — ver como:
            <select data-vercomo>${[["admin", "Murillo (admin)"], ...d.colabs.map(c => [c.usuario, c.nome])].map(([v, r]) => `<option value="${v}" ${est.verComo === v ? "selected" : ""}>${esc(r)}</option>`).join("")}
            <option value="u-5" ${est.verComo === "u-5" ? "selected" : ""}>Diego (não é do COP)</option></select>
            <button class="btn" data-mock-zerar>Recomeçar dados de teste</button></div>`;
    }

    function htmlColaborador() {
        const eu = est.colabs.find(c => c.usuario === est.usuario.id && c.ativo);
        if (!eu) return `<div class="card">A folha de ponto pelo site é só para os colaboradores do COP. <span class="suave">Se você é do COP e não aparece, fale com o Murillo.</span></div>`;
        const meses = competencias().filter(c => arqs(eu.usuario, c).length || assinDe(eu.usuario, c) || c === ultimosMeses(2)[1]);
        const pend = meses.filter(c => liberada(c) && folhaDe(eu.usuario, c) && !assinDe(eu.usuario, c) && !deFerias(eu.usuario, c)).length;
        const atras = meses.filter(c => liberada(c) && atrasada(c) && folhaDe(eu.usuario, c) && !assinDe(eu.usuario, c) && !deFerias(eu.usuario, c)).length;
        const blocos = meses.map(c => {
            const f = folhaDe(eu.usuario, c), a = assinDe(eu.usuario, c), lista = arqs(eu.usuario, c);
            const ferias = deFerias(eu.usuario, c), g = gestorDe(eu.usuario, c);
            const pode = f && liberada(c) && !ferias;
            const tag = a ? `<span class="tag ok">Assinada</span>`
                : ferias ? `<span class="tag sem">Férias — o gestor assina</span>`
                : !liberada(c) ? `<span class="tag sem">Disponível a partir de ${dm(libera(c))}</span>`
                : !f ? `<span class="tag sem">Folha ainda não disponível</span>`
                : atrasada(c) ? `<span class="tag atraso">Atrasada — venceu em ${dm(prazo(c))}</span>`
                : `<span class="tag falta">Assinar até ${dm(prazo(c))}</span>`;
            const arquivos = lista.length ? `<div class="arqs">${lista.map(x => `<div class="arq"><i class="${x.tipo}">${x.tipo === "folha" ? "FOLHA" : x.tipo === "atestado" ? "ATESTADO" : "ARQUIVO"}</i>${esc(x.nome_arquivo)}</div>`).join("")}</div>` : "";
            const abrir = eu.link_pasta ? `<a class="btn" href="${esc(eu.link_pasta)}" target="_blank" rel="noopener">Abrir minha pasta no OneDrive</a> <span class="suave">${esc(pastaMes(eu.pasta || eu.nome, c))}</span>` : `<span class="suave">Link da sua pasta ainda não cadastrado — fale com o Murillo.</span>`;
            const acao = a
                ? `<div class="comprovante">✔ Você assinou em <b>${dataHora(a.assinado_em)}</b>${a.arquivo_nome ? ` · ${esc(a.arquivo_nome)}` : ""}${a.arquivo_sha256 ? ` · código <code>${esc(a.arquivo_sha256.slice(0, 12))}</code>` : ""}</div>`
                : pode ? `<label class="aceite"><input type="checkbox" data-aceite="${c}"> <span>Abri e conferi minha folha de ponto de <b>${rotMes(c)}</b> e <b>concordo</b> com os horários registrados.</span></label>
                       <div class="linha"><button class="btn prim" data-assinar="${c}" disabled>Li e concordo — assinar</button><span class="suave">Prazo: ${dm(prazo(c))}. Fica registrado seu login, a data e a hora.</span></div>` : "";
            const linhaGestor = g ? `<div class="comprovante">✔ Assinada pelo gestor (${esc(g.gestor_nome || "")}) em <b>${dataHora(g.assinado_em)}</b></div>` : "";
            return `<div class="card mes"><div class="mes-cab"><h3>${rotMes(c)}</h3>${tag}</div>${arquivos}<div class="linha">${abrir}</div>${acao}${linhaGestor}</div>`;
        }).join("");
        return `<div class="card"><p class="tit">Olá, ${esc(eu.nome.split(" ")[0])}</p>
            <span class="suave">${pend ? `Você tem <b>${pend}</b> folha${pend > 1 ? "s" : ""} para assinar${atras ? ` — <b style="color:var(--erro)">${atras} atrasada${atras > 1 ? "s" : ""}</b>` : ""}.` : "Nenhuma folha pendente."} A folha do mês sai no dia ${DIA_LIBERA} e vence no dia ${z(DIA_PRAZO)} do mês seguinte. Os arquivos ficam na sua pasta do OneDrive (só você e o Murillo têm acesso).</span></div>${blocos}`;
    }

    function htmlAdmin() {
        const mes = est.mes || (est.mes = competencias()[0]);
        const ativos = est.colabs.filter(c => c.ativo);
        const linhas = ativos.map(c => ({ c, f: folhaDe(c.usuario, mes), at: arqs(c.usuario, mes).filter(a => a.tipo === "atestado"), a: assinDe(c.usuario, mes), g: gestorDe(c.usuario, mes), fer: deFerias(c.usuario, mes) }));
        const aberta = liberada(mes), venceu = atrasada(mes);
        const assinaram = linhas.filter(l => l.a).length, semFolha = linhas.filter(l => !l.f).length, faltam = aberta ? linhas.filter(l => l.f && !l.a && !l.fer) : [];
        const prontas = linhas.filter(l => prontaGestor(l.c.usuario, mes)), comFolha = linhas.filter(l => l.f), gestorOk = comFolha.filter(l => l.g).length;
        const mudou = l => l.a && l.f && l.a.arquivo_sha256 !== l.f.sha256;
        // lista para o WhatsApp: só depois do dia 22 (folha liberada); depois do dia 05 sai como atrasada
        const nomes = faltam.map(l => `• ${l.c.nome}`).join("\n");
        const copiar = !faltam.length ? "" : venceu
            ? `Folha de ponto de ${rotMes(mes)} — ATRASADA (venceu em ${dm(prazo(mes))}). Falta assinar no COP Analytics:\n${nomes}`
            : `Folha de ponto de ${rotMes(mes)} — assinar no COP Analytics até ${dm(prazo(mes))}. Falta:\n${nomes}`;
        const tab = linhas.map(l => `<tr>
              <td><b>${esc(l.c.nome)}</b>${l.c.link_pasta ? `<br><a class="suave" href="${esc(l.c.link_pasta)}" target="_blank" rel="noopener">pasta</a>` : `<br><span class="suave">sem link da pasta</span>`}</td>
              <td>${l.f ? esc(l.f.nome_arquivo) : `<span class="tag sem">não está na pasta</span>`}</td>
              <td>${l.at.length ? l.at.map(a => esc(a.nome_arquivo)).join("<br>") : `<span class="suave">—</span>`}</td>
              <td>${l.a ? `<span class="tag ok">Assinou</span><br><span class="suave">${dataHora(l.a.assinado_em)}${new Date(l.a.assinado_em) > prazo(mes) ? " (depois do prazo)" : ""}</span>`
                  : l.fer ? `<span class="tag sem">Férias</span><br><span class="suave">só o gestor assina</span>`
                  : !aberta ? `<span class="suave">libera em ${dm(libera(mes))}</span>`
                  : !l.f ? `<span class="suave">aguarda a folha</span>`
                  : venceu ? `<span class="tag atraso">Atrasado</span><br><span class="suave">venceu ${dm(prazo(mes))}</span>`
                  : `<span class="tag falta">Falta</span><br><span class="suave">até ${dm(prazo(mes))}</span>`}</td>
              <td class="suave">${l.a ? `${esc(String(l.a.user_agent || "").slice(0, 60))}${l.a.ip ? `<br>IP ${esc(l.a.ip)}` : ""}${l.a.arquivo_sha256 ? `<br>código <code>${esc(l.a.arquivo_sha256.slice(0, 12))}</code>` : ""}` : ""}</td>
              <td>${l.g ? `<span class="tag ok">Você assinou</span><br><span class="suave">${dataHora(l.g.assinado_em)}${l.g.motivo === "ferias" ? " · férias" : l.g.motivo === "dispensado" ? ` · sem o colaborador${l.g.observacao ? ` (${esc(l.g.observacao)})` : ""}` : ""}</span><br><button class="btn perigo" data-desfazer-gestor="${esc(l.c.usuario)}">Desfazer</button>`
                  : prontaGestor(l.c.usuario, mes) ? `<button class="btn prim" data-gestor="${esc(l.c.usuario)}">Assinar como gestor</button>${l.fer ? `<br><span class="suave">férias — só você assina</span>` : ""}`
                  : mudou(l) ? `<span class="tag atraso">Folha trocada</span><br><span class="suave">peça de novo ao colaborador</span>`
                  : l.fer && !l.f ? `<span class="suave">férias · aguarda a folha</span>`
                  : l.f && aberta && !l.a ? `<span class="suave">aguarda o colaborador</span><br><button class="btn" data-dispensar="${esc(l.c.usuario)}">Assinar sem ele…</button>`
                  : `<span class="suave">—</span>`}</td>
              <td>${l.a ? `<button class="btn perigo" data-desfazer="${esc(l.c.usuario)}">Pedir de novo</button>` : ""}</td>
            </tr>`).join("");
        return `<div class="card">
            <div class="linha" style="justify-content:space-between"><p class="tit" style="margin:0">Quem assinou — ${rotMes(mes)} <span class="suave" style="font-weight:400">· libera ${dm(libera(mes))} · prazo ${dm(prazo(mes))}${venceu ? ' · <b style="color:var(--erro)">prazo vencido</b>' : ""}</span></p>
              <label class="linha suave">Mês <select data-mes>${competencias().map(c => `<option value="${c}" ${c === mes ? "selected" : ""}>${rotMes(c)}</option>`).join("")}</select></label></div>
            <div class="kpis" style="margin:12px 0">
              <div class="kpi"><span>Colaboradores do COP</span><b>${ativos.length}</b></div>
              <div class="kpi ok"><span>Assinaram</span><b>${assinaram}</b></div>
              <div class="kpi ${venceu && faltam.length ? "erro" : "falta"}"><span>${venceu ? "Atrasados" : "Faltam"}</span><b>${faltam.length}</b></div>
              <div class="kpi erro"><span>Folha não está na pasta</span><b>${semFolha}</b></div>
              <div class="kpi ${comFolha.length && gestorOk === comFolha.length ? "ok" : "falta"}"><span>Gestor assinou</span><b>${gestorOk}/${comFolha.length}</b></div>
            </div>
            ${prontas.length ? `<div class="aceite" style="margin-bottom:10px;flex-direction:column">
                <label class="linha"><input type="checkbox" data-aceite-gestor> <span>Conferi as folhas de ponto de <b>${rotMes(mes)}</b> e assino como gestor.</span></label>
                <div class="linha"><button class="btn prim" data-gestor-todas disabled>Assinar como gestor as ${prontas.length} pronta${prontas.length > 1 ? "s" : ""}</button>
                <span class="suave">${prontas.map(l => esc(l.c.nome.split(" ")[0]) + (l.fer ? " (férias)" : "")).join(", ")}</span></div></div>` : ""}
            ${comFolha.length && gestorOk === comFolha.length ? `<div class="okmsg" style="margin-bottom:10px">Todas as folhas de ${rotMes(mes)} estão assinadas por você. O robô monta o pacote para o RH em <code>_RH\\${esc(mes.split("-")[0])}</code>: <b>${esc(mes.split("-")[1])} - ${esc(MESES[+mes.split("-")[1] - 1].toUpperCase())} - COP - assinado.zip</b> (folhas, atestados, comprovantes e resumo).</div>` : ""}
            ${copiar ? `<div class="linha" style="margin-bottom:10px"><button class="btn" data-copiar="${esc(copiar)}">Copiar lista de quem ${venceu ? "está atrasado" : "falta"} (WhatsApp)</button></div>` : ""}
            <div class="tabwrap"><table><thead><tr><th>Colaborador</th><th>Folha</th><th>Atestados</th><th>Situação</th><th>Registro</th><th>Gestor</th><th></th></tr></thead><tbody>${tab || `<tr><td colspan="7" class="suave">Nenhum colaborador marcado. Marque abaixo quem do COP assina.</td></tr>`}</tbody></table></div>
          </div>
          ${htmlColabsAdmin()}`;
    }

    function htmlColabsAdmin() {
        const porId = new Map(est.colabs.map(c => [c.usuario, c]));
        const lista = est.usuarios.length ? est.usuarios : est.colabs.map(c => ({ id: c.usuario, nome: c.nome, email: "" }));
        const linhas = lista.map(u => {
            const c = porId.get(u.id) || { usuario: u.id, nome: u.nome || u.email, pasta: "", link_pasta: "", ativo: false, colaborador_id: null };
            const opEscala = `<option value="">— na escala como —</option>` + est.escala.map(e => `<option value="${e.id}" ${Number(c.colaborador_id) === e.id ? "selected" : ""}>${esc(e.nome)}</option>`).join("");
            return `<tr data-colab="${esc(u.id)}">
                <td><label class="linha"><input type="checkbox" data-c="ativo" ${c.ativo ? "checked" : ""}> <b>${esc(u.nome || u.email)}</b></label><span class="suave">${esc(u.email || "")}</span></td>
                <td><select data-c="colaborador_id">${opEscala}</select></td>
                <td><input type="text" data-c="pasta" value="${esc(c.pasta || "")}" placeholder="Nome da pasta (ex.: Letícia Alves)"></td>
                <td><input type="url" data-c="link_pasta" value="${esc(c.link_pasta || "")}" placeholder="https://… (link compartilhado só com ele)" style="width:100%"></td>
                <td><button class="btn" data-salvar-colab>Salvar</button></td>
              </tr>`;
        }).join("");
        return `<div class="card"><p class="tit">Colaboradores do COP que assinam</p>
            <p class="suave" style="margin-top:-4px">Só quem está marcado vê a folha e consegue assinar. Os demais setores não aparecem.
              Na escala = quem é na Escala do COP (as férias de lá dispensam a assinatura dele). Pasta = nome da pasta dele em <code>03 - ESPELHO DE PONTO</code> (dentro dela ficam os anos);
              link = no OneDrive, botão direito na pasta dele › Compartilhar › só o e-mail Microsoft dele › Copiar link.</p>
            <div class="tabwrap"><table><thead><tr><th>Usuário do site</th><th>Na escala</th><th>Pasta</th><th>Link da pasta</th><th></th></tr></thead><tbody>${linhas}</tbody></table></div></div>`;
    }

    function render() {
        const alvo = $("fpConteudo");
        $("fpUsuario").textContent = est.usuario ? `${est.usuario.nome}${est.admin ? " · admin" : ""}` : "";
        const aviso = est.aviso ? `<div class="${est.aviso.erro ? "erro" : "okmsg"}">${esc(est.aviso.texto)}</div>` : "";
        alvo.innerHTML = htmlVerComo() + aviso + (est.admin ? htmlAdmin() : htmlColaborador());
        ligar(alvo);
        avisarAltura();
    }

    function ligar(alvo) {
        const on = (sel, ev, fn) => alvo.querySelectorAll(sel).forEach(el => el.addEventListener(ev, fn));
        on("[data-vercomo]", "change", e => { est.verComo = e.target.value; est.aviso = null; iniciar(); });
        on("[data-mock-zerar]", "click", () => { localStorage.removeItem(MOCK_KEY); est.aviso = { texto: "Dados de teste recomeçados." }; iniciar(); });
        on("[data-mes]", "change", e => { est.mes = e.target.value; render(); });
        on("[data-aceite]", "change", e => { const b = alvo.querySelector(`[data-assinar="${e.target.dataset.aceite}"]`); if (b) b.disabled = !e.target.checked; });
        on("[data-assinar]", "click", async e => {
            const comp = e.currentTarget.dataset.assinar;
            e.currentTarget.disabled = true; e.currentTarget.textContent = "Assinando…";
            try { await Dados.assinar(comp, folhaDe(est.usuario.id, comp)); est.aviso = { texto: `Folha de ${rotMes(comp)} assinada. Obrigado!` }; }
            catch (err) { est.aviso = { texto: "Não assinou: " + (err.message || err), erro: true }; }
            await recarregar();
        });
        on("[data-desfazer]", "click", async e => {
            const b = e.currentTarget;
            if (b.dataset.conf !== "1") { b.dataset.conf = "1"; b.textContent = "Confirmar (apaga a assinatura)"; return; }
            try { await Dados.desfazer(b.dataset.desfazer, est.mes); est.aviso = { texto: "Assinatura apagada — o colaborador precisa assinar de novo." }; }
            catch (err) { est.aviso = { texto: "Não apagou: " + (err.message || err), erro: true }; }
            await recarregar();
        });
        on("[data-aceite-gestor]", "change", e => { const b = alvo.querySelector("[data-gestor-todas]"); if (b) b.disabled = !e.target.checked; });
        const nomeDe = u => (est.colabs.find(c => c.usuario === u) || {}).nome || "";
        on("[data-gestor]", "click", async e => {
            const u = e.currentTarget.dataset.gestor; e.currentTarget.disabled = true;
            try { await Dados.assinarGestor(u, est.mes, nomeDe(u), deFerias(u, est.mes) && !assinDe(u, est.mes) ? "ferias" : null); est.aviso = { texto: `Folha de ${nomeDe(u)} assinada como gestor.` }; }
            catch (err) { est.aviso = { texto: "Não assinou: " + (err.message || err), erro: true }; }
            await recarregar();
        });
        on("[data-gestor-todas]", "click", async e => {
            e.currentTarget.disabled = true; e.currentTarget.textContent = "Assinando…";
            const prontas = est.colabs.filter(c => c.ativo && prontaGestor(c.usuario, est.mes));
            let ok = 0; const erros = [];
            for (const c of prontas) {
                try { await Dados.assinarGestor(c.usuario, est.mes, c.nome, deFerias(c.usuario, est.mes) && !assinDe(c.usuario, est.mes) ? "ferias" : null); ok++; }
                catch (err) { erros.push(`${c.nome}: ${err.message || err}`); }
            }
            est.aviso = erros.length ? { texto: `Assinei ${ok} como gestor. Não assinou: ${erros.join(" | ")}`, erro: true } : { texto: `${ok} folha${ok > 1 ? "s" : ""} assinada${ok > 1 ? "s" : ""} como gestor.` };
            await recarregar();
        });
        on("[data-dispensar]", "click", async e => {
            const u = e.currentTarget.dataset.dispensar;
            const obs = (prompt(`Assinar a folha de ${nomeDe(u)} de ${rotMes(est.mes)} SEM a assinatura do colaborador.\nMotivo (ex.: desligado, afastado):`) || "").trim();
            if (!obs) return;
            try { await Dados.assinarGestor(u, est.mes, nomeDe(u), "dispensado", obs.slice(0, 300)); est.aviso = { texto: `Folha de ${nomeDe(u)} assinada como gestor (sem o colaborador).` }; }
            catch (err) { est.aviso = { texto: "Não assinou: " + (err.message || err), erro: true }; }
            await recarregar();
        });
        on("[data-desfazer-gestor]", "click", async e => {
            const b = e.currentTarget;
            if (b.dataset.conf !== "1") { b.dataset.conf = "1"; b.textContent = "Confirmar (apaga a sua assinatura)"; return; }
            try { await Dados.desfazerGestor(b.dataset.desfazerGestor, est.mes); est.aviso = { texto: "Sua assinatura de gestor foi apagada." }; }
            catch (err) { est.aviso = { texto: "Não apagou: " + (err.message || err), erro: true }; }
            await recarregar();
        });
        on('[data-c="colaborador_id"]', "change", e => {
            const tr = e.target.closest("tr"), p = tr.querySelector('[data-c="pasta"]'), esc_ = est.escala.find(x => String(x.id) === e.target.value);
            if (esc_ && p && !p.value.trim()) p.value = esc_.nome;   // pasta criada com o nome da escala
        });
        on("[data-copiar]", "click", e => { navigator.clipboard?.writeText(e.currentTarget.dataset.copiar); e.currentTarget.textContent = "Copiado!"; });
        on("[data-salvar-colab]", "click", async e => {
            const tr = e.currentTarget.closest("tr"), v = k => tr.querySelector(`[data-c="${k}"]`);
            const u = est.usuarios.find(x => x.id === tr.dataset.colab) || est.colabs.find(x => x.usuario === tr.dataset.colab) || {};
            const link = v("link_pasta").value.trim();
            if (link && !/^https:\/\//i.test(link)) { est.aviso = { texto: "O link da pasta precisa começar com https://", erro: true }; render(); return; }
            try {
                await Dados.salvarColab({ usuario: tr.dataset.colab, nome: u.nome || u.email || "Sem nome", pasta: v("pasta").value.trim() || null, link_pasta: link || null, ativo: v("ativo").checked,
                    colaborador_id: v("colaborador_id").value ? Number(v("colaborador_id").value) : null });
                est.aviso = { texto: "Salvo." };
            } catch (err) { est.aviso = { texto: "Não salvou: " + (err.message || err), erro: true }; }
            await recarregar();
        });
    }

    async function recarregar() {
        try { await Dados.carregar(); }
        catch (e) {
            est.aviso = tabelaFalta(e)
                ? { texto: "As tabelas da folha de ponto ainda não foram criadas no banco: rodar database/folha_ponto.sql no SQL Editor do Supabase.", erro: true }
                : { texto: "Não consegui ler os dados: " + (e.message || e), erro: true };
        }
        render();
    }

    async function iniciar() {
        try {
            est.usuario = await Dados.entrar();
            if (!est.usuario) { avisarAltura(); $("fpConteudo").innerHTML = `<div class="card">Entre no <a href="index.html">COP Analytics</a> com o seu login e depois volte aqui.</div>`; return; }
            est.admin = est.usuario.papel === "admin";
        } catch (e) { $("fpConteudo").innerHTML = `<div class="erro">${esc(e.message || e)}</div>`; return; }
        await recarregar();
    }

    iniciar();
})();
