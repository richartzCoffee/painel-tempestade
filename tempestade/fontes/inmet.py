"""Avisos meteorológicos oficiais do INMET. A cobertura é só do Brasil."""

import csv
import json
from datetime import datetime, timedelta, timezone

from ..rede import (Cache, FonteIndisponivel, agora_utc, baixar_json, ler_json, texto,
                    validar_coordenadas)

URL = "https://apiprevmet3.inmet.gov.br/avisos/ativos"
_GRUPOS = ("hoje", "futuro")
_CAMPOS = ("descricao", "severidade", "aviso_cor", "inicio", "fim")
_USADOS = (*_CAMPOS, "riscos", "instrucoes", "encerrado", "poligono")
# Os prazos sem fuso vêm em hora de Brasília, que não tem horário de verão desde 2019.
BRASILIA = timezone(timedelta(hours=-3))

_ativos = Cache(1, 15 * 60)


def cobre(lat, lon):
    """Caixa folgada em volta do Brasil, só para evitar consultas inúteis."""
    return -35 <= lat <= 6 and -75 <= lon <= -28


def _textos(valor):
    """O INMET também envia listas como texto JSON ou com aspas simples."""
    if isinstance(valor, str):
        valor = valor.strip()
        try:
            lista = json.loads(valor)
        except (ValueError, RecursionError):
            lista = None
            if valor.startswith("['") and valor.endswith("']"):
                lista = next(csv.reader([valor[1:-1]], quotechar="'", escapechar="\\",
                                        skipinitialspace=True))
        valor = lista if isinstance(lista, list) else [valor]
    if not isinstance(valor, list):
        return []
    return [s for s in map(texto, valor) if s]


def _no_anel(anel, lon, lat):
    """Classifica o ponto por cruzamentos de um raio horizontal, incluindo a borda."""
    if not isinstance(anel, list) or len(anel) < 4 or anel[0] != anel[-1]:
        raise ValueError("Anel aberto ou incompleto.")
    dentro = borda = False
    area = 0
    for i, ponto in enumerate(anel):
        if not isinstance(ponto, list) or len(ponto) < 2:
            raise ValueError("Vértice inválido.")
        x, y = ponto[:2]
        validar_coordenadas(y, x)
        if i == 0:
            x0, y0 = anterior_x, anterior_y = x, y
            # Manter o ponto e as arestas na mesma volta, inclusive em ±180°.
            lon += 360 * round((x - lon) / 360)
            continue
        x += 360 * round((anterior_x - x) / 360)
        dx, dy = x - anterior_x, y - anterior_y
        area += (anterior_x - x0) * (y - y0) - (anterior_y - y0) * (x - x0)
        lado = dx * (lat - anterior_y) - dy * (lon - anterior_x)
        if (abs(lado) <= 1e-12 and min(anterior_x, x) <= lon <= max(anterior_x, x)
                and min(anterior_y, y) <= lat <= max(anterior_y, y)):
            borda = True
        if (anterior_y > lat) != (y > lat) and (lado > 0) == (dy > 0):
            dentro = not dentro
        anterior_x, anterior_y = x, y
    if area == 0:
        raise ValueError("Anel sem área.")
    return dentro or borda


def _contem(geojson, lon, lat):
    if not isinstance(geojson, str):
        return False
    geometria = ler_json(geojson)
    if not isinstance(geometria, dict):
        return False
    poligonos = geometria.get("coordinates")
    if geometria.get("type") == "Polygon":
        poligonos = [poligonos]
    elif geometria.get("type") != "MultiPolygon" or not isinstance(poligonos, list):
        return False
    contem = False
    for poligono in poligonos:
        if not isinstance(poligono, list) or not poligono:
            raise ValueError("Polígono sem anel externo.")
        # Validar inclusive os anéis seguintes a uma correspondência.
        externo, *furos = [_no_anel(anel, lon, lat) for anel in poligono]
        if externo and not any(furos):
            contem = True
    return contem


def _fim(valor):
    if not valor:
        return None
    fim = datetime.fromisoformat(valor)
    return fim if fim.tzinfo else fim.replace(tzinfo=BRASILIA)


def filtrar(lat, lon, resposta):
    """Avisos que cobrem o ponto e ainda não terminaram."""
    validar_coordenadas(lat, lon)
    agora = agora_utc()
    avisos = []
    for item in (item for grupo in _GRUPOS for item in resposta[grupo]):
        if not isinstance(item, dict) or str(item.get("encerrado")).lower() in ("true", "1"):
            continue
        try:
            fim = _fim(item.get("fim"))
            if (fim and fim <= agora) or not _contem(item.get("poligono"), lon, lat):
                continue
            aviso = {**{k: item.get(k) for k in _CAMPOS}, "riscos": _textos(item.get("riscos")),
                     "instrucoes": _textos(item.get("instrucoes"))}
        except (TypeError, ValueError, RecursionError, OverflowError, csv.Error):
            continue
        if aviso not in avisos:  # A fonte repete avisos com outro número.
            avisos.append(aviso)
    return avisos


def _consultar():
    dados = baixar_json(URL, 8_000_000)
    if not isinstance(dados, dict) or not all(isinstance(dados.get(g), list) for g in _GRUPOS):
        raise FonteIndisponivel("Resposta inválida do INMET.")
    # A resposta traz imagens e listas de municípios que não são usadas.
    return {"atualizado": agora_utc().isoformat(timespec="seconds"),
            **{g: [{k: item.get(k) for k in _USADOS} for item in dados[g] if isinstance(item, dict)]
               for g in _GRUPOS}}


def avisos(lat, lon):
    """Devolve ({"atualizado", "avisos"}, defasado)."""
    resposta, defasado = _ativos.obter("ativos", _consultar)
    return {"atualizado": resposta["atualizado"], "avisos": filtrar(lat, lon, resposta)}, defasado
