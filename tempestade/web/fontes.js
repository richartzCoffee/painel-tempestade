"use strict";

// Janela Fontes: o que cada fonte fornece e a situação dela agora.

// Os limites em minutos são critérios do painel. O horário nunca é o da abertura da aba.
const catalogo = {
  previsao: {
    nome: "Open-Meteo", url: "https://open-meteo.com/", tipo: "Previsto",
    descricao: "Previsão por hora. O servidor consulta no máximo a cada 30 min.", limite: 90
  },
  inmet: {
    nome: "INMET", url: "https://avisos.inmet.gov.br/", tipo: "Previsto",
    descricao: `Avisos oficiais para ${lugar.nome}, consultados no máximo a cada 15 min. O INMET cobre só o Brasil.`, limite: 30
  },
  defesacivil: {
    nome: "Defesa Civil", url: "https://www.gov.br/mdr/pt-br/assuntos/protecao-e-defesa-civil", tipo: "Previsto",
    descricao: `Alertas das defesas civis que incluem ${lugar.nome}, consultados a cada 15 min no canal público nacional (IDAP).`, limite: 30
  },
  metar: {
    nome: "Aeroporto mais próximo (METAR)", url: "https://aviationweather.gov/data/api/", tipo: "Medido",
    descricao: "O boletim METAR é divulgado publicamente e normalmente é feito a cada hora. O painel consulta a API aberta e sem chave do Aviation Weather Center da NOAA (EUA). A API não é do aeroporto.",
    limite: 90, rotulo: "Boletim"
  },
  radar: {
    nome: "RainViewer", url: "https://www.rainviewer.com/", tipo: "Imagem",
    descricao: "Mosaico de radares, com quadros a cada 10 min. Não dá para saber qual radar gerou cada ponto da imagem.",
    limite: 20, rotulo: "Imagem"
  },
  satelite: {
    nome: "NASA EOSDIS GIBS", url: "https://www.earthdata.nasa.gov/", tipo: "Imagem",
    descricao: `${satelite?.semCor ? "Infravermelho" : "Nuvens e infravermelho"} do satélite ${satelite?.nome || "geoestacionário"}. Consulta a cada 10 min, com atraso de 40 a 90 min nas imagens.`,
    limite: 90, rotulo: satelite?.semCor ? "Imagem" : "Nuvens", detalhe: satelite?.semCor ? undefined : "Infravermelho", limiteObservacao: 90
  },
  samet: {
    nome: "INPE · SAMeT", url: "https://ftp.cptec.inpe.br/modelos/tempo/SAMeT/HOURLY/", tipo: "Estimado",
    descricao: "Temperatura do ar por hora, em células de cerca de 5 km. INPE/CPTEC · Licença CC BY 4.0.",
    limite: 180, rotulo: "Estimativa", sobDemanda: "Abra Calor ou Relevo 3D"
  },
  metar_calor: {
    nome: "Aeroportos da área (METAR)", url: "https://aviationweather.gov/data/api/", tipo: "Medido",
    descricao: "Temperatura medida por hora nos aeroportos, em graus inteiros. Aparece nos pinos do Calor e do Relevo 3D.",
    sobDemanda: "Abra Calor ou Relevo 3D"
  },
  ruas: {
    nome: "OpenStreetMap", url: "https://www.openstreetmap.org/copyright", tipo: "Imagem",
    descricao: "Ruas, bairros e localidades do Relevo 3D, pelo OpenFreeMap. © OpenMapTiles, dados © colaboradores do OpenStreetMap (ODbL).",
    sobDemanda: "Abra o Relevo 3D"
  },
  terreno: {
    nome: "Terrain Tiles", url: "https://github.com/tilezen/joerd/blob/master/docs/attribution.md", tipo: "Imagem",
    descricao: "Altitudes de Mapzen/AWS, com dados de USGS SRTM/GMTED2010 e NOAA ETOPO1.",
    sobDemanda: "Abra o Relevo 3D"
  },
  esri: {
    nome: "Esri", url: "https://www.esri.com/", tipo: "Imagem",
    descricao: "Mapa de fundo e imagem do terreno. Sem atualização ao vivo."
  }
};

