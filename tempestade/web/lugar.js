"use strict";

// Lugar exibido neste aparelho. A troca recarrega a página: nenhum dado, camada ou
// resposta atrasada do lugar anterior sobrevive para se misturar ao novo.

const BRASILIA = "America/Sao_Paulo";
const CHAVE_LUGAR = "tempestade.lugar";
const CHAVE_RECENTES = "tempestade.recentes";

const FUSOS_BR = new Set(["Sao_Paulo", "Bahia", "Fortaleza", "Recife", "Belem", "Maceio", "Araguaina", "Manaus",
  "Cuiaba", "Campo_Grande", "Porto_Velho", "Boa_Vista", "Rio_Branco", "Eirunepe", "Santarem", "Noronha"]
  .map(f => "America/" + f));

function fusoValido(nome) {
  if (typeof nome !== "string" || !nome || nome.length > 64) return "";
  try {
    new Intl.DateTimeFormat("pt-BR", {timeZone: nome});
    return nome;
  } catch {
    return "";
  }
}

// Tudo que vem do endereço, do armazenamento ou da busca passa por aqui.
function lugarValido(v) {
  if (!v || typeof v !== "object") return null;
  const {lat, lon} = v;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  // Sem caracteres de controle nem marcas que invertem o sentido do texto.
  const texto = (t, max) => typeof t === "string" ?
    t.replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, max) : "";
  const nome = texto(v.nome, 80);
  if (!nome) return null;
  return {
    nome, regiao: texto(v.regiao, 120), lat: Math.round(lat * 1000) / 1000, lon: Math.round(lon * 1000) / 1000,
    fuso: fusoValido(v.fuso), pais: /^[A-Z]{2}$/.test(v.pais) ? v.pais : ""
  };
}

// O servidor escreve na página o lugar que ele acompanha e grava no banco.
const MONITORADO = lugarValido(JSON.parse(document.querySelector("meta[name=lugar-monitorado]").content));

const mesmoLugar = (a, b) => Math.abs(a.lat - b.lat) < .02 && Math.abs(a.lon - b.lon) < .02;

function lugarDoEndereco() {
  const partes = /^#(-?\d{1,3}(?:\.\d{1,8})?),(-?\d{1,3}(?:\.\d{1,8})?),(.{1,400})$/.exec(location.hash);
  if (!partes) return null;
  try {
    return lugarValido({lat: +partes[1], lon: +partes[2], nome: decodeURIComponent(partes[3])});
  } catch {
    return null;
  }
}

function lerRecentes() {
  const lista = lerGuardado(CHAVE_RECENTES);
  return (Array.isArray(lista) ? lista : []).map(lugarValido).filter(Boolean).slice(0, 6);
}

const lugar = (() => {
  const guardado = lugarValido(lerGuardado(CHAVE_LUGAR));
  let escolhido = lugarDoEndereco() || guardado || MONITORADO;
  // O endereço não traz fuso nem país. Aproveitar os que já foram descobertos.
  const conhecido = [guardado, ...lerRecentes()].find(l => l && mesmoLugar(l, escolhido));
  if (conhecido) escolhido = {...escolhido, regiao: conhecido.regiao, fuso: conhecido.fuso, pais: conhecido.pais};
  return mesmoLugar(escolhido, MONITORADO) ? {...MONITORADO, monitorado: true} : {...escolhido, monitorado: false};
})();

// Enquanto país e fuso são desconhecidos, não afirmar que o lugar fica no exterior.
const noBrasil = () => lugar.pais ? lugar.pais === "BR" : !lugar.fuso || FUSOS_BR.has(lugar.fuso);

// Cobertura útil de cada satélite. Fora dela, estas fontes não têm imagem.
const satelite = (() => {
  const {lat, lon} = lugar;
  if (Math.abs(lat) > 65) return null;
  if (lon >= -120 && lon <= -15) return {id: "leste", nome: "GOES-East"};
  if (lon < -120) return {id: "oeste", nome: "GOES-West"};
  if (lon >= 80) return {id: "himawari", nome: "Himawari", semCor: true};
  return null;
})();

function gravarLugar(l) {
  const {nome, regiao, lat, lon, fuso, pais} = l;
  const dados = {nome, regiao, lat, lon, fuso, pais};
  guardar(CHAVE_LUGAR, dados);
  guardar(CHAVE_RECENTES, [dados, ...lerRecentes().filter(r => !mesmoLugar(r, dados))].slice(0, 6));
}

