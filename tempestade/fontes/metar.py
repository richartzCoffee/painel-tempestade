"""Boletins METAR de aeroportos, pela API aberta do Aviation Weather Center (NOAA)."""

import math
import re
import time
from datetime import UTC, datetime, timedelta

from ..rede import (Cache, FonteIndisponivel, agora_utc, arredondar, baixar, ler_json, numero, texto,
                    validar_coordenadas)

URL = "https://aviationweather.gov/api/data/metar"
RAIOS = (1, 2.5)  # Graus: a segunda busca só ocorre se a primeira não achar nada.
PRAZO = 25
IDADE_MAXIMA = timedelta(hours=2)

_aeroportos = Cache(40, 10 * 60)
_areas = Cache(12, 10 * 60)

# Grupos inteiros de tempo presente ou recente. Não procurar "TS" em substrings.
_TROVOADA = re.compile(r"(?P<prefixo>RE|VC|[+-])?TS(?:DZ|RA|SN|SG|PL|GR|GS|UP){0,3}")


def trovoadas(bruto):
    """(observada, recente). O que vem depois da tendência não é observação."""
    observada = recente = False
    for grupo in bruto.upper().strip().rstrip("=").split():
        if grupo in ("RMK", "NOSIG", "BECMG", "TEMPO") or re.fullmatch(r"FM\d{4,6}", grupo):
            break
        codigo = _TROVOADA.fullmatch(grupo)
        if codigo:
            if codigo["prefixo"] == "RE":
                recente = True
            else:
                observada = True
    return observada, recente


def umidade(temperatura, orvalho):
    """Umidade relativa (%) pela fórmula de Magnus."""
    if numero(temperatura) is None or numero(orvalho) is None or min(temperatura, orvalho) <= -100:
        return None

    def pressao_vapor(t):
        return math.exp(17.625 * t / (243.04 + t))

    return round(min(100, 100 * pressao_vapor(orvalho) / pressao_vapor(temperatura)))


def _caixas(lat, lon, raio):
    sul = max(-90, lat - raio)
    norte = min(90, lat + raio)
    # Se a caixa alcança um polo, todas as longitudes são relevantes.
    if sul == -90 or norte == 90:
        return [(sul, -180, norte, 180)]
    largura = raio / math.cos(math.radians(lat))
    oeste, leste = round(lon - largura, 2), round(lon + largura, 2)
    if oeste < -180:
        return [(sul, -180, norte, leste), (sul, oeste + 360, norte, 180)]
    if leste > 180:
        return [(sul, oeste, norte, 180), (sul, -180, norte, leste - 360)]
    return [(sul, oeste, norte, leste)]


def _distancia(lat, lon, outra_lat, outra_lon):
    a = (math.sin(math.radians(outra_lat - lat) / 2) ** 2
         + math.cos(math.radians(lat)) * math.cos(math.radians(outra_lat))
         * math.sin(math.radians(outra_lon - lon) / 2) ** 2)
    return 2 * 6371 * math.asin(math.sqrt(min(1, a)))


def _hora(item):
    if item.get("obsTime") is not None:
        return datetime.fromtimestamp(numero(item["obsTime"]), UTC)
    hora = datetime.fromisoformat(item.get("reportTime"))
    return hora.astimezone(UTC) if hora.tzinfo else hora.replace(tzinfo=UTC)


def _kmh(nos):
    return None if numero(nos) is None else numero(round(nos * 1.852, 1))


def _recente(hora):
    return timedelta(0) <= agora_utc() - hora <= IDADE_MAXIMA


def _candidato(item):
    """(item, hora) de um boletim aproveitável, ou None."""
    if not isinstance(item, dict) or not texto(item.get("icaoId")):
        return None
    bruto = texto(item.get("rawOb"))
    if not bruto or "NIL" in bruto.upper().rstrip("=").split():
        return None
    try:
        validar_coordenadas(item.get("lat"), item.get("lon"))
        hora = _hora(item)
    except (TypeError, ValueError, OverflowError, OSError):
        return None
    return (item, hora) if _recente(hora) else None


def _boletim(item, distancia, hora):
    observada, recente = trovoadas(item["rawOb"])
    direcao = item.get("wdir")
    return {
        "codigo": item["icaoId"], "nome": texto(item.get("name")) or item["icaoId"],
        "lat": item["lat"], "lon": item["lon"], "distancia_km": round(distancia, 1),
        "hora_utc": hora.isoformat(timespec="seconds").replace("+00:00", "Z"),
        "bruto": item["rawOb"], "trovoada": observada, "trovoada_recente": recente,
        "temperatura": numero(item.get("temp")),
        "umidade": umidade(item.get("temp"), item.get("dewp")),
        "vento_kmh": _kmh(item.get("wspd")), "rajada_kmh": _kmh(item.get("wgst")),
        "vento_dir": numero(direcao),  # "VRB" (variável) vira None.
        "pressao": numero(item.get("altim")),
    }


