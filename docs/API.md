# API

As respostas são JSON em UTF-8. Um erro traz `{"erro": "mensagem"}` e o código HTTP: 400 (pedido inválido), 403 (nome de servidor não autorizado), 404 (imagem fora da região), 413 (envio acima de 2 MB), 415 (tipo de conteúdo) ou 503 (fonte fora do ar).

Não há senha. Veja [Privacidade](PRIVACIDADE.md) antes de abrir o painel na rede.

| Método e caminho | O que faz |
|---|---|
| `GET /api/local` | região configurada |
| `POST /api/local` | troca a região, para todos os aparelhos: `nome`, `lat`, `lon` e, se quiser, `regiao`, `pais` e `fuso` |
| `GET /api/cidades?q=lisboa` | até 8 cidades encontradas |
| `GET /api/lugar` | previsão de 72 horas com o índice, aeroporto, alertas e situação das fontes, para a região configurada |
| `GET /api/radar` | quadros de radar disponíveis |
| `GET /api/satelite?regiao=leste` | horários das imagens: `leste`, `oeste` ou `himawari` |
| `GET /api/calor?lat=-23.55&lon=-46.64` | temperatura estimada pelo INPE nas últimas 24 horas e medições dos aeroportos, até 0,6° do ponto; sem `lat` e `lon`, vale a região configurada |
| `GET /api/historico` | observações das últimas 24 horas da região |
| `DELETE /api/historico` | apaga previsões e observações, mas não as medições |
| `GET /api/admin` | opções de gravação, limites aceitos e espaço usado |
| `POST /api/admin` | muda as opções: `guardar`, `limite_mb` e `limite_dias`, os três juntos |
| `GET /mapa/CAMADA/MOMENTO/Z/X/Y` | imagem do mapa, só dentro da região; `relevo` (altitudes) e `ruas` (blocos vetoriais) valem em toda a área do INPE |
| `GET /api/medicoes` | total e as 10 medições mais novas |
| `GET /api/medicoes.csv` | todas as medições em CSV |
| `POST /api/medicoes` | grava uma medição, uma lista em JSON ou um CSV |
| `DELETE /api/medicoes` | apaga todas as medições da região |
| `DELETE /api/tudo` | apaga tudo e volta para São Paulo |

Gravar uma medição. Sem `hora`, vale o momento atual:

```bash
curl -H 'Content-Type: application/json' -d '{"temperatura": 28.5, "tempestade": "sim"}' http://localhost:8080/api/medicoes
```

Enviar um CSV:

```bash
curl -H 'Content-Type: text/csv' --data-binary @medicoes.csv http://localhost:8080/api/medicoes
```

Mudar as opções de gravação:

```bash
curl -H 'Content-Type: application/json' -d '{"guardar": true, "limite_mb": 200, "limite_dias": 90}' http://localhost:8080/api/admin
```

Em `/api/calor`, `grade` traz o centro da célula sudoeste (`lat0`, `lon0`), o `passo` em graus e o número de `linhas` e `colunas`. Cada item de `horas` tem os `valores` em °C, linha por linha, do sul para o norte e do oeste para o leste. Nulo quer dizer sem dado: o painel não preenche falhas. Com `preparando` verdadeiro, ainda há horas a baixar. O primeiro pedido inicia a coleta.

Em `/api/lugar`, cada item de `fontes` tem `erro` (texto ou nulo) e `pendente` (a fonte ainda está respondendo; pergunte de novo em alguns segundos).
