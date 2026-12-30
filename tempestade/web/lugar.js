"use strict";

// Região configurada no servidor, a mesma para todos os aparelhos. A troca recarrega a página:
// nenhum dado, camada ou resposta atrasada da região anterior se mistura à nova.

const BRASILIA = "America/Sao_Paulo";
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

// Tudo que vem do armazenamento ou da busca passa por aqui.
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
const lugar = lugarValido(JSON.parse(document.querySelector("meta[name=lugar-monitorado]").content));

const mesmoLugar = (a, b) => Math.abs(a.lat - b.lat) < .02 && Math.abs(a.lon - b.lon) < .02;

function lerRecentes() {
  const lista = lerGuardado(CHAVE_RECENTES);
  return (Array.isArray(lista) ? lista : []).map(lugarValido).filter(Boolean).slice(0, 6);
}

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

// Vale para todos os aparelhos: o servidor passa a buscar dados só da região nova.
async function irPara(l) {
  const {nome, regiao, pais, lat, lon, fuso} = l;
  await enviar("/api/local", {nome, regiao, pais, lat, lon, fuso});
  guardar(CHAVE_RECENTES, [lugar, ...lerRecentes().filter(r => !mesmoLugar(r, lugar) && !mesmoLugar(r, l))].slice(0, 6));
  location.reload();
}

const graus = (v, positivo, negativo) =>
  Math.abs(v).toFixed(2).replace(".", ",") + "° " + (v < 0 ? negativo : positivo);

const descreverPonto = (lat, lon) => graus(lat, "N", "S") + ", " + graus(lon, "L", "O");

let horario, calendario, relogio, dataCurta;
{
  const timeZone = lugar.fuso || undefined;
  horario = new Intl.DateTimeFormat("pt-BR", {timeZone, hour: "2-digit", minute: "2-digit"});
  calendario = new Intl.DateTimeFormat("pt-BR", {timeZone, day: "2-digit", month: "short", year: "numeric"});
  relogio = new Intl.DateTimeFormat("pt-BR", {timeZone, timeStyle: "medium"});
  dataCurta = new Intl.DateTimeFormat("pt-BR", {timeZone, dateStyle: "short", timeStyle: "short"});
  $("nota-fuso").textContent = $("guia-fuso").textContent =
    lugar.fuso === BRASILIA ? "Horários de Brasília" : "Horários de " + lugar.nome;
}

// Hora de relógio do lugar, no mesmo formato das horas da previsão.
const horaDoLugar = instante =>
  new Date(instante).toLocaleString("sv-SE", {timeZone: lugar.fuso || BRASILIA}).replace(" ", "T");

// Textos fixos da página que citam o lugar.
function rotularLugar() {
  const nome = lugar.nome;
  document.title = "Tempestade · Risco de tempestade em " + nome;
  $("local").textContent = nome;
  $("abrir-lugar").title = "Trocar de região · " + [nome, lugar.regiao].filter(Boolean).join(", ");
  $("mapa").setAttribute("aria-label", `Mapa de ${nome} e região. Use as setas para mover e as teclas mais e menos para alterar o zoom.`);
  $("relogio").setAttribute("aria-label", "Hora de " + nome);
  $("relogio").title = "Hora local de " + nome;
  $("centralizar").title = "Centralizar em " + nome;
  $("centralizar").setAttribute("aria-label", "Centralizar em " + nome);
  $("simbolo-lugar").textContent = nome;
  $("emergencia").hidden = !noBrasil();
  $("emergencia-exterior").hidden = noBrasil();
  $("titulo-24h").textContent = nome + " · Últimas 24 h";
  rotularSatelite();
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
