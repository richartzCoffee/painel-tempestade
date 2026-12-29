"use strict";

// Medidor de risco, condições previstas para agora e picos por dia.

const nomes = ["Baixo", "Atenção", "Alto", "Muito alto"];
const simbolos = ["baixo", "atencao", "alto", "muito"];
const faixas = ["0–24", "25–49", "50–74", "75–100"];
const nivel = r => r >= 75 ? 3 : r >= 50 ? 2 : r >= 25 ? 1 : 0;

function selo(r, faixa = false) {
  const n = nivel(r);
  const no = elemento("span", null, "selo n" + n);
  no.append(icone(simbolos[n]), elemento("span", nomes[n] + (faixa ? " " + faixas[n] : "")));
  return no;
}

// Escala de 250 graus. Os traços e a agulha só animam opacidade e rotação.
function criarEscala() {
  const svg = $("escala");
  const angulo = r => -125 + r * 2.5;
  const girar = r => `rotate(${angulo(r)} 160 139)`;
  const posicao = (r, raio) => {
    const rad = angulo(r) * Math.PI / 180;
    return {x: 160 + raio * Math.sin(rad), y: 139 - raio * Math.cos(rad)};
  };
  const marcas = [];
  for (let i = 0; i <= 100; i++) {
    const longa = i % 5 === 0;
    vetor(svg, "path", {
      d: longa ? "M160 9v10" : "M160 11v5", transform: girar(i),
      stroke: longa ? "#82a9c6" : "#3d5775", "stroke-width": longa ? 1.8 : 1
    });
    if (i % 25 === 0) vetor(svg, "text", posicao(i, 143), i).setAttribute("dy", 5);
    if (i % 2 || i === 100) continue;
    const arco = {d: "M160 25v14", transform: girar(i + 1), "stroke-width": 7.3};
    vetor(svg, "path", {...arco, stroke: "#26364b"});
    const cor = i < 76 ? `hsl(${184 + i * 1.82} 100% 68%)` : "var(--vermelho)";
    const marca = vetor(svg, "path", {...arco, stroke: cor, opacity: 0});
    marcas.push(marca);
  }
  const ponteiro = vetor(svg, "g", {id: "ponteiro", opacity: 0});
  vetor(ponteiro, "path", {d: "M158 21h4v22h-4Z M154 48h12l-6 8Z", fill: "white"});
  let anterior = null;
  return r => {
    if (r === anterior) return;
    for (const [i, marca] of marcas.entries()) {
      const atraso = (r > anterior ? i : 49 - i) * 10;
      marca.style.transition = `opacity 150ms linear ${atraso}ms`;
      marca.style.opacity = Number(i * 2 < r);
    }
    ponteiro.style.transition = "transform 500ms ease-out";
    ponteiro.style.transform = `rotate(${angulo(r)}deg)`;
    ponteiro.style.opacity = Number(r != null);
    anterior = r;
  };
}

const marcar = criarEscala();

function direcao(dir) {
  if (dir == null) return "–";
  const ponto = ["N", "NE", "L", "SE", "S", "SO", "O", "NO"][Math.round(dir / 45) % 8];
  return `${ponto} · ${numero(dir)}°`;
}

function bussola(dir, prefixo = "") {
  $(prefixo + "origem").textContent = dir == null ? "Vento" : "Vento de " + direcao(dir);
  const agulha = $(prefixo + "agulha");
  agulha.setAttribute("transform", `rotate(${dir ?? 0} 16 16)`);
  agulha.setAttribute("opacity", Number(dir != null));
}

function listarMotivos(id, motivos) {
  $(id).replaceChildren(...(motivos || []).map(m => elemento("li", m)));
}

function riscoAtual(h) {
  const r = h?.risco;
  const painel = document.querySelector(".risco");
  painel.className = "painel risco" + (h ? " n" + nivel(r) : "");
  painel.style.setProperty("--intensidade", (r || 0) / 290);
  $("hora-risco").textContent = h ? hora(h.hora) : "--:--";
  $("subtitulo-risco").textContent = (h ? `Previsão para as ${hora(h.hora).slice(0, 2)}h` : "Previsão") + " · modelo Open-Meteo";
  document.querySelector(".assunto").hidden = !h;
  listarMotivos("motivos", h ? h.motivos : ["Sem previsão para esta hora."]);
  $("indice").textContent = numero(r);
  $("nivel").replaceChildren(h ? selo(r) : elemento("span", "Sem previsão"));
  marcar(r ?? null);

  bussola(h?.wind_direction_10m);
  const medidas = [
    ["temperatura", h?.temperature_2m, "°C", 1],
    ["umidade", h?.relative_humidity_2m, "%"],
    ["vento", h?.wind_speed_10m, "km/h", 1],
    ["rajada", h?.wind_gusts_10m, "km/h", 1],
    ["chance", h?.precipitation_probability, "%"],
    ["volume", h?.precipitation, "mm", 1],
    ["pressao", h?.pressure_msl, "hPa", 1],
    ["cape", h?.cape, "J/kg"]
  ];
  for (const campo of medidas) medida(...campo);
}

function picos(horas) {
  const dias = new Map();
  for (const h of horas) {
    const data = h.hora.slice(0, 10);
    if (!dias.has(data)) dias.set(data, []);
    dias.get(data).push(h);
  }
  const ajudaPicos = $("picos").querySelector(".info") || botaoInfo("picos");
  const focado = document.activeElement === ajudaPicos;
  $("picos").replaceChildren();
  for (const [i, grupo] of [...dias.values()].slice(0, 3).entries()) {
    const pico = grupo.reduce((a, b) => a.risco >= b.risco ? a : b);
    const ficha = elemento("article", null, "painel pico n" + nivel(pico.risco));
    const info = elemento("div");
    const titulo = ["Pico de hoje", "Pico de amanhã", "Pico de " + dia(pico.hora)][i];
    const instante = elemento("p");
    instante.append(icone("hora"), elemento("time", hora(pico.hora)), elemento("span", "tempestade"));
    info.append(elemento("h3", titulo), instante);
    if (!i) info.querySelector("h3").append(ajudaPicos);
    ficha.append(info);
    const linha = vetor(ficha, "svg", {viewBox: "0 0 140 56", preserveAspectRatio: "none", "aria-hidden": true});
    const cor = vetor(linha, "linearGradient", {id: "dia" + i, x1: 0, x2: 0, y1: 0, y2: 1});
    vetor(cor, "stop", {offset: 0, "stop-color": "currentColor", "stop-opacity": .35});
    vetor(cor, "stop", {offset: 1, "stop-color": "currentColor", "stop-opacity": 0});
    const x = j => 4 + j * 132 / Math.max(1, grupo.length - 1);
    const y = h => 51 - h.risco * .47;
    const curva = grupo.map((h, j) => `${x(j)},${y(h)}`).join(" ");
    vetor(linha, "polygon", {points: `4,56 ${curva} ${x(grupo.length - 1)},56`, fill: `url(#dia${i})`});
    vetor(linha, "polyline", {points: curva, stroke: "currentColor", fill: "none", "stroke-width": 2, "stroke-linejoin": "round"});
    vetor(linha, "circle", {cx: x(grupo.indexOf(pico)), cy: y(pico), r: 3.4, fill: "currentColor", stroke: "white"});
    const valor = elemento("div", null, "maxima");
    valor.append(elemento("strong", numero(pico.risco)), selo(pico.risco));
    ficha.append(valor);
    $("picos").append(ficha);
  }
  if (focado && ajudaPicos.isConnected) ajudaPicos.focus({preventScroll: true});
}
