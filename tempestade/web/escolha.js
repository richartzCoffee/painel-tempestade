"use strict";

// Escolha do lugar: busca de cidades, recentes e ponto do mapa.

// Busca de cidades: caixa combinada com lista, setas, Enter e Esc.
function iniciarEscolha() {
  const janela = $("escolha");
  const campo = $("busca-lugar");
  const lista = $("sugestoes");
  const estado = $("estado-busca");
  let itens = [], ativo = -1, espera, controle;

  function marcarItem(i) {
    ativo = i;
    [...lista.children].forEach((no, j) => no.setAttribute("aria-selected", j === i));
    if (i < 0) return campo.removeAttribute("aria-activedescendant");
    campo.setAttribute("aria-activedescendant", lista.children[i].id);
    lista.children[i].scrollIntoView({block: "nearest"});
  }
  function listar(novos) {
    itens = novos;
    lista.replaceChildren(...itens.map((l, i) => {
      const no = elemento("li");
      no.id = "sugestao-" + i;
      no.setAttribute("role", "option");
      no.append(elemento("strong", l.nome), elemento("span", l.regiao || descreverPonto(l.lat, l.lon)));
      no.onclick = () => irPara(l);
      return no;
    }));
    lista.hidden = !itens.length;
    campo.setAttribute("aria-expanded", itens.length > 0);
    marcarItem(-1);
  }
  async function buscar(texto) {
    controle?.abort();
    const meu = controle = new AbortController();
    const prazo = setTimeout(() => meu.abort(), 30000);
    estado.textContent = "Buscando…";
    try {
      const res = await fetch("/api/cidades?q=" + encodeURIComponent(texto), {signal: meu.signal});
      const dados = await res.json();
      if (controle !== meu) return;
      if (!res.ok) throw new Error();
      const achados = (dados.cidades || []).map(lugarValido).filter(Boolean);
      listar(achados);
      estado.textContent = achados.length ? achados.length + (achados.length > 1 ? " lugares encontrados." : " lugar encontrado.") :
        "Nenhum lugar encontrado. Confira o nome ou use um ponto do mapa.";
    } catch {
      if (controle !== meu) return;
      listar([]);
      estado.textContent = "A busca não respondeu. Tente de novo em instantes ou use um ponto do mapa.";
    } finally {
      clearTimeout(prazo);
    }
  }
  campo.oninput = () => {
    clearTimeout(espera);
    controle?.abort();
    controle = null;
    listar([]);
    const texto = campo.value.trim();
    estado.textContent = texto.length === 1 ? "Digite pelo menos 2 letras." : "";
    if (texto.length >= 2) espera = setTimeout(() => buscar(texto), 300);
  };
  campo.onkeydown = evento => {
    const passo = {ArrowDown: 1, ArrowUp: -1}[evento.key];
    if (passo && itens.length) {
      evento.preventDefault();
      marcarItem(ativo < 0 ? (passo > 0 ? 0 : itens.length - 1) : (ativo + passo + itens.length) % itens.length);
    } else if (evento.key === "Enter") {
      evento.preventDefault();
      if (itens.length) irPara(itens[Math.max(0, ativo)]);
    } else if (evento.key === "Escape" && itens.length) {
      // O primeiro Esc fecha a lista e o segundo fecha a janela.
      evento.preventDefault();
      evento.stopPropagation();
      listar([]);
    }
  };

  $("abrir-lugar").onclick = () => {
    const recentes = lerRecentes().filter(l => !mesmoLugar(l, lugar));
    $("recentes").replaceChildren(...recentes.map(l => {
      const no = elemento("li");
      const botao = elemento("button");
      botao.type = "button";
      botao.append(elemento("strong", l.nome), elemento("span", l.regiao || descreverPonto(l.lat, l.lon)));
      botao.onclick = () => irPara(l);
      no.append(botao);
      return no;
    }));
    $("bloco-recentes").hidden = !recentes.length;
    $("padrao-escolha").hidden = lugar.monitorado;
    campo.value = "";
    estado.textContent = "";
    listar([]);
    janela.showModal();
    campo.focus();
  };
  $("fechar-escolha").onclick = () => janela.close();
  janela.onclose = () => {
    clearTimeout(espera);
    controle?.abort();
    controle = null;
  };
  for (const id of ["padrao-escolha", "voltar-padrao"]) $(id).onclick = () => irPara(MONITORADO);
  $("monitorar").onclick = async evento => {
    const botao = evento.currentTarget;
    botao.disabled = true;
    try {
      await monitorarLugar();
    } catch (erro) {
      aviso("falha-monitorar", "Não foi possível trocar o lugar monitorado. " + erro.message);
      botao.disabled = false;
    }
  };
  $("usar-ponto").disabled = !painelMapa;
  $("usar-ponto").onclick = () => {
    janela.close();
    painelMapa.escolherPonto();
  };
  // Endereço colado ou editado na mesma aba.
  window.addEventListener("hashchange", () => location.reload());
}

// Modo de escolha no mapa. Pelo teclado, o centro do mapa serve de mira.
function criarEscolhaDePonto(mapa) {
  const barra = $("mira");
  function encerrar() {
    barra.hidden = true;
    mapa.getContainer().classList.remove("mirando");
    mapa.off("click", clicar);
    document.removeEventListener("keydown", cancelar);
  }
  function usar(ponto) {
    const {lat, lng} = ponto.wrap();
    encerrar();
    irPara(lugarValido({nome: "Ponto " + descreverPonto(lat, lng), lat, lon: lng}));
  }
  function clicar(evento) { usar(evento.latlng); }
  function cancelar(evento) { if (evento.key === "Escape") encerrar(); }
  $("usar-centro").onclick = () => usar(mapa.getCenter());
  $("cancelar-ponto").onclick = encerrar;
  return () => {
    mapa.closePopup();
    barra.hidden = false;
    mapa.getContainer().classList.add("mirando");
    mapa.on("click", clicar);
    document.addEventListener("keydown", cancelar);
    mapa.getContainer().focus({preventScroll: true});
    $("regional").scrollIntoView({block: "nearest"});
  };
}
