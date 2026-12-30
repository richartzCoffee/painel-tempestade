"use strict";

// Boletim do aeroporto, avisos oficiais e histórico de 24 horas.

const ATRASO_BOLETIM = 90 * MINUTO;
const FONTES_AVISOS = ["inmet", "defesacivil"];
const AVISOS_EXTERIOR = "Fora do Brasil. Consulte o serviço oficial de meteorologia do país.";

// Os prazos do INMET sem fuso vêm em hora de Brasília.
function instanteBrasilia(texto) {
  if (typeof texto !== "string" || !texto) return NaN;
  const iso = texto.replace(" ", "T");
  return Date.parse(/[Zz]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + "-03:00");
}

function mostrarMedicao(e) {
  $("telemetria-estacao").hidden = !e;
  medida("med-temperatura", e?.temperatura, "°C", 1);
  medida("med-umidade", e?.umidade, "%", 1);
  medida("med-pressao", e?.pressao, "hPa", 1);
  medida("med-vento", e?.vento_kmh, "km/h", 1);
  medida("med-rajada", e?.rajada_kmh, "km/h", 1);
  bussola(e?.vento_dir, "med-");
  const medidaEm = $("hora-estacao");
  medidaEm.textContent = e?.hora ? dataHora(e.hora) : "";
  if (e) medidaEm.dateTime = new Date(e.instante).toISOString();
  else medidaEm.removeAttribute("datetime");
}

function idadeMedicao(e, agora) {
  const atrasado = Boolean(e) && agora - e.instante > ATRASO_BOLETIM;
  const estado = !e ? "Sem dados" : atrasado ? "Atrasado" : "Medido";
  if ($("estado-estacao").textContent !== estado) $("estado-estacao").textContent = estado;
  for (const no of [$("estacao"), $("estado-estacao")]) {
    no.classList.toggle("recente", Boolean(e) && !atrasado);
    no.classList.toggle("atrasado", atrasado);
  }
  $("idade-estacao").textContent = !e ? "Sem medição disponível" :
    "há " + numero(Math.max(0, Math.floor((agora - e.instante) / MINUTO))) + " min";
}

function tendencia(e, leituras) {
  const agora = e?.instante;
  const alvo = agora - 60 * MINUTO;
  let anterior;
  for (const l of leituras) {
    if (l.codigo !== e?.codigo || l.pressao == null || l.tempo >= agora || l.tempo < alvo - 15 * MINUTO) continue;
    if (!anterior || Math.abs(l.tempo - alvo) < Math.abs(anterior.tempo - alvo)) anterior = l;
  }
  const saida = $("tendencia");
  if (e?.pressao == null || !Number.isFinite(agora) || !anterior) {
    saida.textContent = "Sem tendência";
    return;
  }
  const minutos = Math.round((agora - anterior.tempo) / MINUTO);
  const dif = Math.round((e.pressao - anterior.pressao) * 10) / 10;
  const variacao = dif === 0 ? "Estável" : (dif > 0 ? "↑ +" : "↓ −") + numero(Math.abs(dif), 1) + " hPa";
  saida.textContent = variacao + " em " + minutos + " min";
}

function faixaOficial(a) {
  const faixa = elemento("div", null, "oficial");
  const caixa = elemento("details");
  faixa.append(caixa, botaoInfo(a.fonte === "INMET" ? "inmet" : "defesacivil"));
  const gravidades = {
    "Perigo Potencial": 1, "Perigo": 2, "Grande Perigo": 3,
    "Baixo": 0, "Moderado": 1, "Severo": 2, "Extremo": 3
  };
  if (Object.hasOwn(gravidades, a.severidade)) faixa.classList.add("n" + gravidades[a.severidade]);
  const resumo = elemento("summary");
  const nome = elemento("strong", a.fonte + " · " + (a.descricao || "Aviso oficial"));
  const periodo = elemento("span", null, "periodo");
  periodo.append(elemento("strong"));
  if (a.fim) periodo.append(elemento("span", " até " + dataHora(a.fim) +
    (lugar.fuso === BRASILIA ? "" : " (hora de Brasília)")));
  const seta = icone("seta");
  seta.classList.add("seta");
  const gravidade = elemento("span", a.severidade, "severidade");
  if (a.severidade) gravidade.prepend(icone("alto"));
  resumo.append(nome, seta, gravidade, periodo);
  caixa.append(resumo);
  if (a.orgao) caixa.append(elemento("p", "Emitido por " + a.orgao));
  for (const [titulo, itens] of [["Riscos", a.riscos], ["Orientações", a.instrucoes]]) {
    if (!itens?.length) continue;
    const lista = elemento("ul");
    for (const texto of itens) lista.append(elemento("li", texto));
    caixa.append(elemento("h3", titulo), lista);
  }
  return faixa;
}

