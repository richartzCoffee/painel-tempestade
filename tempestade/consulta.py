"""Reúne as fontes para um ponto. A falha de uma não derruba as outras."""

from concurrent.futures import ThreadPoolExecutor, TimeoutError as Esgotado
from datetime import datetime
from zoneinfo import ZoneInfo

from . import risco
from .fontes import defesacivil, inmet, metar, openmeteo
from .rede import FonteIndisponivel

PRAZO_AUXILIAR = 6  # Segundos. Depois disso, a consulta termina sozinha e enche o cache.
_auxiliares = ThreadPoolExecutor(4, thread_name_prefix="fonte")


def _previsao_guardada(banco, local):
    """Última previsão do banco, para quando a fonte não responde depois de reiniciar."""
    coletado, horas = banco.ultima_previsao(local["id"])
    if not horas:
        return None
    desvio = datetime.now(ZoneInfo(local["fuso"])).utcoffset()
    try:
        return openmeteo.recortar({
            "atualizado": coletado, "fuso": local["fuso"], "desvio_utc_s": int(desvio.total_seconds()),
            "horas": [risco.avaliar(h) for h in horas]})
    except FonteIndisponivel:
        return None


def _aguardar(tarefa, estado):
    """Resultado de uma fonte auxiliar, ou None. O motivo da falta fica em `estado`."""
    try:
        valor, defasado = tarefa.result(timeout=PRAZO_AUXILIAR)
    except Esgotado:
        estado["pendente"] = True
        return None
    except FonteIndisponivel as erro:
        estado["erro"] = str(erro)
        return None
    if defasado:
        estado["erro"] = "Dados antigos: a fonte não respondeu."
    return valor


def lugar(banco):
    """Só a região configurada é consultada. Para ver outra, é preciso trocar de região."""
    local = banco.local_monitorado()
    lat, lon = local["lat"], local["lon"]
    fontes = {nome: {"erro": None, "pendente": False} for nome in ("previsao", "metar", "inmet")}
    tarefa_metar = _auxiliares.submit(metar.aeroporto, lat, lon)
    tarefa_inmet = _auxiliares.submit(inmet.avisos, lat, lon) if inmet.cobre(lat, lon) else None

    try:
        previsao, defasada = openmeteo.previsao(lat, lon)
        if defasada:
            fontes["previsao"]["erro"] = "Previsão antiga: a fonte não respondeu."
    except FonteIndisponivel as erro:
        fontes["previsao"]["erro"] = str(erro)
        previsao = _previsao_guardada(banco, local)

    oficiais = _aguardar(tarefa_inmet, fontes["inmet"]) if tarefa_inmet else None
    fontes["inmet"]["atualizado"] = oficiais and oficiais["atualizado"]
    alertas = []
    if tarefa_inmet:
        fontes["defesacivil"], alertas = defesacivil.avisos(lat, lon)
    return {
        "local": {"lat": lat, "lon": lon},
        **(previsao or {"atualizado": None, "fuso": None, "desvio_utc_s": None, "horas": []}),
        "aeroporto": _aguardar(tarefa_metar, fontes["metar"]),
        "avisos": alertas + [{"fonte": "INMET", **a} for a in (oficiais["avisos"] if oficiais else [])],
        "fontes": fontes,
    }
