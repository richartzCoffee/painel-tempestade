"use strict";

// Calor no Leaflet e no relevo. O primeiro valor é o centro da célula sudoeste.
function celulaCalor(grade, lat, lon) {
  if (!grade) return -1;
  const {lat0, lon0, passo, linhas, colunas} = grade;
  // Na borda compartilhada, escolher a célula a norte/leste, inclusive com passo decimal.
  const i = Math.floor((lat - lat0) / passo + .5 + 1e-10);
  const j = Math.floor((lon - lon0) / passo + .5 + 1e-10);
  return i >= 0 && j >= 0 && i < linhas && j < colunas ? i * colunas + j : -1;
}

function medicaoDaHora(estacao, tempo, recente) {
  const valida = m => Number.isFinite(m?.temperatura) && Number.isFinite(Date.parse(m.hora_utc));
  let melhor = null, distancia = Infinity;
  for (const m of estacao.serie || []) {
    const dt = Math.abs(Date.parse(m.hora_utc) - tempo);
    if (valida(m) && dt <= 600000 && dt < distancia) {
      melhor = m;
      distancia = dt;
    }
  }
  if (!melhor && recente && valida(estacao.ultima)) return estacao.ultima;
  return melhor;
}

// RdBu invertida, com os mesmos pontos de controle no gradiente e nas duas vistas.
const paletaCalor = [
  [5, 48, 97], [33, 102, 172], [67, 147, 195], [146, 197, 222], [209, 229, 240],
  [247, 247, 247], [253, 219, 199], [244, 165, 130], [214, 96, 77], [178, 24, 43], [103, 0, 31]
];

function escalaCalor({minimo, maximo, horas}) {
  if (!Number.isFinite(minimo) || !Number.isFinite(maximo)) {
    minimo = Infinity;
    maximo = -Infinity;
    for (const h of horas) for (const t of h.valores || []) {
      if (!Number.isFinite(t)) continue;
      minimo = Math.min(minimo, t);
      maximo = Math.max(maximo, t);
    }
    if (!Number.isFinite(minimo)) return null;
  }
  if (maximo - minimo < 1) {
    const meio = (minimo + maximo) / 2;
    minimo = meio - .5;
    maximo = meio + .5;
  }
  return {minimo, maximo};
}

function corCalor(t, escala) {
  if (!Number.isFinite(t) || !escala) return null;
  const fracao = (t - escala.minimo) / (escala.maximo - escala.minimo);
  const p = Math.min(1, Math.max(0, fracao)) * (paletaCalor.length - 1);
  const i = Math.min(Math.floor(p), paletaCalor.length - 2);
  return paletaCalor[i].map((canal, j) => Math.round(canal + (paletaCalor[i + 1][j] - canal) * (p - i)));
}

const grausCalor = t => numero(t, 2) + " °C";
function legendaCalor(no, de, ate, escala) {
  de.textContent = grausCalor(escala?.minimo);
  ate.textContent = grausCalor(escala?.maximo);
  const cores = paletaCalor.map(c => "rgb(" + c.join(",") + ")");
  no.style.setProperty("--escala-calor", escala ? "linear-gradient(90deg," + cores.join(",") + ")" : "var(--neutro)");
}

function avisosCalor(dados, quadro, erro) {
  const recente = dados?.horas.at(-1);
  const atrasada = recente && Date.now() - recente.tempo > 3 * 3600000;
  return [
    erro, dados?.fontes?.samet?.erro,
    dados?.fontes?.metar?.erro && "Aeroportos: " + dados.fontes.metar.erro,
    dados?.cobertura === false ? "Local fora da cobertura do INPE (SAMeT)." :
      dados && (!dados.grade || !quadro?.valores) ? "Sem dados nesta hora" : "",
    atrasada && "Dado atrasado · A hora mais recente do mapa tem mais de 3 h.",
    dados?.preparando && "Preparando mais horários…"
  ].filter(Boolean).map(t => t.replace(/[.]$/, "")).join(" · ");
}

// Malha menor que a do INPE: conta do painel, feita só com as células vizinhas do INPE.
const malhas = [
  {fator: 1, nome: "5 km · INPE"}, {fator: 2, nome: "2,5 km"}, {fator: 5, nome: "1 km"}, {fator: 10, nome: "500 m"}
];
const malha = (() => {
  const guardada = lerGuardado("tempestade.malha");
  let fator = malhas.some(m => m.fator === guardada) ? guardada : 1;
  const refeitas = new WeakMap();
  return {
    get fator() { return fator; },
    escolher(novo) {
      fator = novo;
      guardar("tempestade.malha", fator === 1 ? null : fator);
    },
    nome: () => malhas.find(m => m.fator === fator).nome,
    grade(g) {
      if (!g || fator === 1) return g;
      const passo = g.passo / fator, borda = (passo - g.passo) / 2;
      return {lat0: g.lat0 + borda, lon0: g.lon0 + borda, passo, linhas: g.linhas * fator, colunas: g.colunas * fator};
    },
    // Média das quatro células mais próximas, com peso pela distância aos centros.
    valores(quadro, g) {
      if (!quadro?.valores || !g || fator === 1) return quadro?.valores;
      const pronta = refeitas.get(quadro);
      if (pronta?.fator === fator) return pronta.valores;
      const {linhas, colunas} = g, v = quadro.valores, saida = new Array(linhas * colunas * fator * fator);
      for (let i = 0, k = 0; i < linhas * fator; i++) for (let j = 0; j < colunas * fator; j++, k++) {
        const a = Math.floor(i / fator), b = Math.floor(j / fator);
        saida[k] = null;
        // Onde o INPE não tem dado, a malha menor também não tem.
        if (!Number.isFinite(v[a * colunas + b])) continue;
        const y = (i + .5) / fator - .5, x = (j + .5) / fator - .5, i0 = Math.floor(y), j0 = Math.floor(x);
        let soma = 0, pesos = 0;
        for (const [m, n, peso] of [[i0, j0, (1 - y + i0) * (1 - x + j0)], [i0, j0 + 1, (1 - y + i0) * (x - j0)],
          [i0 + 1, j0, (y - i0) * (1 - x + j0)], [i0 + 1, j0 + 1, (y - i0) * (x - j0)]]) {
          const t = m < 0 || n < 0 || m >= linhas || n >= colunas ? NaN : v[m * colunas + n];
          if (peso && Number.isFinite(t)) { soma += t * peso; pesos += peso; }
        }
        saida[k] = soma / pesos;
      }
      refeitas.set(quadro, {fator, valores: saida});
      return saida;
    }
  };
})();
const textoMalha = () => malha.fator === 1 ? "Estimativa · INPE (SAMeT)" :
  `Estimativa do painel · malha de ${malha.nome()}, calculada das células de 5 km do INPE`;

// A vista ativa recebe também a consulta que já estava em curso ao trocar de vista.
const calor = (() => {
  let receber, dados, erro = "", proxima = 0, buscando = false, espera, centro = null;
  const seletores = document.querySelectorAll("select.malha-calor");
  for (const seletor of seletores) {
    seletor.replaceChildren(...malhas.map(m => new Option(m.nome, m.fator)));
    seletor.value = malha.fator;
    seletor.onchange = () => {
      malha.escolher(+seletor.value);
      rotularMalha();
      if (dados) receber?.(dados, erro);
    };
  }
  function rotularMalha() {
    for (const s of seletores) s.value = malha.fator;
    for (const no of document.querySelectorAll(".texto-malha")) no.textContent = textoMalha();
  }
  rotularMalha();

  async function consultar() {
    clearTimeout(espera);
    if (!receber || document.hidden || buscando) return;
    if (Date.now() < proxima) {
      espera = setTimeout(consultar, proxima - Date.now());
      return;
    }
    buscando = true;
    const inicio = Date.now(), pedido = centro;
    if (!dados) fontes.atualizar("samet", {falhou: null});
    try {
      const resposta = await obter("/api/calor" + (pedido ? `?lat=${pedido.lat}&lon=${pedido.lon}` : ""), {cache: "no-store"}, 25000);
      if (resposta.regiao && !mesmoLugar(resposta.regiao, lugar)) return location.reload();
      if (!pedido) {
        const botao = document.querySelector('button[data-camada="calor"]');
        botao.disabled = resposta.cobertura === false;
        botao.title = botao.disabled ? "Região fora da cobertura do INPE (SAMeT)" : "Temperatura estimada do ar";
      }
      const horas = (resposta.horas || []).map(h => ({...h, nome: "calor", tempo: Date.parse(h.hora_utc)}))
        .filter(h => Number.isFinite(h.tempo)).sort((a, b) => a.tempo - b.tempo).slice(-24);
      dados = {...resposta, horas, escala: escalaCalor({...resposta, horas})};
      erro = "";
      fontes.atualizar("samet", {
        motivo: resposta.cobertura === false ? "Região fora da cobertura do INPE (SAMeT)" : "", hora: horas.at(-1)?.tempo,
        falhou: Boolean(resposta.fontes?.samet?.erro)
      });
      fontes.atualizar("metar_calor", {falhou: Boolean(resposta.fontes?.metar?.erro)});
    } catch {
      erro = "Não foi possível atualizar o calor.";
      fontes.atualizar("samet", {falhou: true});
    } finally {
      buscando = false;
    }
    proxima = pedido !== centro ? 0 : inicio + (erro ? 30000 : dados?.preparando ? 10000 :
      dados?.fontes?.samet?.erro || dados?.fontes?.metar?.erro ? 60000 : 600000);
    receber?.(dados, erro);
    consultar();
  }
  return {
    ouvir(funcao, ativa) {
      if (ativa) {
        receber = funcao;
        if (dados || erro) receber(dados, erro);
      } else if (receber === funcao) receber = null;
      consultar();
    },
    // Pede o recorte de outro lugar quando a vista sai do recorte atual. Medidas em graus.
    levar(lat, lon, meio) {
      const atual = centro || lugar, folga = Math.max(.1, .58 - meio);
      if (Math.abs(lat - atual.lat) <= folga && Math.abs(lon - atual.lon) <= folga) return;
      const perto = Math.abs(lat - lugar.lat) <= .1 && Math.abs(lon - lugar.lon) <= .1;
      centro = perto ? null : {lat: Math.round(lat * 20) / 20, lon: Math.round(lon * 20) / 20};
      proxima = 0;
      consultar();
    },
    consultar
  };
})();

