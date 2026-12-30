"""Temperatura do ar por hora, do SAMeT (INPE/CPTEC): células de cerca de 5 km na América do Sul.

Precisa do pacote opcional h5py. Sem ele, só o calor fica desligado.
"""

import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from array import array
from datetime import UTC, datetime, timedelta
from http.client import HTTPException
from pathlib import Path

from .. import leitor_inpe, rede
from ..leitor_inpe import BYTES, LIMITE, OESTE, PASSO, SEM_LEITOR, SUL, TAMANHO
from ..rede import AGENTE, FonteIndisponivel, agora_utc

URL = "https://ftp.cptec.inpe.br/modelos/tempo/SAMeT/HOURLY/%Y/%m/%d/SAMeT_CPTEC_%Y%m%d%H.nc"
RAIO = 0.6  # Graus para cada lado do ponto pedido.
HORA = timedelta(hours=1)
HORAS = 24
ATRASO = HORA + timedelta(minutes=8)  # O arquivo de HH sai perto de HH+1:06.
TEM_LEITOR = importlib.util.find_spec("h5py") is not None


def _faixa(inicio, centro):
    # A tolerância só compensa o arredondamento nas duas bordas.
    indices = [i for i in range(TAMANHO) if abs(inicio + i * PASSO - centro) <= RAIO + 1e-9]
    return slice(indices[0], indices[-1] + 1)


def _grade(lat, lon):
    linhas, colunas = _faixa(SUL, lat), _faixa(OESTE, lon)
    grade = {"lat0": round(SUL + linhas.start * PASSO, 2),
             "lon0": round(OESTE + colunas.start * PASSO, 2), "passo": PASSO,
             "linhas": linhas.stop - linhas.start, "colunas": colunas.stop - colunas.start}
    return grade, linhas, colunas


def coberto(lat, lon):
    return SUL <= lat <= 5.95 and OESTE <= lon <= -34.05


def _recortar(caminho, linhas, colunas):
    """Lê do disco só as linhas do recorte."""
    valores = []
    with open(caminho, "rb") as arquivo:
        for i in range(linhas.start, linhas.stop):
            arquivo.seek(2 * (i * TAMANHO + colunas.start))
            linha = array("h", arquivo.read(2 * (colunas.stop - colunas.start)))
            if sys.byteorder != "little":
                linha.byteswap()
            valores += [v / 10 if -400 <= v <= 600 else None for v in linha]
    return valores


def _ler(arquivo, destino):
    """As bibliotecas do leitor não ficam na memória do serviço."""
    resultado = subprocess.run([sys.executable, "-P", leitor_inpe.__file__, str(arquivo), str(destino)],
                               capture_output=True, timeout=60, check=True,
                               env=dict(os.environ, OPENBLAS_NUM_THREADS="1"))
    erro = json.loads(resultado.stdout).get("erro")
    if erro:
        raise FonteIndisponivel(erro)
    if os.path.getsize(destino) != BYTES:
        raise ValueError("Conversão incompleta.")


def _baixar(hora, destino):
    """Falso se o INPE ainda não publicou a hora."""
    pedido = urllib.request.Request(hora.strftime(URL), headers={"User-Agent": AGENTE})
    with tempfile.NamedTemporaryFile(suffix=".nc") as arquivo:
        try:
            with rede._http.open(pedido, timeout=30) as resposta:
                while bloco := resposta.read(65536):
                    if arquivo.tell() + len(bloco) > LIMITE:
                        raise FonteIndisponivel("Arquivo do INPE acima do limite de tamanho.")
                    arquivo.write(bloco)
        except urllib.error.HTTPError as erro:
            erro.close()
            if erro.code == 404:
                return False
            raise FonteIndisponivel(f"Resposta HTTP {erro.code} do INPE.") from erro
        except (OSError, HTTPException) as erro:
            raise FonteIndisponivel("Falha de comunicação com o INPE.") from erro
        arquivo.flush()
        _ler(arquivo.name, destino)
    return True


def _iso(hora):
    return hora.strftime("%Y-%m-%dT%H:%M:%SZ")


def _horas(agora, quantas=HORAS):
    ultima = (agora - ATRASO).replace(minute=0, second=0, microsecond=0)
    return [ultima - i * HORA for i in range(quantas)]


