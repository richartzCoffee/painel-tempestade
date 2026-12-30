"""Imagens do mapa. O servidor baixa cada uma só uma vez e a entrega a todos os aparelhos.

Só existem imagens da região configurada: um quadrado de RAIO_KM para cada lado do lugar.
"""

import json
import math
import os
import re
import shutil
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from http.client import HTTPException, HTTPSConnection, IncompleteRead
from pathlib import Path

from .rede import AGENTE, Cache, FonteIndisponivel

RAIO_KM = 500  # O mesmo valor está em web/mapa.js.
LIMITE_IMAGEM = 1_000_000
HORA = 3600
_ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/{}/MapServer/tile/{{z}}/{{y}}/{{x}}"
BASES = {
    "escuro": _ESRI.format("Canvas/World_Dark_Gray_Base"),
    "escuro-nomes": _ESRI.format("Canvas/World_Dark_Gray_Reference"),
    "terreno": _ESRI.format("World_Imagery"),
    "terreno-nomes": _ESRI.format("Reference/World_Boundaries_and_Places"),
    "ruas": "https://tiles.openfreemap.org/planet",
    "relevo": "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png",
}
_GIBS = ("https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/{}/default/{{momento}}"
         "/GoogleMapsCompatible_Level{}/{{z}}/{{y}}/{{x}}.png")
SATELITES = {
    ("leste", "geocolor"): ("GOES-East_ABI_GeoColor", 7),
    ("leste", "infravermelho"): ("GOES-East_ABI_Band13_Clean_Infrared", 6),
    ("oeste", "geocolor"): ("GOES-West_ABI_GeoColor", 7),
    ("oeste", "infravermelho"): ("GOES-West_ABI_Band13_Clean_Infrared", 6),
    ("himawari", "infravermelho"): ("Himawari_AHI_Band13_Clean_Infrared", 6),
}
RADAR = "https://api.rainviewer.com/public/weather-maps.json"
QUADROS_RADAR = 13
VALIDADE_RELEVO = 180 * 24 * HORA  # O terreno não muda.
ZOOM_BASE = 13
ZOOM_RUAS = 14
ZOOM_RADAR = 7


class ForaDaRegiao(ValueError):
    """A imagem pedida não é da região configurada."""


def _tipo(dados):
    if dados.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if dados.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if dados.startswith(b"\x1a"):
        return "application/x-protobuf"
    return None


def na_regiao(lat, lon, z, x, y):
    """O quadrado da imagem toca a região? Vale também sobre o meridiano de 180°."""
    n = 2 ** z

    def coluna(longitude):
        return (longitude + 180) / 360 * n

    def linha(latitude):
        seno = math.sin(math.radians(max(-85.05, min(85.05, latitude))))
        return (0.5 - math.atanh(seno) / (2 * math.pi)) * n

    d_lat = RAIO_KM / 111.32
    d_lon = min(180, d_lat / max(0.01, math.cos(math.radians(lat))))
    if not linha(lat + d_lat) < y + 1 or not y < linha(lat - d_lat):
        return False
    oeste, leste = coluna(lon - d_lon), coluna(lon + d_lon)
    return any(oeste < volta + 1 and volta < leste for volta in (x - n, x, x + n))


def na_area_do_inpe(z, x, y):
    n = 2 ** z
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (y + 0.5) / n))))
    lon = (x + 0.5) / n * 360 - 180
    return -36 <= lat <= 7 and -76 <= lon <= -33


