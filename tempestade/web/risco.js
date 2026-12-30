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

// A seta distingue o índice zero de uma previsão indisponível.
function criarEscala() {
  const svg = $("escala");
  const ponteiro = $("ponteiro");
  const angulo = r => -125 + r * 2.5;
  const girar = r => `rotate(${angulo(r)} 152 139)`;
  const marcas = [];
  for (let i = 0; i <= 100; i += 5) {
    vetor(svg, "path", {d: "M152 45v5", transform: girar(i), class: "divisao"});
    if (i % 25 === 0) {
      const rad = angulo(i) * Math.PI / 180;
      vetor(svg, "text", {x: 152 + 129 * Math.sin(rad), y: 144 - 129 * Math.cos(rad)}, i);
    }
  }
  for (let i = 0; i < 100; i++) {
    marcas.push(vetor(svg, "path", {
      d: "M152 28v12", transform: girar(i + .5), class: "traco n" + nivel(i)
    }));
  }
  return r => {
    marcas.forEach((marca, i) => marca.classList.toggle("aceso", i < r));
    ponteiro.setAttribute("opacity", Number(r != null));
    ponteiro.setAttribute("transform", girar(r ?? 0));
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
  $("risco").className = "painel risco" + (h ? " n" + nivel(r) : "");
  $("hora-risco").textContent = $("hora-condicoes").textContent = h ? hora(h.hora) : "--:--";
  $("risco-agora").replaceChildren(...(h ? [elemento("strong", numero(r)), selo(r)] : ["Sem previsão"]));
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
    instante.append(icone("hora"), elemento("time", hora(pico.hora)));
    const cabecalho = elemento("h3", titulo);
    cabecalho.prepend(icone("calendario"));
    if (!i) cabecalho.append(ajudaPicos);
    info.append(cabecalho, instante);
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
    vetor(linha, "circle", {cx: x(grupo.indexOf(pico)), cy: y(pico), r: 3.4, fill: "currentColor", stroke: "var(--texto)"});
    const valor = elemento("div", null, "maxima");
    valor.append(elemento("strong", numero(pico.risco)), selo(pico.risco));
    ficha.append(valor);
    $("picos").append(ficha);
  }
  if (focado && ajudaPicos.isConnected) ajudaPicos.focus({preventScroll: true});
}
