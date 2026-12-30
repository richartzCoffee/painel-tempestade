"use strict";

// Ruas e nomes do OpenStreetMap, no formato Mapbox Vector Tile. As posições saem em Mercator, de 0 a 1.
function lerRuas(bytes, z, tx, ty) {
  const texto = new TextDecoder(), dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  function varint(c) {
    let r = 0, f = 1, b;
    do {
      if (c.p >= c.fim) throw new Error("Bloco incompleto");
      b = bytes[c.p++];
      r += (b & 127) * f;
      f *= 128;
    } while (b > 127);
    return r;
  }
  function campos(p, fim, usar) {
    const c = {p, fim};
    while (c.p < fim) {
      const chave = varint(c), tipo = chave & 7;
      let valor = null, a = c.p;
      if (tipo === 0) valor = varint(c);
      else if (tipo === 2) { const n = varint(c); a = c.p; c.p += n; }
      else c.p += tipo === 5 ? 4 : 8;
      if (c.p > fim) throw new Error("Bloco incompleto");
      usar(Math.floor(chave / 8), valor, a, c.p, tipo);
    }
  }
  const saida = {lugares: [], nomes: [], vias: [], aguas: []}, n = 2 ** z;
  const destino = {place: "lugares", transportation_name: "nomes", transportation: "vias", water: "aguas"};

  function camada(p, fim) {
    let nome = "", extensao = 4096;
    const feicoes = [], chaves = [], valores = [];
    campos(p, fim, (campo, valor, a, b) => {
      if (campo === 1) nome = texto.decode(bytes.subarray(a, b));
      else if (campo === 2) feicoes.push([a, b]);
      else if (campo === 3) chaves.push(texto.decode(bytes.subarray(a, b)));
      else if (campo === 4) {
        let v = null;
        campos(a, b, (c, inteiro, i, f, tipo) => {
          v = c === 1 ? texto.decode(bytes.subarray(i, f)) : tipo === 5 ? dv.getFloat32(i, true) :
            tipo === 1 ? dv.getFloat64(i, true) : inteiro;
        });
        valores.push(v);
      } else if (campo === 5) extensao = valor;
    });
    const lista = saida[destino[nome]];
    if (!lista) return;
    for (const [a, b] of feicoes) {
      const dados = {}, linhas = [];
      let tipo = 0, geometria;
      campos(a, b, (campo, valor, i, f) => {
        if (campo === 2) {
          const c = {p: i, fim: f};
          while (c.p < f) { const k = varint(c); dados[chaves[k]] = valores[varint(c)]; }
        } else if (campo === 3) tipo = valor;
        else if (campo === 4) geometria = {p: i, fim: f};
      });
      const rotulo = dados["name:pt"] || dados.name;
      const agua = nome === "water";
      if (!geometria || (agua ? tipo !== 3 || dados.class === "swimming_pool" :
        (tipo !== 2 && nome !== "place") || (nome !== "transportation" && !rotulo))) continue;
      let x = 0, y = 0, linha;
      const passo = () => { const v = varint(geometria); return v % 2 ? -(v + 1) / 2 : v / 2; };
      while (geometria.p < geometria.fim) {
        const comando = varint(geometria), vezes = comando >> 3;
        if ((comando & 7) === 7) continue;
        for (let i = 0; i < vezes; i++) {
          x += passo();
          y += passo();
          if ((comando & 7) === 1) linhas.push(linha = []);
          linha.push((tx + x / extensao) / n, (ty + y / extensao) / n);
        }
      }
      if (agua) lista.push(linhas);
      else if (nome === "place") {
        const [mx, my] = linhas[0];
        // A borda de cada bloco repete lugares do vizinho.
        if (mx >= tx / n && mx < (tx + 1) / n && my >= ty / n && my < (ty + 1) / n) {
          lista.push({nome: rotulo, classe: dados.class, ordem: dados.rank || 99, x: mx, y: my});
        }
      } else for (const pontos of linhas) if (pontos.length > 3) lista.push({nome: rotulo, classe: dados.class, pontos});
    }
  }
  campos(0, bytes.length, (campo, _, a, b) => { if (campo === 3) camada(a, b); });
  return saida;
}

// Do que fica por baixo ao que fica por cima. Largura em metros e mínima em pixels da imagem.
const viasDesenhadas = [
  ["service", 4, .5, .35], ["minor", 7, .9, .6], ["tertiary", 10, 1.4, .8], ["secondary", 12, 1.7, .9],
  ["primary", 15, 2.1, .95], ["trunk", 18, 2.5, 1], ["motorway", 22, 2.9, 1]
];

function desenharRuas(ctx, blocos, {x0, y0, k, lado}) {
  const T = ctx.canvas.width, escala = T / lado;
  ctx.clearRect(0, 0, T, T);
  ctx.lineCap = ctx.lineJoin = "round";
  for (const [classe, metros, minimo, forca] of viasDesenhadas) {
    const caminho = new Path2D();
    let tem = false;
    for (const bloco of blocos) for (const via of bloco.vias) {
      if (via.classe !== classe) continue;
      tem = true;
      for (let i = 0; i < via.pontos.length; i += 2) {
        const x = ((via.pontos[i] - x0) * k + lado / 2) * escala, y = ((via.pontos[i + 1] - y0) * k + lado / 2) * escala;
        if (i) caminho.lineTo(x, y);
        else caminho.moveTo(x, y);
      }
    }
    if (!tem) continue;
    const largura = Math.max(minimo, metros * escala);
    ctx.strokeStyle = `rgba(15,15,15,${forca * .55})`;
    ctx.lineWidth = largura + 1.6;
    ctx.stroke(caminho);
    ctx.strokeStyle = `rgba(255,255,255,${forca})`;
    ctx.lineWidth = largura;
    ctx.stroke(caminho);
  }
}

// Mar, rios e lagoas. Os anéis internos giram ao contrário: são ilhas e ficam de fora.
function desenharAguas(ctx, blocos, {x0, y0, k, lado}) {
  const T = ctx.canvas.width, escala = T / lado;
  ctx.clearRect(0, 0, T, T);
  ctx.fillStyle = "#fff";
  for (const bloco of blocos) for (const aneis of bloco.aguas) {
    ctx.beginPath();
    for (const pontos of aneis) for (let i = 0; i < pontos.length; i += 2) {
      const x = ((pontos[i] - x0) * k + lado / 2) * escala, y = ((pontos[i + 1] - y0) * k + lado / 2) * escala;
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.fill();
  }
}

// Direção e lugar do nome de uma via: o meio dela, entre 1/4 e 3/4 do comprimento.
function eixoDaVia(pontos) {
  const trechos = [];
  let total = 0;
  for (let i = 2; i < pontos.length; i += 2) {
    const d = Math.hypot(pontos[i] - pontos[i - 2], pontos[i + 1] - pontos[i - 1]);
    trechos.push(d);
    total += d;
  }
  const em = alvo => {
    for (let i = 0; i < trechos.length; i++) {
      if (alvo > trechos[i] && i < trechos.length - 1) { alvo -= trechos[i]; continue; }
      const t = trechos[i] ? alvo / trechos[i] : 0, a = 2 * i;
      return [pontos[a] + (pontos[a + 2] - pontos[a]) * t, pontos[a + 1] + (pontos[a + 3] - pontos[a + 1]) * t];
    }
  };
  if (!total) return null;
  const [ax, ay] = em(total * .25), [bx, by] = em(total * .75), [x, y] = em(total * .5), d = Math.hypot(bx - ax, by - ay);
  return d ? {x, y, dx: (bx - ax) / d, dy: (by - ay) / d, total} : null;
}