// A lista pode vir vazia enquanto uma das duas fontes ainda não respondeu.
function avisosConfirmados(fonte) {
  return fonte && !fonte.erro && !fonte.pendente && Number.isFinite(Date.parse(fonte.atualizado));
}

function pendenciaAvisos(resposta) {
  if (!noBrasil()) return AVISOS_EXTERIOR;
  if (resposta === undefined) return "Consultando avisos…";
  if (!Array.isArray(resposta?.avisos)) return "Não foi possível consultar os avisos.";
  const oficiais = FONTES_AVISOS.map(id => resposta.fontes[id]);
  if (oficiais.some(f => !f || f.erro)) return "Consulta de avisos incompleta.";
  return oficiais.every(avisosConfirmados) ? "" : "Consultando avisos…";
}

function mostrarBoletins(avisos, aeroporto, agora, pendencia) {
  // Mantém os avisos abertos e o foco mesmo durante a atualização automática.
  const inmet = $("inmet");
  const manter = new Set();
  let proximaMudanca = Infinity;
  for (const a of avisos) {
    const inicio = instanteBrasilia(a.inicio);
    const fim = instanteBrasilia(a.fim);
    if (fim <= agora) continue;
    const futuro = inicio > agora;
    if (futuro) proximaMudanca = Math.min(proximaMudanca, inicio);
    if (fim > agora) proximaMudanca = Math.min(proximaMudanca, fim);
    const chave = JSON.stringify(a);
    let faixa = [...inmet.children].find(no => no.chave === chave);
    if (!faixa) {
      faixa = faixaOficial(a);
      faixa.chave = chave;
      inmet.append(faixa);
    }
    const periodo = faixa.querySelector(".periodo strong");
    const situacao = futuro ? "A partir de " : a.inicio ? "Em vigor desde " : "Em vigor";
    const texto = situacao + (a.inicio ? dataHora(a.inicio) : "");
    if (periodo.textContent !== texto) periodo.textContent = texto;
    manter.add(faixa);
  }
  for (const faixa of [...inmet.children]) if (!manter.has(faixa)) faixa.remove();

  const avisoTS = $("trovoada");
  avisoTS.hidden = !aeroporto?.trovoada;
  if (!avisoTS.hidden) {
    const limite = aeroporto.instante + ATRASO_BOLETIM;
    if (limite > agora) proximaMudanca = Math.min(proximaMudanca, limite);
    const texto = `Trovoada observada no ${aeroporto.nome}, a ${numero(aeroporto.distancia_km)} km · ` +
      dataHora(aeroporto.hora) + (limite <= agora ? " · Boletim desatualizado" : "");
    if (avisoTS.textContent !== texto) avisoTS.replaceChildren(icone("raio"), elemento("strong", texto));
  }
  const estado = $("estado-avisos");
  const texto = pendencia || (manter.size || !avisoTS.hidden ? "" : "Nenhum aviso em vigor");
  estado.classList.toggle("normal", !pendencia);
  if (estado.textContent !== texto) estado.textContent = texto;
  estado.hidden = !texto;
  return proximaMudanca;
}

