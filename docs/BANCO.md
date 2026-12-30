# Banco de dados

O painel cria o banco SQLite sozinho, na primeira vez que liga, e o atualiza quando uma versão nova muda as tabelas.

| Instalação | Arquivo |
|---|---|
| Pacote `.deb` | `/var/lib/tempestade/tempestade.db` |
| Sem instalar | `~/.local/share/tempestade/tempestade.db`, ou a pasta passada em `--dados` |

## Tabelas

**`local`**: regiões que já foram configuradas. Só uma, a atual, tem `monitorado = 1`.

**`previsao`**: o que o modelo previu e o índice calculado. A chave é o lugar, o momento da coleta (`coletado`) e a hora prevista (`hora`), os dois em hora local. Das coletas com mais de 2 dias ficam só as primeiras 24 horas previstas. As outras colunas têm os nomes do Open-Meteo.

**`observacao`**: boletins do aeroporto mais próximo. `hora_utc` está em UTC e `bruto` guarda o METAR original.

**`medicao`**: as suas medições, uma por lugar e hora local. As colunas são as do CSV descrito no [README](../README.md#registrar-as-suas-medições).

**`configuracao`**: as opções da janela Administração (`guardar`, `limite_mb` e `limite_dias`). Uma opção ausente vale o padrão.

**`comparacao`** (visão): cada medição ao lado da última previsão feita antes dela.

## Limites

A cada hora, o painel apaga previsões e observações acima do limite de tempo. Se o espaço também passar do limite, apaga as mais antigas até caber. A tabela `medicao` nunca é apagada sozinha. As imagens do mapa ficam fora do banco, na pasta `mapa`, e as grades de temperatura, na pasta `calor`. As duas juntas usam no máximo 40% do limite de espaço, até 300 MB. A temperatura fica com até metade disso: as 24 horas (32 MB) cabem com limite de 162 MB ou mais, e abaixo disso o painel guarda só as horas mais recentes.

## Colocar dados

Use o painel, o terminal ou a [API](API.md), que validam os valores. Evite escrever direto no arquivo.

## Consultar

Com o pacote instalado, o arquivo pertence ao serviço, e por isso a leitura precisa de `sudo`:

```bash
sudo sqlite3 -readonly /var/lib/tempestade/tempestade.db
```

O que foi previsto quando houve tempestade:

```sql
SELECT hora, risco, chance_chuva, chuva_prevista_mm, chuva_mm
FROM comparacao WHERE tempestade = 1 ORDER BY hora;
```

Risco médio previsto, com e sem tempestade observada:

```sql
SELECT tempestade, count(*) AS medicoes, round(avg(risco)) AS risco_medio
FROM comparacao WHERE tempestade IS NOT NULL GROUP BY tempestade;
```

Temperaturas do dia no aeroporto:

```sql
SELECT hora_utc, codigo, temperatura, umidade, pressao
FROM observacao WHERE hora_utc >= date('now') ORDER BY hora_utc;
```

## Cópia de segurança

Com o painel ligado, use o comando do SQLite, que copia de forma consistente:

```bash
sudo sqlite3 /var/lib/tempestade/tempestade.db ".backup 'copia.db'"
```
