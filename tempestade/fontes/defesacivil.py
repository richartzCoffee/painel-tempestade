"""Alertas públicos das defesas civis do Brasil (IDAP), no formato CAP 1.2.

O arquivo é nacional e passa de 20 MB. Por isso só o coletor o baixa, lendo aos poucos, e
guarda apenas os alertas cuja área inclui o lugar configurado.
"""

import threading
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from http.client import HTTPException

from ..rede import AGENTE, FonteIndisponivel, agora_utc

URL = "https://idapfile.mdr.gov.br/idap/api/rss/cap"
LIMITE = 200_000_000
BRASILIA = timezone(timedelta(hours=-3))
# gravidade no CAP: (ordem, nome, cor)
GRAVIDADES = {"Extreme": (0, "Extremo", "#ff3b30"), "Severe": (1, "Severo", "#ff8c1a"),
              "Moderate": (2, "Moderado", "#ffd60a"), "Minor": (3, "Baixo", "#5ac8fa")}
_CAP = "{urn:oasis:names:tc:emergency:cap:1.2}"

_http = urllib.request.build_opener()
_trava = threading.Lock()
_estado = {"local": None, "atualizado": None, "erro": None, "alertas": []}


class _Limitada:
    """Interrompe a leitura de uma resposta grande demais."""

    def __init__(self, resposta):
        self._resposta = resposta
        self._lidos = 0

    def read(self, tamanho=65536):
        dados = self._resposta.read(tamanho)
        self._lidos += len(dados)
        if self._lidos > LIMITE:
            raise FonteIndisponivel("Arquivo de alertas acima do limite de tamanho.")
        return dados


def _contem(poligono, lat, lon):
    """Conta quantos lados cruzam um raio que sai do ponto. O CAP usa "lat,lon lat,lon"."""
    pontos = [tuple(map(float, par.split(","))) for par in (poligono or "").split()]
    dentro = False
    for (y1, x1), (y2, x2) in zip(pontos, pontos[1:] + pontos[:1]):
        if (y1 > lat) != (y2 > lat) and lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1:
            dentro = not dentro
    return dentro


def _hora(valor):
    return datetime.fromisoformat(valor).astimezone(BRASILIA)


def _ler_alerta(alerta, lat, lon):
    """O alerta em texto simples, ou None se não vale para o lugar."""
    if alerta.findtext(_CAP + "status") != "Actual" or alerta.findtext(_CAP + "msgType") == "Cancel":
        return None
    for info in alerta.iter(_CAP + "info"):
        def campo(nome):
            return (info.findtext(_CAP + nome) or "").strip()

        fim = _hora(campo("expires"))
        if fim <= agora_utc() or not any(_contem(p.text, lat, lon) for p in info.iter(_CAP + "polygon")):
            continue
        ordem, severidade, cor = GRAVIDADES.get(campo("severity"), (4, "Não informado", ""))
        return {
            "id": (alerta.findtext(_CAP + "identifier") or "").strip(), "ordem": ordem,
            "enviado": _hora(alerta.findtext(_CAP + "sent")), "fim_em": fim,
            "aviso": {
                "fonte": "Defesa Civil", "orgao": campo("senderName"),
                "descricao": (campo("event") or "Alerta").capitalize(), "severidade": severidade, "aviso_cor": cor,
                "inicio": _hora(campo("onset") or alerta.findtext(_CAP + "sent")).strftime("%Y-%m-%dT%H:%M:%S"),
                "fim": fim.strftime("%Y-%m-%dT%H:%M:%S"),
                "riscos": [campo("description")] if campo("description") else [],
                "instrucoes": [t.strip() for t in campo("instruction").splitlines() if t.strip()]}}
    return None


def ler_alertas(arquivo, lat, lon):
    """Alertas em vigor que incluem o ponto, do mais grave ao menos grave."""
    recentes, cancelados = {}, set()
    raiz = None
    for evento, no in ET.iterparse(arquivo, events=("start", "end")):
        if raiz is None:
            raiz = no
        if evento != "end" or no.tag != _CAP + "alert":
            continue
        if no.findtext(_CAP + "msgType") in ("Cancel", "Update"):
            # Cada referência tem a forma "remetente,identificador,data".
            for referencia in (no.findtext(_CAP + "references") or "").split():
                cancelados.update(referencia.split(",")[1:2])
        try:
            alerta = _ler_alerta(no, lat, lon)
        except (ValueError, TypeError, OverflowError):
            alerta = None  # Um alerta malformado não esconde os outros.
        raiz.clear()  # Sem isto, o arquivo inteiro ficaria na memória.
        if alerta:
            recentes[alerta["id"]] = alerta
    vigentes = [a for i, a in recentes.items() if i not in cancelados]
    # O mesmo órgão reenvia o mesmo evento com texto novo. Vale o último.
    ultimos = {}
    for alerta in sorted(vigentes, key=lambda a: a["enviado"]):
        ultimos[alerta["aviso"]["orgao"], alerta["aviso"]["descricao"]] = alerta
    return sorted(ultimos.values(), key=lambda a: (a["ordem"], a["fim_em"]))


def atualizar(lat, lon):
    """Baixa os alertas do lugar. Chamada só pelo coletor."""
    pedido = urllib.request.Request(URL, headers={"User-Agent": AGENTE})
    try:
        with _http.open(pedido, timeout=30) as resposta:
            alertas = ler_alertas(_Limitada(resposta), lat, lon)
    except (OSError, HTTPException, ET.ParseError, FonteIndisponivel) as erro:
        with _trava:
            if _estado["local"] != (lat, lon):
                _estado.update(local=(lat, lon), atualizado=None, alertas=[])
            _estado["erro"] = "Os alertas da Defesa Civil não responderam."
        raise FonteIndisponivel(f"alertas da Defesa Civil: {type(erro).__name__}") from erro
    with _trava:
        _estado.update(local=(lat, lon), atualizado=agora_utc().isoformat(timespec="seconds"),
                       erro=None, alertas=alertas)


def avisos(lat, lon):
    """({"atualizado", "erro", "pendente"}, alertas em vigor), sem acessar a rede."""
    with _trava:
        estado = dict(_estado)
    if estado["local"] != (lat, lon):
        return {"atualizado": None, "erro": None, "pendente": True}, []
    agora = agora_utc()
    return ({"atualizado": estado["atualizado"], "erro": estado["erro"], "pendente": False},
            [a["aviso"] for a in estado["alertas"] if a["fim_em"] > agora])