class _Ritmo:
    """Espera a vez em vez de estourar o limite por minuto de uma fonte."""

    ESPERA = 12  # Segundos. O navegador desiste de uma imagem aos 14.

    def __init__(self, por_minuto, simultaneas=6):
        self._por_minuto = por_minuto
        self._vagas = threading.BoundedSemaphore(simultaneas)
        self._inicios = deque()
        self._trava = threading.Lock()
        self._pausa = 0

    def pausar(self, segundos):
        self._pausa = time.monotonic() + segundos

    @contextmanager
    def vez(self):
        prazo = time.monotonic() + self.ESPERA
        if not self._vagas.acquire(timeout=self.ESPERA):
            raise FonteIndisponivel("Muitas imagens pedidas ao mesmo tempo.")
        try:
            while True:
                with self._trava:
                    agora = time.monotonic()
                    while self._inicios and agora - self._inicios[0] >= 60:
                        self._inicios.popleft()
                    livre = agora >= self._pausa
                    if livre and len(self._inicios) < self._por_minuto:
                        self._inicios.append(agora)
                        break
                if not livre or agora >= prazo:
                    raise FonteIndisponivel("Limite de imagens por minuto atingido.")
                time.sleep(0.25)
            yield
        finally:
            self._vagas.release()


class _SemRedirecionamento(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


_http = urllib.request.build_opener(_SemRedirecionamento())


def _ler(resposta, limite):
    """Até `limite` bytes. `read` com limite não avisa quando a conexão cai antes do fim."""
    dados = resposta.read(limite)
    if getattr(resposta, "length", None) and len(dados) < limite:
        raise IncompleteRead(dados, resposta.length)
    return dados


def _usa_proxy(url):
    """Se o sistema manda este endereço por um proxy. Nesse caso, quem baixa é o urllib."""
    return bool(urllib.request.getproxies().get("https")) and not urllib.request.proxy_bypass(urllib.parse.urlsplit(url).netloc)


class _Conexoes:
    """Reusa conexões HTTPS: abrir uma por bloco custa o triplo do tempo numa fonte distante."""

    OCIOSA = 15  # Segundos. Depois disso a fonte costuma fechar a conexão.

    def __init__(self):
        self._livres = {}
        self._trava = threading.Lock()

    def _pegar(self, maquina):
        with self._trava:
            livres = self._livres.setdefault(maquina, [])
            while livres:
                conexao, desde = livres.pop()
                if time.monotonic() - desde < self.OCIOSA:
                    return conexao, True
                conexao.close()
        return HTTPSConnection(maquina, timeout=12), False

    def baixar(self, url, limite):
        """(código HTTP, até `limite` bytes). Não segue redirecionamento."""
        partes = urllib.parse.urlsplit(url)
        while True:
            conexao, usada = self._pegar(partes.netloc)
            try:
                conexao.request("GET", partes.path, headers={"User-Agent": AGENTE})
                resposta = conexao.getresponse()
                dados = _ler(resposta, limite)
            except (OSError, HTTPException) as erro:
                conexao.close()
                # Fonte lenta ou bloco cortado não se resolvem com outra conexão guardada.
                if usada and not isinstance(erro, (TimeoutError, IncompleteRead)):
                    continue  # A fonte fechou a conexão guardada. Tentar com outra.
                raise
            if resposta.isclosed() and not resposta.will_close:
                with self._trava:
                    self._livres[partes.netloc].append((conexao, time.monotonic()))
            else:
                conexao.close()
            return resposta.status, dados


_conexoes = _Conexoes()


class Mosaicos:
    def __init__(self, pasta, limite_bytes):
        self.pasta = Path(pasta)
        self.limite_bytes = limite_bytes
        # O RainViewer aceita 100 pedidos por minuto e por endereço.
        self._ritmos = {"radar": _Ritmo(90), "satelite": _Ritmo(300),
                        "base": _Ritmo(300), "relevo": _Ritmo(900, 12), "ruas": _Ritmo(600)}
        # A memória junta pedidos iguais e simultâneos. O disco guarda o resto.
        self._memoria = Cache(300, 5 * 60)
        self._radar = Cache(1, 2 * 60)
        self._ruas = Cache(1, 24 * HORA)
        self._trava = threading.Lock()
        self._limpeza = 0

    # Radar

    def quadros_radar(self):
        """[{"id", "hora_utc"}] em ordem, e se a lista é antiga por falha da fonte."""
        (_, quadros), defasado = self._radar.obter("quadros", self._consultar_radar)
        return [{"id": i, "hora_utc": h} for i, h in quadros], defasado

    def _consultar_radar(self):
        try:
            dados = json.loads(self._baixar(RADAR, "radar"))
            servidor = dados["host"]
            if not re.fullmatch(r"https://[a-z0-9.-]+\.rainviewer\.com", servidor):
                raise ValueError("Endereço de radar inválido.")
            quadros = []
            for quadro in dados["radar"]["past"]:
                caminho = re.fullmatch(r"/v2/radar/([A-Za-z0-9_-]{1,64})", quadro["path"])
                if caminho:
                    hora = datetime.fromtimestamp(quadro["time"], UTC)
                    quadros.append((caminho[1], hora.strftime("%Y-%m-%dT%H:%M:%SZ")))
        except (ValueError, KeyError, TypeError, OverflowError, OSError, RecursionError) as erro:
            raise FonteIndisponivel("Resposta inválida do radar.") from erro
        if not quadros:
            raise FonteIndisponivel("Sem horários de radar.")
        return servidor, sorted(quadros, key=lambda q: q[1])[-QUADROS_RADAR:]

    # Imagens

    def obter(self, local, camada, momento, z, x, y):
        """(bytes, tipo, segundos que o navegador pode guardar)."""
        origem, ritmo, zoom, validade = self._origem(camada, momento)
        if not 0 <= z <= zoom or not (0 <= x < 2 ** z and 0 <= y < 2 ** z):
            raise ForaDaRegiao("Imagem inexistente.")
        # O relevo 3D pode ser levado a qualquer lugar da área do INPE.
        livre = camada in ("relevo", "ruas") and z >= 9 and na_area_do_inpe(z, x, y)
        if not livre and not na_regiao(local["lat"], local["lon"], z, x, y):
            raise ForaDaRegiao("Imagem fora da região configurada.")
        arquivo = self.pasta / camada / momento / f"{z}-{x}-{y}"
        dados, _ = self._memoria.obter(str(arquivo), lambda: self._ler_ou_baixar(
            arquivo, validade, lambda: self._baixar(origem().format(momento=momento, z=z, x=x, y=y), ritmo)))
        return dados, _tipo(dados), validade

    def _origem(self, camada, momento):
        """(função que dá o endereço, ritmo, zoom máximo, validade). Recusa nomes desconhecidos."""
        if camada in BASES and momento == "atual":
            if camada == "ruas":
                return self._url_ruas, "ruas", ZOOM_RUAS, 7 * 24 * HORA
            if camada == "relevo":
                return (lambda: BASES[camada]), "relevo", ZOOM_BASE, VALIDADE_RELEVO
            return (lambda: BASES[camada]), "base", ZOOM_BASE, 24 * HORA
        if camada == "radar" and re.fullmatch(r"[A-Za-z0-9_-]{1,64}", momento):
            return (lambda: self._url_radar(momento)), "radar", ZOOM_RADAR, 3 * HORA
        satelite, _, nome = camada.partition("-")
        if (satelite, nome) in SATELITES and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", momento):
            idade = datetime.now(UTC) - datetime.fromisoformat(momento)
            if timedelta(0) <= idade < timedelta(hours=12):
                identificador, zoom = SATELITES[satelite, nome]
                return (lambda: _GIBS.format(identificador, zoom)), "satelite", zoom, 3 * HORA
        raise ForaDaRegiao("Imagem inexistente.")

    def _url_ruas(self):
        """O endereço das ruas muda a cada semana e vem de um índice."""
        def consultar():
            try:
                url = json.loads(self._baixar(BASES["ruas"], "ruas"))["tiles"][0]
                if not re.fullmatch(r"https://tiles\.openfreemap\.org/planet/[A-Za-z0-9_]+/\{z\}/\{x\}/\{y\}\.pbf", url):
                    raise ValueError("Endereço de ruas inválido.")
                return url
            except (ValueError, KeyError, IndexError, TypeError, RecursionError) as erro:
                raise FonteIndisponivel("Resposta inválida do OpenFreeMap.") from erro
        return self._ruas.obter("url", consultar)[0]

    def _url_radar(self, momento):
        (servidor, quadros), _ = self._radar.obter("quadros", self._consultar_radar)
        if momento not in (i for i, _ in quadros):
            raise FonteIndisponivel("Imagem de radar antiga.")
        return servidor + "/v2/radar/{momento}/256/{z}/{x}/{y}/2/1_1.png"

    def _ler_ou_baixar(self, arquivo, validade, baixar):
        try:
            guardado = arquivo.read_bytes()
            if time.time() - arquivo.stat().st_mtime < validade:
                return guardado
        except OSError:
            guardado = None
        try:
            dados = baixar()
            if not _tipo(dados):
                raise FonteIndisponivel("A fonte não enviou uma imagem.")
        except FonteIndisponivel:
            if guardado:
                return guardado  # Um mapa de fundo antigo ainda serve.
            raise
        self._guardar(arquivo, dados)
        return dados

    def _guardar(self, arquivo, dados):
        try:
            arquivo.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=arquivo.parent, delete=False) as temporario:
                temporario.write(dados)
            os.replace(temporario.name, arquivo)
            self._descartar_antigas()
        except OSError as erro:
            # Disco cheio não impede de mostrar a imagem.
            print("falha ao guardar imagem do mapa:", type(erro).__name__, flush=True)

    def _descartar_antigas(self):
        with self._trava:
            if time.monotonic() < self._limpeza:
                return
            self._limpeza = time.monotonic() + 600
        self.descartar()

    def _arquivos(self):
        """(data, tamanho, caminho) de cada imagem guardada."""
        for pasta, _, nomes in os.walk(self.pasta):
            for nome in nomes:
                arquivo = Path(pasta) / nome
                try:
                    estado = arquivo.stat()
                except OSError:
                    continue
                yield estado.st_mtime, estado.st_size, arquivo

    def tamanho(self):
        return sum(tamanho for _, tamanho, _ in self._arquivos())

    def descartar(self):
        """Apaga as imagens vencidas e, se ainda não couberem no limite, as mais antigas."""
        agora = time.time()
        arquivos = []
        for data, tamanho, arquivo in self._arquivos():
            camada = arquivo.parts[-3]
            if agora - data > (VALIDADE_RELEVO if camada == "relevo" else 7 * 24 * HORA if camada in BASES else 4 * HORA):
                arquivo.unlink(missing_ok=True)
            else:
                arquivos.append((data, tamanho, arquivo))
        total = sum(tamanho for _, tamanho, _ in arquivos)
        for _, tamanho, arquivo in sorted(arquivos, key=lambda a: a[0]):
            if total <= self.limite_bytes:
                break
            arquivo.unlink(missing_ok=True)
            total -= tamanho
        for pasta in self.pasta.glob("*/*"):
            try:
                pasta.rmdir()  # Só sai a pasta que ficou vazia.
            except OSError:
                pass

    def limpar(self):
        """Ao trocar de região, as imagens da anterior não servem mais e revelam onde era."""
        self._memoria.itens.clear()
        shutil.rmtree(self.pasta, ignore_errors=True)

    def _baixar(self, url, ritmo):
        pedido = urllib.request.Request(url, headers={"User-Agent": AGENTE})
        with self._ritmos[ritmo].vez():
            try:
                if ritmo in ("relevo", "ruas") and not _usa_proxy(url):
                    codigo, dados = _conexoes.baixar(url, LIMITE_IMAGEM + 1)
                    if codigo != 200:
                        raise urllib.error.HTTPError(url, codigo, "", {}, None)
                else:
                    with _http.open(pedido, timeout=12) as resposta:
                        dados = _ler(resposta, LIMITE_IMAGEM + 1)
            except urllib.error.HTTPError as erro:
                erro.close()
                if erro.code in (403, 429):
                    self._ritmos[ritmo].pausar(60)
                raise FonteIndisponivel(f"Resposta HTTP {erro.code} da fonte de imagens.") from erro
            except (OSError, HTTPException) as erro:
                raise FonteIndisponivel("Falha de comunicação com a fonte de imagens.") from erro
        if len(dados) > LIMITE_IMAGEM:
            raise FonteIndisponivel("Imagem acima do limite de tamanho.")
        return dados
