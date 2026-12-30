"""Relógio e rede simulados, comuns aos testes das fontes."""

import io
import json
import unittest
import urllib.parse
from collections import OrderedDict, deque
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from tempestade import mosaicos, rede
from tempestade.fontes import defesacivil, inmet, metar, openmeteo, samet, satelite

PNG = b"\x89PNG\r\n\x1a\n" + bytes(20)
AMOSTRAS = Path(__file__).with_name("amostras")


def amostra(nome):
    return json.loads((AMOSTRAS / (nome + ".json")).read_bytes())


def parametros(pedido):
    return dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(pedido.full_url).query))


class Resposta(io.BytesIO):
    def __init__(self, dados, status=200):
        super().__init__(dados if isinstance(dados, bytes) else json.dumps(dados).encode())
        self.status = status


class SemRede(unittest.TestCase):
    """O relógio parte de `inicio` e só anda quando o teste muda `segundos`."""

    def setUp(self):
        self.inicio = datetime(2026, 12, 29, 18, 45, 12, tzinfo=UTC)
        self.segundos = 0
        for modulo in (rede, defesacivil, inmet, metar, openmeteo, samet):
            self.enterContext(patch.object(modulo, "agora_utc", self.agora))
        relogio = SimpleNamespace(monotonic=lambda: self.segundos)
        for modulo in (rede, metar):
            self.enterContext(patch.object(modulo, "time", relogio))
        for cache in (openmeteo._buscas, openmeteo._previsoes, metar._aeroportos, metar._areas, inmet._ativos,
                      satelite._dominios):
            self.enterContext(patch.object(cache, "itens", OrderedDict()))
        self.enterContext(patch.object(rede, "_inicios", deque()))
        self.http = self.enterContext(patch.object(rede._http, "open"))
        self.imagens = self.enterContext(patch.object(mosaicos._http, "open"))
        self.blocos = self.enterContext(patch.object(mosaicos._conexoes, "baixar"))
        self.alertas = self.enterContext(patch.object(defesacivil._http, "open"))
        for http in (self.http, self.imagens, self.blocos, self.alertas):
            http.side_effect = AssertionError("Requisição inesperada")
        self.enterContext(patch.dict(defesacivil._estado))

    def agora(self):
        return self.inicio + timedelta(seconds=self.segundos)

    def responder(self, *dados):
        self.http.side_effect = [d if isinstance(d, (Exception, Resposta)) else Resposta(d) for d in dados]