function iniciarFontes() {
  const painel = $("fontes");
  const linhas = new Map();
  const quando = t => Number.isFinite(t) ? dataCurta.format(t) : "sem horário";
  for (const [id, fonte] of Object.entries(catalogo)) {
    const item = elemento("li");
    item.id = "fonte-" + id;
    const cab = elemento("div", null, "nome-fonte");
    const link = elemento("a", fonte.nome);
    link.href = fonte.url;
    link.target = "_blank";
    link.rel = "noopener";
    link.append(icone("link"));
    cab.append(link);
    if (explicacoes[id]) cab.append(botaoInfo(id));
    const tipo = elemento("span", fonte.tipo.toUpperCase(), "tipo-fonte");
    cab.append(tipo);
    const rodape = elemento("div", null, "estado-fonte");
    const situacao = elemento("strong");
    situacao.setAttribute("role", "status");
    const tempos = elemento("span");
    rodape.append(situacao, tempos);
    item.append(cab, elemento("p", fonte.descricao), rodape);
    $("lista-fontes").append(item);
    linhas.set(id, {situacao, tempos});
  }

  function atualizar(id, novos = {}) {
    const linha = linhas.get(id);
    if (!linha) return;
    Object.assign(linha, novos);
    const {situacao, tempos, hora, falhou, imagemFalhou, observacao} = linha;
    const {limite, rotulo = "Coleta", detalhe, limiteObservacao} = catalogo[id];
    const agora = Date.now();
    const semHora = limite && (!Number.isFinite(hora) || (detalhe && !Number.isFinite(observacao)));
    const atrasada = (limite && agora - hora > limite * MINUTO) ||
      (detalhe && agora - observacao > limiteObservacao * MINUTO);
    let [estado, simbolo] = ["OK", "ok"];
    const aguarda = falhou === undefined && catalogo[id].sobDemanda;
    if (aguarda) [estado, simbolo] = ["Sob demanda", "hora"];
    else if (linha.motivo) [estado, simbolo] = ["Não se aplica", "menos"];
    else if (falhou == null) [estado, simbolo] = ["Consultando", "hora"];
    else if (falhou || imagemFalhou || semHora) [estado, simbolo] = ["Falhou", "alto"];
    else if (atrasada) [estado, simbolo] = ["Atrasada", "hora"];
    if (situacao.textContent !== estado) {
      situacao.dataset.estado = estado;
      situacao.replaceChildren(icone(simbolo), estado);
    }
    let texto = limite ? rotulo + " · " + quando(hora) : "Data de atualização não informada";
    if (aguarda) texto = aguarda;
    else if (linha.motivo) texto = linha.motivo;
    else if (detalhe) texto += "\n" + detalhe + " · " + quando(observacao);
    if (tempos.textContent !== texto) tempos.textContent = texto;
  }
  function revisar() {
    for (const id of linhas.keys()) atualizar(id);
  }

  const abrir = $("abrir-fontes");
  const fechar = $("fechar-fontes");
  abrir.onclick = () => {
    revisar();
    painel.showModal();
    painel.scrollTop = 0;
    fechar.focus();
  };
  fechar.onclick = () => painel.close();
  painel.onclose = () => abrir.focus({preventScroll: true});
  painel.onkeydown = evento => {
    if (evento.key !== "Tab") return;
    const ultimo = painel.querySelector("li:last-child a");
    if (evento.shiftKey && document.activeElement === fechar) {
      evento.preventDefault();
      ultimo.focus();
    } else if (!evento.shiftKey && document.activeElement === ultimo) {
      evento.preventDefault();
      fechar.focus();
    }
  };
  if (!satelite) atualizar("satelite", {motivo: "Sem satélite para esta região nestas fontes"});
  revisar();
  return {atualizar, revisar};
}
