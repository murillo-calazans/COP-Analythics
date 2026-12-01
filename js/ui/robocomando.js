let roboComandoEmAndamento = false;

function roboToast(mensagem, tipo = "info") {
    let el = document.getElementById("roboToast");
    if (!el) {
        el = document.createElement("div");
        el.id = "roboToast";
        el.className = "robo-toast";
        document.body.appendChild(el);
    }
    el.textContent = mensagem;
    el.dataset.tipo = tipo;
    el.classList.add("aberto");
    clearTimeout(roboToast._t);
    roboToast._t = setTimeout(() => el.classList.remove("aberto"), tipo === "erro" ? 8000 : 5000);
}

// Insere o pedido em robo_comandos e acompanha o status até o robô terminar.
async function enviarComandoRobo(botao, tipo, textos, limiteMs) {
    if (roboComandoEmAndamento) { roboToast("Já há um pedido ao robô em andamento."); return; }
    roboComandoEmAndamento = true;
    if (botao) { botao.disabled = true; botao.classList.add("girando"); }
    roboToast(textos.enviado);

    try {
        const { data, error } = await supabaseClient
            .from("robo_comandos")
            .insert({ tipo, solicitado_por: APP.usuario?.email ?? null })
            .select("id")
            .single();
        if (error) throw error;

        const id = data.id;
        const limite = Date.now() + limiteMs;
        let viuProcessando = false;

        while (Date.now() < limite) {
            await new Promise(r => setTimeout(r, 3000));
            const { data: row } = await supabaseClient
                .from("robo_comandos").select("status, resultado").eq("id", id).maybeSingle();

            if (row?.status === "processando" && !viuProcessando) {
                viuProcessando = true;
                roboToast(textos.processando);
            }
            if (row?.status === "concluido") {
                roboToast(textos.concluido(row.resultado || {}), "ok");
                if (typeof aovivoVerificar === "function") await aovivoVerificar();
                if (typeof carregarAgendaIxc === "function" && !document.getElementById("agendaIxcConteudo")?.hidden) carregarAgendaIxc(true);
                return;
            }
            if (row?.status === "erro") {
                roboToast("O robô encontrou um erro: " + (row.resultado?.erro || "ver a janela do robô"), "erro");
                return;
            }
        }

        if (viuProcessando) roboToast("O robô ainda está processando (rodada pesada). Os dados aparecem sozinhos quando terminar.", "info");
        else roboToast("O robô não respondeu. Verifique se o 'iniciar.cmd' está aberto no PC.", "erro");
    } catch (e) {
        roboToast("Não consegui enviar o pedido: " + (e.message || e), "erro");
    } finally {
        roboComandoEmAndamento = false;
        if (botao) { botao.disabled = false; botao.classList.remove("girando"); }
    }
}

async function solicitarAtualizacaoRobo() {
    if (typeof podeEditarOperacao === "function" && !podeEditarOperacao()) return;
    await enviarComandoRobo(document.getElementById("btnAtualizarRobo"), "atualizar", {
        enviado: "Pedido enviado ao robô. Atualizando o banco…",
        processando: "O robô está atualizando…",
        concluido: () => "Banco atualizado pelo robô ✓"
    }, 360000);
}

function mesAnteriorIso() {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function abrirPuxarMesRobo() {
    if (typeof ehAdmin === "function" && !ehAdmin()) return;
    const input = document.getElementById("roboMesInput");
    const hoje = new Date();
    if (input) {
        input.max = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}`;
        if (!input.value) input.value = mesAnteriorIso();
    }
    abrirModal("modalPuxarMes");
}

async function confirmarPuxarMesRobo() {
    if (typeof ehAdmin === "function" && !ehAdmin()) return;
    const mes = document.getElementById("roboMesInput")?.value || "";
    if (!/^\d{4}-\d{2}$/.test(mes)) { roboToast("Escolha o mês.", "erro"); return; }
    const [ano, m] = mes.split("-");
    const rotulo = `${m}/${ano}`;
    fecharModal("modalPuxarMes");
    await enviarComandoRobo(document.getElementById("btnPuxarMesRobo"), `puxar_mes:${mes}`, {
        enviado: `Pedido enviado ao robô: puxar ${rotulo} do IXC…`,
        processando: `O robô está puxando ${rotulo} do IXC (pode levar alguns minutos)…`,
        concluido: r => `Mês ${rotulo} puxado ✓ ${Number(r.ordens || 0).toLocaleString("pt-BR")} OS conferidas, ${Number(r.inseridas || 0).toLocaleString("pt-BR")} movimentação(ões) nova(s).`
    }, 20 * 60000);
}

function registrarRoboComando() {
    document.getElementById("btnAtualizarRobo")?.addEventListener("click", solicitarAtualizacaoRobo);
    document.getElementById("btnPuxarMesRobo")?.addEventListener("click", abrirPuxarMesRobo);
    document.getElementById("btnConfirmarPuxarMes")?.addEventListener("click", confirmarPuxarMesRobo);
}