class Calor:
    """As 24 grades inteiras ficam em disco. Assim qualquer lugar é recortado na hora, sem nova busca."""

    def __init__(self, pasta):
        self.pasta = Path(pasta)
        self.trava = threading.Lock()
        self.acordar = threading.Event()
        self.prontas = set()
        self.ausentes = {}  # Hora: quando foi vista sem arquivo, ou com um arquivo defeituoso.
        self.falhas = {}  # Hora: tentativas que falharam na rede ou no disco.
        self.defeitos = 0  # Arquivos defeituosos em sequência.
        self.quantas = HORAS
        self.atualizado = self.erro = None
        self.uso = self.tentar_em = 0
        self.repetir = 60
        self._carregar(_horas(agora_utc()))

    def _arquivo(self, hora):
        return self.pasta / hora.strftime("%Y%m%d%H.i16")

    def _carregar(self, horas):
        nomes = {self._arquivo(h).name: h for h in horas}
        for arquivo in self.pasta.glob("20*"):
            estado = arquivo.stat()
            if arquivo.name in nomes and estado.st_size == BYTES:
                self.prontas.add(nomes[arquivo.name])
                self.atualizado = max(self.atualizado or "", _iso(datetime.fromtimestamp(estado.st_mtime, UTC)))
            else:
                arquivo.unlink(missing_ok=True)

    def limitar(self, espaco):
        """Guarda só as horas mais recentes que cabem em `espaco` bytes. Devolve quanto elas ocupam."""
        with self.trava:
            self.quantas = max(1, min(HORAS, espaco // BYTES))
            self._proxima(agora_utc())
        self.acordar.set()
        return self.quantas * BYTES

    def tamanho(self):
        with self.trava:
            return len(self.prontas) * BYTES

    def _proxima(self, agora):
        """Sob a trava. Hora que já pode ser pedida e prazo até rever a fila."""
        horas = _horas(agora, self.quantas)
        for h in self.prontas - set(horas):
            self.prontas.discard(h)
            self._arquivo(h).unlink(missing_ok=True)
        for registro in (self.ausentes, self.falhas):
            for h in registro.keys() - set(horas):
                del registro[h]
        if not TEM_LEITOR:
            self.erro = SEM_LEITOR
            return None, 3600
        espera = max(1, (horas[0] + HORA + ATRASO - agora).total_seconds())
        instante = time.monotonic()
        if instante < self.tentar_em:
            return None, min(espera, self.tentar_em - instante)
        candidatas = []
        for i, hora in enumerate(horas):
            if hora in self.prontas:
                continue
            if hora in self.ausentes:
                falta = self.ausentes[hora] + (600 if i < 3 else 3600) - instante
                if falta > 0:
                    espera = min(espera, falta)
                    continue
            candidatas.append(hora)
        # A hora que falhou vai para o fim da fila, para não segurar as outras.
        return min(candidatas, key=lambda h: self.falhas.get(h, 0), default=None), espera

    def _coletar(self, hora):
        arquivo = self._arquivo(hora)
        temporario = arquivo.with_suffix(".tmp")
        publicado, erro, defeito = False, None, False
        try:
            self.pasta.mkdir(mode=0o700, parents=True, exist_ok=True)
            publicado = _baixar(hora, temporario)
            if publicado:
                temporario.replace(arquivo)
        except FonteIndisponivel as exc:
            erro = str(exc)
        except OSError:
            erro = "Falha ao guardar o arquivo do INPE."
        except (ValueError, subprocess.SubprocessError):
            erro, defeito = "Falha ao ler o arquivo do INPE.", True
        finally:
            temporario.unlink(missing_ok=True)
        with self.trava:
            if defeito:
                self.ausentes[hora] = time.monotonic()
                self.defeitos += 1
                if self.defeitos < 3:
                    # O defeito é deste arquivo. Com outras horas prontas, o mapa segue sem ela.
                    self.erro = None if self.prontas else erro
                    return
            self.erro = erro
            if erro:
                self.falhas[hora] = self.falhas.get(hora, 0) + 1
                self.tentar_em = time.monotonic() + self.repetir
                self.repetir = min(1800, 2 * self.repetir)
                return
            self.repetir = 60
            self.defeitos = 0
            if not publicado:
                self.ausentes[hora] = time.monotonic()
                return
            self.ausentes.pop(hora, None)
            self.falhas.pop(hora, None)
            self.prontas.add(hora)
            self.atualizado = _iso(agora_utc())

    def coletor(self):
        while True:
            with self.trava:
                self.acordar.clear()
                hora, espera = self._proxima(agora_utc())
                ocioso = time.monotonic() >= self.uso
            if ocioso or hora is None:
                self.acordar.wait(espera)  # O primeiro pedido acorda o coletor.
            else:
                self._coletar(hora)

    def iniciar(self):
        threading.Thread(target=self.coletor, daemon=True, name="calor").start()

    def obter(self, lat, lon):
        """Recorte em volta do ponto pedido. O primeiro pedido começa a coleta."""
        agora = agora_utc()
        cobertura = coberto(lat, lon)
        dados, grade, preparando = {}, None, False
        with self.trava:
            if cobertura:
                if time.monotonic() >= self.uso:
                    self.acordar.set()
                self.uso = time.monotonic() + 3600
            proxima, _ = self._proxima(agora)
            if cobertura:
                preparando = proxima is not None and not self.erro
                grade, linhas, colunas = _grade(lat, lon)
                for hora in sorted(self.prontas):
                    try:
                        dados[hora] = _recortar(self._arquivo(hora), linhas, colunas)
                    except OSError:
                        self.prontas.discard(hora)
            fonte = {"atualizado": self.atualizado, "erro": self.erro}
        horas = []
        if dados:
            hora, fim = min(dados), max(dados)
            while hora <= fim:
                horas.append({"hora_utc": _iso(hora), "valores": dados.get(hora)})
                hora += HORA
        valores = [v for recorte in dados.values() for v in recorte if v is not None]
        return {"ponto": {"lat": lat, "lon": lon}, "cobertura": cobertura, "preparando": preparando,
                "grade": grade if dados else None, "horas": horas, "minimo": min(valores, default=None),
                "maximo": max(valores, default=None), "fontes": {"samet": fonte}}
