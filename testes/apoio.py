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

from tempestade import rede
from tempestade.fontes import inmet, metar, openmeteo, satelite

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
        for modulo in (rede, inmet, metar, openmeteo):
            self.enterContext(patch.object(modulo, "agora_utc", self.agora))
        relogio = SimpleNamespace(monotonic=lambda: self.segundos)
        for modulo in (rede, metar):
            self.enterContext(patch.object(modulo, "time", relogio))
        for cache in (openmeteo._buscas, openmeteo._previsoes, metar._aeroportos, inmet._ativos,
                      satelite._dominios):
            self.enterContext(patch.object(cache, "itens", OrderedDict()))
        self.enterContext(patch.object(rede, "_inicios", deque()))
        self.http = self.enterContext(patch.object(rede._http, "open"))
        self.http.side_effect = AssertionError("Requisição inesperada")

    def agora(self):
        return self.inicio + timedelta(seconds=self.segundos)

    def responder(self, *dados):
        self.http.side_effect = [d if isinstance(d, (Exception, Resposta)) else Resposta(d) for d in dados]
