# API

As respostas são JSON em UTF-8. Um erro traz `{"erro": "mensagem"}` e o código HTTP: 400 (pedido inválido), 403 (nome de servidor não autorizado), 413 (envio acima de 2 MB), 415 (tipo de conteúdo) ou 503 (fonte fora do ar).

Não há senha. Veja [Privacidade](PRIVACIDADE.md) antes de abrir o painel na rede.

| Método e caminho | O que faz |
|---|---|
| `GET /api/local` | lugar monitorado |
| `POST /api/local` | troca o lugar monitorado: `nome`, `lat`, `lon` e, se quiser, `regiao`, `pais` e `fuso` |
| `GET /api/cidades?q=lisboa` | até 8 cidades encontradas |
| `GET /api/lugar?lat=-23.55&lon=-46.64` | previsão de 72 horas com o índice, aeroporto, avisos e situação das fontes |
| `GET /api/satelite?regiao=leste` | horários das imagens: `leste`, `oeste` ou `himawari` |
| `GET /api/historico` | observações das últimas 24 horas do lugar monitorado |
| `GET /api/medicoes` | total e as 10 medições mais novas |
| `GET /api/medicoes.csv` | todas as medições em CSV |
| `POST /api/medicoes` | grava uma medição, uma lista em JSON ou um CSV |
| `DELETE /api/medicoes` | apaga todas as medições do lugar monitorado |
| `DELETE /api/tudo` | apaga tudo e volta a monitorar São Paulo |

Gravar uma medição. Sem `hora`, vale o momento atual:

```bash
curl -H 'Content-Type: application/json' -d '{"temperatura": 28.5, "tempestade": "sim"}' http://localhost:8080/api/medicoes
```

Enviar um CSV:

```bash
curl -H 'Content-Type: text/csv' --data-binary @medicoes.csv http://localhost:8080/api/medicoes
```

Em `/api/lugar`, cada item de `fontes` tem `erro` (texto ou nulo) e `pendente` (a fonte ainda está respondendo; pergunte de novo em alguns segundos).
