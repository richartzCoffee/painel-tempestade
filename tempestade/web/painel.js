"use strict";

// Ponto de partida da página e atualização automática.

const CHAVE_INTERVALO = "tempestade.intervalo";
const HORA = 60 * MINUTO;
const ESPERA_FALHA = MINUTO;
const ESPERA_PENDENTE = 10000;

let painelMapa = null;
let coleta = null;      // Instante em que a previsão exibida foi coletada.
let desvioMs = -3 * HORA;
let ultimasHoras = [];
let desconectado = false;
let minutoAnterior = null;

const instanteDoLugar = t => Date.parse(t + "Z") - desvioMs;

function verificarEstado() {
  const semRede = !navigator.onLine;
  const horas = coleta ? Math.floor((Date.now() - coleta) / HORA) : 0;
  const atrasado = horas >= 3;
  $("sinal").className = "sinal " + (semRede || desconectado || atrasado ? "atraso" : coleta ? "ok" : "");
  aviso("conexao", semRede ? "Sem conexão com a internet. As imagens podem estar incompletas." :
    desconectado ? "Sem conexão com o servidor do painel." : "");
  aviso("defasagem", atrasado ? `Previsão desatualizada. A última coleta foi há ${horas} horas.` : "");
  painelMapa?.idade();
  observacoes.revisar();
  fontes.revisar();
}

function aprenderFuso(nome) {
  if (nome === lugar.fuso || !fusoValido(nome)) return;
  lugar.fuso = nome;
  usarFuso(nome);
  minutoAnterior = null;
  painelMapa?.remarcar();
  if (!lugar.monitorado) gravarLugar(lugar);
  $("emergencia").hidden = !noBrasil();
  $("emergencia-exterior").hidden = noBrasil();
}

function receberPrevisao(dados) {
  if (dados.fuso) {
    desvioMs = dados.desvio_utc_s * 1000;
    aprenderFuso(dados.fuso);
    coleta = instanteDoLugar(dados.atualizado);
    ultimasHoras = dados.horas;
  } else {
    // Sem resposta nova, manter na tela o que já veio deste mesmo lugar.
    ultimasHoras = ultimasHoras.filter(h => instanteDoLugar(h.hora) > Date.now() - HORA);
  }
  // Uma lacuna na primeira hora não transforma a previsão seguinte em risco atual.
  const primeira = ultimasHoras[0];
  const atual = primeira && instanteDoLugar(primeira.hora) <= Date.now() ? primeira : null;
  fontes.atualizar("previsao", {hora: coleta, falhou: Boolean(dados.fontes.previsao.erro) || !atual});
  $("quando").textContent = coleta ? "Previsão das " + horario.format(coleta) : "Aguardando previsão";
  $("quando").title = coleta ? calendario.format(coleta) : "";
  exibirPrevisao(ultimasHoras, atual);
}

// Devolve quanto esperar para repetir antes do intervalo normal, ou null.
async function buscarLugar() {
  try {
    const dados = await obter(`/api/lugar?lat=${lugar.lat}&lon=${lugar.lon}`, {}, 45000);
    desconectado = false;
    receberPrevisao(dados);
    observacoes.receber(dados);
    if (Object.values(dados.fontes).some(f => f.pendente)) return ESPERA_PENDENTE;
    return dados.fontes.previsao.erro ? ESPERA_FALHA : null;
  } catch {
    desconectado = true;
    fontes.atualizar("previsao", {falhou: true});
    observacoes.falhou();
    if (!coleta) $("quando").textContent = "Sem conexão";
    return ESPERA_FALHA;
  }
}

// Um único relógio para todas as fontes. O servidor guarda as respostas em cache, e por
// isso um intervalo curto aqui não aumenta as consultas às fontes de previsão e avisos.
function iniciarAtualizacao() {
  const seletor = $("intervalo");
  const situacao = $("proxima-busca");
  const botao = $("atualizar");
  const guardado = String(lerGuardado(CHAVE_INTERVALO) ?? "");
  if ([...seletor.options].some(o => o.value === guardado)) seletor.value = guardado;
  let ultima = null, proxima = 0, buscando = false;

  function agendar(espera) {
    const intervalo = seletor.value * MINUTO;
    if (!intervalo) {
      // Mesmo desligada, conclui a primeira carga quando uma fonte ainda responde.
      proxima = espera === ESPERA_PENDENTE ? Date.now() + espera : Infinity;
      return;
    }
    // Na virada da hora, a previsão da hora atual muda mesmo sem uma nova coleta.
    const viradaDaHora = HORA - (Date.now() + desvioMs) % HORA + 1000;
    proxima = Date.now() + Math.min(intervalo, viradaDaHora, espera ?? Infinity);
  }

  function mostrar() {
    const anterior = ultima ? "Atualizado às " + relogio.format(ultima) : "Primeira atualização";
    let texto = anterior;
    if (buscando) texto = "Atualizando…";
    else if (Number.isFinite(proxima)) {
      const s = Math.max(0, Math.ceil((proxima - Date.now()) / 1000));
      texto = `${anterior} · próxima em ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    }
    if (situacao.textContent !== texto) situacao.textContent = texto;
  }

  async function buscar(forcar = false) {
    if (buscando) return;
    buscando = botao.disabled = true;
    mostrar();
    const mapa = painelMapa?.atualizar(forcar);
    const espera = await buscarLugar();
    await Promise.allSettled([mapa, observacoes.atualizarHistorico(), medicoes.atualizar()]);
    if (!desconectado) ultima = Date.now();
    buscando = botao.disabled = false;
    agendar(espera);
    verificarEstado();
    mostrar();
  }

  seletor.onchange = () => {
    guardar(CHAVE_INTERVALO, +seletor.value);
    agendar();
    mostrar();
  };
  botao.onclick = () => buscar(true);
  return {
    buscar,
    tick() {
      if (Date.now() >= proxima) buscar();
      mostrar();
    }
  };
}

function tick() {
  if (document.hidden) return;
  const agora = new Date();
  $("relogio").textContent = relogio.format(agora);
  const minuto = Math.floor(agora / MINUTO);
  if (minutoAnterior !== minuto) {
    minutoAnterior = minuto;
    const daqui = new Intl.DateTimeFormat("pt-BR", {timeStyle: "medium"}).format(agora);
    const outroFuso = lugar.fuso && daqui !== relogio.format(agora);
    $("data").textContent = calendario.format(agora) + (outroFuso ? " · hora local de " + lugar.nome : "");
    verificarEstado();
  }
  ajuda.posicionar();
  atualizacao.tick();
}

rotularLugar();
const ajuda = iniciarAjuda();
const fontes = iniciarFontes();
iniciarLegenda();
try {
  painelMapa = iniciarMapa();
} catch (erro) {
  for (const id of ["esri", "radar", "satelite"]) fontes.atualizar(id, {falhou: true});
  falha("mapa", "Não foi possível iniciar o mapa. Atualize a página para tentar novamente.");
  console.error(erro);
}
const observacoes = iniciarObservacoes();
const medicoes = iniciarMedicoes();
const atualizacao = iniciarAtualizacao();
iniciarEscolha();

window.addEventListener("offline", verificarEstado);
window.addEventListener("online", () => atualizacao.buscar());
document.addEventListener("visibilitychange", () => {
  document.body.classList.toggle("pausado", document.hidden);
  painelMapa?.visibilidade();
  if (document.hidden) return;
  minutoAnterior = null;
  tick();
});
tick();
setInterval(tick, 1000);
