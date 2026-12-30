"use strict";

// Este trecho roda antes das folhas de estilo. O restante do painel usa scripts defer.
const tema = (() => {
  const raiz = document.documentElement;
  const cor = document.querySelector('meta[name="theme-color"]');
  const corMissao = cor.content;
  const chaveTema = "tempestade.tema";
  const chaves = {globo: "tempestade.centro", missao: "tempestade.centro.missao"};
  const vistas = {globo: "globo", missao: "mapa"};
  let globo, relevo;
  let horas = [], agora = null;

  function aplicar(nome) {
    raiz.dataset.tema = nome;
    raiz.dataset.centro = vistas[nome];
    cor.content = nome === "globo" ? "#000000" : corMissao;
  }

  try {
    for (const nome of Object.keys(vistas)) {
      const salva = localStorage.getItem(chaves[nome]);
      if (salva === "mapa" || salva === "relevo") vistas[nome] = salva;
    }
    aplicar(localStorage.getItem(chaveTema) === "globo" ? "globo" : "missao");
  } catch {
    aplicar("missao");
  }

  function salvar(chave, valor) {
    try {
      localStorage.setItem(chave, valor);
    } catch { /* Ao recarregar sem armazenamento, o padrão volta a ser Missão. */ }
  }

  function atualizarPrevisao(previsao, atual) {
    // Uma resposta pode chegar antes de DOMContentLoaded ou enquanto o mapa está aberto.
    horas = previsao;
    agora = atual;
    globo?.atualizar(horas, agora);
  }

  function sincronizar() {
    const ativo = raiz.dataset.tema === "globo";
    const vista = raiz.dataset.centro;
    const esfera = vista === "globo";
    const botao = $("alternar-tema");
    botao.title = ativo ? "Ativar tema Missão" : "Ativar tema Globo";
    botao.setAttribute("aria-label", botao.title);
    for (const opcao of $("tema-aparelho").querySelectorAll("input")) {
      opcao.checked = opcao.value === raiz.dataset.tema;
    }
    for (const nome of ["globo", "mapa", "relevo"]) {
      $("ver-" + nome).setAttribute("aria-pressed", nome === vista);
    }
    const link = document.querySelector('.trilho a[href="#lugar-mapa"]');
    link.title = link.querySelector("span").textContent = $("ver-" + vista).textContent;
    link.querySelector("use").setAttribute("href", "#i-" + vista);
    if (esfera && !globo) {
      globo = iniciarGlobo();
      globo.atualizar(horas, agora);
    }
    globo?.exibir(esfera);
    if (vista === "mapa") painelMapa?.ajustarTamanho();
    painelMapa?.exibir(vista === "mapa");
    if (vista === "relevo" && !relevo) relevo = iniciarRelevo();
    relevo?.exibir(vista === "relevo");
  }

  function escolher(nome) {
    if (!$("mira").hidden) {
      vistas[nome] = "mapa";
      salvar(chaves[nome], "mapa");
    }
    aplicar(nome);
    salvar(chaveTema, nome);
    sincronizar();
  }

  function trocarVista(destino) {
    const nome = raiz.dataset.tema;
    if (destino === vistas[nome] || (nome === "missao" && destino === "globo")) return;
    if (!$("mira").hidden) $("cancelar-ponto").click();
    vistas[nome] = destino;
    salvar(chaves[nome], destino);
    aplicar(nome);
    sincronizar();
  }

  const mostrarMapa = () => trocarVista("mapa");
  document.addEventListener("DOMContentLoaded", () => {
    $("alternar-tema").onclick = () => escolher(raiz.dataset.tema === "globo" ? "missao" : "globo");
    $("tema-aparelho").onchange = evento => escolher(evento.target.value);
    $("ver-globo").onclick = () => trocarVista("globo");
    $("ver-mapa").onclick = mostrarMapa;
    $("ver-relevo").onclick = () => trocarVista("relevo");
    // O mesmo painel regional sai do palco e passa a ser filho do diálogo.
    $("ampliar-globo").onclick = () => $("ampliar").click();
    $("ampliar-globo").disabled = !painelMapa;
    $("tela").addEventListener("close", () => {
      if (raiz.dataset.centro === "globo") $("ampliar-globo").focus({preventScroll: true});
    });
    sincronizar();
  });

  return {atualizarPrevisao, mostrarMapa, idade: () => relevo?.idade()};
})();

