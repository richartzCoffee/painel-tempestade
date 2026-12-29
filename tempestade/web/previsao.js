"use strict";

// Curva das próximas 48 horas e tabela por hora.

let previsao = [];
const seletor = $("hora");
const grafico = $("curva");
const larguraEsquerda = 33;
const margemDireita = 12;
const larg = () => grafico.clientWidth - larguraEsquerda - margemDireita;
const px = i => larguraEsquerda + larg() * i / Math.max(1, previsao.length - 1);
const py = r => 12 + (grafico.clientHeight - 57) * (1 - r / 100);

function selecionarHora(indice) {
  const h = previsao[indice];
  if (!h) return;
  seletor.value = indice;
  const t = dia(h.hora) + " · " + hora(h.hora);
  seletor.setAttribute("aria-valuetext", `${t}, risco ${h.risco}, ${nomes[nivel(h.risco)]}`);
  $("anterior").disabled = indice === 0;
  $("proxima").disabled = indice === previsao.length - 1;
  $("cursor").setAttribute("transform", `translate(${px(indice)} 0)`);
  $("ponto").setAttribute("cy", py(h.risco));
  const risco = elemento("span");
  risco.append(elemento("strong", numero(h.risco)), selo(h.risco));
  $("detalhes").replaceChildren(elemento("strong", t), risco);
  listarMotivos("motivos-hora", h.motivos);
  for (const [nome, valor] of [
    ["Temperatura", numero(h.temperature_2m, 1) + " °C"],
    ["Chuva", numero(h.precipitation_probability) + "% · " + numero(h.precipitation, 1) + " mm"],
    ["Rajada", numero(h.wind_gusts_10m, 1) + " km/h"],
    ["CAPE", numero(h.cape) + " J/kg"]
  ]) {
    const campo = elemento("span", nome);
    campo.append(elemento("strong", valor));
    $("detalhes").append(campo);
  }
}

function desenharCurva() {
  if (!previsao.length || !grafico.clientWidth) return;
  grafico.replaceChildren();
  const fim = px(previsao.length - 1);
  for (const r of [0, 25, 50, 75, 100]) {
    vetor(grafico, "path", {d: `M${larguraEsquerda} ${py(r)}H${fim}`, class: "guia"});
    vetor(grafico, "text", {x: 26, y: py(r) + 4, "text-anchor": "end"}, r);
  }
  const grad = vetor(grafico, "linearGradient", {
    id: "gradiente", gradientUnits: "userSpaceOnUse", x1: 0, x2: 0, y1: py(0), y2: py(100)
  });
  for (const [offset, cor] of [[0, "#50f3ff"], [.3, "#4dbaff"], [.55, "#b278ff"], [.75, "#f97af8"], [1, "#ff647d"]]) {
    vetor(grad, "stop", {offset, "stop-color": cor});
  }
  const pontos = previsao.map((h, i) => `${px(i)},${py(h.risco)}`).join(" ");
  vetor(grafico, "polygon", {points: `${px(0)},${py(0)} ${pontos} ${fim},${py(0)}`, fill: "url(#gradiente)", opacity: .16});
  vetor(grafico, "polyline", {points: pontos, fill: "none", stroke: "url(#gradiente)", "stroke-width": 3, "stroke-linejoin": "round"});
  const passo = larg() < 500 ? 12 : larg() < 920 ? 6 : 3;
  previsao.forEach((h, i) => {
    const x = px(i);
    const hh = +hora(h.hora).slice(0, 2);
    vetor(grafico, "circle", {cx: x, cy: py(h.risco), r: 2, fill: "url(#gradiente)"});
    if (hh % passo === 0 && x + 16 < grafico.clientWidth) {
      vetor(grafico, "text", {x, y: py(0) + 22, "text-anchor": "middle"}, hh + "h");
      if (!hh) vetor(grafico, "text", {x, y: py(0) + 40, "text-anchor": "middle"}, dia(h.hora));
    }
  });
  const cursor = vetor(grafico, "g", {id: "cursor", "pointer-events": "none"});
  vetor(cursor, "path", {d: `M0 8V${py(0)}`, stroke: "white", "stroke-dasharray": "3 4"});
  vetor(cursor, "circle", {id: "ponto", cx: 0, r: 5, fill: "#0a1728", stroke: "white", "stroke-width": 2.5});
  selecionarHora(+seletor.value);
}

seletor.oninput = () => selecionarHora(+seletor.value);
seletor.onpointermove = e => {
  if (e.pointerType !== "mouse" || e.buttons) return;
  const porcentagem = (e.clientX - grafico.getBoundingClientRect().left - larguraEsquerda) / larg();
  const i = Math.round(Math.max(0, Math.min(1, porcentagem)) * (previsao.length - 1));
  if (i !== +seletor.value) selecionarHora(i);
};
$("anterior").onclick = () => selecionarHora(+seletor.value - 1);
$("proxima").onclick = () => selecionarHora(+seletor.value + 1);
new ResizeObserver(desenharCurva).observe(grafico);
$("niveis").append(...[0, 25, 50, 75].map(r => selo(r, true)));

function exibirPrevisao(horas, atual) {
  const selecionada = +seletor.value ? previsao[+seletor.value]?.hora : null;
  previsao = horas.slice(0, 48);
  riscoAtual(atual);
  picos(horas);
  $("picos").hidden = $("com-previsao").hidden = !horas.length;
  $("sem-previsao").hidden = Boolean(horas.length);
  if (!horas.length) return;
  seletor.max = previsao.length - 1;
  seletor.value = Math.max(0, previsao.findIndex(h => h.hora === selecionada));
  desenharCurva();
  tabela("tabela", ["Hora", "Risco", "Nível", "Temp. (°C)", "Umidade (%)", "Vento (km/h)", "Origem (°)",
    "Rajada (km/h)", "Pressão (hPa)", "Chance de chuva (%)", "Chuva (mm)",
    ["CAPE (J/kg)", "cape"], ["Índice de levantamento", "levantamento"]],
    previsao.map(h => [
      dia(h.hora) + " " + hora(h.hora), h.risco, selo(h.risco), numero(h.temperature_2m, 1),
      numero(h.relative_humidity_2m), numero(h.wind_speed_10m, 1), numero(h.wind_direction_10m),
      numero(h.wind_gusts_10m, 1), numero(h.pressure_msl, 1), numero(h.precipitation_probability),
      numero(h.precipitation, 1), numero(h.cape), numero(h.lifted_index, 1)
    ]));
}
