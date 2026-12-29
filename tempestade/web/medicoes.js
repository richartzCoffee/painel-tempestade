"use strict";

// Medições próprias: formulário, importação de CSV e tabela das últimas.

function iniciarMedicoes() {
  if (!lugar.monitorado) return {atualizar() {}};
  const form = $("medicao");
  const arquivo = $("arquivo-csv");
  const resultado = $("resultado");
  const simNao = v => v == null ? "–" : v ? "Sim" : "Não";

  async function atualizar() {
    let dados;
    try {
      dados = await obter("/api/medicoes");
    } catch {
      return;  // A falha de conexão já aparece no alto da página.
    }
    const {medicoes, total} = dados;
    $("total").textContent = "(" + numero(total) + ")";
    $("historico").hidden = !medicoes.length;
    $("vazio").hidden = Boolean(medicoes.length);
    tabela("medidas", ["Hora", "Chuva (mm)", "Temp. (°C)", "Umidade (%)", "Pressão (hPa)", "Vento (km/h)", "Origem (°)", "Tempestade"],
      medicoes.map(m => [
        dia(m.hora) + " " + hora(m.hora), numero(m.chuva_mm, 1), numero(m.temperatura, 1),
        numero(m.umidade), numero(m.pressao, 1), numero(m.vento_kmh, 1), numero(m.vento_dir), simNao(m.tempestade)
      ]));
  }

  async function gravar(corpo, tipo) {
    const botoes = $("painel-medicoes").querySelectorAll("button");
    botoes.forEach(b => { b.disabled = true; });
    resultado.className = "";
    resultado.textContent = "Salvando…";
    try {
      const {gravadas} = await enviar("/api/medicoes", corpo, tipo);
      resultado.textContent = gravadas === 1 ? "Medição salva." : numero(gravadas) + " medições salvas.";
      atualizar();
      return true;
    } catch (erro) {
      resultado.className = "erro";
      resultado.textContent = "Nada foi salvo: " + erro.message;
      return false;
    } finally {
      botoes.forEach(b => { b.disabled = false; });
    }
  }

  form.onsubmit = async evento => {
    evento.preventDefault();
    if (await gravar(Object.fromEntries(new FormData(form)))) form.reset();
  };
  $("importar-csv").onclick = () => arquivo.click();
  arquivo.onchange = async () => {
    const [escolhido] = arquivo.files;
    if (escolhido) await gravar(await escolhido.text(), "text/csv");
    arquivo.value = "";
  };
  return {atualizar};
}
