# Arquitetura

O servidor usa só a biblioteca padrão do Python (3.11 ou mais novo). A página usa JavaScript sem etapa de compilação, e a única biblioteca incluída é o Leaflet.

```
 fontes externas ──► fontes/*.py ──► consulta.py ──► servidor.py ──► navegador
                     (cache e limites     │                              │
                      em rede.py)         │                              └─► radar, satélite e mapa,
                           │              │                                  direto das fontes
                           ▼              ▼
                      coletor.py ────► banco.py (SQLite)
```

- **O navegador pede, o servidor consulta.** Cada resposta de fonte fica em cache na memória. Vários aparelhos abertos não multiplicam as consultas.
- **O coletor grava.** Uma thread guarda no banco a previsão a cada hora e a observação a cada 15 minutos, só do lugar monitorado. Após uma falha, tenta de novo em 1 minuto e dobra a espera até 30.
- **Uma fonte fora do ar não derruba as outras.** Cada uma informa a própria falha, e o painel mantém o último dado válido por até 6 horas, sempre com a hora dele.

## Servidor

| Arquivo | Responsabilidade |
|---|---|
| `tempestade/risco.py` | cálculo e explicação do índice, sem rede nem banco |
| `tempestade/rede.py` | download com limites, validação de JSON e cache |
| `tempestade/fontes/` | um módulo por fonte externa |
| `tempestade/consulta.py` | reúne as fontes para um ponto |
| `tempestade/coletor.py` | coleta periódica do lugar monitorado |
| `tempestade/medicoes.py` | validação das medições e leitura de CSV |
| `tempestade/banco.py` | esquema, migrações e consultas SQL |
| `tempestade/servidor.py` | HTTP e regras da API |
| `tempestade/__main__.py` | linha de comando, cliente da API |

## Página

Os arquivos de `tempestade/web/` são scripts clássicos, carregados na ordem de `index.html`. Cada um usa o que os anteriores definem.

| Arquivo | Responsabilidade |
|---|---|
| `base.js` | funções comuns |
| `lugar.js`, `escolha.js` | lugar exibido e janela de busca |
| `ajuda.js`, `fontes.js` | textos dos botões "i" e janela Fontes |
| `risco.js`, `previsao.js` | medidor, picos por dia e curva de 48 horas |
| `imagens.js`, `mapa.js` | radar, satélite e mapa |
| `observacoes.js`, `medicoes.js` | aeroporto, avisos, histórico e medições próprias |
| `painel.js` | início da página e atualização automática |

A atualização automática tem um relógio só, em `iniciarAtualizacao()`. Ele também busca na virada da hora, repete em 1 minuto depois de uma falha e espera enquanto a aba está escondida.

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
4. Se o navegador baixar algo direto dela, libere o endereço em `SEGURANCA`, no `servidor.py`.