// Contornos simplificados, desenhados em pares longitude/latitude. A interseção
// de cada paralelo com a costa dá os intervalos terrestres, inclusive nas ilhas.
// Lagos e mares internos invertem a paridade da mesma forma que o litoral.
function mascaraTerrestre() {
  const costas = [
    // América do Norte, istmo e Antilhas
    [-168,66,-164,68,-166,69,-156,71,-140,70,-132,69,-128,70,-122,69,-117,69,-114,68,-108,68,
      -104,69,-97,68,-94,72,-90,69,-86,68,-85,70,-81,69,-83,65,-87,66,-90,63,-94,61,-95,58,
      -91,57,-87,55,-82,55,-80,51,-78,53,-79,56,-76,58,-78,62,-73,62,-69,59,-65,60,-60,55,
      -56,52,-61,50,-66,50,-70,47,-65,48,-64,46,-60,47,-64,44,-66,44,-65,45,-67,45,-70,43,
      -70,42,-69,41.5,-71,41.5,-73,40.8,-73.8,40.5,-74,39.5,-75.5,38,-76,36,-75.5,35,
      -78,34,-81,32,-81.4,30,-80,26,-81,25,-82.7,27,-83,29,-85,30,-88,30.5,-89,29,-91,29,
      -94,30,-97,27,-97.5,23,-96,19,-94,18,-91,19,-90,21.5,-87,21.5,-88,16,-85,16,-83,15,
      -83.5,11,-82,9,-79,9.6,-77,8.6,-77.5,7.6,-80,8.5,-81,7.5,-84,9,-87,12.5,-90,14,
      -94,16,-96,16,-101,18,-105,20,-106,23,-109,26,-113,31,-115,32,-110,23,-112,24,
      -115,28,-117.5,33,-121,35,-124.5,40,-124,48,-122.5,49,-127,51,-131,55,-135,59,
      -141,60,-146,61,-151,59,-150,61,-154,59,-161,55,-165,55,-158,59,-162,59,-166,61,
      -165,64,-161,64,-162,65,-168,65],
    [-127,51,-124,48.5,-123,48.5,-125,51],[-59,48,-56,51,-53,49,-53,46.5,-56,47],
    [-92,47,-89,49,-85,48,-84,46.5,-88,47],[-88,46,-86,45,-86,42,-87.5,42],
    [-84.5,46,-82,46,-80,45,-82,43,-83.5,43.5],[-83,42,-79,43,-79,42.1,-82.5,41.4],
    [-80,43.5,-76,44.3,-76,43.3,-79.5,43],
    [-85,22,-82,23.3,-79,22.5,-74,20,-77,19.8,-81,22],[-74.7,18,-72,20,-68,19,-69,18],
    [-78.5,18,-76,18.6,-76.5,17.5],[-67.5,18.6,-65.3,18.5,-65.7,17.8,-67,17.9],
    // Arquipélago ártico, Groenlândia e Islândia
    [-125,72,-122,76,-117,74,-119,72],[-118,71,-113,73,-109,72,-101,73,-101,69,-113,69],
    [-115,75,-111,77,-106,75,-109,74],[-99,73,-94,76,-92,73,-96,71],
    [-95,75,-89,76,-80,75,-81,74,-93,74],[-95,77,-92,81,-79,83,-62,82,-68,79,-78,76,-85,77],
    [-90,73,-83,74,-73,72,-69,70,-62,67,-65,66,-63,64,-67,63,-69,62,-74,65,-72,68,-78,70,-84,70],
    [-73,78,-66,81,-53,82,-45,83,-30,83.5,-15,81,-20,77,-18,75,-22,72,-21,70,-25,68,
      -38,65,-44,60,-47,59.8,-51,63,-54,67,-51,69,-56,71,-58,75,-67,76],
    [-24.5,65,-22,66.5,-16,66.5,-13,65,-16,63.5,-22,64],
    // América do Sul
    [-77.5,7.6,-77,8.6,-75,11,-72,12,-71.5,10,-70,12,-66,10.5,-62,10.7,-59,8.5,-57,6,
      -53,5,-50,2,-51,0,-48,-1,-46,-.5,-43,-2.5,-40,-2.8,-35,-5.3,-34.7,-7.5,-36,-10,
      -38.7,-12.5,-39,-16,-39.6,-18,-40.5,-20.5,-41,-22,-43,-23.1,-46.4,-24.1,-48.3,-25.6,
      -48.4,-28.2,-50,-30,-53,-33.5,-56,-35,-58.4,-34.6,-57,-36,-57.6,-38,-62,-39,-62,-41,
      -65,-41,-63.5,-43,-65.5,-45,-67.5,-46,-66,-48,-69,-51,-68,-53,-66,-54,-68,-55.5,
      -72,-54,-75,-51,-74,-49,-76,-46,-74,-43,-73.5,-39,-71.5,-34,-71.7,-30,-70.5,-26,
      -70,-22,-70.4,-18.4,-75,-15,-77.3,-12,-79,-9,-81.3,-5,-80,-3,-81,-1,-80,1,-78.5,2,
      -77,4,-77.5,6],
    [-61,-51,-58,-51,-58,-52.4,-61,-52],
    // África e Madagascar
    [-17.6,14,-16,18,-17,21,-15,24,-13,27.8,-10,29.5,-9.5,32,-6,35.9,-2,35,2,36.8,10,37.3,
      11,35,10,33.5,13,32.8,16,31,19,30.4,20,32.3,23,32.8,25,31.5,29,31.1,32.5,31.6,
      34.5,28,37,23,38.5,19,41,15,43.5,12.5,42.8,11,45,10.4,51.4,12,50,8,48,5,44,1,
      42,-1,40,-4,38.8,-6,40.5,-10,40.7,-15,39,-17,35,-19.8,35.6,-23.5,32.8,-26,32.4,-28.5,
      30,-31,27,-33.5,23,-34.2,20,-34.9,18.2,-34.4,17.8,-32,16.5,-29,14.5,-25,13.6,-21,
      11.7,-17,12.9,-13.5,13.8,-12,12.8,-7,11,-4,9,-2,9.7,4,6,4.3,4,6.3,1,6,-2,4.8,
      -7.5,4.3,-11,6,-13.5,9,-15.5,11],
    [43.2,-22,44,-19,44.5,-16,47,-15,49.4,-11.8,50.5,-15.5,47,-24.6,44.4,-25.5],
    // Europa, Ásia e península Arábica
    [-9.6,37,-9.5,39,-9,43.4,-6,43.7,-1.5,43.5,-1,46.5,-4.9,48.3,-2,49,1,50,4,51.4,
      5,53.5,8,53.5,8,56,10.5,57.7,10.1,54.5,14,54,20,55,24,57,23,59.5,29,60,23,60.4,
      21,62,25,65.5,22,65.7,17,62.5,19,59.5,16,57,13,55.4,11,58,10,59.4,8,58,5,58.8,
      5,62,11,64,14,67,20,70,27,71,32,70,40.5,68,40,66,33,66.5,35,64,40,65,44,67.8,
      50,68,56,68.5,61,69.6,66,68.5,68,72.8,72,72.5,73,67,76,71,80,73,88,73.5,96,76,
      104,77.7,114,74.4,110,73,114,72,124,73.5,130,72,139,72,144,70,154,71,161,69,171,70,
      180,68,180,65,173,64,179,62,170,60,163,60,162,57,163,55,156.5,50.8,155,54,158,59,
      162,61,153,59,146,59.3,141,57,137,54,140.5,52,141.2,48,137,44,133,42.5,130,43,
      129,41,127.5,39,129.6,36,129,35,126,34.3,126.7,37,124.5,39.7,122,40,121.5,39,
      121,41,118,39,119,37.5,122.6,37.5,120,35,121,32,122,30,120,27,118,24.5,114,22.5,
      110,21,109.5,20.2,108,21.5,106,20.7,106,19,109.3,15,109,11.5,105,8.5,104,10.4,
      101,12.5,100.4,13.5,99.2,10.5,100.4,7,103,5.5,104.2,1.3,102,2.2,99,6,98.3,10,
      97.6,16.5,95,16,92,21.3,90,22.2,88.4,21.5,85.5,19.6,82.3,17,80.1,13.4,79.8,10.4,
      77.5,8,76,10,73.6,15,72.6,20.7,70.8,20.8,68.4,22.8,67,24.6,62,25.2,57,25.7,
      56.5,27,52,27.8,50,30.2,48.1,30,50,26,51.5,24.4,55,24,56.3,26,56.7,24,59.8,22.6,
      57.5,19,53,16.5,49,14.5,44,12.6,42.5,15,41,19,39,21.5,36.8,25.4,34.5,28,32.5,31.6,
      34.5,31.5,36,36.8,32,36.1,29,36.8,27,36,26,39,29.1,41,33,42,36,41.5,40.5,41.5,
      41.5,42.5,37,45,34,44.5,32,46.5,29,45,28,42,25,40.5,23.5,39,23,36.5,21,37,
      19,41,16,43.5,13.5,45.5,12.3,44,15,42,18.5,40,16,40.4,16.6,38.5,15.7,38,
      14,41,11,42.5,9.5,44,7.5,43.8,5.5,43,3.1,43.3,3.2,41.5,0,39.5,-.5,38.5,-2,36.7,
      -5.6,36,-7.5,37],
    [-180,68,-174,67,-170,66,-173,64,-180,65],
    [47,44,48,47,52,47,54,45,51,43,54,41,53,37,49,37,50,40],
    [48,71,54,74,58,76,68,77,58,75,53,71], [10,79,17,80,25,79,20,77,14,76.6],
    [-6,50,-3,51,-5,52,-4,54,-5.5,56,-6,58.5,-3,58.7,-1.8,57,-3,56,0,53.5,1.7,52.5,1,51],
    [-10.5,51.5,-10,54,-7.5,55.4,-5.5,54.6,-6.5,52], [8.1,41.3,9.4,43,9.7,39,8.3,39],
    [12.5,38,15.5,38.3,15,36.6],[23.5,35.5,26,35.5,25,34.9],[32,35,34.5,35.5,33,34.6],
    // Japão e ilhas do sul e do leste da Ásia
    [141.5,46,142.8,53.8,144,51,143.5,46],[139.6,41.5,141,43,141.5,45.5,145.7,43.4,143,41.9],
    [130.5,34,134,35.6,136,35.7,139,37.8,140.1,40.9,141.5,41.5,142,39,140.7,35.5,
      139.8,35,138,34.6,136.2,33.4,135,34.4,132,33.8],
    [129.5,33.5,131,34,132,33,130.5,31],[132,33.3,134.8,34.3,134,32.8],
    [120,23,121.5,25.4,122,24.8,120.8,21.9],[108.6,19.5,110.8,20,111,18.5,109.5,18],
    [79.6,9.8,81.2,8.5,81.8,6.3,80,5.9],[120,18.5,122,18.4,122,15,124,13,121,13.5,120,15.5],
    [122,11.8,125.5,12.5,124,9.7,122.4,10],[122,7,125,9.8,126.7,8.7,125,5.5],
    [95.2,5.7,98,5,103,1,106,-3.5,105,-6,102,-4.7,99,-1],
    [105.2,-6,109,-6.4,112,-6.9,114.6,-8.3,110,-8.2,106,-7.3],
    [109,1,113,3,117,7.1,119.3,5.6,117.5,3.3,119,.5,116,-4.2,113,-3,110,-3.1],
    [119,-5,119.7,1.5,125,1.7,121,0,123.3,-3.6,122,-4.7,120.7,-2,120,-5.7],
    [115,-8,123,-8.4,122,-9,116,-8.9],[123,-10,127,-8,125,-10.2],
    // Oceania
    [130.5,-.6,134,-.3,136,-2.5,140,-1.6,145,-4.2,148,-6,147,-7,151,-10.6,148,-10.3,
      144,-7.5,141,-9,137.5,-6,134,-4,133,-2.5],
    [113,-22,115,-20.6,119,-20,122,-18,123.5,-16,126,-13.8,129,-15,130,-12.5,133,-11.2,
      136.7,-12,135.7,-14.8,139.7,-17.5,141.5,-16,142.5,-10.6,144.5,-14.7,146,-18,149,-20,
      150,-22.6,153,-25.3,153.6,-28.6,152.8,-31.7,151.6,-34.1,150.1,-37.5,146.5,-39,
      144,-38.1,141,-38.4,138.5,-34.6,137.6,-35.1,137.3,-32.7,135.5,-34.9,133,-32.2,
      129,-31.6,125,-32.8,123,-34,119,-34.5,116,-35,114.9,-34.1,115.6,-32,114,-28,113.6,-25],
    [144.5,-40.6,148.4,-41,147,-43.7,145.2,-42.8],[166,-20.3,167.5,-22.5,164.1,-20],
    [172.6,-34.4,175,-36,176,-37.5,178.6,-37.6,176.3,-40.4,175.1,-41.6,173.9,-39.1,174.7,-37],
    [166.5,-45.6,170,-43.4,173.2,-40.5,174.4,-41.4,172,-44.6,169,-46.7,167,-46.3],
    // Antártida
    [-180,-78,-160,-78,-148,-76,-130,-74,-110,-73,-100,-74,-85,-73,-73,-71,-63,-63,-57,-63,
      -62,-67,-65,-73,-52,-78,-35,-77,-24,-72,-8,-70,4,-70,18,-69,35,-69,50,-66,68,-67,
      73,-69,85,-66,100,-66,116,-67,136,-66,153,-68,165,-71,163,-77,180,-78,180,-90,-180,-90]
  ];
  return lat => {
    const limites = [];
    for (const costa of costas) {
      let x = costa.at(-2), y = costa.at(-1);
      for (let i = 0; i < costa.length; i += 2) {
        const lon = costa[i], norte = costa[i + 1];
        if ((y > lat) !== (norte > lat)) limites.push(x + (lon - x) * (lat - y) / (norte - y));
        x = lon;
        y = norte;
      }
    }
    return limites.sort((a, b) => a - b);
  };
}

