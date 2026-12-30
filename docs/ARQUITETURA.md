# Arquitetura

O servidor usa só a biblioteca padrão do Python (3.11 ou mais novo). A página usa JavaScript sem etapa de compilação, e a única biblioteca incluída é o Leaflet. O `h5py` é opcional e só serve para ler os arquivos de temperatura do INPE.

```
 fontes externas ──► fontes/*.py ──► consulta.py ──► servidor.py ──► navegador
                     (cache e limites     │                 ▲
                      em rede.py)         │                 │
                           │              ▼                 │
                      coletor.py ────► banco.py (SQLite)    │
                                                            │
 radar, satélite e mapa ──► mosaicos.py (pasta mapa/) ──────┘
```

- **O navegador só fala com o servidor do painel.** Cada resposta de fonte fica em cache na memória, e cada imagem do mapa, em disco. Vários aparelhos abertos não multiplicam as consultas.
- **Uma região por vez.** Ela fica no banco e vale para todos os aparelhos. Imagens a mais de 500 km dela são recusadas, e a troca apaga as da região anterior. A exceção são o relevo e as ruas, que podem ser vistos em toda a área do INPE.
- **Os limites das fontes são respeitados.** `mosaicos.py` espera a vez antes de passar do limite por minuto.
- **O coletor grava.** Uma thread guarda no banco a previsão a cada hora e a observação a cada 15 minutos, só da região configurada, e procura alertas da Defesa Civil a cada 15 minutos. Após uma falha, tenta de novo em 1 minuto e dobra a espera até 30.
- **Uma fonte fora do ar não derruba as outras.** Cada uma informa a própria falha, e o painel mantém o último dado válido por até 6 horas, sempre com a hora dele.

## Servidor

| Arquivo | Responsabilidade |
|---|---|
| `tempestade/risco.py` | cálculo e explicação do índice, sem rede nem banco |
| `tempestade/rede.py` | download com limites, validação de JSON e cache |
| `tempestade/fontes/` | um módulo por fonte externa |
| `tempestade/leitor_inpe.py` | converte um arquivo do INPE; roda num processo separado para não ocupar a memória do serviço |
| `tempestade/mosaicos.py` | imagens do mapa: download, limite por fonte e cópia em disco |
| `tempestade/consulta.py` | reúne as fontes para a região |
| `tempestade/coletor.py` | coleta periódica e limpeza |
| `tempestade/retencao.py` | limites de espaço e de tempo do histórico |
| `tempestade/medicoes.py` | validação das medições e leitura de CSV |
| `tempestade/banco.py` | esquema, migrações e consultas SQL |
| `tempestade/servidor.py` | HTTP e regras da API |
| `tempestade/__main__.py` | linha de comando, cliente da API |

## Página

Em `tempestade/web/index.html`, o script `tema.js` aplica o tema escolhido antes de carregar as folhas de estilo para evitar uma troca de cores ao abrir a página. Os demais scripts usam `defer` e executam na ordem do HTML. No evento `DOMContentLoaded`, `tema.js` ativa os controles. O globo só é criado na primeira vez que aparece.

| Arquivo | Responsabilidade |
|---|---|
| `tema.js` | escolha do tema e da vista central, desenho do globo em canvas com os contornos dos continentes no próprio arquivo e a previsão de 48 horas de `previsao.js` |
| `painel.css`, `globo.css` | estilos comuns e tema padrão Missão em `painel.css`, ajustes exclusivos do tema Globo em `globo.css` |
| `base.js` | funções comuns |
| `lugar.js`, `escolha.js` | região e janela de busca |
| `ajuda.js`, `fontes.js` | textos dos botões "i" e janela Fontes |
| `risco.js`, `previsao.js` | medidor, picos por dia e gráfico de barras de 48 horas |
| `relevo.js`, `ruas.js` | calor, malha e relevo 3D em WebGL; leitura e desenho das ruas |
| `imagens.js`, `mapa.js` | radar, satélite, calor em 2D e mapa |
| `observacoes.js`, `medicoes.js` | aeroporto, alertas, histórico e medições próprias |
| `admin.js` | janela Administração |
| `painel.js` | início da página, navegação e atualização automática |

A atualização automática tem um relógio só, em `iniciarAtualizacao()`. Ele também busca na virada da hora, repete em 1 minuto depois de uma falha e espera enquanto a aba está escondida.

## O calor

O INPE publica uma grade por hora, com 821 × 821 células de 0,05° (cerca de 5 km), perto de uma hora depois. `fontes/samet.py` guarda as 24 grades inteiras na pasta `calor/`, em décimos de grau. Por isso, levar o mapa a outro lugar não gera nova consulta. A coleta começa no primeiro pedido e para depois de uma hora sem uso.

O painel não preenche falhas nem mistura as fontes: a cor é a estimativa do INPE, e o pino é a medição do aeroporto. A malha menor que 5 km é uma interpolação bilinear feita no navegador, sempre identificada como estimativa do painel.

O relevo aparece em três passos: um terreno simples, com poucos blocos, depois o detalhe e por fim as ruas e a água. Com o mapa parado, a página baixa o próximo nível de zoom. O servidor reusa as conexões com as fontes de altitude e de ruas (`_Conexoes`, em `mosaicos.py`). O contorno da água vem do OpenStreetMap; sem ele, a altitude indica o mar.

## O índice de risco

```
energia = 0,6 × CAPE/2500 + 0,4 × (−índice de levantamento)/6
gatilho = o maior entre chance de chuva, chuva/5 mm e 0,9 se o modelo prevê trovoada
freio   = 1 − 0,6 × (|inibição convectiva| − 50)/200
índice  = 100 × √(energia × gatilho) × freio + até 10 pontos por rajadas acima de 50 km/h
```

Cada fração fica entre 0 e 1. Os pesos são critérios deste projeto, ainda sem calibração. A visão `comparacao` do [banco](BANCO.md) existe para isso: junta o que foi medido com o que estava previsto.

## Desenvolver

```bash
python3 -m tempestade servir --dados ./dados-teste
```

```bash
python3 -m unittest
```

Os testes não acessam a rede. Para gerar o pacote em `dist/`:

```bash
empacotamento/construir_deb.sh
```

Para publicar uma versão: mude `VERSAO` em `tempestade/__init__.py` e o nome do arquivo no README.

### Acrescentar uma fonte

1. Crie um módulo em `tempestade/fontes/` com uma função que devolva `(dados, defasado)`, usando `Cache` e `baixar_json`.
2. Chame a função em `consulta.lugar()`.
3. Descreva a fonte no `catalogo` de `web/fontes.js` e em [PRIVACIDADE.md](PRIVACIDADE.md).
4. Se ela fornecer imagens para o mapa, inclua a camada em `mosaicos.py`. O navegador não pode acessar outros endereços (`SEGURANCA`, no `servidor.py`).
