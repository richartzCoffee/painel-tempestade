# Privacidade

O painel roda no seu computador. Não há conta, anúncio, rastreador nem servidor central deste projeto, e os autores não recebem nenhum dado.

A região configurada costuma indicar onde você mora. Por isso, trate o banco e as capturas de tela do painel como dados pessoais.

## O que fica guardado

| Onde | O quê | Como apagar |
|---|---|---|
| Banco SQLite, no servidor | regiões já configuradas, previsões, boletins de aeroporto e as suas medições | a **Administração** apaga previsões e boletins; `tempestade apagar-medicoes --sim` apaga as medições da região configurada; `tempestade apagar-tudo --sim` apaga tudo, de todos os lugares |
| Pasta `mapa`, no servidor | imagens do mapa da região configurada e blocos dos lugares vistos no relevo 3D | são apagadas quando vencem (as altitudes, em 180 dias) ou quando você troca de região |
| Pasta `calor`, no servidor | as 24 últimas grades de temperatura da América do Sul, iguais para qualquer região | são trocadas a cada hora; apague a pasta para remover tudo |
| Navegador (`localStorage`) | até 6 regiões recentes, o intervalo de atualização, o tema (Missão ou Globo) a vista central de cada tema (Globo, Mapa ou Relevo 3D), a malha do calor e se os nomes aparecem no relevo | limpe os dados do site no navegador |

O tema e a vista valem só para aquele navegador. A escolha tem efeito imediato e não é enviada ao servidor.

As coordenadas ficam guardadas com 3 casas decimais, o que equivale a cerca de 100 metros. Para não registrar o seu endereço, escolha a cidade em vez de um ponto do mapa sobre a sua casa.

Por padrão, previsões e boletins são apagados após 365 dias ou ao passar de 500 MB, e a **Administração** permite reduzir esses limites ou parar de gravar. As medições próprias só saem quando você apaga. Trocar de região não apaga o histórico da anterior. Cópias de segurança e arquivos CSV exportados precisam ser apagados à parte. Ao desinstalar, `sudo apt purge tempestade` apaga o banco; sem o pacote, apague a pasta `~/.local/share/tempestade` ou a que você passou em `--dados`.

O servidor não registra quem acessa nem o que consulta.

## O que vai para fora

Para funcionar, o servidor do painel consulta serviços de terceiros, que veem o endereço IP da sua conexão. Os aparelhos que abrem o painel não acessam esses serviços.

| Serviço | O que recebe |
|---|---|
| Open-Meteo | o nome digitado na busca e as coordenadas arredondadas para cerca de 1 km |
| Aviation Weather Center (NOAA) | uma área de pelo menos 200 km, centrada nas coordenadas arredondadas para cerca de 1 km |
| Aviation Weather Center (NOAA), com o calor aberto | uma área de 3° de lado (cerca de 330 km) que contém o lugar visto e começa num grau inteiro |
| INPE | nada sobre a região: o arquivo cobre a América do Sul inteira |
| INMET e Defesa Civil (IDAP) | nada sobre a região: a lista completa é filtrada no seu computador |
| NASA GIBS, RainViewer e Esri | a parte do mapa que está na tela, dentro da região |
| Terrain Tiles (AWS) e OpenFreeMap | os blocos de terreno e de ruas do lugar visto no relevo 3D e do próximo nível de zoom; ao aproximar, cada bloco tem de 2 a 5 km de lado |

O navegador impede que a página se conecte a qualquer endereço que não seja o do próprio painel (`Content-Security-Policy`).

## Se outras pessoas usarem o seu painel

O painel não tem senha nem separa usuários: quem o abre na rede vê a região e as medições, e pode trocar a região, mudar a administração ou apagar os dados. Ele foi feito para uso pessoal, na sua casa. Quem o oferece a outras pessoas passa a responder pelos dados delas, inclusive perante a LGPD (Lei 13.709/2018).

## Contribuir sem se expor

Antes de abrir uma issue ou enviar código, confira se a captura de tela, o registro ou o banco anexado não mostra a sua cidade, o seu IP ou as suas medições. Use São Paulo, que é o lugar inicial do painel.