// Os eixos horizontais cobrem o mesmo período, mesmo no primeiro dia de coleta.
// Cada controle percorre só as medições disponíveis daquela grandeza.
function minigrafico(campo, nome, unidade, cor) {
  const artigo = elemento("article");
  artigo.style.setProperty("--serie", cor);
  const titulo = elemento("h3", nome);
  titulo.append(elemento("span", " · " + unidade));
  const leitura = elemento("div", "Sem leitura", "valor-serie");
  const caixa = elemento("div", null, "tracado");
  const maximo = elemento("span", null, "superior");
  const minimo = elemento("span", null, "inferior");
  const area = elemento("div", null, "serie");
  const svg = vetor(area, "svg", {viewBox: "0 0 1000 100", preserveAspectRatio: "none", "aria-hidden": true});
  const linha = vetor(svg, "path", {fill: "none", stroke: "currentColor", "stroke-width": 2,
    "stroke-linecap": "round", "stroke-linejoin": "round", "vector-effect": "non-scaling-stroke"});
  const cursor = elemento("span", null, "cursor-serie");
  const ponto = elemento("span");
  cursor.append(ponto);
  const horarios = elemento("div", null, "horarios-serie");
  area.append(cursor);
  caixa.append(maximo, minimo, area, horarios);
  artigo.append(titulo, leitura, caixa);
  $("minigraficos").append(artigo);
  area.setAttribute("role", "slider");
  area.setAttribute("aria-label", nome + " nas últimas 24 horas");
  area.setAttribute("aria-describedby", "ajuda-series");
  area.setAttribute("aria-valuemin", 0);

  let pontos = [];
  let atual = -1;
  function selecionar(i) {
    if (!pontos.length) return;
    atual = Math.max(0, Math.min(i, pontos.length - 1));
    const p = pontos[atual];
    cursor.style.left = p.x / 10 + "%";
    ponto.style.top = p.y + "%";
    const valor = numero(p.valor, 2) + " " + unidade;
    leitura.replaceChildren(elemento("strong", valor), elemento("span", dataHora(p.hora)));
    area.setAttribute("aria-valuenow", atual);
    area.setAttribute("aria-valuetext", dataHora(p.hora) + ", " + valor);
  }
  function apontar(evento) {
    if (!pontos.length) return;
    const ret = area.getBoundingClientRect();
    const x = 1000 * (evento.clientX - ret.left) / ret.width;
    let perto = 0;
    for (let i = 1; i < pontos.length; i++) {
      if (Math.abs(pontos[i].x - x) < Math.abs(pontos[perto].x - x)) perto = i;
    }
    if (perto !== atual) selecionar(perto);
  }
  area.onpointerdown = evento => {
    area.setPointerCapture(evento.pointerId);
    apontar(evento);
  };
  area.onpointermove = evento => {
    if (evento.pointerType === "mouse" || area.hasPointerCapture(evento.pointerId)) apontar(evento);
  };
  area.onkeydown = evento => {
    const teclas = {ArrowLeft: atual - 1, ArrowDown: atual - 1, ArrowRight: atual + 1,
      ArrowUp: atual + 1, Home: 0, End: pontos.length - 1, PageDown: atual - 10, PageUp: atual + 10};
    if (Object.hasOwn(teclas, evento.key)) {
      evento.preventDefault();
      selecionar(teclas[evento.key]);
    }
  };

  return (leituras, agora) => {
    const selecao = atual < pontos.length - 1 ? pontos[atual]?.hora : null;
    const valores = leituras.map(l => l[campo]).filter(Number.isFinite);
    caixa.hidden = !valores.length;
    if (caixa.hidden) {
      pontos = [];
      leitura.textContent = "Sem leitura";
      return;
    }
    const base = campo === "vento_kmh" ? 0 : Math.floor(Math.min(...valores));
    const topo = Math.max(base + 1, Math.ceil(Math.max(...valores)));
    maximo.textContent = numero(topo);
    minimo.textContent = numero(base);
    const inicio = agora - DIA;
    horarios.replaceChildren(...[inicio, inicio + DIA / 2, agora].map(t => elemento("span", horario.format(t))));
    pontos = [];
    let d = "", anterior = null;
    for (const l of leituras) {
      const valor = l[campo];
      if (!Number.isFinite(valor)) {
        anterior = null;
        continue;
      }
      const x = (l.tempo - inicio) / DIA * 1000;
      const y = (topo - valor) / (topo - base) * 100;
      pontos.push({hora: l.hora, valor, x, y});
      // Não ligar lados de uma lacuna. O traço de comprimento zero marca pontos isolados.
      const ligar = anterior != null && l.tempo - anterior <= 95 * MINUTO;
      d += (ligar ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1) + (ligar ? "" : "l0 0");
      anterior = l.tempo;
    }
    linha.setAttribute("d", d);
    area.tabIndex = 0;
    area.setAttribute("aria-valuemax", pontos.length - 1);
    const i = pontos.findIndex(p => p.hora === selecao);
    selecionar(i < 0 ? pontos.length - 1 : i);
  };
}

