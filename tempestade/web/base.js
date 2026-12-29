"use strict";

// Funções comuns, sem estado da página. Os arquivos são scripts clássicos carregados na
// ordem de index.html: cada um usa o que os anteriores definem.

const $ = id => document.getElementById(id);
const SVG = "http://www.w3.org/2000/svg";
const MINUTO = 60000;
const DIA = 1440 * MINUTO;
const reduzido = matchMedia("(prefers-reduced-motion: reduce)");

const numero = (v, casas = 0) => v == null ? "–" : v.toLocaleString("pt-BR", {maximumFractionDigits: casas});
const hora = t => t.slice(11, 16);
const dia = t => t.slice(8, 10) + "/" + t.slice(5, 7);
const dataHora = t => dia(t) + " às " + hora(t);

function elemento(tag, texto, classe) {
  const no = document.createElement(tag);
  if (texto != null) no.textContent = texto;
  if (classe) no.className = classe;
  return no;
}

function vetor(pai, tag, atributos, texto) {
  const no = document.createElementNS(SVG, tag);
  for (const [nome, valor] of Object.entries(atributos)) no.setAttribute(nome, valor);
  if (texto != null) no.textContent = texto;
  pai.append(no);
  return no;
}

function icone(nome) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "icone");
  svg.setAttribute("aria-hidden", "true");
  vetor(svg, "use", {href: "#i-" + nome});
  return svg;
}

function aviso(id, texto) {
  $(id).hidden = !texto;
  $(id).textContent = texto;
}

async function obter(url, opcoes = {}, limite = 12000) {
  const controle = new AbortController();
  const tempo = setTimeout(() => controle.abort(), limite);
  try {
    const res = await fetch(url, {...opcoes, signal: controle.signal});
    const dados = await res.json();
    if (!res.ok) throw new Error(dados.erro || "Falha na consulta");
    return dados;
  } finally {
    clearTimeout(tempo);
  }
}

function enviar(url, corpo, tipo = "application/json") {
  return obter(url, {
    method: "POST", headers: {"Content-Type": tipo},
    body: typeof corpo === "string" ? corpo : JSON.stringify(corpo)
  }, 45000);
}

function medida(id, valor, unidade, casas) {
  $(id).textContent = numero(valor, casas);
  if (unidade) $(id).append(elemento("span", unidade));
}

function preencher(input) {
  const percentual = input.max > 0 ? 100 * input.value / input.max : 0;
  input.style.setProperty("--preenchido", percentual + "%");
}

function tabela(id, titulos, linhas) {
  const tab = $(id);
  // A atualização das linhas não deve tirar o foco da ajuda no cabeçalho.
  if (!tab.tHead) {
    const cab = tab.createTHead().insertRow();
    for (const coluna of titulos) {
      const [titulo, ajuda] = Array.isArray(coluna) ? coluna : [coluna];
      const th = elemento("th", titulo);
      th.scope = "col";
      if (ajuda) th.append(botaoInfo(ajuda));
      cab.append(th);
    }
  }
  const corpo = tab.tBodies[0] || tab.createTBody();
  corpo.replaceChildren();
  for (const valores of linhas) {
    const linha = corpo.insertRow();
    const chave = elemento("th", valores[0]);
    chave.scope = "row";
    linha.append(chave);
    for (const valor of valores.slice(1)) {
      const celula = linha.insertCell();
      if (valor instanceof Node) celula.append(valor);
      else celula.textContent = valor;
    }
  }
}

function lerGuardado(chave) {
  try {
    return JSON.parse(localStorage.getItem(chave));
  } catch {
    return null;
  }
}

function guardar(chave, valor) {
  try {
    if (valor == null) localStorage.removeItem(chave);
    else localStorage.setItem(chave, JSON.stringify(valor));
  } catch { /* Sem armazenamento, a escolha vale pelo endereço. */ }
}
