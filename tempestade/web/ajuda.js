"use strict";

// Textos dos botões "i" e o balão que os mostra.

const explicacoes = {
  risco: ["Risco de tempestade",
    "O painel calcula o risco de tempestade de 0 a 100 usando a previsão de energia da atmosfera, chance e volume de chuva e rajadas. O índice não é uma porcentagem de chance. Os níveis são baixo (0–24), atenção (25–49), alto (50–74) e muito alto (75–100)."],
  origem: ["Medido e previsto",
    "MEDIDO é o que o aeroporto observou no local e no horário indicado. PREVISTO é uma estimativa para uma hora ou período, mesmo quando é para agora."],
  pressao: ["Pressão e tendência",
    "A pressão é a força do ar sobre a superfície. O painel mostra o valor ajustado ao nível do mar. A tendência compara duas medições e indica quanto a pressão subiu ou caiu no intervalo mostrado."],
  rajada: ["Rajada",
    "É um aumento breve na velocidade do vento. O valor mostra o pico, que pode ser maior que o vento médio."],
  chuva: ["Chance de chuva e chuva prevista",
    "A chance (%) indica a possibilidade de chover naquela hora. A chuva prevista (mm) é a quantidade de água esperada nesse período."],
  cape: ["CAPE",
    "CAPE é a energia disponível para o ar subir e formar nuvens. Quanto maior o valor, mais energia há para esse movimento."],
  levantamento: ["Índice de levantamento",
    "O índice de levantamento (Lifted Index) compara a temperatura do ar que sobe com a do ar ao redor. Valores mais negativos indicam maior instabilidade."],
  picos: ["Picos dos dias",
    "Cada pico mostra o maior risco entre as horas previstas para aquele dia e a hora em que ele ocorre. Para hoje, só entram as horas a partir de agora."],
  grafico: ["Gráfico de 48 horas",
    "As barras mostram como o índice de risco varia hora a hora, de 0 a 100. Toque no gráfico ou use as setas para ver a previsão de cada horário."],
  camadas: ["Radar, nuvens e infravermelho",
    "O radar mostra a intensidade da chuva num mosaico de vários radares. A camada Nuvens mostra o que o satélite vê. No infravermelho, cores quentes indicam topos de nuvem mais frios e altos, comuns em tempestades, mas nem toda nuvem fria é tempestade." +
    " O radar cobre só parte do mundo: a falta de cor pode ser falta de radar."],
  calor: ["Calor",
    "Cada cor é uma estimativa do INPE para uma célula de cerca de 5 km. O pino mostra a medição no aeroporto, com a hora da leitura. Na costa, a célula pode incluir parte do mar. A escala vale para as últimas 24 horas na área carregada, e muda quando você leva o mapa para outro lugar. Cinza indica falta de dados. Em Malha você escolhe quadros menores: o painel calcula cada um pela média das células vizinhas do INPE. Isso suaviza as cores, mas não é medição nova e não mostra o calor de uma rua."],
  relevo: ["Relevo 3D",
    "Arraste para mover o mapa a qualquer lugar da área do INPE. A roda do mouse, a pinça ou dois cliques aproximam. O botão direito, ou Ctrl e arrastar, gira e inclina. No teclado, use as setas para mover, Shift e setas para girar e + ou − para aproximar. As ruas menores aparecem ao aproximar. Clique no terreno para ver a estimativa e a altitude, e no pino para ver a medição. As sombras mostram só o relevo. Mar, rios e lagoas ficam azuis, pelo contorno do OpenStreetMap. Cinza indica falta de dados. Só comparamos horários até 10 minutos de distância. Na hora mais recente, o pino pode trazer a última leitura disponível. Em Malha você escolhe quadros menores que os 5 km do INPE: o painel calcula cada um pela média das células vizinhas, então não é medição nova."],
  opacidade: ["Opacidade",
    "Controla quanto da imagem do tempo aparece sobre o mapa. Em 0% ela fica invisível e em 100% fica totalmente visível."],
  aeroporto: ["Aeroporto",
    "O ponto no mapa é o aeroporto mais próximo com boletim nas últimas 2 horas. Selecione-o para ver o boletim completo. Ele pode estar longe: confira a distância."],
  automatica: ["Atualização automática",
    "O painel busca novas informações sozinho no intervalo escolhido e troca a imagem do mapa quando há uma mais nova. Com a aba escondida, a busca espera você voltar. As fontes publicam imagens a cada 10 minutos, então intervalos muito curtos raramente trazem novidade."],
  inmet: ["Avisos do INMET",
    `São avisos oficiais para ${lugar.nome}, independentes do índice deste painel. Abra o aviso para consultar o período de validade, os riscos e as orientações.`],
  defesacivil: ["Alertas da Defesa Civil",
    `São alertas públicos das defesas civis municipais, estaduais e nacional cuja área inclui ${lugar.nome}. Eles podem chegar aqui com até 20 minutos de atraso: não substituem o alerta no celular. Em emergência, ligue 199 (Defesa Civil) ou 193 (Bombeiros).`],
  medicoes: ["Medições próprias",
    "Registre o que você mediu ou observou no local, com a data e a hora, ou importe um arquivo CSV. Repetir uma hora corrige o registro. Os dados ficam no banco deste painel, servem para calibração futura e não alteram o risco exibido."]
};