function leituraCalor(dados, quadro, estacao) {
  const m = medicaoDaHora(estacao, quadro.tempo, quadro === dados.horas.at(-1));
  const t = quadro.valores?.[celulaCalor(dados.grade, estacao.lat, estacao.lon)];
  const instante = m && Date.parse(m.hora_utc);
  const texto = m ? grausCalor(m.temperatura) + " · " + horario.format(instante) : "sem medição";
  const titulo = (estacao.nome || estacao.codigo) + " · " + texto;
  function ficha() {
    const no = elemento("div", null, "ficha-estacao");
    no.append(elemento("h3", estacao.nome || estacao.codigo), elemento("p", estacao.fonte),
      elemento("strong", "Medição · " + (m ? grausCalor(m.temperatura) : "sem medição")));
    if (m) no.append(elemento("p", dataCurta.format(instante)));
    no.append(elemento("strong", "Estimativa · " + (Number.isFinite(t) ? grausCalor(t) : "sem dados")),
      elemento("p", "INPE (SAMeT) · " + dataCurta.format(quadro.tempo)));
    if (malha.fator > 1) {
      const fina = malha.valores(quadro, dados.grade)?.[celulaCalor(malha.grade(dados.grade), estacao.lat, estacao.lon)];
      if (Number.isFinite(fina)) no.append(elemento("strong", "Malha de " + malha.nome() + " · " + grausCalor(fina)), elemento("p", "Estimativa do painel"));
    }
    if (m && Number.isFinite(t) && Math.abs(instante - quadro.tempo) <= 600000) {
      const dif = m.temperatura - t;
      no.append(elemento("strong", "Diferença · " + (dif > 0 ? "+" : "") + grausCalor(dif)),
        elemento("p", "Medição − estimativa do INPE"));
    }
    return no;
  }
  return {texto, titulo, ficha, apagado: !m};
}

function idadeDaHora(t) {
  const minutos = Math.max(0, Math.floor((Date.now() - t) / 60000));
  return minutos >= 120 ? `há ${Math.floor(minutos / 60)} h ${minutos % 60} min` : `há ${minutos} min`;
}

// Altitudes do Terrain Tiles. Valores abaixo de −50 m são defeitos da fonte e viram NaN.
function decodificarAltitudes(pixels, destino, largura, x0, y0) {
  for (let i = 0; i < 65536; i++) {
    const k = i * 4;
    const h = pixels[k] * 256 + pixels[k + 1] + pixels[k + 2] / 256 - 32768;
    destino[(y0 + (i >> 8)) * largura + x0 + (i & 255)] = h < -50 || h > 7000 ? NaN : Math.max(0, h);
  }
}

// Só falhas de até 5 pontos de lado são fechadas, pela média dos vizinhos válidos.
function fecharFalhas(h, largura) {
  const altura = h.length / largura;
  const visto = new Uint8Array(h.length);
  let abertas = 0;
  for (let i = 0; i < h.length; i++) {
    if (visto[i] || !Number.isNaN(h[i])) continue;
    const grupo = [i];
    visto[i] = 1;
    let xa = largura, xb = 0, ya = altura, yb = 0, soma = 0, n = 0;
    for (let g = 0; g < grupo.length; g++) {
      const p = grupo[g], x = p % largura, y = (p - x) / largura;
      xa = Math.min(xa, x); xb = Math.max(xb, x);
      ya = Math.min(ya, y); yb = Math.max(yb, y);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (x + dx < 0 || x + dx >= largura || y + dy < 0 || y + dy >= altura) continue;
        const q = p + dx + dy * largura;
        if (!Number.isNaN(h[q])) { soma += h[q]; n++; }
        else if (!visto[q]) { visto[q] = 1; grupo.push(q); }
      }
    }
    if (n && xb - xa < 5 && yb - ya < 5) for (const p of grupo) h[p] = soma / n;
    else abertas += grupo.length;
  }
  return abertas;
}

// Cada nível tem o lado da janela (m) e os zooms das altitudes e das ruas.
const niveisRelevo = [
  {lado: 96000, relevo: 11, ruas: 11}, {lado: 48000, relevo: 12, ruas: 12}, {lado: 24000, relevo: 13, ruas: 13},
  {lado: 12000, relevo: 13, ruas: 14}, {lado: 6000, relevo: 13, ruas: 14}
];
const lugaresNoMapa = {city: 16, town: 14, island: 13, village: 13, suburb: 13, quarter: 12, neighbourhood: 12, hamlet: 12};

