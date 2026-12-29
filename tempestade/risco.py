"""Índice de risco de tempestade, de 0 a 100. Não é uma probabilidade.

O índice exige duas coisas ao mesmo tempo: energia na atmosfera e um gatilho de
chuva. Uma camada estável de ar (inibição convectiva) reduz o valor, e rajadas
fortes aumentam. Os pesos são critérios do painel, ainda sem calibração.
"""

import math
from dataclasses import dataclass

VARIAVEIS = (
    "temperature_2m", "relative_humidity_2m", "dew_point_2m", "pressure_msl",
    "precipitation", "precipitation_probability", "weather_code",
    "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m",
    "cape", "lifted_index", "convective_inhibition",
)
CODIGO_TROVOADA = 95  # A partir deste código da OMM, o modelo prevê trovoada.


def _limitar(x, minimo=0.0, maximo=1.0):
    return max(minimo, min(maximo, x))


@dataclass(frozen=True)
class _Componentes:
    energia: float
    gatilhos: dict
    freio: float
    rajada: float

    @property
    def gatilho(self):
        return _limitar(max(self.gatilhos.values()))

    @property
    def base(self):
        return 100 * math.sqrt(self.energia * self.gatilho)


def _componentes(hora):
    def valor(chave):
        return hora.get(chave) or 0.0

    return _Componentes(
        energia=0.6 * _limitar(valor("cape") / 2500) + 0.4 * _limitar(-valor("lifted_index") / 6),
        gatilhos={
            "codigo": 0.9 if valor("weather_code") >= CODIGO_TROVOADA else 0,
            "chance": valor("precipitation_probability") / 100,
            "volume": _limitar(valor("precipitation") / 5),
        },
        freio=1 - 0.6 * _limitar((abs(valor("convective_inhibition")) - 50) / 200),
        rajada=10 * _limitar((valor("wind_gusts_10m") - 50) / 40),
    )


def calcular(hora):
    """Índice de 0 a 100 para uma hora de previsão."""
    c = _componentes(hora)
    return round(_limitar(c.base * c.freio + c.rajada, 0, 100))


def nivel(indice):
    if indice >= 75:
        return "Muito alto"
    if indice >= 50:
        return "Alto"
    return "Atenção" if indice >= 25 else "Baixo"


def _inteiro(valor):
    return f"{valor:,.0f}".replace(",", ".")


def _decimal(valor):
    return f"{round(valor, 1) + 0:.1f}".replace(".", ",").replace("-", "−")


def _motivo_chuva(hora, c):
    chance = hora.get("precipitation_probability")
    vencedor = max(c.gatilhos, key=c.gatilhos.get)
    if vencedor == "codigo" and c.gatilho:
        ressalva = ""
        if chance is not None and chance < 30:
            ressalva = f", embora a chance de chuva seja baixa ({_inteiro(chance)}%)"
        return "O modelo indica trovoada nesta hora" + ressalva
    if c.gatilho >= 0.3:
        if vencedor == "volume":
            return f"Volume de chuva previsto de {_decimal(hora['precipitation'])} mm nesta hora"
        return f"Chance de chuva de {_inteiro(chance)}% nesta hora"
    if all(hora.get(k) is None for k in ("precipitation_probability", "precipitation", "weather_code")):
        return "Sem dados de chuva para esta hora, e por isso o índice pode estar baixo demais"
    detalhe = "" if chance is None else f" (chance de {_inteiro(chance)}%)"
    return "Pouca chuva prevista para iniciar uma tempestade" + detalhe


def _motivo_energia(hora, c):
    cape, levantamento = hora.get("cape"), hora.get("lifted_index")
    medidas = []
    if cape is not None:
        medidas.append("CAPE " + _inteiro(cape))
    if levantamento is not None and (cape is None or levantamento <= -3):
        medidas.append("índice de levantamento " + _decimal(levantamento))
    if not medidas:
        return "Sem dados de energia da atmosfera para esta hora"
    quantidade = "muita" if c.energia >= 0.6 else "alguma" if c.energia >= 0.25 else "pouca"
    return f"Atmosfera com {quantidade} energia para formar tempestade ({', '.join(medidas)})"


def explicar(hora):
    """Até três motivos, calculados com os mesmos componentes do índice."""
    c = _componentes(hora)
    motivos = [_motivo_chuva(hora, c), _motivo_energia(hora, c)]
    # O terceiro motivo é o que mais mexeu no resultado, se mexeu de verdade.
    perda = c.base * (1 - c.freio)
    if max(perda, c.rajada) >= 1:
        motivos.append(
            f"Rajadas fortes de {_inteiro(hora['wind_gusts_10m'])} km/h aumentam o índice"
            if c.rajada >= perda else
            "Uma camada de ar estável dificulta a subida das nuvens e reduz o índice")
    return motivos


def avaliar(hora):
    """Acrescenta índice, nível e motivos a uma hora de previsão."""
    indice = calcular(hora)
    return {**hora, "risco": indice, "nivel": nivel(indice), "motivos": explicar(hora)}
