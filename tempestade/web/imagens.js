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

// Uma imagem só, com as linhas refeitas em Mercator para cada borda cair no lugar certo.
function imagemCalor(grade, valores, escala) {
  const {lat0, passo, linhas, colunas} = grade, sul = lat0 - passo / 2, norte = sul + passo * linhas;
  const neutro = getComputedStyle(document.documentElement).getPropertyValue("--neutro").trim();
  const tela = elemento("canvas"), altura = Math.max(960, linhas * 4), rad = Math.PI / 180;
  tela.width = colunas;
  tela.height = altura;
  const ctx = tela.getContext("2d"), y = lat => Math.asinh(Math.tan(lat * rad)), topo = y(norte), base = y(sul);
  const linhaEm = p => Math.floor((Math.atan(Math.sinh(topo + (base - topo) * (p + .5) / altura)) / rad - sul) / passo);
  for (let p = 0; p < altura;) {
    const i = Math.max(0, Math.min(linhas - 1, linhaEm(p)));
    let fim = p + 1;
    while (fim < altura && linhaEm(fim) === i) fim++;
    for (let j = 0; j < colunas; j++) {
      const cor = corCalor(valores?.[i * colunas + j], escala);
      ctx.fillStyle = cor ? "rgb(" + cor.join(",") + ")" : neutro;
      ctx.fillRect(j, p, 1, fim - p);
    }
    p = fim;
  }
  return tela.toDataURL();
}

