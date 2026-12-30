"use strict";

// Mapa regional: base, distâncias, aeroporto e controles.

const centro = [lugar.lat, lugar.lon];
const ZOOM_MINIMO = 7;
const RAIO_KM = 500;  // O servidor só tem imagens até aqui. O mesmo valor está em mosaicos.py.
const bases = {escuro: ["escuro", "escuro-nomes"], satelite: ["terreno", "terreno-nomes"]};

function limitesDaRegiao() {
  const dLat = RAIO_KM / 111.32;
  const dLon = Math.min(180, dLat / Math.max(.01, Math.cos(lugar.lat * Math.PI / 180)));
  const lat = v => Math.max(-85.05, Math.min(85.05, v));
  return L.latLngBounds([lat(lugar.lat - dLat), lugar.lon - dLon], [lat(lugar.lat + dLat), lugar.lon + dLon]);
}

const falhas = new Map();
function falha(fonte, mensagem) {
  if (mensagem) falhas.set(fonte, mensagem);
  else falhas.delete(fonte);
  const caixa = $("falhas");
  caixa.replaceChildren();
  if (falhas.size) caixa.append(icone("alto"), elemento("span", [...falhas.values()].join(" ")));
}

// Referência de orientação para quando os mosaicos da base não chegam.
function rosaDosVentos() {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "-160 -160 320 320");
  svg.setAttribute("aria-hidden", "true");
  const pontos = ["N", "NE", "L", "SE", "S", "SO", "O", "NO"];
  for (let i = 0; i < 72; i++) {
    const angulo = i * 5;
    const rad = angulo * Math.PI / 180;
    vetor(svg, "path", {
      d: i % 9 === 0 ? "M0 -134v14" : "M0 -132v5", transform: `rotate(${angulo})`,
      stroke: "var(--rotulo)", opacity: i % 9 === 0 ? .9 : .38
    });
    if (i % 9 === 0) vetor(svg, "text", {x: 146 * Math.sin(rad), y: 5 - 146 * Math.cos(rad)}, pontos[i / 9]);
  }
  return L.divIcon({className: "rosa-dos-ventos", html: svg, iconSize: [320, 320]});
}

function iniciarLegenda() {
  const botao = $("alternar-legenda");
  const legenda = $("legenda");
  function abrir(ativa) {
    botao.setAttribute("aria-expanded", ativa);
    legenda.hidden = !ativa;
  }
  botao.onclick = () => abrir(legenda.hidden);
  $("mapa").addEventListener("click", () => abrir(false));
  $("regional").addEventListener("keydown", evento => {
    if (evento.key === "Escape" && !legenda.hidden) {
      evento.preventDefault();
      abrir(false);
      botao.focus({preventScroll: true});
    }
  });
}

// Marcador com ficha acessível pelo teclado.
function marcadorComFicha(mapa, posicao, titulo, classe, simbolo, conteudo) {
  const marcador = L.marker(posicao, {
    title: titulo, riseOnHover: true, zIndexOffset: 900,
    autoPanOnFocus: false,
    icon: L.divIcon({className: classe, html: simbolo, iconSize: [32, 32]})
  }).bindPopup(conteudo, {
    maxWidth: 250, minWidth: 190, offset: [0, -8], closeButton: false,
    autoPanPaddingTopLeft: [8, 10], autoPanPaddingBottomRight: [64, 48]
  });
  const visor = mapa.getContainer();
  function fechar() {
    marcador.closePopup();
    marcador.getElement()?.focus({preventScroll: true});
  }
  marcador.on("add", () => {
    const no = marcador.getElement();
    no.setAttribute("aria-label", marcador.options.title);
    no.setAttribute("aria-expanded", "false");
    no.onfocus = () => {
      if (!no.matches(":focus-visible")) return;
      // Inclui o alvo inteiro e reserva espaço para os controles sobre o mapa.
      mapa.panInside(marcador.getLatLng(), {
        paddingTopLeft: [24, 144], paddingBottomRight: [80, 194], animate: false
      });
      visor.scrollIntoView({block: "nearest"});
    };
    no.onkeydown = evento => {
      if (evento.key === " " || evento.key === "Enter") {
        evento.preventDefault();
        marcador.togglePopup();
      }
    };
  });
  const botao = elemento("button", null, "fechar-ficha");
  botao.type = "button";
  botao.setAttribute("aria-label", "Fechar");
  botao.append(icone("fechar"));
  botao.onclick = fechar;
  marcador.on("popupopen", () => {
    marcador.getElement().setAttribute("aria-expanded", "true");
    const popup = marcador.getPopup().getElement();
    popup.append(botao);
    const texto = popup.querySelector(".leaflet-popup-content");
    texto.setAttribute("role", "region");
    texto.setAttribute("aria-label", marcador.options.title);
    texto.tabIndex = -1;
    texto.scrollTop = 0;
    popup.onkeydown = evento => {
      if (evento.key === "Escape") {
        evento.preventDefault();
        evento.stopPropagation();
        fechar();
      }
    };
    visor.scrollIntoView({block: "nearest"});
    texto.focus({preventScroll: true});
  });
  marcador.on("popupclose", () => marcador.getElement()?.setAttribute("aria-expanded", "false"));
  return marcador;
}