function iniciarGlobo() {
  const tela = $("globo");
  const ctx = tela.getContext("2d");
  const rad = Math.PI / 180;
  const limitar = (x, min, max) => Math.max(min, Math.min(x, max));
  const limites = mascaraTerrestre();
  const estilo = getComputedStyle(document.documentElement);
  const cor = nome => estilo.getPropertyValue("--" + nome).trim();
  const cores = ["menta", "atencao", "alto", "muito"].map(cor);
  const vermelho = cor("vermelho");
  let largura, altura, raio, pontos;
  let lat = lugar.lat, lon = lugar.lon;
  let colunas = [], pico, rotuloPico;

  // Coordenadas cartesianas na esfera unitária. Só a câmera muda a cada quadro.
  function esfera(lat, lon) {
    const r = Math.cos(lat * rad);
    return [r * Math.sin(lon * rad), Math.sin(lat * rad), r * Math.cos(lon * rad)];
  }
  const local = esfera(lat, lon);
  const grade = [];
  for (let i = -90; i < 90; i += 15) {
    const meridiano = [], paralelo = [];
    for (let j = -180; j <= 180; j += 2) {
      meridiano.push(esfera(j, i));
      if (i !== -90) paralelo.push(esfera(i, j));
    }
    grade.push(meridiano, paralelo);
  }

  function malha() {
    const lista = [];
    // Fileiras alternadas e menos pontos perto dos polos mantêm o espaçamento.
    const passo = limitar(3.8 / raio / rad, .55, 1.25);
    for (let i = 0; (i + .5) * passo < 180; i++) {
      const y = (i + .5) * passo - 90;
      const dx = passo / Math.cos(y * rad);
      const faixas = limites(y);
      for (let j = 0; j < faixas.length; j += 2) {
        const a = faixas[j], b = faixas[j + 1];
        const inicio = (Math.ceil(a / dx - (i % 2) / 2) + (i % 2) / 2) * dx;
        for (let x = inicio; x < b; x += dx) lista.push(...esfera(y, x));
      }
    }
    return new Float32Array(lista);
  }

  function redimensionar() {
    largura = tela.clientWidth;
    altura = tela.clientHeight;
    const escala = Math.min(devicePixelRatio, 2);
    tela.width = Math.round(largura * escala);
    tela.height = Math.round(altura * escala);
    ctx.setTransform(escala, 0, 0, escala, tela.width / 2, tela.height / 2);
    const tamanho = Math.min(largura, altura) * .46;
    if (raio !== tamanho) {
      raio = tamanho;
      pontos = malha();
    }
  }

  // Vista ortográfica. Profundidade negativa corresponde ao hemisfério oculto.
  function projecao() {
    const sx = Math.sin(lon * rad), cx = Math.cos(lon * rad);
    const sy = Math.sin(lat * rad), cy = Math.cos(lat * rad);
    return (v, i = 0, p = {}) => {
      const x = v[i], y = v[i + 1], z = v[i + 2];
      const frente = x * sx + z * cx;
      p.x = raio * (x * cx - z * sx);
      p.y = raio * (frente * sy - y * cy);
      p.z = y * sy + frente * cy;
      return p;
    };
  }

  function desenharTerra(projetar) {
    const p = {};  // Reutilizado para todos os pontos da malha.
    const tamanho = limitar(raio * .0063, 1.35, 2.1);
    ctx.fillStyle = "#d4d4d4";
    for (let i = 0; i < pontos.length; i += 3) {
      projetar(pontos, i, p);
      if (p.z <= 0) continue;
      const d = tamanho * (.25 + .75 * Math.sqrt(p.z));
      ctx.fillRect(p.x - d / 2, p.y - d / 2, d, d);
    }
  }

  function desenharEsfera(projetar) {
    const circulo = (r, cor, espessura) => {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, 2 * Math.PI);
      ctx.lineWidth = espessura;
      ctx.strokeStyle = cor;
      ctx.stroke();
    };
    // Marcas de graduação ao redor da esfera.
    ctx.setLineDash([1, 2 * Math.PI * (raio + 8) / 180 - 1]);
    circulo(raio + 8, "#626262", 3);
    ctx.setLineDash([1, 2 * Math.PI * (raio + 10) / 24 - 1]);
    circulo(raio + 10, "#b0b0b0", 7);
    ctx.setLineDash([]);
    const borda = ctx.createRadialGradient(0, 0, raio * .76, 0, 0, raio);
    borda.addColorStop(0, "#000");
    borda.addColorStop(.82, "#080808");
    borda.addColorStop(1, "#242424");
    circulo(raio, "#777", 1);
    ctx.fillStyle = borda;
    ctx.fill();
    ctx.lineWidth = .85;
    const p = {};
    grade.forEach((linha, i) => {
      const tracejada = Math.floor(i / 2) % 2;
      ctx.setLineDash(tracejada ? [4, 5] : []);
      ctx.strokeStyle = tracejada ? "#383838" : "#575757";
      ctx.beginPath();
      let visivel = false;
      for (const v of linha) {
        projetar(v, 0, p);
        if (p.z >= 0) {
          if (visivel) ctx.lineTo(p.x, p.y);
          else ctx.moveTo(p.x, p.y);
        }
        visivel = p.z >= 0;
      }
      ctx.stroke();
    });
    ctx.setLineDash([]);
    desenharTerra(projetar);
  }

  // Duas fileiras de 24 horas no plano tangente à região, de volta à superfície.
  // A base local leste/norte também funciona junto aos polos e à linha de data.
  const leste = esfera(0, lugar.lon + 90), norte = esfera(lugar.lat + 90, lugar.lon);
  function coluna(h, i) {
    const u = (i % 24 - 11.5) * .017, v = i < 24 ? .045 : -.045;
    const norma = Math.hypot(1, u, v);
    const base = local.map((e, j) => (e + u * leste[j] + v * norte[j]) / norma);
    return {base, risco: h.risco, cor: cores[nivel(h.risco)]};
  }

  function linha(x, y, x2, y2, cor, espessura = 1) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = cor;
    ctx.lineWidth = espessura;
    ctx.stroke();
  }

  function etiqueta(texto, origem, dx, dy, destaque) {
    ctx.font = "650 " + (raio >= 230 ? 14 : 12) + "px system-ui, sans-serif";
    const limite = largura * .72;
    while (texto.length > 1 && ctx.measureText(texto).width > limite) texto = texto.slice(0, -2) + "…";
    const w = Math.ceil(ctx.measureText(texto).width) + 18;
    const esquerda = limitar(origem.x + dx, 6 - largura / 2, largura / 2 - w - 6);
    const topo = limitar(origem.y + dy, 6 - altura / 2, altura / 2 - 33);
    // Desenhar o traço por baixo do texto, inclusive ao encostar na borda.
    linha(origem.x, origem.y, esquerda, topo + 26, destaque, destaque === vermelho ? 1.6 : 1);
    ctx.fillStyle = "#050505";
    ctx.fillRect(esquerda, topo, w, 26);
    ctx.fillStyle = "#fff";
    ctx.textBaseline = "middle";
    ctx.fillText(texto, esquerda + 9, topo + 13);
    linha(esquerda, topo + 26, esquerda + w, topo + 26, destaque, 1.5);
    if (destaque === vermelho) {
      ctx.fillStyle = vermelho;
      ctx.fillRect(esquerda - 2, topo + 24, 5, 5);
    }
  }

  function desenharRisco(projetar) {
    const p = projetar(local);
    if (p.z < 0) return;
    let maior;
    for (const c of colunas) {
      const b = projetar(c.base);
      if (b.z < 0) continue;
      // Uma componente oblíqua mantém a altura legível mesmo olhando de frente.
      const h = c.risco / 100 * raio * .39;
      const angulo = .4 + b.x / raio * .8;
      const x = b.x + h * Math.sin(angulo), y = b.y - h * Math.cos(angulo);
      linha(b.x, b.y, x, y, c.cor, 1.35);
      ctx.fillStyle = c.cor;
      ctx.fillRect(x - 1, y - 1, 2, 2);
      if (c === pico && c.risco > 0) maior = {x, y};
    }
    if (maior) etiqueta(rotuloPico, maior, raio * .31, -raio * .47 - 26, vermelho);
    etiqueta(lugar.nome, p, 28, 18, "#fff");
    ctx.beginPath();
    ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
    ctx.fillStyle = "#000";
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.fillRect(p.x - 3, p.y - 3, 6, 6);
  }

  let ativo = false, visivel = false, pausado = false, ajustar = true;
  let pedido = 0, ultimo = -Infinity, fase = 0, retomar = 0, espera, arrasto;
  const automatico = () => !pausado && !reduzido.matches && !arrasto;
  const aparente = () => ativo && visivel && !document.hidden && !$("tela").open;

  function agendar() {
    clearTimeout(espera);
    if (!aparente()) {
      cancelAnimationFrame(pedido);
      pedido = 0;
    } else if (!pedido) pedido = requestAnimationFrame(quadro);
  }

  function quadro(tempo) {
    pedido = 0;
    if (!aparente()) return;
    const intervalo = tempo - ultimo;
    if (intervalo < 1000 / 30) return agendar();
    ultimo = tempo;
    if (ajustar) {
      redimensionar();
      ajustar = false;
    }
    if (!raio) return;
    if (automatico() && tempo >= retomar) {
      // Aproximação pelo arco menor após soltar o globo, sem saltos ao voltar à aba.
      const dt = Math.min(intervalo, 50) / 1000;
      fase += dt * .095;
      const destino = lugar.lon - 27 * Math.sin(fase);
      const diferenca = ((destino - lon + 540) % 360) - 180;
      lon += diferenca * dt * 1.45;
      lat += (lugar.lat - lat) * dt * 1.45;
    }
    ctx.clearRect(-largura / 2, -altura / 2, largura, altura);
    const projetar = projecao();
    desenharEsfera(projetar);
    desenharRisco(projetar);
    if (automatico()) {
      if (tempo < retomar) espera = setTimeout(agendar, retomar - tempo);
      else agendar();
    }
  }

  function girar(dx, dy) {
    lon = ((lon - dx + 540) % 360) - 180;
    lat = limitar(lat + dy, -90, 90);
    retomar = performance.now() + 5000;
    agendar();
  }

  tela.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    tela.setPointerCapture(e.pointerId);
    arrasto = e;
  };
  tela.onpointermove = e => {
    if (!raio || arrasto?.pointerId !== e.pointerId) return;
    const passo = 1 / (rad * raio);
    girar((e.clientX - arrasto.clientX) * passo, (e.clientY - arrasto.clientY) * passo);
    arrasto = e;
  };
  tela.onlostpointercapture = e => {
    if (arrasto?.pointerId !== e.pointerId) return;
    arrasto = null;
    girar(0, 0);
  };
  tela.onkeydown = e => {
    const setas = {ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8]};
    if (Object.hasOwn(setas, e.key)) {
      e.preventDefault();
      girar(...setas[e.key]);
    }
  };
  $("recentrar-globo").onclick = () => {
    lat = lugar.lat;
    lon = lugar.lon;
    fase = 0;
    girar(0, 0);
  };
  const girarGlobo = $("girar-globo");
  girarGlobo.onclick = () => {
    pausado = !pausado;
    girarGlobo.title = pausado ? "Retomar rotação" : "Pausar rotação";
    girarGlobo.setAttribute("aria-label", girarGlobo.title);
    girarGlobo.replaceChildren(icone(pausado ? "play" : "pausa"));
    agendar();
  };
  $("posicao-globo").textContent = descreverPonto(lugar.lat, lugar.lon);
  function movimento() {
    girarGlobo.hidden = reduzido.matches;
    agendar();
  }
  movimento();
  reduzido.addEventListener("change", movimento);
  document.addEventListener("visibilitychange", agendar);
  new MutationObserver(agendar).observe($("tela"), {attributes: true, attributeFilter: ["open"]});
  new IntersectionObserver(([entrada]) => {
    visivel = entrada.isIntersecting;
    agendar();
  }).observe(tela);
  new ResizeObserver(() => {
    ajustar = true;
    agendar();
  }).observe(tela);

  return {
    exibir(ativa) {
      ativo = ativa;
      agendar();
    },
    atualizar(horas, atual) {
      colunas = horas.map(coluna);
      const maior = horas.reduce((a, b) => !a || b.risco > a.risco ? b : a, null);
      pico = colunas[horas.indexOf(maior)];
      rotuloPico = maior ? `Pico ${maior.risco} · ${dia(maior.hora)} ${hora(maior.hora).slice(0, 2)}h` : "";
      $("legenda-globo").hidden = !maior;
      const risco = atual ? `Risco atual ${atual.risco} de 100, ${nomes[nivel(atual.risco)]}.` : "Sem previsão para a hora atual.";
      tela.setAttribute("aria-label", `Globo terrestre · ${lugar.nome}. ${risco} ${rotuloPico}`);
      agendar();
    }
  };
}