def _consultar_caixa(caixa, timeout):
    bruto = baixar(URL, 2_000_000, {
        "bbox": ",".join(f"{x:.2f}" for x in caixa), "format": "json", "hours": 2}, timeout)
    try:
        dados = ler_json(bruto) if bruto else []  # 204: nenhum aeroporto na caixa.
    except (ValueError, RecursionError) as erro:
        raise FonteIndisponivel("Resposta inválida da fonte.") from erro
    if not isinstance(dados, list):
        raise FonteIndisponivel("Resposta METAR inválida.")
    return dados


def _consultar(lat, lon):
    prazo = time.monotonic() + PRAZO
    for raio in RAIOS:
        candidatos = []
        # Consultar os dois lados da linha de data antes de escolher o mais próximo.
        for caixa in _caixas(lat, lon, raio):
            restante = prazo - time.monotonic()
            if restante <= 0:
                raise FonteIndisponivel("Tempo esgotado na consulta de aeroportos.")
            candidatos.extend(filter(None, map(_candidato, _consultar_caixa(caixa, restante))))
        if candidatos:
            distancias = [_distancia(lat, lon, item["lat"], item["lon"]) for item, _ in candidatos]
            melhor = min(range(len(candidatos)),
                         key=lambda i: (distancias[i], -candidatos[i][1].timestamp()))
            item, hora = candidatos[melhor]
            return _boletim(item, distancias[melhor], hora)
    return None


def _vigente(boletim):
    return boletim is None or _recente(datetime.fromisoformat(boletim["hora_utc"]))


def aeroporto(lat, lon):
    """Devolve (boletim mais novo do aeroporto mais próximo ou None, defasado)."""
    ponto = arredondar(lat, lon)
    boletim, defasado = _aeroportos.obter(ponto, lambda: _consultar(*ponto), _vigente)
    return boletim and boletim.copy(), defasado


def _consultar_area(sul, oeste):
    bruto = baixar(URL, 3_000_000, {
        "bbox": f"{sul},{oeste},{sul + 3},{oeste + 3}", "format": "json", "hours": 24}, 10)
    try:
        dados = ler_json(bruto) if bruto else []
    except (ValueError, RecursionError) as erro:
        raise FonteIndisponivel("Resposta inválida da fonte.") from erro
    if not isinstance(dados, list):
        raise FonteIndisponivel("Resposta METAR inválida.")
    aeroportos = {}
    for item in dados:
        temperatura = numero(item.get("temp")) if isinstance(item, dict) else None
        if temperatura is None or abs(temperatura) > 60 or not texto(item.get("icaoId")):
            continue
        try:
            validar_coordenadas(item.get("lat"), item.get("lon"))
            hora = _hora(item)
        except (TypeError, ValueError, OverflowError, OSError):
            continue
        nome = (texto(item.get("name")) or item["icaoId"]).split(",")[0][:60]
        aeroporto = aeroportos.setdefault(item["icaoId"], {
            "codigo": item["icaoId"], "nome": "Aeroporto " + nome, "lat": item["lat"], "lon": item["lon"], "leituras": {}})
        aeroporto["leituras"][hora.strftime("%Y-%m-%dT%H:%M:%SZ")] = temperatura
    return list(aeroportos.values())


def temperaturas(lat, lon, raio):
    """(aeroportos a até `raio` graus com as medições de 24 horas, defasado).

    A área pedida tem 3° de lado e começa num grau inteiro: serve a vários movimentos do mapa
    e não revela o ponto à fonte.
    """
    area = math.floor(lat) - 1, math.floor(lon) - 1
    aeroportos, defasado = _areas.obter(area, lambda: _consultar_area(*area))
    agora = agora_utc()
    desde, ate = ((agora - timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M:%SZ") for h in (24, 0))
    perto = []
    for a in aeroportos:
        serie = [{"hora_utc": h, "temperatura": t} for h, t in sorted(a["leituras"].items()) if desde <= h <= ate]
        if serie and abs(a["lat"] - lat) <= raio and abs(a["lon"] - lon) <= raio:
            perto.append({**{c: a[c] for c in ("codigo", "nome", "lat", "lon")}, "fonte": "Aeroporto · METAR (NOAA)",
                          "serie": serie, "ultima": serie[-1]})
    return perto, defasado
