# Privacidade

O painel roda no seu computador. Não há conta, anúncio, rastreador nem servidor central deste projeto, e os autores não recebem nenhum dado.

A cidade monitorada costuma indicar onde você mora. Por isso, trate o banco e as capturas de tela do painel como dados pessoais.

## O que fica guardado

| Onde | O quê | Como apagar |
|---|---|---|
| Banco SQLite, no servidor | lugares monitorados, previsões, boletins de aeroporto e as suas medições | `tempestade apagar-medicoes --sim` apaga as medições do lugar monitorado; `tempestade apagar-tudo --sim` apaga tudo, de todos os lugares |
| Navegador (`localStorage`) | lugar exibido, até 6 recentes e o intervalo de atualização | limpe os dados do site no navegador |

As coordenadas ficam guardadas com 3 casas decimais, o que equivale a cerca de 100 metros. Para não registrar o seu endereço, escolha a cidade em vez de um ponto do mapa sobre a sua casa.

Trocar o lugar monitorado não apaga o anterior. Cópias de segurança e arquivos CSV exportados precisam ser apagados à parte. Ao desinstalar, `sudo apt purge tempestade` apaga o banco; sem o pacote, apague a pasta `~/.local/share/tempestade` ou a que você passou em `--dados`.

O servidor não registra quem acessa nem o que consulta. O lugar exibido também aparece no endereço da página, depois do `#`: cuidado ao compartilhar o link.

## O que vai para fora

Para funcionar, o painel consulta serviços de terceiros. Como em qualquer site, eles veem o endereço IP de quem faz a consulta.

| Serviço | Quem consulta | O que recebe |
|---|---|---|
| Open-Meteo | servidor | o nome digitado na busca e as coordenadas arredondadas para cerca de 1 km |
| Aviation Weather Center (NOAA) | servidor | uma área de pelo menos 200 km, centrada nas coordenadas arredondadas para cerca de 1 km |
| INMET | servidor | nada sobre o lugar: a lista completa é filtrada no seu computador |
| NASA GIBS | servidor e navegador | a região do mapa que está na tela |
| RainViewer e Esri | navegador | a região do mapa que está na tela |

A página não envia a essas fontes o endereço de onde veio (`Referrer-Policy: no-referrer`) e só pode se conectar aos serviços desta lista (`Content-Security-Policy`).

## Se outras pessoas usarem o seu painel

O painel não tem senha nem separa usuários: quem o abre na rede vê o lugar monitorado e as medições, e pode trocar o lugar ou apagar os dados. Ele foi feito para uso pessoal, na sua casa. Quem o oferece a outras pessoas passa a responder pelos dados delas, inclusive perante a LGPD (Lei 13.709/2018).

## Contribuir sem se expor

Antes de abrir uma issue ou enviar código, confira se a captura de tela, o registro ou o banco anexado não mostra a sua cidade, o seu IP ou as suas medições. Use São Paulo, que é o lugar inicial do painel.
