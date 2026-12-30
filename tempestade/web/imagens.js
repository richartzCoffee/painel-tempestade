"use strict";

// Imagens de radar e satélite. Vêm do servidor do painel, que baixa cada uma uma vez só.

const camadas = {
  radar: {nome: "Radar de chuva", zoom: 7, legenda: ["Intensidade da chuva", "Fraca", "Forte"]},
  geocolor: {
    nome: "Nuvens", zoom: 7,
    legenda: ["Nuvens · GeoColor", "Superfície", "Nuvens"]
  },
  infravermelho: {
    nome: "Infravermelho", zoom: 6,
    legenda: ["Topos de nuvem · Infravermelho", "Quentes", "Frios"]
  }
};

const consultasImagens = new Map();
const origemCamada = nome => nome === "radar" ? "radar" : "satelite";

async function lerHorarios(id) {
  if (id === "radar") {
    const {quadros, falhou} = await obter("/api/radar", {}, 45000);
    const lista = quadros.map(q => ({
      nome: "radar", tempo: Date.parse(q.hora_utc), url: `/mapa/radar/${q.id}/{z}/{x}/{y}`
    }));
    fontes.atualizar(id, {hora: lista.at(-1).tempo, falhou});
    return {radar: {lista, falhou}};
  }
  const dados = await obter("/api/satelite?regiao=" + satelite.id, {}, 45000);
  const resultado = {};
  for (const nome of ["geocolor", "infravermelho"]) {
    const lista = (dados.camadas[nome] || []).filter(t => typeof t === "string" && Number.isFinite(Date.parse(t)))
      .sort((a, b) => Date.parse(a) - Date.parse(b)).slice(-13).map(t => ({
        nome, tempo: Date.parse(t), url: `/mapa/${satelite.id}-${nome}/${t}/{z}/{x}/{y}`
      }));
    resultado[nome] = {lista, falhou: dados.falhas.includes(nome)};
  }
  fontes.atualizar(id, {
    hora: resultado[satelite.semCor ? "infravermelho" : "geocolor"].lista.at(-1)?.tempo,
    observacao: resultado.infravermelho.lista.at(-1)?.tempo,
    falhou: dados.falhas.length > 0
  });
  return resultado;
}

// Compartilha a consulta em andamento entre os que pedem a mesma fonte.
function horariosImagens(id) {
  if (!consultasImagens.has(id)) {
    const consulta = lerHorarios(id).catch(erro => {
      fontes.atualizar(id, {falhou: true});
      throw erro;
    }).finally(() => consultasImagens.delete(id));
    consultasImagens.set(id, consulta);
  }
  return consultasImagens.get(id);
}

