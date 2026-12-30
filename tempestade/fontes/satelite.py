"""Horários das imagens de satélite na NASA GIBS. As imagens vêm por mosaicos.py."""

import xml.etree.ElementTree as ET
from datetime import UTC, datetime, timedelta

from ..rede import Cache, FonteIndisponivel, baixar

URL = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0"
QUADROS = 13
PASSO = timedelta(minutes=10)
# satélite: {camada: (identificador na GIBS, nível de zoom)}
SATELITES = {
    "leste": {"geocolor": ("GOES-East_ABI_GeoColor", 7),
              "infravermelho": ("GOES-East_ABI_Band13_Clean_Infrared", 6)},
    "oeste": {"geocolor": ("GOES-West_ABI_GeoColor", 7),
              "infravermelho": ("GOES-West_ABI_Band13_Clean_Infrared", 6)},
    "himawari": {"infravermelho": ("Himawari_AHI_Band13_Clean_Infrared", 6)},
}

_dominios = Cache(8, 10 * 60)


def _data(valor):
    d = datetime.fromisoformat(valor.strip())
    return d.astimezone(UTC) if d.tzinfo else d.replace(tzinfo=UTC)


def ler_horarios(xml):
    """Últimos horários em UTC, sem preencher lacunas nem expandir anos de dados."""
    horarios = set()
    for dominio in ET.fromstring(xml).iter():
        if dominio.tag.split("}")[-1] != "Domain":
            continue
        for trecho in (dominio.text or "").split(","):
            partes = trecho.strip().split("/")
            if len(partes) == 1 and partes[0]:
                horarios.add(_data(partes[0]))
            elif len(partes) == 3 and partes[2].strip() == "PT10M":
                inicio, fim = map(_data, partes[:2])
                ultimo = (fim - inicio) // PASSO
                horarios.update(inicio + i * PASSO for i in range(max(0, ultimo - QUADROS + 1), ultimo + 1))
            # Limita a memória mesmo se o domínio tiver milhares de lacunas.
            if len(horarios) > 2 * QUADROS:
                horarios = set(sorted(horarios)[-QUADROS:])
    return [d.strftime("%Y-%m-%dT%H:%M:%SZ") for d in sorted(horarios)[-QUADROS:]]


def _consultar(camada, zoom):
    xml = baixar(f"{URL}/{camada}/default/GoogleMapsCompatible_Level{zoom}/all/all.xml", 2_000_000)
    try:
        horarios = ler_horarios(xml)
    except (ET.ParseError, ValueError) as erro:
        raise FonteIndisponivel("Resposta inválida da NASA GIBS.") from erro
    if not horarios:
        raise FonteIndisponivel("A NASA GIBS não informou horários.")
    return horarios


def horarios(satelite):
    """{"camadas": {nome: [horários]}, "falhas": [nomes]}. Uma camada não derruba a outra."""
    if satelite not in SATELITES:
        raise ValueError("Satélite desconhecido.")
    camadas, falhas = {}, []
    for nome, origem in SATELITES[satelite].items():
        try:
            camadas[nome], defasada = _dominios.obter(origem, lambda origem=origem: _consultar(*origem))
        except FonteIndisponivel:
            camadas[nome], defasada = [], True
        if defasada:
            falhas.append(nome)
    return {"camadas": camadas, "falhas": falhas}
