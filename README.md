# Painel de tempestade

Painel que mostra, no navegador, o risco de tempestade para qualquer cidade do mundo. Junta previsão, radar, satélite, medições de aeroporto e avisos oficiais numa página só, que se atualiza sozinha, e guarda o histórico em um banco SQLite.

Não precisa de chave de API, de conta nem de biblioteca externa: só do Python.

![Painel completo, com São Paulo como exemplo](docs/imagens/painel.png)

## O que ele faz

- **Índice de risco de 0 a 100** para agora e para as próximas 48 horas, com o motivo de cada valor.
- **Mapa** com radar de chuva, nuvens e infravermelho, animado.
- **Atualização automática** a cada 2, 5, 10 ou 30 minutos, à sua escolha.
- **Medições** do aeroporto mais próximo e **avisos do INMET** (só no Brasil).
- **Medições próprias**, digitadas no painel, no terminal ou importadas de um CSV.

> O índice é uma estimativa, não uma probabilidade, e ainda não foi calibrado. Ele não substitui os avisos oficiais. No Brasil, a Defesa Civil atende pelo 199.

## Instalar

### Debian, Ubuntu e derivados

Baixe o arquivo `.deb` em [Releases](https://github.com/richartzCoffee/painel-tempestade/releases/latest) e instale:

```bash
sudo apt install ./tempestade_1.0.0_all.deb
```

Abra <http://localhost:8080>. O serviço já fica ligado e volta sozinho quando o computador reinicia. Funciona a partir do Debian 12 e do Ubuntu 24.04 (Python 3.11 ou mais novo).

### Sem instalar

```bash
git clone https://github.com/richartzCoffee/painel-tempestade.git
cd painel-tempestade
python3 -m tempestade servir
```

## Usar

### Escolher o lugar

O painel começa em São Paulo. Clique no nome da cidade, no alto da página, para ver outra. Isso vale só para o seu aparelho.

Para que o servidor passe a **gravar o histórico** da cidade escolhida, clique em **Monitorar este lugar** ou use o terminal:

```bash
tempestade local "Belo Horizonte"
```

Se você não instalou o pacote, troque `tempestade` por `python3 -m tempestade` em todos os comandos.

### Registrar as suas medições

Use o formulário **Medições próprias**, no fim da página, ou o terminal:

```bash
tempestade medicao --temperatura 28.5 --chuva-mm 12 --tempestade sim
```

Para enviar muitas de uma vez, monte um CSV como o de [exemplos/medicoes.csv](exemplos/medicoes.csv):

```bash
tempestade importar medicoes.csv
```

| Coluna | Significado | Aceita |
|---|---|---|
| `hora` | hora local do lugar (obrigatória) | `2026-01-31T15:00` ou `31/01/2026 15:00` |
| `temperatura` | °C | −90 a 60 |
| `umidade` | % | 0 a 100 |
| `pressao` | hPa | 850 a 1100 |
| `chuva_mm` | mm | 0 a 500 |
| `vento_kmh` | km/h | 0 a 450 |
| `vento_dir` | graus de onde o vento vem | 0 a 360 |
| `tempestade` | houve tempestade? | `sim` ou `não` |

As colunas podem ser separadas por ponto e vírgula, como nas planilhas em português, ou por vírgula. Os decimais aceitam ponto ou vírgula; se as colunas usam vírgula, prefira o ponto. Repetir uma hora corrige o registro, sem duplicar. Se uma linha tiver erro, nada é gravado e a mensagem diz onde está o problema.

Para tirar os dados: `tempestade exportar medicoes.csv`. Para apagar as medições do lugar monitorado: `tempestade apagar-medicoes --sim`. Para apagar tudo o que o painel gravou: `tempestade apagar-tudo --sim`.

### Abrir em outros aparelhos da casa

Por segurança, o painel só aceita o próprio computador. Para abri-lo na rede local, mude em `/etc/default/tempestade`:

```ini
TEMPESTADE_HOST=0.0.0.0
```

Depois, reinicie com `sudo systemctl restart tempestade` e acesse `http://IP-DO-COMPUTADOR:8080`.

**O painel não tem senha.** Qualquer aparelho da rede poderá ver e alterar os dados. Não o exponha à internet.

## Telas

| Curva das próximas 48 horas | No celular |
|---|---|
| ![Curva de risco](docs/imagens/previsao.png) | ![Painel no celular](docs/imagens/celular.png) |

## Problemas comuns

| Sintoma | O que fazer |
|---|---|
| A página não abre | `systemctl status tempestade` e `journalctl -u tempestade -n 20` |
| "Endereço não autorizado" | inclua o nome usado em `TEMPESTADE_NOMES`, em `/etc/default/tempestade` |
| Porta 8080 ocupada | mude `TEMPESTADE_PORTA` e, no terminal, use `TEMPESTADE_URL=http://127.0.0.1:PORTA tempestade …` |
| Sem nuvens nem infravermelho | as fontes não têm satélite sobre a Europa, a África, o Oriente Médio e a Índia |
| Sem medição próxima | não há aeroporto com boletim recente num raio de cerca de 250 km |

`sudo apt remove tempestade` desinstala e mantém o banco. `sudo apt purge tempestade` apaga também os dados.

## Documentação

- [Arquitetura](docs/ARQUITETURA.md): como o código está dividido, como testar e como gerar o `.deb`
- [Banco de dados](docs/BANCO.md): tabelas e consultas prontas
- [API](docs/API.md): endereços HTTP
- [Privacidade](docs/PRIVACIDADE.md): o que fica no seu computador e o que vai para fora

## Fontes de dados

| Fonte | O que fornece |
|---|---|
| [Open-Meteo](https://open-meteo.com/) (CC BY 4.0) | previsão por hora e busca de cidades |
| [RainViewer](https://www.rainviewer.com/) | radar de chuva |
| [NASA EOSDIS GIBS](https://www.earthdata.nasa.gov/) | satélite |
| [Aviation Weather Center, NOAA](https://aviationweather.gov/) | boletins de aeroporto (METAR) |
| [INMET](https://avisos.inmet.gov.br/) | avisos oficiais no Brasil |
| [Esri](https://www.esri.com/) | mapa de fundo |

Cada fonte tem as próprias condições de uso, e algumas limitam o uso comercial. Confira antes de usar o painel num produto. O mapa usa o [Leaflet](https://leafletjs.com/), sob a [licença BSD](tempestade/web/leaflet-LICENSE.txt).

## Licença

O código está sob a [licença MIT](LICENSE): pode usar, mudar e distribuir, mantendo o aviso de autoria. A licença não cobre o Leaflet nem os dados das fontes, que seguem as condições acima.
