# Painel de tempestade

Painel que mostra, no navegador, o risco de tempestade para qualquer cidade do mundo. Junta previsão, radar, satélite, medições de aeroporto e alertas oficiais numa página só, que se atualiza sozinha, e guarda o histórico em um banco SQLite.

Não precisa de chave de API, de conta nem de biblioteca externa: só do Python. Uma biblioteca opcional liga o mapa de calor.

| Tema Missão (padrão) | Tema Globo |
|---|---|
| ![Painel no tema Missão, com o mapa no centro](docs/imagens/painel.png) | ![Painel no tema Globo, com o globo no centro](docs/imagens/globo.png) |

As imagens usam São Paulo como exemplo.

## O que ele faz

- **Índice de risco de 0 a 100** para agora e para as próximas 48 horas, com o motivo de cada valor.
- **Mapa** com radar de chuva, nuvens e infravermelho, animado.
- **Calor e relevo 3D** na América do Sul: temperatura do ar por hora, estimada pelo INPE, sobre o mapa ou sobre o terreno em 3D, com ruas, bairros e as medições dos aeroportos.
- **Atualização automática** a cada 2, 5, 10 ou 30 minutos, à sua escolha.
- **Alertas da Defesa Civil e avisos do INMET** que valem para a sua região (só no Brasil).
- **Medições** do aeroporto mais próximo.
- **Medições próprias**, digitadas no painel, no terminal ou importadas de um CSV.
- **Dois temas**: Missão, com o mapa no centro, e Globo, com um globo que mostra o risco das próximas 48 horas.
- **Vários aparelhos, uma consulta só**: o servidor baixa cada dado e cada imagem do mapa uma vez e entrega a todos.

> O índice é uma estimativa, não uma probabilidade, e ainda não foi calibrado. Ele não substitui os avisos oficiais. No Brasil, a Defesa Civil atende pelo 199.

## Como rodar

Você precisa de Linux e de Python 3.11 ou mais novo (`python3 --version` mostra o seu), além de acesso à internet para buscar os dados. Não há nada para compilar nem biblioteca para instalar.

### Direto do código

```bash
git clone https://github.com/richartzCoffee/painel-tempestade.git
```

```bash
cd painel-tempestade
```

```bash
python3 -m tempestade servir
```

Abra <http://localhost:8080> no navegador. Os primeiros dados chegam em alguns segundos, e o painel começa em São Paulo. Para parar, aperte `Ctrl+C` no terminal.

Os dados ficam em `~/.local/share/tempestade`. Para usar outra porta ou outra pasta:

```bash
python3 -m tempestade servir --porta 8090 --dados ./dados-teste
```

Para atualizar depois, rode `git pull` na pasta e inicie o painel de novo.

### Ligar o mapa de calor

Os arquivos de temperatura do INPE precisam do leitor `h5py`. Sem ele, o painel funciona igual, e o relevo 3D aparece sem as cores. No Debian, no Ubuntu e derivados:

```bash
sudo apt install python3-h5py
```

Depois, reinicie o painel. As 24 horas ocupam cerca de 32 MB em disco e só são baixadas quando alguém abre **Calor** ou **Relevo 3D**.

### Como serviço, no Debian, Ubuntu e derivados