function fichaAeroporto(boletim) {
  const ficha = elemento("div", null, "ficha-estacao");
  ficha.append(elemento("h3", boletim.nome));
  ficha.append(elemento("div", "METAR · " + dataHora(boletim.hora)));
  if (Date.now() - boletim.instante > 90 * MINUTO) ficha.append(elemento("strong", "Boletim desatualizado"));
  const situacao = boletim.trovoada ? "Trovoada observada" :
    boletim.trovoada_recente ? "Trovoada recente" : "Sem registro de trovoada no boletim";
  ficha.append(elemento("strong", situacao), elemento("code", boletim.bruto));
  return ficha;
}

function criarAeroporto(mapa) {
  const simbolo = elemento("span", null, "simbolo-aeroporto");
  simbolo.append(icone("aviao"));
  const botao = $("alternar-aeroporto");
  let boletim, marcador, visivel = true;
  function mostrar() {
    if (visivel) marcador?.addTo(mapa);
    else marcador?.remove();
    botao.setAttribute("aria-pressed", visivel);
  }
  botao.onclick = () => {
    visivel = !visivel;
    mostrar();
  };
  return novo => {
    const mudou = novo?.codigo !== boletim?.codigo;
    boletim = novo;
    if (mudou) {
      marcador?.remove();
      marcador = null;
      $("pontos-mapa").hidden = !novo;
      if (novo) {
        $("codigo-aeroporto").textContent = novo.codigo;
        botao.setAttribute("aria-label", novo.nome);
        marcador = marcadorComFicha(mapa, [novo.lat, novo.lon], novo.nome, "ponto-aeroporto", simbolo,
          () => fichaAeroporto(boletim));
        mostrar();
      }
    }
    if (marcador?.isPopupOpen()) marcador.getPopup().update();
  };
}