function criarCalorMapa(mapa) {
  let imagem = null;
  const pinos = L.layerGroup();
  const botao = $("alternar-medicoes");
  let aproximar = true;
  botao.onclick = () => {
    if (mapa.hasLayer(pinos)) pinos.remove();
    else pinos.addTo(mapa);
    botao.setAttribute("aria-pressed", mapa.hasLayer(pinos));
  };
  function desenhar(dados, quadro, opacidade) {
    pinos.clearLayers();
    if (botao.getAttribute("aria-pressed") === "true") pinos.addTo(mapa);
    const grade = malha.grade(dados.grade);
    if (grade) {
      const {lat0, lon0, passo, linhas, colunas} = grade, sul = lat0 - passo / 2, oeste = lon0 - passo / 2;
      const limites = L.latLngBounds([sul, oeste], [sul + passo * linhas, oeste + passo * colunas]);
      // Um recorte de outro lugar, ainda do relevo, não pode puxar o mapa.
      if (aproximar && mapa.getSize().x && limites.contains(mapa.getCenter().wrap())) {
        const zoom = mapa.getBoundsZoom(limites, false, [40, 90]);
        if (zoom > mapa.getZoom()) mapa.setView(limites.getCenter(), zoom, {animate: false});
        aproximar = false;
      }
      const url = imagemCalor(grade, malha.valores(quadro, dados.grade), dados.escala);
      if (imagem) imagem.setUrl(url).setBounds(limites).setOpacity(opacidade);
      else imagem = L.imageOverlay(url, limites, {pane: "tempo", className: "mapa-calor", opacity: opacidade}).addTo(mapa);
    } else {
      imagem?.remove();
      imagem = null;
    }
    if (!quadro) return;
    for (const e of dados.estacoes || []) {
      const leitura = leituraCalor(dados, quadro, e);
      const rotulo = elemento("span", leitura.texto, leitura.apagado ? "apagado" : "");
      marcadorComFicha(mapa, [e.lat, e.lon], leitura.titulo, "pino-calor", rotulo, leitura.ficha).addTo(pinos);
    }
  }
  return {
    desenhar,
    setOpacity: valor => imagem?.setOpacity(valor),
    remove() {
      imagem?.remove();
      imagem = null;
      pinos.remove();
      aproximar = true;
    }
  };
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
  const camadaCalor = criarCalorMapa(mapa);
  let visivel = false, dadosCalor, erroCalor;
  // O recorte do INPE acompanha o mapa quando ele sai da área carregada.
  mapa.on("moveend", () => {
    if (nome === "calor" && visivel && dadosCalor) acompanhar();
  });
  function acompanhar() {
    const {lat, lng} = mapa.getCenter().wrap(), area = mapa.getBounds();
    calor.levar(lat, lng, Math.min(.3, (area.getNorth() - area.getSouth()) / 2));
  }

  function idade() {
    if (nome === "calor") aviso("aviso-calor", avisosCalor(dadosCalor, exibido?.quadro, erroCalor));
    if (!exibido) return;
    const t = exibido.quadro.tempo;
    $("horario").dateTime = new Date(t).toISOString();
    $("horario").textContent = horario.format(t);
    $("horario").title = calendario.format(t) + " · Hora de " + lugar.nome;
    $("idade").textContent = idadeDaHora(t);
  }

  function legenda(camada) {
    $("legenda").dataset.camada = camada;
    $("neutro-mapa").hidden = camada !== "calor";
    if (camada === "calor") {
      $("nota-radar").hidden = true;
      $("descricao").textContent = "Temperatura estimada · °C";
      $("fonte-imagem").textContent = "INPE (SAMeT) · " + (exibido ? dataCurta.format(exibido.quadro.tempo) : "sem dados");
      legendaCalor($("legenda"), $("de"), $("ate"), dadosCalor?.escala);
      return;
    }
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
    if (nome === "calor") {
      camadaCalor.desenhar(dadosCalor, quadro, valor());
      exibido = {quadro, tile: camadaCalor};
      legenda(nome);
      idade();
    } else if (exibido?.quadro.url !== quadro.url || exibido.erro) {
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
      if (nome !== "calor") preparar(quadros[(escolhido + 1) % quadros.length]);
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
    if (nome !== "calor" && (exibido?.quadro.url !== quadro.url || exibido.erro)) preparar(quadro);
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

  function receberCalor(dados, erro) {
    dadosCalor = dados;
    erroCalor = erro;
    $("aguarde").hidden = true;
    const anterior = escolhido < quadros.length - 1 || tocando ? quadros[escolhido]?.tempo : null;
    quadros = dados?.horas || [];
    controles();
    if (!quadros.length) {
      reproduzir(false);
      exibido = null;
      $("horario").textContent = "--:--";
      $("idade").textContent = "Sem dados";
      camadaCalor.desenhar(dados || {}, null, valor());
      legenda(nome);
      idade();
      return;
    }
    const i = quadros.findIndex(q => q.tempo === anterior);
    escolher(i < 0 ? quadros.length - 1 : i);
  }

  function exibir(ativa) {
    visivel = ativa;
    if (!ativa && nome === "calor") reproduzir(false);
    // O relevo pode ter levado o recorte a outro lugar.
    if (ativa && nome === "calor") acompanhar();
    calor.ouvir(receberCalor, ativa && nome === "calor");
  }

  // Ao fim, a última imagem é a mais nova, salvo se a pessoa estiver vendo outra.
  async function consultar(forcar = false) {
    if (nome === "calor") {
      if (forcar && visivel) calor.consultar();
      return;
    }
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
      const antes = nome;
      nome = botao.dataset.camada;
      ++versao;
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
      if (antes === "calor" || nome === "calor") {
        mapa.closePopup();
        exibido?.tile.remove();
        exibido = null;
        if (antes === "calor") camadaCalor.remove();
        $("chaves-mapa").hidden = nome !== "calor";
        $("horario").textContent = "--:--";
        aviso("aviso-calor", "");
      }
      $("aguarde").hidden = false;
      if (!exibido) {
        legenda(nome);
        $("idade").textContent = "Carregando";
      }
      exibir(visivel);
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
    idade, consultar, exibir,
    visibilidade() {
      clearTimeout(ciclo);
      if (document.hidden) {
        descartarReserva();
        if (nome === "calor") reproduzir(false);
      } else if (quadros.length && (nome !== "calor" || visivel)) escolher(escolhido);
    }
  };
}