function iniciarObservacoes() {
  const graficos = [
    minigrafico("temperatura", "Temperatura", "°C", "var(--alto)"),
    minigrafico("pressao", "Pressão", "hPa", "var(--menta)"),
    minigrafico("vento_kmh", "Vento", "km/h", "var(--atencao)"),
    minigrafico("umidade", "Umidade", "%", "var(--menta)")
  ];
  let avisos = [], aeroporto = null, leituras = [], proximoBoletim = Infinity;
  let pendencia;

  function atualizarAvisos(resposta) {
    pendencia = pendenciaAvisos(resposta);
    proximoBoletim = mostrarBoletins(avisos, aeroporto, Date.now(), pendencia);
  }

  function lerAeroporto(a) {
    if (!a) return null;
    const instante = Date.parse(a.hora_utc);
    return {...a, instante, nome: `Aeroporto ${a.nome} (${a.codigo})`, hora: horaDoLugar(instante)};
  }

  function exibir(pendente) {
    mostrarMedicao(aeroporto);
    $("estacao").classList.toggle("sem-medicao", !aeroporto);
    $("nome-estacao").textContent = aeroporto?.nome || (pendente ? "Medição mais próxima" : "Sem medição próxima");
    $("origem-estacao").textContent = aeroporto ? `Medido · METAR a ${numero(aeroporto.distancia_km)} km` :
      pendente ? "Consultando o aeroporto mais próximo" :
      "Não há boletim recente de aeroporto por perto. O restante do painel é previsão.";
    idadeMedicao(aeroporto, Date.now());
    tendencia(aeroporto, leituras);
    painelMapa?.aeroporto(aeroporto);
  }

  function sinalizarFontes(origem) {
    const falhas = [];
    for (const id of FONTES_AVISOS) {
      if (!noBrasil()) {
        fontes.atualizar(id, {motivo: AVISOS_EXTERIOR});
        continue;
      }
      const fonte = origem[id];
      const erro = !fonte || Boolean(fonte.erro);
      if (erro) falhas.push(catalogo[id].nome);
      fontes.atualizar(id, {
        hora: Date.parse(fonte?.atualizado), falhou: fonte?.pendente ? null : erro
      });
    }
    const {metar} = origem;
    fontes.atualizar("metar", aeroporto || metar.erro ? {
      motivo: "", hora: aeroporto?.instante, falhou: Boolean(metar.erro)
    } : {motivo: metar.pendente ? "Consultando" : "Sem aeroporto com boletim recente por perto"});
    if (metar.erro) falhas.push("Aeroporto");
    aviso("falha-fontes", falhas.map(nome => nome + " indisponível.").join(" "));
  }

  return {
    consultando() {
      atualizarAvisos();
    },
    receber(resposta) {
      const {metar} = resposta.fontes;
      const novo = lerAeroporto(resposta.aeroporto);
      // Sem resposta nova, manter por um tempo o que já veio deste mesmo lugar.
      const vigente = Date.now() - aeroporto?.instante < 120 * MINUTO;
      if (novo || !(metar.pendente || metar.erro) || !vigente) aeroporto = novo;
      // Uma fonte sem resposta não apaga os avisos dela que já estão na tela.
      if (noBrasil() && Array.isArray(resposta.avisos)) {
        const novos = resposta.avisos;
        const semResposta = FONTES_AVISOS.filter(id => !avisosConfirmados(resposta.fontes[id]))
          .map(id => catalogo[id].nome).filter(nome => !novos.some(a => a.fonte === nome));
        avisos = [...avisos.filter(a => semResposta.includes(a.fonte)), ...novos];
      }
      atualizarAvisos(resposta);
      exibir(metar.pendente);
      sinalizarFontes(resposta.fontes);
    },
    falhou() {
      atualizarAvisos(null);
      if (!aeroporto) $("origem-estacao").textContent = "Não foi possível consultar o aeroporto.";
      for (const id of [...FONTES_AVISOS, "metar"]) fontes.atualizar(id, {falhou: true});
    },
    async atualizarHistorico() {
      try {
        const historico = await obter("/api/historico");
        leituras = historico.leituras.map(l => {
          const tempo = Date.parse(l.hora_utc);
          return {...l, tempo, hora: horaDoLugar(tempo)};
        });
        aviso("estado-series", leituras.length ? "" : "Aguardando medições nas últimas 24 horas.");
      } catch {
        aviso("estado-series", "Não foi possível atualizar o histórico.");
      }
      const agora = Date.now();
      leituras = leituras.filter(l => l.tempo >= agora - DIA && l.tempo <= agora);
      tendencia(aeroporto, leituras);
      $("minigraficos").hidden = !leituras.length;
      for (const desenhar of graficos) desenhar(leituras, agora);
    },
    // Só o que depende do relógio. Não consulta a rede.
    revisar() {
      const agora = Date.now();
      idadeMedicao(aeroporto, agora);
      if (agora >= proximoBoletim) proximoBoletim = mostrarBoletins(avisos, aeroporto, agora, pendencia);
    }
  };
}
