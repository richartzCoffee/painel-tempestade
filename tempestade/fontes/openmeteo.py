"""Open-Meteo: busca de cidades e previsão por hora."""

from datetime import datetime, timedelta
from itertools import pairwise

from .. import risco
from ..rede import (Cache, FonteIndisponivel, agora_utc, arredondar, baixar_json, numero, texto,
                    validar_coordenadas)

URL_BUSCA = "https://geocoding-api.open-meteo.com/v1/search"
URL_PREVISAO = "https://api.open-meteo.com/v1/forecast"
MAXIMO_LUGARES = 8
HORAS = 72

_buscas = Cache(200, 24 * 3600)
_previsoes = Cache(40, 30 * 60)


def _consultar_cidades(nome):
    dados = baixar_json(URL_BUSCA, 128_000, {
        "name": nome, "count": MAXIMO_LUGARES, "language": "pt", "format": "json"})
    if not isinstance(dados, dict) or dados.get("error") or not isinstance(dados.get("results", []), list):
        raise FonteIndisponivel("Resposta inválida da busca de lugares.")
    lugares = []
    for item in dados.get("results", []):
        if not isinstance(item, dict) or not texto(item.get("name")):
            continue
        lat, lon = item.get("latitude"), item.get("longitude")
        try:
            validar_coordenadas(lat, lon)
        except ValueError:
            continue
        lugares.append({
            "nome": texto(item["name"]),
            "regiao": ", ".join(filter(None, (texto(item.get("admin1")), texto(item.get("country"))))),
            "pais": texto(item.get("country_code")), "lat": lat, "lon": lon,
            "fuso": texto(item.get("timezone")),
        })
    if dados.get("results") and not lugares:
        raise FonteIndisponivel("A busca não retornou lugares válidos.")
    return lugares[:MAXIMO_LUGARES]


def buscar_cidades(nome):
    nome = texto(nome)
    if not 2 <= len(nome) <= 80:
        raise ValueError("Informe de 2 a 80 caracteres para a busca.")
    try:
        nome.encode("utf-8")
    except UnicodeError as erro:
        raise ValueError("Texto de busca inválido.") from erro
    lugares, _ = _buscas.obter(nome.casefold(), lambda: _consultar_cidades(nome))
    return [lugar.copy() for lugar in lugares]


def _ler_horarios(valores, inicio):
    try:
        horas = [datetime.fromisoformat(h) for h in valores]
    except (TypeError, ValueError) as erro:
        raise FonteIndisponivel("Horário inválido na previsão.") from erro
    cheias = all(not (h.tzinfo or h.minute or h.second or h.microsecond) for h in horas)
    em_ordem = all(a <= b for a, b in pairwise(horas))
    if not cheias or not em_ordem or not any(inicio <= h < inicio + timedelta(hours=HORAS) for h in horas):
        raise FonteIndisponivel("Previsão sem horários válidos para o período.")
    return horas


def _ler_colunas(horario, quantidade):
    colunas = {}
    for nome in risco.VARIAVEIS:
        valores = horario.get(nome)
        if valores is None:
            continue
        if (not isinstance(valores, list) or len(valores) != quantidade
                or any(v is not None and numero(v) is None for v in valores)):
            raise FonteIndisponivel("Valores inválidos na previsão.")
        colunas[nome] = valores
    if not colunas:
        raise FonteIndisponivel("Previsão sem as variáveis solicitadas.")
    return colunas


def _consultar_previsao(lat, lon):
    dados = baixar_json(URL_PREVISAO, 512_000, {
        "latitude": lat, "longitude": lon, "timezone": "auto",
        "forecast_days": 4, "hourly": ",".join(risco.VARIAVEIS)})
    if not isinstance(dados, dict) or dados.get("error"):
        raise FonteIndisponivel("Resposta inválida da previsão.")
    desvio, fuso = dados.get("utc_offset_seconds"), texto(dados.get("timezone"))
    if type(desvio) is not int or abs(desvio) >= 86400 or not fuso:
        raise FonteIndisponivel("Fuso horário inválido na previsão.")
    horario = dados.get("hourly")
    if not isinstance(horario, dict) or not isinstance(horario.get("time"), list):
        raise FonteIndisponivel("Previsão sem horários.")
    coleta = agora_utc().replace(tzinfo=None) + timedelta(seconds=desvio)
    horas = _ler_horarios(horario["time"], coleta.replace(minute=0, second=0, microsecond=0))
    colunas = _ler_colunas(horario, len(horas))
    linhas = [
        risco.avaliar({"hora": hora.isoformat(timespec="minutes"),
                       **{v: colunas[v][i] if v in colunas else None for v in risco.VARIAVEIS}})
        for i, hora in enumerate(horas)]
    return {"atualizado": coleta.isoformat(timespec="seconds"), "fuso": fuso,
            "desvio_utc_s": desvio, "horas": linhas}


def recortar(previsao):
    """Mantém só as próximas 72 horas. Mesmo no cache, o início acompanha o relógio."""
    agora = agora_utc().replace(tzinfo=None) + timedelta(seconds=previsao["desvio_utc_s"])
    inicio = agora.replace(minute=0, second=0, microsecond=0)
    # Horários ISO sem fuso e com o mesmo formato podem ser comparados como texto.
    primeira, ultima = (t.isoformat(timespec="minutes") for t in (inicio, inicio + timedelta(hours=HORAS - 1)))
    horas = [h.copy() for h in previsao["horas"] if primeira <= h["hora"] <= ultima]
    if not horas:
        raise FonteIndisponivel("Previsão sem horários no período atual.")
    return {**previsao, "horas": horas}


def previsao(lat, lon):
    """Devolve (previsão de até 72 horas locais, defasada)."""
    ponto = arredondar(lat, lon)
    dados, defasada = _previsoes.obter(ponto, lambda: _consultar_previsao(*ponto))
    return recortar(dados), defasada