function irPara(l) {
  const base = location.pathname + location.search;
  if (mesmoLugar(l, MONITORADO)) {
    guardar(CHAVE_LUGAR, null);
    history.replaceState(null, "", base);
  } else {
    gravarLugar(l);
    history.replaceState(null, "", `${base}#${l.lat},${l.lon},${encodeURIComponent(l.nome)}`);
  }
  location.reload();
}

// Passa a coletar no banco o lugar que está na tela.
async function monitorarLugar() {
  const {nome, regiao, pais, lat, lon, fuso} = lugar;
  await enviar("/api/local", {nome, regiao, pais, lat, lon, fuso});
  guardar(CHAVE_LUGAR, null);
  history.replaceState(null, "", location.pathname);
  location.reload();
}

const graus = (v, positivo, negativo) =>
  Math.abs(v).toFixed(2).replace(".", ",") + "° " + (v < 0 ? negativo : positivo);

const descreverPonto = (lat, lon) => graus(lat, "N", "S") + ", " + graus(lon, "L", "O");

let horario, calendario, relogio, dataCurta;
// Num ponto sem cidade, o fuso só é conhecido na primeira resposta do servidor.
function usarFuso(nome) {
  const timeZone = nome || undefined;
  horario = new Intl.DateTimeFormat("pt-BR", {timeZone, hour: "2-digit", minute: "2-digit"});
  calendario = new Intl.DateTimeFormat("pt-BR", {timeZone, day: "2-digit", month: "short", year: "numeric"});
  relogio = new Intl.DateTimeFormat("pt-BR", {timeZone, timeStyle: "medium"});
  dataCurta = new Intl.DateTimeFormat("pt-BR", {timeZone, dateStyle: "short", timeStyle: "short"});
  const texto = nome === BRASILIA ? "Horários de Brasília" : "Horários de " + lugar.nome;
  $("nota-fuso").textContent = $("guia-fuso").textContent = texto;
}
usarFuso(lugar.fuso);

// Hora de relógio do lugar, no mesmo formato das horas da previsão.
const horaDoLugar = instante =>
  new Date(instante).toLocaleString("sv-SE", {timeZone: lugar.fuso || BRASILIA}).replace(" ", "T");

// Textos fixos da página que citam o lugar.
function rotularLugar() {
  const nome = lugar.nome;
  document.title = "Tempestade · Risco de tempestade em " + nome;
  $("local").textContent = nome;
  $("abrir-lugar").title = "Trocar de lugar · " + [nome, lugar.regiao].filter(Boolean).join(", ");
  $("mapa").setAttribute("aria-label", `Mapa de ${nome} e região. Use as setas para mover e as teclas mais e menos para alterar o zoom.`);
  $("relogio").setAttribute("aria-label", "Hora de " + nome);
  $("centralizar").title = "Centralizar em " + nome;
  $("centralizar").setAttribute("aria-label", "Centralizar em " + nome);
  $("simbolo-lugar").textContent = nome;
  $("emergencia").hidden = !noBrasil();
  $("emergencia-exterior").hidden = noBrasil();
  $("titulo-24h").textContent = nome + " · Últimas 24 h";
  for (const no of document.querySelectorAll("[data-nome-monitorado]")) no.textContent = MONITORADO.nome;
  if (!lugar.monitorado) rotularOutroLugar();
  rotularSatelite();
}

function rotularOutroLugar() {
  $("outro-lugar").hidden = false;
  $("nome-outro").textContent = [lugar.nome, lugar.regiao].filter(Boolean).join(", ");
  $("painel-medicoes").hidden = true;
  $("ajuda-series").hidden = true;
  $("estado-series").textContent = "Os gráficos das últimas 24 horas existem só para " + MONITORADO.nome + ", o lugar monitorado.";
}

function rotularSatelite() {
  for (const [camada, motivo] of [
    ["geocolor", !satelite ? "Sem satélite para esta região nestas fontes" :
      satelite.semCor ? "O satélite Himawari só tem infravermelho nesta fonte" : ""],
    ["infravermelho", satelite ? "" : "Sem satélite para esta região nestas fontes"]
  ]) {
    const botao = document.querySelector(`button[data-camada=${camada}]`);
    if (satelite) botao.title = botao.title.replace("GOES-East", satelite.nome);
    if (!motivo) continue;
    botao.disabled = true;
    botao.title = motivo;
    $("sem-satelite").textContent = !satelite ?
      "Nuvens e infravermelho desativados: as fontes usadas aqui não têm satélite sobre esta região. O radar continua disponível." :
      "Camada Nuvens desativada: o satélite Himawari, que cobre esta região, só tem infravermelho nesta fonte.";
    $("sem-satelite").hidden = false;
  }
}
