"use strict";

// Barras das próximas 48 horas e tabela por hora.

let previsao = [];
const seletor = $("hora");
const grafico = $("curva");
const larguraEsquerda = 33;
const margemDireita = 8;
const larg = () => grafico.clientWidth - larguraEsquerda - margemDireita;
const passoHora = () => larg() / previsao.length;
const px = i => larguraEsquerda + passoHora() * (i + .5);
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

function desenharBarras() {
  if (!previsao.length || !grafico.clientWidth) return;
  const barras = $("barras");
  barras.replaceChildren();
  const fim = grafico.clientWidth - margemDireita;
  for (const r of [0, 25, 50, 75, 100]) {
    vetor(barras, "path", {d: `M${larguraEsquerda} ${py(r)}H${fim}`, class: "guia"});
    vetor(barras, "text", {x: 26, y: py(r) + 4, "text-anchor": "end"}, r);
  }
  const passo = larg() < 500 ? 12 : larg() < 920 ? 6 : 3;
  const largura = Math.min(32, passoHora() * .74);
  previsao.forEach((h, i) => {
    const x = px(i);
    const altura = Math.max(2, py(0) - py(h.risco));
    vetor(barras, "rect", {
      x: x - largura / 2, y: py(0) - altura, width: largura, height: altura,
      rx: Math.min(2, largura / 4), class: "n" + nivel(h.risco)
    });
    const hh = +hora(h.hora).slice(0, 2);
    if (hh % passo === 0 && x + 16 < grafico.clientWidth) {
      vetor(barras, "text", {x, y: py(0) + 22, "text-anchor": "middle"}, hh + "h");
      if (!hh) vetor(barras, "text", {x, y: py(0) + 40, "text-anchor": "middle"}, dia(h.hora));
    }
  });
  $("cursor").querySelector("line").setAttribute("y2", py(0));
  // O centro do controle deslizante deve coincidir com o centro de cada barra.
  seletor.style.setProperty("--passo", passoHora() + "px");
  selecionarHora(+seletor.value);
}

seletor.oninput = () => selecionarHora(+seletor.value);
seletor.onpointermove = e => {
  if (e.pointerType !== "mouse" || e.buttons) return;
  const x = e.clientX - grafico.getBoundingClientRect().left - larguraEsquerda;
  const i = Math.max(0, Math.min(previsao.length - 1, Math.floor(x / passoHora())));
  if (i !== +seletor.value) selecionarHora(i);
};
$("anterior").onclick = () => selecionarHora(+seletor.value - 1);
$("proxima").onclick = () => selecionarHora(+seletor.value + 1);
new ResizeObserver(desenharBarras).observe(grafico);
$("niveis").append(...[0, 25, 50, 75].map(r => selo(r, true)));

function exibirPrevisao(horas, atual) {
  const selecionada = +seletor.value ? previsao[+seletor.value]?.hora : null;
  previsao = horas.slice(0, 48);
  riscoAtual(atual);
  tema.atualizarPrevisao(previsao, atual);
  picos(horas);
  $("picos").hidden = $("com-previsao").hidden = !horas.length;
  $("sem-previsao").hidden = Boolean(horas.length);
  if (!horas.length) return;
  seletor.max = previsao.length - 1;
  seletor.value = Math.max(0, previsao.findIndex(h => h.hora === selecionada));
  desenharBarras();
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