function criarReprodutor(mapa, opcoes) {
  const faixa = $("quadro");
  const play = $("play");
  const opacidade = $("opacidade");
  const valor = () => opacidade.value / 100;
  let nome = "radar";
  let quadros = [];
  let exibido = null;
  let reserva = null;
  let escolhido = -1;
  let tocando = false;
  let ciclo;
  let versao = 0;

  function idade() {
    if (!exibido) return;
    const t = exibido.quadro.tempo;
    const minutos = Math.max(0, Math.floor((Date.now() - t) / 60000));
    $("horario").dateTime = new Date(t).toISOString();
    $("horario").textContent = horario.format(t);
    $("horario").title = calendario.format(t) + " · Hora de " + lugar.nome;
    $("idade").textContent = minutos >= 120 ? `há ${Math.floor(minutos / 60)} h ${minutos % 60} min` : `há ${minutos} min`;
  }

  function legenda(camada) {
    $("legenda").dataset.camada = camada;
    const origem = catalogo[origemCamada(camada)].nome;
    const imagem = exibido ? "imagem das " + horario.format(exibido.quadro.tempo) : "sem imagem";
    $("fonte-imagem").textContent = "Fonte: " + origem + " · " + imagem;
    const [titulo, minimo, maximo] = camadas[camada].legenda;
    $("nota-radar").hidden = camada !== "radar";
    $("descricao").textContent = titulo;
    $("de").textContent = minimo;
    $("ate").textContent = maximo;
  }

  function reproduzir(ativo) {
    clearTimeout(ciclo);
    tocando = ativo;
    play.title = ativo ? "Pausar quadros" : "Reproduzir quadros";
    play.setAttribute("aria-label", play.title);
    play.replaceChildren(icone(ativo ? "pausa" : "play"));
    if (ativo) avancar();
  }

  function avancar() {
    if (!document.hidden && quadros.length) escolher((escolhido + 1) % quadros.length);
  }

  function descartarReserva() {
    if (!reserva) return;
    clearTimeout(reserva.timeout);
    reserva.tile.remove();
    reserva = null;
  }

  function erroImagem(item) {
    if (item !== reserva && item !== exibido) return;
    if (item === reserva) {
      descartarReserva();
      // Se falhou apenas o pré-carregamento, ainda há uma imagem válida na tela.
      if (item.quadro.url !== quadros[escolhido]?.url) return;
    }
    reproduzir(false);
    $("aguarde").hidden = true;
    if (!exibido) $("idade").textContent = "Sem imagem";
    else if (exibido.quadro.nome !== nome) falha("troca", "Exibindo a camada anterior.");
    const origem = origemCamada(item.quadro.nome);
    const fonte = catalogo[origem].nome;
    fontes.atualizar(origem, {imagemFalhou: true});
    falha("imagem", `Imagem de ${fonte} indisponível ou incompleta.`);
    const i = quadros.findIndex(q => q.url === exibido?.quadro.url);
    if (i >= 0) posicionar(i);
  }

  function preparar(quadro) {
    if (reserva?.quadro.url === quadro.url) return;
    descartarReserva();
    const tile = L.tileLayer(quadro.url, {
      ...opcoes, pane: "tempo", className: "animada", opacity: 0,
      maxNativeZoom: camadas[quadro.nome].zoom
    });
    const item = {quadro, tile, pronto: false, erro: false};
    reserva = item;
    tile.on("loading", () => {
      clearTimeout(item.timeout);
      item.timeout = setTimeout(() => erroImagem(item), 14000);
      item.pronto = false;
      item.erro = false;
    });
    tile.on("tileerror", () => { item.erro = true; });
    tile.on("load", () => {
      clearTimeout(item.timeout);
      // O Leaflet ainda consulta o mapa logo após disparar "load".
      // Espere o fim desse evento para remover uma camada que falhou.
      if (item.erro) return queueMicrotask(() => erroImagem(item));
      item.pronto = true;
      if (item === reserva && quadro.url === quadros[escolhido]?.url) mostrar();
    });
    tile.addTo(mapa);
  }

  function mostrar() {
    if (document.hidden) return;
    const quadro = quadros[escolhido];
    if (!quadro) return;
    if (exibido?.quadro.url !== quadro.url || exibido.erro) {
      if (reserva?.quadro.url !== quadro.url || !reserva.pronto) return;
      const anterior = exibido;
      exibido = reserva;
      reserva = null;
      exibido.tile.setOpacity(valor());
      if (anterior) {
        anterior.tile.setOpacity(0);
        setTimeout(() => anterior.tile.remove(), reduzido.matches ? 0 : 220);
      }
      falha("imagem", "");
      fontes.atualizar(origemCamada(quadro.nome), {imagemFalhou: false});
      legenda(quadro.nome);
      idade();
    }
    $("aguarde").hidden = true;
    falha("troca", "");
    clearTimeout(ciclo);
    if (quadros.length > 1) {
      preparar(quadros[(escolhido + 1) % quadros.length]);
      if (tocando) ciclo = setTimeout(avancar, escolhido === quadros.length - 1 ? 1500 : 850);
    }
  }

  function posicionar(i) {
    escolhido = i;
    faixa.value = i;
    faixa.setAttribute("aria-valuetext", horario.format(quadros[i].tempo));
    preencher(faixa);
  }

  function escolher(i) {
    if (!quadros[i]) return;
    posicionar(i);
    const quadro = quadros[i];
    if (exibido?.quadro.url !== quadro.url || exibido.erro) preparar(quadro);
    mostrar();
  }

  function controles() {
    faixa.disabled = play.disabled = quadros.length < 2;
    faixa.max = Math.max(0, quadros.length - 1);
    $("marcas").replaceChildren();
    if (!quadros.length) return;
    const indices = new Set([0, .25, .5, .75, 1].map(f => Math.round(f * (quadros.length - 1))));
    for (const i of indices) $("marcas").append(elemento("span", horario.format(quadros[i].tempo)));
    $("marcas").classList.toggle("curta", indices.size < 5);
  }

  // Ao fim, a última imagem é a mais nova, salvo se a pessoa estiver vendo outra.
  async function consultar(forcar = false) {
    const origem = origemCamada(nome);
    const chamada = ++versao;
    if (satelite) {
      // Mantém a janela Fontes em dia. A falha da fonte inativa já é sinalizada nela.
      horariosImagens(origem === "radar" ? "satelite" : "radar").catch(() => {});
    }
    try {
      const {lista, falhou} = (await horariosImagens(origem))[nome];
      if (chamada !== versao) return;
      if (!lista.length) throw new Error("Sem horários");
      falha("horarios", falhou ? catalogo[origem].nome + " indisponível. Usando os últimos horários salvos." : "");
      if (!forcar && lista.length === quadros.length && lista.every((q, i) => q.url === quadros[i].url)
          && !falhas.has("imagem")) return;
      const manter = tocando || escolhido < quadros.length - 1;
      const i = manter ? lista.findIndex(q => q.url === quadros[escolhido]?.url) : -1;
      quadros = lista;
      controles();
      escolher(i < 0 ? lista.length - 1 : i);
    } catch {
      if (chamada !== versao) return;
      $("aguarde").hidden = true;
      falha("horarios", `Não foi possível atualizar os horários (${catalogo[origem].nome}).`);
      if (!exibido) $("idade").textContent = "Sem imagem";
      else if (exibido.quadro.nome !== nome) falha("troca", "Exibindo a camada anterior.");
    }
  }

  document.querySelectorAll("button[data-camada]").forEach(botao => {
    botao.onclick = () => {
      if (nome === botao.dataset.camada) return consultar(true);
      nome = botao.dataset.camada;
      for (const b of document.querySelectorAll("button[data-camada]")) {
        b.setAttribute("aria-pressed", b === botao);
      }
      reproduzir(false);
      descartarReserva();
      quadros = [];
      escolhido = -1;
      controles();
      falha("horarios", "");
      falha("imagem", "");
      falha("troca", "");
      $("aguarde").hidden = false;
      if (!exibido) {
        legenda(nome);
        $("idade").textContent = "Carregando";
      }
      consultar();
    };
  });
  play.onclick = () => reproduzir(!tocando);
  faixa.oninput = () => {
    reproduzir(false);
    escolher(+faixa.value);
  };
  opacidade.oninput = () => {
    $("porcentagem").textContent = opacidade.value + "%";
    preencher(opacidade);
    exibido?.tile.setOpacity(valor());
  };
  return {
    idade, consultar,
    visibilidade() {
      clearTimeout(ciclo);
      if (document.hidden) descartarReserva();
      else if (quadros.length) escolher(escolhido);
    }
  };
}
