"use strict";

// Administração: guardar ou não o histórico, limites de espaço e de tempo, e uso atual.

function iniciarAdmin() {
  const janela = $("admin");
  const form = $("form-admin");
  const estado = $("estado-admin");
  const botoes = janela.querySelectorAll("form button");

  function mostrar({configuracao, limites, uso}) {
    form.guardar.checked = configuracao.guardar;
    for (const [campo, [minimo, maximo]] of Object.entries(limites)) {
      Object.assign(form[campo], {min: minimo, max: maximo, value: configuracao[campo]});
    }
    const mb = bytes => numero(bytes / 1e6, 1) + " MB";
    const desde = uso.mais_antigo ? " desde " + uso.mais_antigo.split("-").reverse().join("/") : "";
    tabela("uso-admin", ["O que ocupa espaço", "Tamanho"], [
      [`Histórico: ${numero(uso.registros)} registros${desde}`, mb(uso.banco_bytes)],
      ["Imagens do mapa, que vencem sozinhas", mb(uso.imagens_bytes)],
      ["Temperatura do INPE, trocada a cada hora", mb(uso.calor_bytes)],
      ["Livre no disco do servidor", numero(uso.livre_bytes / 1e9, 1) + " GB"]
    ]);
  }

  // Todas as ações devolvem a situação nova, já com a limpeza feita.
  async function executar(pedido, sucesso) {
    for (const botao of botoes) botao.disabled = true;
    estado.textContent = "Aguarde…";
    try {
      mostrar(await pedido());
      estado.textContent = sucesso;
    } catch (erro) {
      estado.textContent = "Não foi possível concluir. " + erro.message;
    } finally {
      for (const botao of botoes) botao.disabled = false;
    }
  }

  form.onsubmit = evento => {
    evento.preventDefault();
    executar(() => enviar("/api/admin", {
      guardar: form.guardar.checked, limite_mb: +form.limite_mb.value, limite_dias: +form.limite_dias.value
    }), "Configuração salva.");
  };
  $("apagar-historico").onclick = () => {
    if (!confirm("Apagar todas as previsões e observações guardadas? Não dá para desfazer. As suas medições continuam.")) return;
    executar(() => obter("/api/historico", {method: "DELETE"}, 45000), "Histórico apagado.");
  };
  $("abrir-admin").onclick = () => {
    janela.showModal();
    executar(() => obter("/api/admin"), "");
  };
  $("fechar-admin").onclick = () => janela.close();
}