function botaoInfo(chave) {
  const [nome, texto] = explicacoes[chave];
  const id = "ajuda-" + chave;
  if (!$(id)) {
    const balao = elemento("div", texto, "balao");
    balao.id = id;
    balao.setAttribute("role", "tooltip");
    balao.hidden = true;
    document.body.append(balao);
  }
  const botao = elemento("button", null, "info");
  botao.type = "button";
  botao.setAttribute("aria-label", "Informações sobre " + nome);
  botao.setAttribute("aria-expanded", "false");
  botao.setAttribute("aria-describedby", id);
  botao.append(elemento("span", "i"));
  return botao;
}

function iniciarAjuda() {
  for (const no of document.querySelectorAll("[data-ajuda]")) no.append(botaoInfo(no.dataset.ajuda));
  let atual, balao;
  function fechar() {
    if (!atual) return;
    atual.setAttribute("aria-expanded", "false");
    balao.hidden = true;
    if (balao.parentNode !== document.body) document.body.append(balao);
    atual = balao = null;
  }
  function posicionar() {
    if (!atual) return;
    const r = atual.getBoundingClientRect();
    const tela = window.visualViewport;
    const x = tela?.offsetLeft || 0, y = tela?.offsetTop || 0;
    const largura = tela?.width || document.documentElement.clientWidth;
    const altura = tela?.height || document.documentElement.clientHeight;
    if (!r.width || r.bottom < y || r.top > y + altura || r.right < x || r.left > x + largura) return fechar();
    balao.style.maxWidth = (largura - 20) + "px";
    const acima = r.top - y - 16;
    const abaixo = y + altura - r.bottom - 16;
    // Preserva o acesso ao próprio botão mesmo com a tela deitada ou ampliada.
    balao.style.maxHeight = Math.max(acima, abaixo) + "px";
    const w = balao.offsetWidth, h = balao.offsetHeight;
    const esquerda = r.left + (r.width - w) / 2;
    const topo = acima > abaixo && h > abaixo ? r.top - h - 6 : r.bottom + 6;
    balao.style.left = Math.max(x + 10, Math.min(esquerda, x + largura - w - 10)) + "px";
    balao.style.top = Math.max(y + 10, Math.min(topo, y + altura - h - 10)) + "px";
  }
  // Captura também cliques no mapa, onde o Leaflet interrompe a propagação.
  document.addEventListener("click", evento => {
    const botao = evento.target.closest(".info");
    if (balao?.contains(evento.target)) return;
    const repetir = botao === atual;
    fechar();
    if (!botao || repetir) return;
    atual = botao;
    balao = $(botao.getAttribute("aria-describedby"));
    // A janela modal, quando aberta, precisa conter o próprio balão.
    (botao.closest("dialog") || document.body).append(balao);
    atual.setAttribute("aria-expanded", "true");
    balao.hidden = false;
    balao.scrollTop = 0;
    posicionar();
  }, true);
  document.addEventListener("keydown", evento => {
    if (!atual) return;
    if (evento.key !== "Escape") {
      if (balao.scrollHeight > balao.clientHeight && ["ArrowDown", "ArrowUp"].includes(evento.key)) {
        evento.preventDefault();
        balao.scrollTop += evento.key === "ArrowDown" ? 48 : -48;
      }
      return;
    }
    evento.preventDefault();
    evento.stopPropagation();
    fechar();
  }, true);
  document.addEventListener("focusin", evento => {
    if (atual && evento.target !== atual && !balao.contains(evento.target)) fechar();
  });
  document.addEventListener("close", fechar, true);
  window.addEventListener("scroll", posicionar, true);
  window.addEventListener("resize", posicionar);
  window.visualViewport?.addEventListener("resize", posicionar);
  window.visualViewport?.addEventListener("scroll", posicionar);
  return {posicionar};
}
