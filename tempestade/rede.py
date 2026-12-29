"""Acesso às fontes externas: limites, validação da resposta e cache em memória."""

import json
import math
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import OrderedDict, deque
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from http.client import HTTPException

AGENTE = "painel-tempestade/1.0"
CONSULTAS_SIMULTANEAS = 4
CONSULTAS_POR_MINUTO = 60
ESPERA_VAGA = 10
ESPERA_APOS_FALHA = 30
VALIDADE_MAXIMA = 6 * 3600  # Depois disso, um valor antigo não serve nem de reserva.


class FonteIndisponivel(Exception):
    """A consulta falhou ou excedeu os limites de acesso às fontes."""


def agora_utc():
    return datetime.now(UTC)


def numero(valor):
    """O próprio valor, se for um número finito. Senão, None."""
    if type(valor) in (int, float):
        try:
            if math.isfinite(valor):
                return valor
        except OverflowError:
            pass
    return None


def texto(valor):
    return valor.strip() if isinstance(valor, str) else ""


def validar_coordenadas(lat, lon):
    if numero(lat) is None or not -90 <= lat <= 90:
        raise ValueError("Informe uma latitude numérica entre -90 e 90.")
    if numero(lon) is None or not -180 <= lon <= 180:
        raise ValueError("Informe uma longitude numérica entre -180 e 180.")


def arredondar(lat, lon):
    """Cerca de 1 km: basta para a previsão e não revela o ponto exato às fontes."""
    validar_coordenadas(lat, lon)
    return round(float(lat), 2), round(float(lon), 2)


@dataclass
class _Entrada:
    valor: object = None
    coleta: float = 0
    erro: str = ""
    tentar_em: float = 0


class Cache:
    """LRU de sucessos e falhas. Só esperam entre si os pedidos da mesma chave."""

    def __init__(self, capacidade, validade):
        self.capacidade = capacidade
        self.validade = validade
        self.itens = OrderedDict()
        self._em_curso = {}
        self._trava = threading.Lock()

    def obter(self, chave, consultar, utilizavel=lambda valor: True):
        """Devolve (valor, defasado). Defasado é o último sucesso após uma falha."""
        while True:
            with self._trava:
                agora = time.monotonic()
                anterior = self.itens.get(chave)
                if anterior is not None:
                    self.itens.move_to_end(chave)
                    if agora < anterior.tentar_em:
                        return self._antigo(anterior, agora, utilizavel)
                    if (not anterior.erro and agora - anterior.coleta < self.validade
                            and utilizavel(anterior.valor)):
                        return anterior.valor, False
                evento = self._em_curso.get(chave)
                if evento is None:
                    self._em_curso[chave] = threading.Event()
                    break
            evento.wait()

        try:
            try:
                entrada = _Entrada(consultar(), time.monotonic())
            except FonteIndisponivel as erro:
                anterior = anterior or _Entrada()
                entrada = _Entrada(anterior.valor, anterior.coleta, str(erro),
                                   time.monotonic() + ESPERA_APOS_FALHA)
            with self._trava:
                self.itens[chave] = entrada
                self.itens.move_to_end(chave)
                if len(self.itens) > self.capacidade:
                    self.itens.popitem(last=False)
            if entrada.erro:
                return self._antigo(entrada, time.monotonic(), utilizavel)
            return entrada.valor, False
        finally:
            with self._trava:
                self._em_curso.pop(chave).set()

    @staticmethod
    def _antigo(entrada, agora, utilizavel):
        # Uma falha nunca renova a data da última coleta bem-sucedida.
        if (entrada.valor is not None and agora - entrada.coleta <= VALIDADE_MAXIMA
                and utilizavel(entrada.valor)):
            return entrada.valor, True
        raise FonteIndisponivel(entrada.erro)


_vagas = threading.BoundedSemaphore(CONSULTAS_SIMULTANEAS)
_inicios = deque()
_trava_inicios = threading.Lock()


@contextmanager
def _vaga():
    # Uma fonte lenta pode ocupar as vagas. Esperar um pouco evita recusar outro aparelho.
    if not _vagas.acquire(timeout=ESPERA_VAGA):
        raise FonteIndisponivel("Limite de consultas simultâneas atingido.")
    try:
        with _trava_inicios:
            agora = time.monotonic()
            while _inicios and agora - _inicios[0] >= 60:
                _inicios.popleft()
            if len(_inicios) >= CONSULTAS_POR_MINUTO:
                raise FonteIndisponivel("Limite de consultas por minuto atingido.")
            _inicios.append(agora)
        yield
    finally:
        _vagas.release()


class _SemRedirecionamento(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


_http = urllib.request.build_opener(_SemRedirecionamento())


def baixar(url, limite, parametros=None, timeout=25):
    """Baixa até `limite` bytes. Uma resposta 204 volta como bytes vazios."""
    if parametros:
        url += "?" + urllib.parse.urlencode(parametros)
    pedido = urllib.request.Request(url, headers={"User-Agent": AGENTE})
    with _vaga():
        try:
            with _http.open(pedido, timeout=timeout) as resposta:
                if resposta.status not in (200, 204):
                    raise FonteIndisponivel(f"Resposta HTTP {resposta.status} da fonte.")
                dados = resposta.read(limite + 1)
        except urllib.error.HTTPError as erro:
            erro.close()
            raise FonteIndisponivel(f"Resposta HTTP {erro.code} da fonte.") from erro
        except (OSError, HTTPException) as erro:
            raise FonteIndisponivel("Falha de comunicação com a fonte.") from erro
    if len(dados) > limite:
        raise FonteIndisponivel("Resposta acima do limite de tamanho.")
    return dados


def _constante_invalida(valor):
    # O decodificador padrão também aceitaria NaN e Infinity, inválidos em JSON.
    raise ValueError(valor)


def ler_json(dados):
    return json.loads(dados, parse_constant=_constante_invalida)


def baixar_json(url, limite, parametros=None, timeout=25):
    try:
        return ler_json(baixar(url, limite, parametros, timeout))
    except (ValueError, RecursionError) as erro:
        raise FonteIndisponivel("Resposta inválida da fonte.") from erro