function iniciarRelevo() {
  const celular = matchMedia("(max-width: 799px)").matches;
  const tela = $("relevo"), cena = tela.parentNode, camadaPinos = $("pinos-relevo"), rotulos = $("rotulos-relevo").getContext("2d");
  const rad = Math.PI / 180, VOLTA = 40075016.686;
  const limitar = (x, a, b) => Math.max(a, Math.min(b, x));
  // Mercator de 0 a 1, com y para o sul.
  const mundo = (lat, lon) => [(lon + 180) / 360, .5 - Math.asinh(Math.tan(lat * rad)) / (2 * Math.PI)];
  const grausDe = (x, y) => [Math.atan(Math.sinh((.5 - y) * 2 * Math.PI)) / rad, x * 360 - 180];

  // Janela: o quadrado de terreno carregado. Ela muda de lugar e de detalhe com a câmera.
  let janela = null, carregando = null, revisao;
  // Onde abrir a primeira janela, e a espera depois de uma falha.
  let partida = null, adiantamento, tentativa, pausa = 15000, esperarAte = 0;
  let gl, programa, locais, recursos, anisotropia, indices, visivel = false, quadroPedido = 0;
  let dados, erro = "", escolhido = -1, tocando = false, ciclo;
  let incompleto = "", comNomes = lerGuardado("tempestade.nomes") !== false;
  let ampliacao = 2, ficha = null, pinos = [], placas = [], nomesDeRua = [];
  const inicial = {azimute: 0, inclinacao: 45, distancia: 62000, x: 0, y: 0, z: 0};
  const camera = {...inicial};

  const paraMetros = (lat, lon) => { const [x, y] = mundo(lat, lon); return deMundo(x, y); };
  const deMundo = (x, y) => [(x - janela.x0) * janela.k, (janela.y0 - y) * janela.k];
  const paraMundo = (x, y) => [janela.x0 + x / janela.k, janela.y0 - y / janela.k];
  const paraGraus = (x, y) => grausDe(...paraMundo(x, y));

  const VERTICE = `
    attribute vec3 a_pos; attribute vec2 a_uv; attribute vec2 a_graus;
    uniform mat4 u_mvp; uniform float u_ampliacao; uniform vec4 u_grade;
    varying vec2 v_uv; varying vec2 v_celula; varying float v_lado;
    void main() {
      v_uv = a_uv; v_celula = a_graus * u_grade.xy + u_grade.zw; v_lado = a_uv.x < -.5 ? 1. : 0.;
      gl_Position = u_mvp * vec4(a_pos.xy, a_pos.z > -1. ? a_pos.z * u_ampliacao : a_pos.z, 1.);
    }`;
  // A cor é a da célula inteira. O sombreamento só varia de 0,72 a 1,08.
  const FRAGMENTO = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif
    uniform sampler2D u_normais, u_cores, u_ruas, u_agua; uniform vec3 u_neutro, u_mar, u_lado;
    uniform float u_ampliacao, u_nomes, u_contorno_agua;
    varying vec2 v_uv; varying vec2 v_celula; varying float v_lado;
    void main() {
      if (v_lado > .5) { gl_FragColor = vec4(u_lado, 1.); return; }
      vec4 t = texture2D(u_normais, v_uv);
      vec2 s = (t.rg * 255. - 128.) / 64.;
      vec3 n = normalize(vec3(-s * u_ampliacao, 1.));
      float luz = clamp(1. + .5 * (dot(n, normalize(vec3(-.6, .6, .8))) / .6860 - 1.), .72, 1.08);
      vec4 c = texture2D(u_cores, v_celula);
      bool vazia = c.a < .5 || v_celula.x < 0. || v_celula.x > 1. || v_celula.y < 0. || v_celula.y > 1.;
      vec4 rua = texture2D(u_ruas, vec2(v_uv.x, 1. - v_uv.y)) * u_nomes * .8;
      vec3 cor = (vazia || (u_contorno_agua < .5 && t.b > .25 && t.b < .75) ? u_neutro : c.rgb) * luz;
      // Água pelo contorno do OpenStreetMap ou, enquanto ele não chega, pela altitude.
      float agua = u_contorno_agua > .5 ? texture2D(u_agua, vec2(v_uv.x, 1. - v_uv.y)).a : 1. - step(.25, t.b);
      cor = mix(cor, u_mar, smoothstep(.35, .65, agua));
      cor = mix(cor, vec3(.86, .94, 1.), .55 * (1. - smoothstep(0., .4, abs(agua - .5))));
      gl_FragColor = vec4(cor * (1. - rua.a) + rua.rgb, 1.);
    }`;

  function mensagem(texto, em2d = false) {
    $("estado-relevo").hidden = !texto;
    $("mensagem-relevo").textContent = texto;
    $("ver-2d").hidden = !em2d;
  }

  const corDe = nome => {
    const texto = getComputedStyle(document.documentElement).getPropertyValue("--" + nome).trim();
    const h = texto.length === 4 ? texto.slice(1).replace(/./g, "$&$&") : texto.slice(1);
    return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  };

  // Terreno e ruas

  function altitude(x, y) {
    if (!janela) return 0;
    const {x0, y0, k, n, xa, ya, h, largura} = janela;
    const u = limitar((x0 + x / k) * n - xa - .5, 0, largura - 1.001);
    const v = limitar((y0 - y / k) * n - ya - .5, 0, h.length / largura - 1.001);
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, p = j * largura + i;
    return (h[p] * (1 - a) + h[p + 1] * a) * (1 - b) + (h[p + largura] * (1 - a) + h[p + largura + 1] * a) * b;
  }

  // Blocos já lidos, para não baixar de novo ao voltar.
  function deposito(maximo, baixar) {
    const itens = new Map();
    return chave => {
      let p = itens.get(chave);
      if (p) itens.delete(chave);
      else {
        p = baixar(...chave.split("/").map(Number));
        p.catch(() => itens.delete(chave));
      }
      itens.set(chave, p);
      if (itens.size > maximo) itens.delete(itens.keys().next().value);
      return p;
    };
  }
  const vagas = {livres: 8, fila: new Map(), antes: []};
  async function buscar(url) {
    if (vagas.livres) vagas.livres--;
    else {
      while (vagas.fila.has(url)) url += "#";  // Cada pedido tem a sua vez.
      await new Promise(r => vagas.fila.set(url, r));
    }
    try {
      const res = await fetch(url, {signal: AbortSignal.timeout(25000)});
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.blob();
    } finally {
      const seguinte = vagas.antes.find(u => vagas.fila.has(u)) || vagas.fila.keys().next().value;
      const proximo = vagas.fila.get(seguinte);
      vagas.fila.delete(seguinte);
      if (proximo) proximo();
      else vagas.livres++;
    }
  }
  const leitor = document.createElement("canvas");
  leitor.width = leitor.height = 256;
  const ctx = leitor.getContext("2d", {willReadFrequently: true});
  const blocoRelevo = deposito(celular ? 70 : 160, async (z, x, y) => {
    const imagem = await createImageBitmap(await buscar(`/mapa/relevo/atual/${z}/${x}/${y}`), {colorSpaceConversion: "none", premultiplyAlpha: "none"});
    const h = new Float32Array(65536);
    // Sem espera entre desenhar e ler: o canvas é de todas as filas.
    ctx.drawImage(imagem, 0, 0);
    decodificarAltitudes(ctx.getImageData(0, 0, 256, 256).data, h, 256, 0, 0);
    imagem.close();
    return h;
  });
  const blocoRuas = deposito(celular ? 70 : 160, async (z, x, y) =>
    lerRuas(new Uint8Array(await (await buscar(`/mapa/ruas/atual/${z}/${x}/${y}`)).arrayBuffer()), z, x, y));

  function blocosDe(j, z) {
    const n = 2 ** z, meio = j.lado / 2 / j.k + 2 / (256 * n), lista = [];
    const [xa, xb] = [j.x0 - meio, j.x0 + meio].map(v => Math.floor(v * n));
    const [ya, yb] = [j.y0 - meio, j.y0 + meio].map(v => limitar(Math.floor(v * n), 0, n - 1));
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) lista.push([x, y, `${z}/${(x % n + n) % n}/${y}`]);
    return {lista, xa, ya, colunas: xb - xa + 1, linhas: yb - ya + 1};
  }

  async function carregarJanela(nivel, x0, y0) {
    const {lado, relevo, ruas} = niveisRelevo[nivel], z = relevo - (celular ? 1 : 0);
    const j = {nivel, lado, x0, y0, k: VOLTA * Math.cos(grausDe(x0, y0)[0] * rad), n: 256 * 2 ** z};
    const minha = carregando = j;
    ocupado(true);
    const {lista, xa, ya, colunas, linhas} = blocosDe(j, z);
    const chavesRuas = blocosDe(j, ruas).lista.map(l => l[2]);
    const simples = Math.max(9, z - 2);  // Longe da região, o servidor só atende a partir do zoom 9.
    // Primeiro um terreno simples, depois o detalhe e por fim as ruas. O que sobrou de outro lugar espera.
    vagas.antes = [...[...blocosDe(j, simples).lista, ...lista].map(l => "/mapa/relevo/atual/" + l[2]), ...chavesRuas.map(c => "/mapa/ruas/atual/" + c)];
    if (!janela || lado > janela.lado || foraDaJanela(x0, y0)) mostrarPrevia(j, simples, lista);
    const alturas = lista.map(([, , chave]) => blocoRelevo(chave)), vetores = chavesRuas.map(blocoRuas);
    const lidos = await Promise.allSettled(alturas);
    if (carregando !== minha) return;
    const falharam = lidos.filter(r => r.status === "rejected").length;
    fontes.atualizar("terreno", {falhou: falharam > 0});
    if (falharam === lista.length) {
      carregando = null;
      ocupado(false);
      incompleto = "Relevo indisponível neste local.";
      if (janela) {
        // Volta ao terreno que existe e espera antes de tentar de novo.
        [camera.x, camera.y] = [0, 0];
        pedir();
      } else mensagem("Não foi possível carregar o relevo. Nova tentativa em instantes.", true);
      esperarAte = Date.now() + pausa;
      tentarDepois();
      return idade();
    }
    montar(j, {lista, xa, ya, colunas, linhas}, lidos);
    j.faltam = lista.filter((_, i) => lidos[i].status === "rejected").map(l => [blocoRelevo, l[2]]);
    incompleto = falharam ? "Relevo incompleto." : "";
    trocarJanela(j);
    carregando = null;
    ocupado(false);
    mensagem("");
    atualizarTela();
    agendar();
    // As ruas chegam depois e entram sem travar o terreno.
    const prontas = await Promise.allSettled(vetores);
    if (janela !== j) return;
    fontes.atualizar("ruas", {falhou: prontas.some(r => r.status === "rejected")});
    j.blocos = prontas.filter(r => r.status === "fulfilled").map(r => r.value);
    j.faltam.push(...chavesRuas.filter((_, i) => prontas[i].status === "rejected").map(chave => [blocoRuas, chave]));
    if (j.blocos.length === prontas.length) lerAguas(j);
    if (j.faltam.length) tentarDepois();
    else {
      clearTimeout(tentativa);
      pausa = 15000;
    }
    prepararNomes();
    if (recursos) pintarRuas();
    mostrarFicha();
    adiantar(j);
  }

  const foraDaJanela = (x, y) => Math.max(Math.abs(x - janela.x0), Math.abs(y - janela.y0)) * janela.k > janela.lado / 2;

  // O mesmo lugar com poucos blocos, para haver terreno na tela enquanto o detalhe não chega.
  async function mostrarPrevia(j, z, lista) {
    const p = {...j, previa: true, n: 256 * 2 ** z, faltam: lista.map(l => [blocoRelevo, l[2]])}, blocos = blocosDe(p, z);
    const lidos = await Promise.allSettled(blocos.lista.map(l => blocoRelevo(l[2])));
    if (carregando !== j || lidos.some(r => r.status === "rejected")) return;
    montar(p, blocos, lidos);
    trocarJanela(p);
    mensagem("");
    ocupado(true);
    atualizarTela();
  }

  // Com o mapa parado, baixa o nível de zoom seguinte.
  function adiantar(j) {
    clearTimeout(adiantamento);
    const seguinte = niveisRelevo[j.nivel + 1];
    if (!seguinte || navigator.connection?.saveData) return;
    adiantamento = setTimeout(() => {
      if (janela !== j || carregando || !visivel || document.hidden) return;
      const [x0, y0] = paraMundo(camera.x, camera.y), alvo = {...j, x0, y0, lado: seguinte.lado};
      for (const l of blocosDe(alvo, seguinte.relevo - (celular ? 1 : 0)).lista) blocoRelevo(l[2]);
      for (const l of blocosDe(alvo, seguinte.ruas).lista) blocoRuas(l[2]);
    }, 1200);
  }

  // Junta os blocos lidos numa grade só de altitudes.
  function montar(j, {lista, xa, ya, colunas, linhas}, lidos) {
    j.incompleta = lidos.some(r => r.status === "rejected");
    j.largura = colunas * 256;
    j.xa = xa * 256;
    j.ya = ya * 256;
    j.h = new Float32Array(j.largura * linhas * 256).fill(NaN);
    lidos.forEach((r, i) => {
      if (r.status === "rejected") return;
      const cx = (lista[i][0] - xa) * 256, cy = (lista[i][1] - ya) * 256;
      for (let y = 0; y < 256; y++) j.h.set(r.value.subarray(y * 256, y * 256 + 256), (cy + y) * j.largura + cx);
    });
    if (fecharFalhas(j.h, j.largura)) {
      j.validas = Uint8Array.from(j.h, v => Number.isNaN(v) ? 0 : 1);
      for (let i = 0; i < j.h.length; i++) if (Number.isNaN(j.h[i])) j.h[i] = 0;
    }
  }

  // A pausa dobra a cada falha, de 15 s até 5 min.
  function tentarDepois() {
    clearTimeout(tentativa);
    tentativa = setTimeout(tentar, pausa);
    pausa = Math.min(300000, pausa * 2);
  }
  async function tentar() {
    clearTimeout(tentativa);
    esperarAte = 0;
    if (!aceita || !visivel || carregando) return;
    if (!janela) return abrirJanela();
    const j = janela;
    if (j.faltam.length) {
      // Só vale refazer a janela se algum bloco que faltava chegou.
      const novos = await Promise.allSettled(j.faltam.map(([baixar, chave]) => baixar(chave)));
      if (janela !== j || carregando) return;
      if (novos.some(r => r.status === "fulfilled")) return carregarJanela(j.nivel, j.x0, j.y0);
      tentarDepois();
    }
    revisar();
  }
  function abrirJanela() {
    carregarJanela(nivelIdeal(), ...(partida || mundo(lugar.lat, lugar.lon)));
  }

  function trocarJanela(j) {
    if (janela) {
      const converter = p => {
        const [x, y] = paraMundo(...p);
        return [(x - j.x0) * j.k, (j.y0 - y) * j.k];
      };
      [camera.x, camera.y] = converter([camera.x, camera.y]);
      // O ponto preso ao dedo ou ao zoom também passa para as medidas da janela nova.
      if (agarrado) agarrado = converter(agarrado);
      if (animacao?.ponto) animacao.ponto = converter(animacao.ponto);
    }
    janela = j;
    placas = [];
    nomesDeRua = [];
    apagarRecursos();
    // No meio de um gesto a altura não muda: a câmera se assenta quando ele acaba.
    if (!toques.size && !animacao) camera.z = altitude(camera.x, camera.y);
  }

  function nivelIdeal() {
    const atual = (carregando || janela)?.nivel;
    const bom = n => camera.distancia <= niveisRelevo[n].lado * .7 && (n === niveisRelevo.length - 1 || camera.distancia > niveisRelevo[n + 1].lado * .6);
    if (atual != null && bom(atual)) return atual;
    const n = niveisRelevo.findLastIndex(v => camera.distancia <= v.lado * .65);
    return Math.max(0, n);
  }

  // Depois de cada movimento: outra janela se a câmera se afastou do centro ou mudou de escala.
  function revisar() {
    if (!visivel || !janela) return;
    const nivel = nivelIdeal(), [x, y] = paraMundo(camera.x, camera.y), alvo = carregando || janela;
    const longe = Math.max(Math.abs(x - alvo.x0), Math.abs(y - alvo.y0)) * alvo.k > alvo.lado * .2;
    if ((nivel !== alvo.nivel || longe) && Date.now() >= esperarAte) carregarJanela(nivel, x, y);
    const [lat, lon] = grausDe(x, y), meio = niveisRelevo[nivel].lado / 2 / 111320;
    calor.levar(lat, lon, meio);
  }
  function agendar() {
    clearTimeout(revisao);
    revisao = setTimeout(revisar, 180);
  }

  function ocupado(sim) {
    $("carregando-relevo").hidden = !sim || !janela;
    if (sim && !janela) mensagem("Carregando relevo…");
  }

  function irPara(lat, lon, distancia = Math.min(camera.distancia, 9000)) {
    parar();
    fecharFicha();
    const [x, y] = mundo(lat, lon);
    camera.distancia = distancia;
    esperarAte = 0;
    if (!janela) {
      partida = [x, y];
      if (aceita) abrirJanela();
      return;
    }
    [camera.x, camera.y] = deMundo(x, y);
    camera.z = altitude(camera.x, camera.y);
    // Fora do terreno carregado não há o que mostrar: a janela nova assume quando chegar.
    clearTimeout(revisao);
    revisar();
    pedir();
  }

  function valida(x, y) {
    if (!janela?.validas) return true;
    const {x0, y0, k, n, xa, ya, largura, validas} = janela;
    return validas[Math.floor((y0 - y / k) * n - ya) * largura + Math.floor((x0 + x / k) * n - xa)] === 1;
  }

  // O INPE também publica células que pegam parte do mar. Sobre a água, a temperatura não aparece.
  function terraFirme(x, y) {
    if (!janela?.agua) return valida(x, y) && altitude(x, y) > .5;
    const T = Math.sqrt(janela.agua.length), em = v => limitar(Math.floor(v / janela.lado * T + T / 2), 0, T - 1);
    return janela.agua[em(-y) * T + em(x)] < 128;
  }

  // GPU

  function iniciarGl() {
    gl = tela.getContext("webgl", {alpha: true, antialias: true});
    if (!gl) return false;
    programa = gl.createProgram();
    for (const [tipo, fonte] of [[gl.VERTEX_SHADER, VERTICE], [gl.FRAGMENT_SHADER, FRAGMENTO]]) {
      const s = gl.createShader(tipo);
      gl.shaderSource(s, fonte);
      gl.compileShader(s);
      gl.attachShader(programa, s);
    }
    ["a_pos", "a_uv", "a_graus"].forEach((nome, i) => gl.bindAttribLocation(programa, i, nome));
    gl.linkProgram(programa);
    if (!gl.getProgramParameter(programa, gl.LINK_STATUS)) return false;
    gl.useProgram(programa);
    locais = {};
    for (const nome of ["mvp", "ampliacao", "grade", "normais", "cores", "ruas", "agua", "contorno_agua", "mar", "neutro", "lado", "nomes"]) {
      locais[nome] = gl.getUniformLocation(programa, "u_" + nome);
    }
    gl.uniform1i(locais.normais, 0);
    gl.uniform1i(locais.cores, 1);
    gl.uniform1i(locais.ruas, 2);
    gl.uniform1i(locais.agua, 3);
    anisotropia = gl.getExtension("EXT_texture_filter_anisotropic");
    recursos = indices = null;
    gl.enable(gl.DEPTH_TEST);
    return true;
  }

  function textura(unidade, filtro) {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unidade);
    gl.bindTexture(gl.TEXTURE_2D, t);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, filtro);
    return t;
  }

  // Sete números por vértice: posição, lugar nas texturas do relevo e graus a partir do centro.
  function malhaGl(vertices, ind) {
    const v = gl.createBuffer(), i = ind.buffer instanceof ArrayBuffer ? gl.createBuffer() : ind.i;
    gl.bindBuffer(gl.ARRAY_BUFFER, v);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    if (i === ind.i) return {...ind, v};
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, i);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ind, gl.STATIC_DRAW);
    return {v, i, n: ind.length, tipo: ind instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT};
  }

  function apagarRecursos() {
    if (!recursos || !gl) return;
    for (const t of [recursos.normais, recursos.cores, recursos.ruas, recursos.agua]) gl.deleteTexture(t);
    gl.deleteBuffer(recursos.terreno.v);
    recursos = null;
  }

  function criarRecursos() {
    const grande = gl.getExtension("OES_element_index_uint"), Tipo = grande ? Uint32Array : Uint16Array;
    const N = grande ? (celular ? 193 : 385) : 181, {lado, k, x0, y0} = janela, meio = lado / 2, base = -lado / 48;
    const [lat0, lon0] = grausDe(x0, y0), vertices = new Float32Array((N * N + 8 * N) * 7);
    let q = 0;
    for (let j = 0; j < N; j++) {
      const y = j / (N - 1) * lado - meio, lat = grausDe(x0, y0 - y / k)[0] - lat0;
      for (let i = 0; i < N; i++) {
        const x = i / (N - 1) * lado - meio;
        vertices.set([x, y, altitude(x, y), i / (N - 1), j / (N - 1), (x0 + x / k) * 360 - 180 - lon0, lat], q);
        q += 7;
      }
    }
    // Paredes do bloco: cada borda desce até a base.
    const bordas = [i => i, i => (N - 1) * N + i, i => i * N, i => i * N + N - 1];
    for (const ponto of bordas) for (let i = 0; i < N; i++) {
      const p = ponto(i) * 7, [x, y, z] = [vertices[p], vertices[p + 1], vertices[p + 2]];
      vertices.set([x, y, z, -1, 0, 0, 0, x, y, base, -1, 0, 0, 0], q);
      q += 14;
    }
    if (!indices) {
      const lista = new Tipo((N - 1) * (N - 1) * 6 + 4 * (N - 1) * 6);
      let c = 0;
      for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
        const a = j * N + i;
        lista.set([a, a + 1, a + N, a + 1, a + N + 1, a + N], c);
        c += 6;
      }
      for (let b = 0; b < 4; b++) for (let i = 1; i < N; i++) {
        const a = N * N + b * 2 * N + 2 * i;
        lista.set([a - 2, a - 1, a, a, a - 1, a + 1], c);
        c += 6;
      }
      const {i, n, tipo} = malhaGl(new Float32Array(7), lista);
      indices = {i, n, tipo};
    }
    recursos = {terreno: malhaGl(vertices, indices)};

    const T = janela.previa ? 256 : celular ? 512 : 1024, passo = lado / T, normais = new Uint8Array(T * T * 4), M = T + 2, alt = new Float32Array(M * M);
    for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) alt[j * M + i] = altitude((i - .5) * passo - meio, (j - .5) * passo - meio);
    for (let j = 0; j < T; j++) for (let i = 0; i < T; i++) {
      const p = (j + 1) * M + i + 1, d = (j * T + i) * 4;
      const inclinacao = (a, b) => limitar(Math.round((a - b) / (2 * passo) * 64 + 128), 0, 255);
      normais[d] = inclinacao(alt[p + 1], alt[p - 1]);
      normais[d + 1] = inclinacao(alt[p + M], alt[p - M]);
      // 255 é terra, 0 é mar e 128 é terreno que não chegou. No mar fundo a altitude também não vale.
      const vale = !janela.validas || valida((i + .5) * passo - meio, (j + .5) * passo - meio);
      normais[d + 2] = vale ? (alt[p] > .5 ? 255 : 0) : janela.incompleta ? 128 : 0;
      normais[d + 3] = 255;
    }
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    recursos.normais = textura(0, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, T, T, 0, gl.RGBA, gl.UNSIGNED_BYTE, normais);
    recursos.cores = textura(1, gl.NEAREST);
    recursos.agua = textura(3, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    recursos.ruas = textura(2, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    pintar();
    if (janela.blocos) pintarRuas();
  }

  // Contorno da água. A cópia na memória responde ao clique.
  let folhaAgua;
  function lerAguas(j) {
    if (!folhaAgua) {
      folhaAgua = document.createElement("canvas");
      folhaAgua.width = folhaAgua.height = celular ? 1024 : 2048;
    }
    const c = folhaAgua.getContext("2d", {willReadFrequently: true}), T = folhaAgua.width;
    desenharAguas(c, j.blocos, j);
    const pixels = c.getImageData(0, 0, T, T).data;
    j.agua = new Uint8Array(T * T);
    for (let i = 0; i < j.agua.length; i++) j.agua[i] = pixels[i * 4 + 3];
  }

  let folha;
  function pintarRuas() {
    if (janela.agua) {
      const T = Math.sqrt(janela.agua.length);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, recursos.agua);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.ALPHA, T, T, 0, gl.ALPHA, gl.UNSIGNED_BYTE, janela.agua);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    }
    if (!folha) {
      folha = document.createElement("canvas");
      folha.width = folha.height = Math.min(celular ? 1024 : 2048, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    }
    desenharRuas(folha.getContext("2d"), janela.blocos, janela);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, recursos.ruas);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, folha);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (anisotropia) gl.texParameterf(gl.TEXTURE_2D, anisotropia.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  }

  function pintar() {
    if (!recursos) return;
    const grade = malha.grade(dados?.grade), valores = malha.valores(dados?.horas[escolhido], dados?.grade);
    const w = grade?.colunas || 1, h = grade?.linhas || 1, cores = new Uint8Array(w * h * 4);
    if (grade && valores) for (let i = 0; i < w * h; i++) {
      const c = corCalor(valores[i], dados.escala);
      if (c) cores.set([...c, 255], i * 4);
    }
    if (grade) {
      const [lat, lon] = grausDe(janela.x0, janela.y0), {lat0, lon0, passo} = grade;
      recursos.grade = [1 / (passo * w), 1 / (passo * h), ((lon - lon0) / passo + .5) / w, ((lat - lat0) / passo + .5) / h];
    } else recursos.grade = [0, 0, -1, -1];
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, recursos.cores);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, cores);
    pedir();
  }

  // Câmera

  function olhar() {
    const a = camera.azimute * rad, i = camera.inclinacao * rad;
    const alvo = [camera.x, camera.y, camera.z * ampliacao];
    const frente = [Math.sin(a) * Math.cos(i), Math.cos(a) * Math.cos(i), -Math.sin(i)];
    const olho = alvo.map((v, k) => v - frente[k] * camera.distancia);
    // A câmera nunca entra no terreno.
    const chao = altitude(olho[0], olho[1]) * ampliacao + camera.distancia * .04;
    if (Math.abs(olho[0]) < janela.lado / 2 && Math.abs(olho[1]) < janela.lado / 2 && olho[2] < chao) olho[2] = chao;
    const direita = [Math.cos(a), -Math.sin(a), 0];
    const cima = [Math.sin(a) * Math.sin(i), Math.cos(a) * Math.sin(i), Math.cos(i)];
    const largura = tela.clientWidth || 1, altura = tela.clientHeight || 1;
    // Em tela estreita, a abertura horizontal é a que limita.
    const f = 1 / Math.tan(20 * rad) * Math.min(1, largura / altura / 1.15);
    return {olho, alvo, frente, direita, cima, largura, altura, f, aspecto: largura / altura};
  }
  const escalar = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  function matriz({olho, frente, direita, cima, f, aspecto}) {
    const perto = Math.max(10, camera.distancia * .02), longe = camera.distancia + janela.lado * 1.5;
    const A = (longe + perto) / (longe - perto), B = -2 * longe * perto / (longe - perto);
    const m = new Float32Array(16);
    for (let k = 0; k < 3; k++) {
      m[k * 4] = direita[k] * f / aspecto;
      m[k * 4 + 1] = cima[k] * f;
      m[k * 4 + 2] = frente[k] * A;
      m[k * 4 + 3] = frente[k];
    }
    m[12] = -escalar(direita, olho) * f / aspecto;
    m[13] = -escalar(cima, olho) * f;
    m[14] = -escalar(frente, olho) * A + B;
    m[15] = -escalar(frente, olho);
    return m;
  }

  function projetar(v, x, y, z) {
    const d = [x - v.olho[0], y - v.olho[1], z - v.olho[2]], p = escalar(d, v.frente);
    if (p <= 0) return null;
    return [(escalar(d, v.direita) * v.f / v.aspecto / p + 1) * v.largura / 2, (1 - escalar(d, v.cima) * v.f / p) * v.altura / 2];
  }

  // Avança pelo raio até entrar no terreno e depois refina o ponto.
  function cruzar(origem, direcao, limite) {
    const dentro = t => {
      const x = origem[0] + direcao[0] * t, y = origem[1] + direcao[1] * t, z = origem[2] + direcao[2] * t;
      return Math.abs(x) <= janela.lado / 2 && Math.abs(y) <= janela.lado / 2 && z <= altitude(x, y) * ampliacao;
    };
    const passo = janela.lado / 500;
    for (let t = 0; t < limite; t += passo) {
      if (!dentro(t)) continue;
      let a = Math.max(0, t - passo), b = t;
      for (let i = 0; i < 12; i++) {
        const meio = (a + b) / 2;
        if (dentro(meio)) b = meio;
        else a = meio;
      }
      return b;
    }
    return null;
  }

  function raio(v, px, py) {
    const a = (px / v.largura * 2 - 1) * v.aspecto / v.f, b = (1 - py / v.altura * 2) / v.f;
    const d = v.frente.map((f, k) => f + v.direita[k] * a + v.cima[k] * b), tamanho = Math.hypot(...d);
    return d.map(k => k / tamanho);
  }

  // Ponto do plano na altura do alvo. É por ele que o mapa "gruda" no dedo ou no mouse.
  function planoEm(px, py) {
    const v = olhar(), d = raio(v, px, py), t = (v.alvo[2] - v.olho[2]) / d[2];
    return d[2] < -.02 && t > 0 && t < camera.distancia * 4 ? [v.olho[0] + d[0] * t, v.olho[1] + d[1] * t] : null;
  }

  function terrenoEm(px, py) {
    const v = olhar(), direcao = raio(v, px, py);
    const t = cruzar(v.olho, direcao, camera.distancia + janela.lado * 1.5);
    return t == null ? null : [v.olho[0] + direcao[0] * t, v.olho[1] + direcao[1] * t];
  }

  // Desenho, só quando algo muda.

  function pedir() {
    if (visivel && !quadroPedido) quadroPedido = requestAnimationFrame(desenhar);
  }

  function usar(m) {
    gl.bindBuffer(gl.ARRAY_BUFFER, m.v);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.i);
    [[0, 3, 0], [1, 2, 12], [2, 2, 20]].forEach(([i, n, inicio]) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, n, gl.FLOAT, false, 28, inicio);
    });
    gl.drawElements(gl.TRIANGLES, m.n, m.tipo, 0);
  }

  function desenhar(instante) {
    quadroPedido = 0;
    if (!visivel || !gl || gl.isContextLost() || !janela) return;
    if (!recursos) criarRecursos();
    animar(instante);
    const escala = Math.min(devicePixelRatio, 2);
    const w = Math.round(tela.clientWidth * escala), h = Math.round(tela.clientHeight * escala);
    if (!w || !h) return;
    if (tela.width !== w || tela.height !== h) [tela.width, tela.height, rotulos.canvas.width, rotulos.canvas.height] = [w, h, w, h];
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const v = olhar();
    gl.uniformMatrix4fv(locais.mvp, false, matriz(v));
    gl.uniform1f(locais.ampliacao, ampliacao);
    gl.uniform4fv(locais.grade, recursos.grade);
    gl.uniform1f(locais.nomes, comNomes ? 1 : 0);
    gl.uniform1f(locais.contorno_agua, janela.agua ? 1 : 0);
    gl.uniform3fv(locais.neutro, corDe("neutro"));
    gl.uniform3fv(locais.mar, corDe("mar"));
    gl.uniform3fv(locais.lado, corDe("lado-relevo"));
    usar(recursos.terreno);
    $("agulha").style.transform = `rotate(${-camera.azimute}deg)`;
    $("de-cima").textContent = camera.inclinacao > 80 ? "3D" : "2D";
    posicionarPinos(v);
    escreverNomes(v, escala);
    regua(v);
  }

  // Régua: vale no centro da vista.
  function regua(v) {
    const porPixel = camera.distancia * 2 / (v.f * v.altura), alvo = porPixel * 90, base = 10 ** Math.floor(Math.log10(alvo));
    const metros = [5, 2, 1].map(m => m * base).find(m => m <= alvo);
    $("regua-relevo").style.width = metros / porPixel + "px";
    $("regua-relevo").textContent = metros < 1000 ? metros + " m" : numero(metros / 1000) + " km";
  }

  // Nomes de lugares e de ruas

  function prepararNomes() {
    const {lado, k, x0, y0, blocos} = janela, vistos = new Set();
    const local = (x, y) => [(x - x0) * k, (y0 - y) * k], dentro = (x, y) => Math.abs(x) < lado / 2 && Math.abs(y) < lado / 2;
    const ordem = Object.keys(lugaresNoMapa);
    placas = blocos.flatMap(b => b.lugares).filter(l => lugaresNoMapa[l.classe] && l.nome !== lugar.nome).map(l => {
      const [x, y] = local(l.x, l.y);
      return {texto: l.nome.replace(/ \(.*\)$/, ""), classe: l.classe, x, y, peso: ordem.indexOf(l.classe) * 100 + l.ordem};
    }).filter(p => dentro(p.x, p.y)).sort((a, b) => a.peso - b.peso);
    const vias = viasDesenhadas.map(v => v[0]);
    nomesDeRua = blocos.flatMap(b => b.nomes).map(r => {
      const e = vias.includes(r.classe) && eixoDaVia(r.pontos);
      if (!e) return null;
      const [x, y] = local(e.x, e.y), chave = r.nome + Math.round(x / 40) + "/" + Math.round(y / 40);
      if (!dentro(x, y) || vistos.has(chave)) return null;
      vistos.add(chave);
      return {texto: r.nome, x, y, dx: e.dx, dy: -e.dy, metros: e.total * k, peso: -vias.indexOf(r.classe)};
    }).filter(Boolean).sort((a, b) => a.peso - b.peso || b.metros - a.metros);
  }

  const larguras = new Map();
  function medir(texto, fonte) {
    const chave = fonte + texto;
    if (!larguras.has(chave)) {
      if (larguras.size > 5000) larguras.clear();
      rotulos.font = fonte;
      larguras.set(chave, rotulos.measureText(texto).width);
    }
    return larguras.get(chave);
  }

  function escreverNomes(v, escala) {
    const c = rotulos;
    c.setTransform(escala, 0, 0, escala, 0, 0);
    c.clearRect(0, 0, v.largura, v.altura);
    if (ficha?.lat != null) {
      const [x, y] = paraMetros(ficha.lat, ficha.lon), p = projetar(v, x, y, altitude(x, y) * ampliacao);
      if (p) for (const [raio, cor] of [[8, "#111"], [6, "#fff"], [3, "#111"]]) {
        c.beginPath();
        c.arc(...p, raio, 0, 7);
        c.fillStyle = cor;
        c.fill();
      }
    }
    if (!comNomes) return;
    // Os pinos e os controles têm prioridade: nenhum nome fica embaixo deles.
    const area = tela.getBoundingClientRect(), ocupados = [...reservados, ...controles.map(no => {
      const r = no.getBoundingClientRect();
      return {x: (r.left + r.right) / 2 - area.left, y: (r.top + r.bottom) / 2 - area.top, w: r.width, h: r.height};
    })];
    const cabe = (x, y, w, h) => {
      if (x - w / 2 < 0 || x + w / 2 > v.largura || y - h / 2 < 0 || y + h / 2 > v.altura) return false;
      if (ocupados.some(o => Math.abs(o.x - x) < (o.w + w) / 2 + 3 && Math.abs(o.y - y) < (o.h + h) / 2 + 2)) return false;
      ocupados.push({x, y, w, h});
      return true;
    };
    const tapado = (x, y, z) => {
      const d = [x - v.olho[0], y - v.olho[1], z + janela.lado / 300 - v.olho[2]], t = Math.hypot(...d);
      return cruzar(v.olho, d.map(k => k / t), t - janela.lado / 100) != null;
    };
    const escrever = (texto, fonte, cor) => {
      c.font = fonte;
      c.strokeStyle = "rgba(10,10,10,.85)";
      c.strokeText(texto, 0, 0);
      c.fillStyle = cor;
      c.fillText(texto, 0, 0);
    };
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.lineJoin = "round";
    c.lineWidth = 3.5;
    let quantos = 0;
    for (const p of placas) {
      if (quantos >= (celular ? 28 : 60)) break;
      const z = altitude(p.x, p.y) * ampliacao, ponto = projetar(v, p.x, p.y, z);
      if (!ponto) continue;
      const corpo = lugaresNoMapa[p.classe], fonte = `${corpo > 12 ? 600 : 500} ${corpo}px ${familia}`;
      if (!cabe(ponto[0], ponto[1], medir(p.texto, fonte), corpo + 3)) continue;
      if (tapado(p.x, p.y, z)) { ocupados.pop(); continue; }
      c.setTransform(escala, 0, 0, escala, ponto[0] * escala, ponto[1] * escala);
      escrever(p.texto, fonte, "#fff");
      quantos++;
    }
    c.lineWidth = 3;
    quantos = 0;
    const escritos = [];
    for (const r of nomesDeRua) {
      if (quantos >= (celular ? 24 : 55)) break;
      const z = altitude(r.x, r.y) * ampliacao, ponto = projetar(v, r.x, r.y, z);
      if (!ponto || ponto[0] < 0 || ponto[1] < 0 || ponto[0] > v.largura || ponto[1] > v.altura) continue;
      const q = projetar(v, r.x + r.dx * 20, r.y + r.dy * 20, z);
      if (!q) continue;
      const fonte = `500 11.5px ${familia}`, w = medir(r.texto, fonte), dx = q[0] - ponto[0], dy = q[1] - ponto[1];
      if (Math.hypot(dx, dy) / 20 * r.metros < w * .8) continue;
      if (escritos.some(e => e.texto === r.texto && Math.hypot(e.x - ponto[0], e.y - ponto[1]) < 260)) continue;
      let angulo = Math.atan2(dy, dx);
      if (Math.abs(angulo) > Math.PI / 2) angulo += Math.PI;
      const [s, k] = [Math.abs(Math.sin(angulo)), Math.abs(Math.cos(angulo))];
      if (!cabe(ponto[0], ponto[1], w * k + 13 * s, w * s + 13 * k)) continue;
      if (tapado(r.x, r.y, z)) { ocupados.pop(); continue; }
      c.setTransform(escala, 0, 0, escala, ponto[0] * escala, ponto[1] * escala);
      c.rotate(angulo);
      escrever(r.texto, fonte, "#f3efe6");
      escritos.push({texto: r.texto, x: ponto[0], y: ponto[1]});
      quantos++;
    }
  }
  const controles = [$("ir-local"), document.querySelector(".navegacao-relevo"), $("regua-relevo")];
  const familia = getComputedStyle(document.body).fontFamily;

  // Pinos

  function criarPinos() {
    const quadro = dados?.horas[escolhido];
    const focado = document.activeElement?.dataset?.codigo;
    camadaPinos.replaceChildren();
    pinos = [];
    if (!janela) return;
    const cidade = elemento("span", lugar.nome, "cidade-relevo");
    const [cx, cy] = paraMetros(lugar.lat, lugar.lon), fora = (x, y) => Math.max(Math.abs(x), Math.abs(y)) > janela.lado / 2;
    if (!fora(cx, cy)) pinos.push({no: cidade, x: cx, y: cy});
    if (quadro) for (const e of dados.estacoes || []) {
      const [x, y] = paraMetros(e.lat, e.lon);
      if (fora(x, y)) continue;
      const leitura = leituraCalor(dados, quadro, e);
      const no = elemento("button", null, "pino-relevo" + (leitura.apagado ? " apagado" : ""));
      const [valor, hora] = leitura.texto.split(" · ");
      no.type = "button";
      no.dataset.codigo = e.codigo;
      no.title = leitura.titulo;
      no.setAttribute("aria-label", "Medição · " + leitura.titulo);
      no.append(elemento("strong", valor));
      if (hora) no.append(elemento("small", hora));
      no.onclick = () => abrirFicha({codigo: e.codigo}, true);
      pinos.push({no, x, y});
    }
    camadaPinos.append(...pinos.map(p => p.no));
    if (focado) camadaPinos.querySelector(`[data-codigo="${CSS.escape(focado)}"]`)?.focus({preventScroll: true});
    for (const p of pinos) [p.w, p.h] = [p.no.offsetWidth, p.no.offsetHeight];
  }

  let reservados = [];
  function posicionarPinos(v) {
    const ocupados = [];
    reservados = [];
    const lista = pinos.map(p => {
      const z = altitude(p.x, p.y) * ampliacao;
      const d = [p.x - v.olho[0], p.y - v.olho[1], z + janela.lado / 300 - v.olho[2]], t = Math.hypot(...d);
      return {...p, ponto: projetar(v, p.x, p.y, z), escondido: cruzar(v.olho, d.map(k => k / t), t - janela.lado / 100) != null};
    }).sort((a, b) => (b.ponto?.[1] ?? 0) - (a.ponto?.[1] ?? 0));
    for (const p of lista) {
      const fora = !p.ponto || p.ponto[0] < 0 || p.ponto[0] > v.largura || p.ponto[1] < 0 || p.ponto[1] > v.altura;
      p.no.style.visibility = fora ? "hidden" : "";
      if (fora) continue;
      const x = limitar(p.ponto[0], p.w / 2 + 4, Math.max(p.w / 2 + 4, v.largura - p.w / 2 - 4));
      let y = p.ponto[1] - 22;
      // Quem está mais à frente fica embaixo. Os outros sobem até não cobrir ninguém.
      for (let i = 0; i < 12; i++) {
        const b = ocupados.find(o => Math.abs(o.x - x) < (o.w + p.w) / 2 + 4 && y > o.y - o.h - 4 && y - p.h - 4 < o.y);
        if (!b) break;
        y = b.y - b.h - 5;
      }
      ocupados.push({x, y, w: p.w, h: p.h});
      reservados.push({x, y: (y - p.h + p.ponto[1]) / 2, w: p.w, h: p.ponto[1] - y + p.h});
      p.no.style.transform = `translate(${(x - p.w / 2).toFixed(1)}px, ${(y - p.h).toFixed(1)}px)`;
      p.no.style.setProperty("--haste", (p.ponto[1] - y).toFixed(1) + "px");
      p.no.style.setProperty("--pe", (p.ponto[0] - x + p.w / 2).toFixed(1) + "px");
      p.no.classList.toggle("atras", p.escondido);
    }
  }

  // Ficha do pino ou do terreno. Ela acompanha a troca de hora.

  function abrirFicha(alvo, focar) {
    ficha = alvo;
    mostrarFicha();
    if (focar && ficha) $("ficha-relevo").focus({preventScroll: true});
  }

  function fecharFicha() {
    const codigo = ficha?.codigo;
    ficha = null;
    const focado = $("ficha-relevo").contains(document.activeElement);
    mostrarFicha();
    if (focado) (codigo && camadaPinos.querySelector(`[data-codigo="${CSS.escape(codigo)}"]`) || tela).focus({preventScroll: true});
  }

  // Bairro ou localidade com o nome mais perto do ponto.
  function nomePerto(x, y) {
    let melhor = null, menor = 1500;
    for (const p of placas) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < menor && p.classe !== "city") [melhor, menor] = [p, d];
    }
    return melhor?.texto;
  }

  function mostrarFicha() {
    const quadro = dados?.horas[escolhido];
    let conteudo;
    if (ficha?.codigo) {
      const e = quadro && dados.estacoes.find(e => e.codigo === ficha.codigo);
      if (e) conteudo = leituraCalor(dados, quadro, e).ficha();
    } else if (ficha) {
      const {lat, lon} = ficha, [x, y] = paraMetros(lat, lon);
      const fina = malha.fator > 1 && malha.valores(quadro, dados?.grade)?.[celulaCalor(malha.grade(dados.grade), lat, lon)];
      const t = quadro?.valores?.[celulaCalor(dados.grade, lat, lon)];
      const fora = Math.max(Math.abs(x), Math.abs(y)) > janela.lado / 2;
      if (fora) return fecharFicha();
      const firme = terraFirme(x, y), falta = !janela.agua && janela.incompleta && !valida(x, y), perto = nomePerto(x, y);
      const graus = (v, a, b) => numero(Math.abs(v), 3) + "° " + (v < 0 ? a : b);
      conteudo = elemento("div", null, "ficha-estacao");
      conteudo.append(elemento("h3", firme ? (perto ? "Perto de " + perto : "Terreno") : falta ? "Sem dados de terreno" : "Água"), elemento("p", graus(lat, "S", "N") + " · " + graus(lon, "O", "L")),
        elemento("strong", "Estimativa · " + (falta ? "não exibida sem o terreno" : !firme ? "não exibida sobre a água" : Number.isFinite(t) ? grausCalor(t) : "sem dados")),
        elemento("p", "INPE (SAMeT)" + (quadro ? " · " + dataCurta.format(quadro.tempo) : "") + " · célula de 5 km"),
        ...firme && Number.isFinite(fina) ? [elemento("strong", "Malha de " + malha.nome() + " · " + grausCalor(fina)), elemento("p", "Estimativa do painel")] : [],
        elemento("strong", "Altitude · " + (valida(x, y) ? numero(altitude(x, y)) + " m" : "sem dados")),
        elemento("p", "Terrain Tiles"));
    }
    if (!conteudo) ficha = null;
    $("ficha-relevo").hidden = !conteudo;
    $("detalhes-relevo").replaceChildren(...conteudo ? [conteudo] : []);
    pedir();
  }

  // Linha do tempo

  const faixa = $("quadro-relevo"), play = $("play-relevo");
  function reproduzir(ativo) {
    clearInterval(ciclo);
    tocando = ativo && visivel && dados?.horas.length > 1;
    if (tocando) ciclo = setInterval(() => escolher((escolhido + 1) % dados.horas.length), 900);
    play.replaceChildren(icone(tocando ? "pausa" : "play"));
    play.title = tocando ? "Pausar" : "Reproduzir horas";
    play.setAttribute("aria-label", play.title);
  }

  function escolher(i) {
    escolhido = i;
    atualizarTela();
    pintar();
  }

  function idade() {
    const quadro = dados?.horas[escolhido];
    $("idade-relevo").textContent = quadro ? idadeDaHora(quadro.tempo) : "Sem dados";
    aviso("aviso-relevo", [avisosCalor(dados, quadro, erro), incompleto].filter(Boolean).join(" · "));
  }

  function atualizarTela() {
    const horas = dados?.horas || [], quadro = horas[escolhido];
    faixa.max = Math.max(0, horas.length - 1);
    faixa.value = Math.max(0, escolhido);
    faixa.disabled = play.disabled = horas.length < 2;
    $("agora-relevo").disabled = escolhido >= horas.length - 1;
    preencher(faixa);
    $("hora-relevo").textContent = quadro ? horario.format(quadro.tempo) : "--:--";
    faixa.setAttribute("aria-valuetext", quadro ? dataCurta.format(quadro.tempo) : "Sem dados");
    const marcas = horas.length > 2 ? [0, Math.floor((horas.length - 1) / 2), horas.length - 1] : horas.map((_, i) => i);
    $("marcas-relevo").replaceChildren(...marcas.map(i => elemento("span", horario.format(horas[i].tempo))));
    legendaCalor($("escala-relevo"), $("frio"), $("quente"), dados?.escala);
    const validos = (quadro?.valores || []).filter(Number.isFinite);
    tela.setAttribute("aria-label", "Relevo 3D com ruas e bairros. " + (validos.length ?
      `Temperatura estimada às ${horario.format(quadro.tempo)}: de ${grausCalor(Math.min(...validos))} a ${grausCalor(Math.max(...validos))}.` :
      "Sem dados de temperatura nesta hora."));
    criarPinos();
    mostrarFicha();
    idade();
    pedir();
  }

  function receber(novos, falhou) {
    const anterior = dados?.horas[escolhido]?.tempo, estavaNoFim = !dados || escolhido >= dados.horas.length - 1;
    [dados, erro] = [novos, falhou];
    const i = (dados?.horas || []).findIndex(h => h.tempo === anterior);
    escolher(estavaNoFim || i < 0 ? (dados?.horas.length || 0) - 1 : i);
  }

  // Gestos, como nos mapas da web: arrastar move, a roda aproxima, o botão direito gira.

  const MINIMA = 1400, MAXIMA = 67000;
  const toques = new Map();
  let moveu = 0, gesto = null, agarrado = null, animacao = null, impulso = null, ultimoToque = null;

  function prender() {
    const m = janela.lado / 2;
    camera.x = limitar(camera.x, -m, m);
    camera.y = limitar(camera.y, -m, m);
  }
  function mexeu() {
    prender();
    pedir();
    agendar();
  }
  function mover(dx, dy) {
    const escala = camera.distancia / (tela.clientHeight || 1) * .75, a = camera.azimute * rad;
    const alto = dy / Math.max(.35, Math.sin(camera.inclinacao * rad));
    camera.x -= (dx * Math.cos(a) - alto * Math.sin(a)) * escala;
    camera.y += (dx * Math.sin(a) + alto * Math.cos(a)) * escala;
  }
  // Leva o ponto agarrado para baixo do ponteiro.
  function arrastar(ponto, px, py) {
    const aqui = ponto && planoEm(px, py);
    if (!aqui) return false;
    camera.x += ponto[0] - aqui[0];
    camera.y += ponto[1] - aqui[1];
    return true;
  }
  function girar(dx, dy) {
    camera.azimute = (camera.azimute + dx) % 360;
    camera.inclinacao = limitar(camera.inclinacao + dy, 15, 89);
  }
  function aproximar(fator, px = tela.clientWidth / 2, py = tela.clientHeight / 2) {
    const ponto = planoEm(px, py);
    camera.distancia = limitar(camera.distancia * fator, MINIMA, MAXIMA);
    arrastar(ponto, px, py);
  }

  function parar() { animacao = impulso = null; }
  // Leva a câmera até os valores pedidos. Sem animação para quem prefere menos movimento.
  function levar(alvo, ponto) {
    impulso = null;
    if (alvo.azimute != null) alvo.azimute = camera.azimute + ((alvo.azimute - camera.azimute + 540) % 360 - 180);
    const de = Object.fromEntries(Object.keys(alvo).map(k => [k, camera[k]]));
    animacao = {de, alvo, ponto: ponto && planoEm(...ponto), em: ponto, dura: reduzido.matches ? 1 : 260};
    pedir();
  }
  function animar(instante) {
    if (animacao) {
      const a = animacao;
      a.inicio ??= instante;
      const t = Math.min(1, (instante - a.inicio) / a.dura), s = 1 - (1 - t) ** 3;
      for (const k in a.alvo) camera[k] = a.de[k] + (a.alvo[k] - a.de[k]) * s;
      if (a.ponto) arrastar(a.ponto, ...a.em);
      if (t === 1) {
        animacao = null;
        camera.z = altitude(camera.x, camera.y);
      }
      mexeu();
    } else if (impulso) {
      const dt = Math.min(50, instante - (impulso.antes ?? instante));
      impulso.antes = instante;
      mover(impulso.x * dt, impulso.y * dt);
      const queda = Math.exp(-dt / 160);
      impulso.x *= queda;
      impulso.y *= queda;
      if (Math.hypot(impulso.x, impulso.y) < .03) impulso = null;
      mexeu();
    } else if (!toques.size && janela) {
      // Ao parar, a câmera se assenta na altura do terreno.
      const falta = altitude(camera.x, camera.y) - camera.z;
      if (Math.abs(falta) > camera.distancia * .002) {
        camera.z += falta * (reduzido.matches ? 1 : .25);
        pedir();
      }
    }
  }
  const zoomAnimado = (fator, ponto) => levar({distancia: limitar((animacao?.alvo.distancia || camera.distancia) * fator, MINIMA, MAXIMA)}, ponto);

  const naTela = evento => {
    const area = tela.getBoundingClientRect();
    return [evento.clientX - area.left, evento.clientY - area.top];
  };
  tela.oncontextmenu = evento => evento.preventDefault();
  tela.onpointerdown = evento => {
    if (!janela || evento.button === 1) return;
    parar();
    if (!toques.size) moveu = 0;
    const p = naTela(evento);
    toques.set(evento.pointerId, p);
    tela.setPointerCapture(evento.pointerId);
    gesto = toques.size > 1 ? "dois" : evento.button === 2 || evento.ctrlKey || evento.shiftKey ? "girar" : "mover";
    agarrado = gesto === "mover" ? planoEm(...p) : null;
    impulso = null;
    ultimoToque = {t: evento.timeStamp, x: 0, y: 0};
    if (gesto === "dois") {
      const [a, b] = [...toques.values()];
      gesto = {tipo: "", inicio: [a, b]};
    }
  };
  tela.onpointermove = evento => {
    const antes = toques.get(evento.pointerId);
    if (!antes) return;
    const agora = naTela(evento), dx = agora[0] - antes[0], dy = agora[1] - antes[1];
    moveu += Math.abs(dx) + Math.abs(dy);
    if (toques.size === 1) {
      toques.set(evento.pointerId, agora);
      if (gesto === "girar") girar(dx * .3, dy * .25);
      else if (moveu > 4) {
        if (!arrastar(agarrado, ...agora)) {
          mover(dx, dy);
          agarrado = null;
        }
        const dt = Math.max(8, evento.timeStamp - ultimoToque.t);
        ultimoToque = {t: evento.timeStamp, x: ultimoToque.x * .6 + dx / dt * .4, y: ultimoToque.y * .6 + dy / dt * .4};
      }
      return mexeu();
    }
    const outro = [...toques].find(([id]) => id !== evento.pointerId)[1];
    toques.set(evento.pointerId, agora);
    if (toques.size !== 2 || !gesto.inicio) return;
    if (!gesto.tipo) {
      // Dois dedos lado a lado subindo ou descendo juntos inclinam. O resto é pinça.
      const [a, b] = [...toques.values()], [a0, b0] = gesto.inicio;
      const sobe = [a[1] - a0[1], b[1] - b0[1]], vao = Math.hypot(a[0] - b[0], a[1] - b[1]) - Math.hypot(a0[0] - b0[0], a0[1] - b0[1]);
      if (Math.abs(vao) > 14 || Math.hypot(a[0] - a0[0], b[0] - b0[0]) > 24) gesto.tipo = "pinca";
      else if (sobe[0] * sobe[1] > 0 && Math.min(...sobe.map(Math.abs)) > 7 && Math.abs(a0[0] - b0[0]) > Math.abs(a0[1] - b0[1])) gesto.tipo = "inclinar";
      else return;
    }
    if (gesto.tipo === "inclinar") {
      girar(0, dy * .15);
      return mexeu();
    }
    const vao = p => Math.max(20, Math.hypot(p[0] - outro[0], p[1] - outro[1]));
    const angulo = p => Math.atan2(p[1] - outro[1], p[0] - outro[0]);
    const meio = p => [(p[0] + outro[0]) / 2, (p[1] + outro[1]) / 2];
    const ponto = planoEm(...meio(antes));
    camera.distancia = limitar(camera.distancia * vao(antes) / vao(agora), MINIMA, MAXIMA);
    camera.azimute = (camera.azimute - ((angulo(agora) - angulo(antes)) / rad + 540) % 360 + 180) % 360;
    if (!arrastar(ponto, ...meio(agora))) mover(dx / 2, dy / 2);
    mexeu();
  };
  let cliqueAntes = null;
  tela.onpointerup = evento => {
    if (!toques.has(evento.pointerId)) return;
    const p = naTela(evento), toque = toques.size === 1 && moveu < 6 && gesto === "mover";
    const solto = toques.size === 1 && gesto === "mover" && evento.timeStamp - ultimoToque.t < 60;
    toques.delete(evento.pointerId);
    if (toques.size) {
      // Sobrou um dedo: ele continua movendo, sem salto.
      gesto = "mover";
      agarrado = planoEm(...[...toques.values()][0]);
      ultimoToque = {t: evento.timeStamp, x: 0, y: 0};
      moveu = 10;
      return;
    }
    if (toque) {
      if (cliqueAntes && evento.timeStamp - cliqueAntes.t < 320 && Math.hypot(p[0] - cliqueAntes.p[0], p[1] - cliqueAntes.p[1]) < 24) {
        cliqueAntes = null;
        fecharFicha();
        return zoomAnimado(.5, p);
      }
      cliqueAntes = {t: evento.timeStamp, p};
      const ponto = terrenoEm(...p);
      if (!ponto) return fecharFicha();
      const [lat, lon] = paraGraus(...ponto);
      return abrirFicha({lat, lon});
    }
    const {x, y} = ultimoToque, rapidez = Math.hypot(x, y), freio = Math.min(1, 1.2 / rapidez);
    if (solto && !reduzido.matches && rapidez > .25) impulso = {x: x * freio, y: y * freio};
    pedir();
  };
  tela.onpointercancel = evento => {
    toques.delete(evento.pointerId);
    gesto = "mover";
    agarrado = null;
  };
  tela.addEventListener("wheel", evento => {
    if (!janela) return;
    evento.preventDefault();
    parar();
    const linhas = evento.deltaMode === 1 ? 32 : 1;
    aproximar(Math.exp(limitar(evento.deltaY * linhas, -150, 150) * (evento.ctrlKey ? .008 : .0018)), ...naTela(evento));
    mexeu();
  }, {passive: false});
  tela.onkeydown = evento => {
    const g = evento.shiftKey;
    const acao = {
      ArrowLeft: () => g ? girar(-8, 0) : mover(70, 0), ArrowRight: () => g ? girar(8, 0) : mover(-70, 0),
      ArrowUp: () => g ? girar(0, 5) : mover(0, 70), ArrowDown: () => g ? girar(0, -5) : mover(0, -70),
      "+": () => zoomAnimado(.6), "=": () => zoomAnimado(.6), "-": () => zoomAnimado(1.67)
    }[evento.key];
    if (!acao || !janela || evento.ctrlKey || evento.metaKey || evento.altKey) return;
    evento.preventDefault();
    if (!"+=-".includes(evento.key)) parar();
    acao();
    mexeu();
  };
  $("vista-relevo").addEventListener("keydown", evento => {
    if (evento.key !== "Escape" || !ficha) return;
    evento.preventDefault();
    evento.stopPropagation();
    fecharFicha();
  });
  tela.addEventListener("webglcontextlost", evento => {
    evento.preventDefault();
    recursos = null;
    mensagem("O 3D parou neste aparelho. Tentando retomar…", true);
  });
  tela.addEventListener("webglcontextrestored", () => {
    if (!iniciarGl()) return mensagem("Este aparelho não aceita o relevo 3D.", true);
    mensagem("");
    pedir();
  });

  // Controles

  play.onclick = () => reproduzir(!tocando);
  faixa.oninput = () => {
    reproduzir(false);
    escolher(+faixa.value);
  };
  $("agora-relevo").onclick = () => {
    reproduzir(false);
    escolher(dados.horas.length - 1);
  };
  $("fechar-relevo").onclick = fecharFicha;
  $("recentrar-relevo").onclick = () => {
    Object.assign(camera, {azimute: inicial.azimute, inclinacao: inicial.inclinacao});
    irPara(lugar.lat, lugar.lon, inicial.distancia);
  };
  $("mais-relevo").onclick = () => zoomAnimado(.5);
  $("menos-relevo").onclick = () => zoomAnimado(2);
  $("norte").onclick = () => levar({azimute: 0});
  $("de-cima").onclick = () => levar({inclinacao: camera.inclinacao > 80 ? 45 : 89});
  const botaoNomes = $("nomes-relevo");
  botaoNomes.setAttribute("aria-pressed", comNomes);
  botaoNomes.onclick = () => {
    comNomes = !comNomes;
    guardar("tempestade.nomes", comNomes ? null : false);
    botaoNomes.setAttribute("aria-pressed", comNomes);
    pedir();
  };

  // Busca: bairros e ruas do que está na tela e, no servidor, cidades.
  const campo = $("ir-local"), achados = $("achados-local");
  let esperaBusca, buscaAtual = 0;
  const simples = t => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  function listar(itens, recado) {
    achados.replaceChildren(...itens.map(l => {
      const no = elemento("li"), botao = elemento("button");
      botao.type = "button";
      botao.append(elemento("strong", l.nome), elemento("span", l.detalhe));
      botao.onclick = () => {
        listar([]);
        campo.value = l.nome;
        tela.focus({preventScroll: true});
        irPara(l.lat, l.lon, l.distancia);
      };
      no.append(botao);
      return no;
    }));
    if (recado) achados.append(elemento("li", recado, "recado"));
    achados.hidden = !achados.childElementCount;
  }
  async function procurar(texto) {
    const minha = ++buscaAtual, chave = simples(texto), vistos = new Set(), perto = [];
    for (const [lista, detalhe, distancia] of [[placas, "Bairro ou localidade nesta área", 9000], [nomesDeRua, "Rua nesta área", 3000]]) {
      for (const p of lista) {
        if (perto.length >= 5 || !simples(p.texto).includes(chave) || vistos.has(p.texto)) continue;
        vistos.add(p.texto);
        const [lat, lon] = paraGraus(p.x, p.y);
        perto.push({nome: p.texto, detalhe, lat, lon, distancia});
      }
    }
    listar(perto, "Buscando cidades…");
    let cidades = [], recado = "";
    try {
      const r = await obter("/api/cidades?q=" + encodeURIComponent(texto), {}, 20000);
      const todas = r.cidades || [], dentro = todas.filter(c => c.lat >= -35 && c.lat <= 5.9 && c.lon >= -75 && c.lon <= -34.1);
      if (todas.length && !dentro.length) recado = "Cidade fora da área do INPE. Para vê-la, troque a região no topo.";
      cidades = dentro.slice(0, 6).map(c => ({nome: c.nome, detalhe: [c.regiao, c.pais].filter(Boolean).join(", "), lat: c.lat, lon: c.lon, distancia: 30000}));
    } catch {
      recado = "A busca de cidades não respondeu.";
    }
    if (minha === buscaAtual) listar([...perto, ...cidades], recado || (perto.length + cidades.length ? "" : "Nada encontrado. Para uma rua, aproxime o mapa da região dela."));
  }
  campo.oninput = () => {
    clearTimeout(esperaBusca);
    buscaAtual++;
    const texto = campo.value.trim();
    if (texto.length < 2) return listar([]);
    esperaBusca = setTimeout(() => procurar(texto), 300);
  };
  $("busca-relevo").onsubmit = evento => {
    evento.preventDefault();
    achados.querySelector("button")?.click();
  };
  $("busca-relevo").addEventListener("keydown", evento => {
    const botoes = [...achados.querySelectorAll("button")], i = botoes.indexOf(document.activeElement);
    if (evento.key === "Escape" && !achados.hidden) {
      evento.preventDefault();
      evento.stopPropagation();
      buscaAtual++;
      listar([]);
      campo.focus();
    } else if (evento.key === "ArrowDown" && botoes.length) {
      evento.preventDefault();
      botoes[Math.min(i + 1, botoes.length - 1)].focus();
    } else if (evento.key === "ArrowUp" && i >= 0) {
      evento.preventDefault();
      (botoes[i - 1] || campo).focus();
    }
  });
  tela.addEventListener("pointerdown", () => { buscaAtual++; listar([]); });

  for (const botao of document.querySelectorAll("[data-altura]")) botao.onclick = () => {
    ampliacao = +botao.dataset.altura;
    $("ampliacao").textContent = ampliacao === 1 ? "Relevo sem ampliação" : `Relevo ampliado ${ampliacao}×`;
    for (const b of document.querySelectorAll("[data-altura]")) b.setAttribute("aria-pressed", b === botao);
    pedir();
  };
  $("ver-2d").onclick = () => {
    tema.mostrarMapa();
    document.querySelector('button[data-camada="calor"]').click();
  };
  const dialogo = $("tela-relevo"), ampliar = $("ampliar-relevo");
  function tamanho(aberto) {
    ampliar.title = aberto ? "Restaurar relevo" : "Ampliar relevo";
    ampliar.setAttribute("aria-label", ampliar.title);
    ampliar.replaceChildren(icone(aberto ? "reduzir" : "expandir"));
    ampliar.focus({preventScroll: true});
    pedir();
  }
  ampliar.onclick = () => {
    if (dialogo.open) return dialogo.close();
    dialogo.append($("vista-relevo"));
    dialogo.showModal();
    tamanho(true);
  };
  dialogo.onclose = () => {
    $("lugar-mapa").append($("vista-relevo"));
    tamanho(false);
  };
  new ResizeObserver(pedir).observe(cena);
  addEventListener("online", tentar);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) reproduzir(false);
  });

  if (matchMedia("(pointer: coarse)").matches) {
    $("gesto-relevo").textContent = "Um dedo move · Pinça aproxima e gira · Dois dedos para cima ou para baixo inclinam";
  }
  const aceita = iniciarGl();
  if (!aceita) mensagem("Este aparelho não aceita o relevo 3D.", true);

  return {
    idade,
    remarcar: atualizarTela,
    exibir(ativa) {
      visivel = ativa;
      if (!ativa) reproduzir(false);
      calor.ouvir(receber, ativa);
      if (ativa && aceita) {
        if (!janela && !carregando) abrirJanela();
        else agendar();
        if (janela?.faltam.length) tentar();
        pedir();
      }
    }
  };
}