Assim o painel liga junto com o computador. Baixe o arquivo `.deb` em [Releases](https://github.com/richartzCoffee/painel-tempestade/releases/latest) e, na pasta em que ele ficou, instale:

```bash
sudo apt install ./tempestade_1.4.0_all.deb
```

Abra <http://localhost:8080>. O pacote é feito para o Debian 12, o Ubuntu 24.04 e versões mais novas. Para atualizar, instale o `.deb` novo do mesmo jeito: o banco é mantido.

## Usar

### Escolher a região

O painel começa em São Paulo e só busca dados da região configurada. Para ver outra, clique no nome da cidade, na faixa do alto, ou use o terminal:

```bash
tempestade local "Belo Horizonte"
```

Se você não instalou o pacote, troque `tempestade` por `python3 -m tempestade` em todos os comandos.

A troca vale para todos os aparelhos que usam o painel. O mapa vai até cerca de 500 km em volta da cidade, e o histórico da região anterior continua guardado.

### Trocar o tema

Clique em **Tema**, no menu lateral. No celular, a opção fica em **Ajustes**. A escolha vale só para o aparelho em que você a fez.

No tema Globo, cada coluna sobre a região é uma das próximas 48 horas: a altura e a cor mostram o risco, e a linha vermelha aponta o pico. Arraste para girar. Os botões **Globo** e **Mapa** trocam o que aparece no centro.

### Ver o calor e o relevo 3D

No mapa, clique em **Calor**. Cada quadro é uma célula de cerca de 5 km, com a temperatura estimada pelo INPE, e cada pino é a medição de um aeroporto.

Em **Relevo 3D**, arraste para mover, use a roda do mouse para aproximar e o botão direito para girar e inclinar. No celular, um dedo move, a pinça aproxima e dois dedos inclinam. A busca leva a outra cidade, bairro ou rua sem trocar a região do painel. Clique no terreno para ver a estimativa e a altitude. O azul é água: mar, rios e lagoas. O cinza é falta de dados do INPE.

Em **Malha** você escolhe quadros de 2,5 km, 1 km ou 500 m. O painel calcula esses valores pela média das células vizinhas do INPE. Eles suavizam as cores, mas não são medições novas nem mostram o calor de uma rua.

### Escolher o que guardar

O botão **Ajustes**, no menu lateral (embaixo, no celular), abre a **Administração**. Nela você liga ou desliga a gravação do histórico e define um limite de espaço (500 MB, se você não mudar) e um de tempo (365 dias). Ao passar de um deles, o painel apaga primeiro o que for mais antigo. As suas medições próprias nunca são apagadas sozinhas. Com limite abaixo de 162 MB, o mapa de calor guarda menos de 24 horas.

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

Para tirar os dados: `tempestade exportar medicoes.csv`. Para apagar as medições da região configurada: `tempestade apagar-medicoes --sim`. Para apagar tudo o que o painel gravou: `tempestade apagar-tudo --sim`.

### Abrir em outros aparelhos da casa

Por segurança, o painel só aceita o próprio computador. Para abri-lo na rede local, se você roda direto do código, inicie assim:

```bash
python3 -m tempestade servir --host 0.0.0.0
```

Se você instalou o pacote, mude em `/etc/default/tempestade`:

```ini
TEMPESTADE_HOST=0.0.0.0
```

Depois, reinicie com `sudo systemctl restart tempestade`. Nos dois casos, acesse `http://IP-DO-COMPUTADOR:8080` no outro aparelho.

**O painel não tem senha.** Qualquer aparelho da rede poderá ver e alterar os dados. Não o exponha à internet.

## Telas

### Risco nas próximas 48 horas

![Barras com o risco por hora](docs/imagens/previsao.png)

### Tema Globo com o mapa no centro

![Tema Globo com o mapa no centro](docs/imagens/globo-mapa.png)

### No celular e na Administração

| Tema Missão | Tema Globo | Administração |
|---|---|---|
| ![Tema Missão no celular](docs/imagens/celular.png) | ![Tema Globo no celular](docs/imagens/celular-globo.png) | ![Janela Administração, com a escolha do tema e os limites de espaço e de tempo](docs/imagens/administracao.png) |

## Problemas comuns

| Sintoma | O que fazer |
|---|---|
| A página não abre | direto do código, veja a mensagem no terminal; com o pacote, use `systemctl status tempestade` e `journalctl -u tempestade -n 20` |
| "Endereço não autorizado" | inclua o nome usado em `TEMPESTADE_NOMES`, em `/etc/default/tempestade` |
| Porta 8080 ocupada | direto do código, use `--porta 8090`; com o pacote, mude `TEMPESTADE_PORTA` e, no terminal, use `TEMPESTADE_URL=http://127.0.0.1:PORTA tempestade …` |
| Sem nuvens nem infravermelho | as fontes não têm satélite sobre a Europa, a África, o Oriente Médio e a Índia |
| "Imagem de RainViewer indisponível" ao animar o mapa | o painel respeita o limite por minuto da fonte; a imagem volta sozinha em cerca de 1 minuto |
| "Falta o leitor dos arquivos do INPE" | instale o `python3-h5py` e reinicie o painel |
| **Calor** desativado | o INPE só cobre a América do Sul |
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
| [Defesa Civil, pela IDAP](https://idapfile.mdr.gov.br/idap/api/rss/cap) | alertas oficiais no Brasil |
| [INMET](https://avisos.inmet.gov.br/) | avisos oficiais no Brasil |
| [INPE/CPTEC, SAMeT](https://ftp.cptec.inpe.br/modelos/tempo/SAMeT/) (CC BY 4.0) | temperatura do ar por hora na América do Sul |
| [Terrain Tiles](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) (Mapzen/AWS) | altitudes do relevo 3D |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL), pelo [OpenFreeMap](https://openfreemap.org/) | ruas e bairros do relevo 3D |
| [Esri](https://www.esri.com/) | mapa de fundo |

Cada fonte tem as próprias condições de uso, e algumas limitam o uso comercial. Confira antes de usar o painel num produto. O mapa usa o [Leaflet](https://leafletjs.com/), sob a [licença BSD](tempestade/web/leaflet-LICENSE.txt).

## Licença

O código está sob a [licença MIT](LICENSE): pode usar, mudar e distribuir, mantendo o aviso de autoria. A licença não cobre o Leaflet nem os dados das fontes, que seguem as condições acima.