function iniciarMapa() {
  const limites = limitesDaRegiao();
  const mapa = L.map("mapa", {
    minZoom: ZOOM_MINIMO, maxBounds: limites, maxBoundsViscosity: 1, maxZoom: 13, zoomControl: false, attributionControl: false,
    fadeAnimation: false, zoomAnimation: false, markerZoomAnimation: false,
    inertia: !reduzido.matches, scrollWheelZoom: false
  }).setView(centro, 8);
  mapa.createPane("tempo").style.zIndex = 280;
  mapa.createPane("rotulos").style.zIndex = 350;
  const opcoes = {bounds: limites, maxZoom: 13, updateWhenIdle: true, keepBuffer: 1};
  let base;
  let fundo = [];
  function trocarBase(nome) {
    base = nome;
    fundo.forEach(camada => camada.remove());
    falha("base", "");
    $("mapa").classList.remove("sem-base");
    document.querySelectorAll("[data-base]").forEach(botao => {
      botao.setAttribute("aria-pressed", botao.dataset.base === nome);
    });
    const carregadas = new Set();
    fundo = bases[nome].map((servico, i) => {
      const tile = L.tileLayer(`/mapa/${servico}/atual/{z}/{x}/{y}`, {
        ...opcoes, pane: i ? "rotulos" : "tilePane", className: i ? "" : nome, attribution: "Esri"
      });
      tile.on("load", () => {
        if (!mapa.hasLayer(tile)) return;
        carregadas.add(tile);
        if (carregadas.size === bases[nome].length && !falhas.has("base")) {
          fontes.atualizar("esri", {falhou: false});
        }
      });
      tile.on("tileerror", () => {
        if (!mapa.hasLayer(tile)) return;
        if (!i) $("mapa").classList.add("sem-base");
        fontes.atualizar("esri", {falhou: true});
        falha("base", "Mapa Esri indisponível ou incompleto.");
      });
      return tile.addTo(mapa);
    });
  }
  document.querySelectorAll("[data-base]").forEach(botao => {
    botao.onclick = () => trocarBase(botao.dataset.base);
  });
  trocarBase("escuro");

  // Anéis de distância em metros, ancorados no lugar mesmo sem a base.
  const aneis = L.layerGroup().addTo(mapa);
  const distancias = [];
  function referencias() {
    // Ao redimensionar o mapa, o Leaflet arredonda a origem para pixels inteiros.
    const focado = mapa.latLngToContainerPoint(centro).distanceTo(mapa.getSize().divideBy(2)) <= 1;
    const {lat, lng} = focado ? L.latLng(centro) : mapa.getCenter().wrap();
    const graus = v => Math.abs(v).toFixed(3).replace(".", ",") + "°";
    $("coordenadas").textContent = `${graus(lat)} ${lat < 0 ? "S" : "N"}  ${graus(lng)} ${lng < 0 ? "O" : "L"}`;
    const area = mapa.getSize();
    for (const alvo of distancias) {
      const p = mapa.latLngToContainerPoint(alvo.getLatLng());
      alvo.getElement().hidden = p.x < 36 || p.x > area.x - 36 || p.y < 12 || p.y > area.y - 12;
    }
  }
  L.marker(centro, {icon: rosaDosVentos(), interactive: false, keyboard: false}).addTo(mapa);
  function ajustarEscala() {
    distancias.length = 0;
    aneis.clearLayers();
    const z = mapa.getZoom();
    const passo = [100, 50, 25, 12, 6, 3, 1.5][z - ZOOM_MINIMO];
    const origem = L.latLng(centro);
    for (let i = 1; i <= 3; i++) {
      const raio = passo * i;
      const circulo = L.circle(origem, {
        radius: raio * 1000, fill: false, weight: 1, color: "var(--menta)",
        dashArray: "5 6", opacity: .42, interactive: false
      }).addTo(aneis);
      const rotulo = elemento("span", numero(raio, 1) + " km");
      const oeste = L.latLng(origem.lat, circulo.getBounds().getWest());
      const pixels = mapa.project(origem).x - mapa.project(oeste).x;
      const ponto = mapa.project(origem).subtract([pixels * .924, pixels * .383]);
      distancias.push(L.marker(mapa.unproject(ponto), {
        icon: L.divIcon({className: "anel", html: rotulo, iconSize: [74, 18]}),
        interactive: false, keyboard: false
      }).addTo(aneis));
    }
    referencias();
    $("mais").disabled = z >= 13;
    $("menos").disabled = z <= ZOOM_MINIMO;
  }
  ajustarEscala();
  mapa.on("zoomend", ajustarEscala);
  mapa.on("moveend resize", referencias);
  L.marker(centro, {
    icon: L.divIcon({className: "alvo", html: elemento("span", lugar.nome), iconSize: [16, 16]}),
    keyboard: false, interactive: false, zIndexOffset: 500
  }).addTo(mapa);
  $("mais").onclick = () => mapa.zoomIn();
  $("menos").onclick = () => mapa.zoomOut();
  $("centralizar").onclick = () => mapa.setView(centro, 8, {animate: false});
  const dialogo = $("tela");
  const ampliar = $("ampliar");
  function tamanho(aberto) {
    ampliar.title = aberto ? "Restaurar mapa" : "Ampliar mapa";
    ampliar.setAttribute("aria-label", ampliar.title);
    ampliar.replaceChildren(icone(aberto ? "reduzir" : "expandir"));
    ampliar.focus({preventScroll: true});
    if (aberto) mapa.scrollWheelZoom.enable();
    else mapa.scrollWheelZoom.disable();
    mapa.invalidateSize({animate: false});
  }
  ampliar.onclick = () => {
    if (dialogo.open) return dialogo.close();
    dialogo.append($("regional"));
    dialogo.showModal();
    imagens.exibir(true);  // No tema Globo, o mapa só aparece enquanto está ampliado.
    tamanho(true);
  };
  dialogo.onclose = () => {
    $("lugar-mapa").append($("regional"));
    imagens.exibir(document.documentElement.dataset.centro === "mapa");
    tamanho(false);
  };
  new ResizeObserver(() => mapa.invalidateSize({animate: false})).observe($("mapa"));
  const imagens = criarReprodutor(mapa, opcoes);
  return {
    ...imagens,
    ajustarTamanho: () => mapa.invalidateSize({animate: false}),
    escolherPonto: criarEscolhaDePonto(mapa),
    aeroporto: criarAeroporto(mapa),
    atualizar(forcar) {
      if (falhas.has("base")) trocarBase(base);
      return imagens.consultar(forcar);
    }
  };
}
