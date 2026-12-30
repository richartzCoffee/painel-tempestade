import io
import tempfile
import time
import unittest
import urllib.error
from array import array
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import patch

from tempestade import leitor_inpe
from tempestade.fontes import samet
from tempestade.rede import FonteIndisponivel

from .apoio import Resposta, SemRede

SP = (-23.55, -46.64)
H17 = datetime(2026, 12, 29, 17, tzinfo=UTC)  # O relógio de SemRede marca 18:45.


def grade_cheia(valor):
    return array("h", [round(valor * 10)] * samet.TAMANHO ** 2).tobytes()


class Estimativa(SemRede):
    def setUp(self):
        super().setUp()
        self.enterContext(patch.object(samet, "TEM_LEITOR", True))
        self.pasta = Path(self.enterContext(tempfile.TemporaryDirectory())) / "calor"
        self.calor = samet.Calor(self.pasta)

    def coletar(self, hora, valor):
        def baixar(_, destino):
            if valor is None:
                return False
            destino.write_bytes(grade_cheia(valor))
            return True

        with patch.object(samet, "_baixar", side_effect=baixar):
            self.calor._coletar(hora)

    def test_grade_cobre_o_ponto(self):
        grade, linhas, colunas = samet._grade(*SP)
        self.assertEqual((grade["linhas"], grade["colunas"]), (linhas.stop - linhas.start, colunas.stop - colunas.start))
        self.assertAlmostEqual(grade["lat0"] + grade["linhas"] * .05 / 2, SP[0], delta=.06)
        self.assertAlmostEqual(grade["lon0"] + grade["colunas"] * .05 / 2, SP[1], delta=.06)

    def test_hora_que_falta_fica_nula(self):
        self.assertIsNone(self.calor.obter(*SP)["grade"])
        self.coletar(H17, 30)
        self.coletar(H17 - 2 * samet.HORA, 20)
        dados = self.calor.obter(*SP)
        self.assertEqual([h["hora_utc"][11:13] for h in dados["horas"]], ["15", "16", "17"])
        self.assertIsNone(dados["horas"][1]["valores"])
        self.assertEqual((dados["minimo"], dados["maximo"], dados["preparando"]), (20, 30, True))

    def test_outro_lugar_nao_gera_nova_busca(self):
        self.coletar(H17, 30)
        self.assertEqual(self.calor.obter(-3.1, -60.02)["maximo"], 30)  # A rede do teste recusa pedidos.

    def test_reiniciar_reaproveita_o_disco_e_apaga_o_velho(self):
        self.coletar(H17, 30)
        (self.pasta / "2026122701.i16").write_bytes(grade_cheia(1))
        (self.pasta / "2026122916.i16").write_bytes(b"incompleto")
        self.assertEqual(samet.Calor(self.pasta).obter(*SP)["maximo"], 30)
        self.assertEqual([a.name for a in self.pasta.iterdir()], ["2026122917.i16"])

    def test_hora_nao_publicada_da_a_vez_a_anterior(self):
        self.coletar(H17, None)
        self.assertEqual(self.calor._proxima(self.agora())[0], H17 - samet.HORA)

    def test_arquivo_defeituoso_nao_segura_as_outras_horas(self):
        with patch.object(samet, "_baixar", side_effect=ValueError()):
            self.calor._coletar(H17)
        self.assertTrue(self.calor.obter(*SP)["fontes"]["samet"]["erro"])
        self.assertEqual(self.calor._proxima(self.agora())[0], H17 - samet.HORA)
        self.coletar(H17 - samet.HORA, 20)
        self.assertIsNone(self.calor.obter(*SP)["fontes"]["samet"]["erro"])
        # Três defeitos seguidos indicam problema no leitor: aí o coletor espera.
        with patch.object(samet, "_baixar", side_effect=ValueError()):
            for i in range(2, 5):
                self.calor._coletar(H17 - i * samet.HORA)
        self.assertGreater(self.calor.tentar_em, time.monotonic())

    def test_falha_de_rede_da_a_vez_a_outra_hora(self):
        with patch.object(samet, "_baixar", side_effect=FonteIndisponivel("fora")):
            self.calor._coletar(H17)
        self.calor.tentar_em = 0
        self.assertEqual(self.calor._proxima(self.agora())[0], H17 - samet.HORA)

    def test_limite_de_espaco_guarda_as_horas_mais_recentes(self):
        self.coletar(H17, 30)
        self.coletar(H17 - 5 * samet.HORA, 20)
        self.assertEqual(self.calor.tamanho(), 2 * samet.BYTES)
        self.assertEqual(self.calor.limitar(3 * samet.BYTES + 9), 3 * samet.BYTES)
        self.assertEqual([a.name for a in self.pasta.iterdir()], ["2026122917.i16"])
        self.assertEqual(self.calor.limitar(0), samet.BYTES)

    def test_falha_e_informada(self):
        with patch.object(samet, "_baixar", side_effect=FonteIndisponivel("fora")):
            self.calor._coletar(H17)
        dados = self.calor.obter(*SP)
        self.assertEqual((dados["fontes"]["samet"]["erro"], dados["preparando"]), ("fora", False))
        self.assertGreater(self.calor.tentar_em, time.monotonic())

    def test_sem_o_leitor(self):
        with patch.object(samet, "TEM_LEITOR", False):
            self.assertEqual(self.calor.obter(*SP)["fontes"]["samet"]["erro"], samet.SEM_LEITOR)

    def test_fora_da_cobertura(self):
        dados = self.calor.obter(38.7, -9.1)
        self.assertEqual((dados["cobertura"], dados["grade"], dados["preparando"]), (False, None, False))

    def test_respostas_do_inpe(self):
        destino = self.pasta / "x"
        self.http.side_effect = urllib.error.HTTPError("", 404, "", {}, io.BytesIO())
        self.assertFalse(samet._baixar(H17, destino))
        for falha in (urllib.error.HTTPError("", 500, "", {}, io.BytesIO()), TimeoutError()):
            self.http.side_effect = falha
            with self.assertRaises(FonteIndisponivel):
                samet._baixar(H17, destino)
        with patch.object(samet, "LIMITE", 10):
            self.responder(b"x" * 11)
            with self.assertRaises(FonteIndisponivel):
                samet._baixar(H17, destino)


@unittest.skipUnless(samet.TEM_LEITOR, "o h5py é opcional")
class Leitor(unittest.TestCase):
    def arquivo(self, pasta, inicio_lat=leitor_inpe.SUL):
        import h5py
        n = leitor_inpe.TAMANHO
        campo = array("f", (i % 40 + j / 1000 for i in range(n) for j in range(n)))
        campo[0], campo[1] = -9999, float("nan")
        caminho = Path(pasta) / "teste.nc"
        with h5py.File(caminho, "w") as f:
            for nome, inicio in (("lat", inicio_lat), ("lon", leitor_inpe.OESTE)):
                f.create_dataset(nome, data=[inicio + i * leitor_inpe.PASSO for i in range(n)])
            f.create_dataset("tt2m", (1, n, n), "f4")
            f["tt2m"][0] = memoryview(campo).cast("B").cast("f", (n, n))
        return caminho

    def test_arquivo_vira_a_mesma_grade(self):
        with tempfile.TemporaryDirectory() as pasta:
            destino = Path(pasta) / "g.i16"
            samet._ler(self.arquivo(pasta), destino)
            self.assertEqual(samet._recortar(destino, slice(0, 2), slice(0, 3)), [None, None, 0, 1, 1, 1])
            self.assertEqual(samet._recortar(destino, slice(25, 26), slice(300, 302)), [25.3, 25.3])

    def test_grade_deslocada_e_recusada(self):
        with tempfile.TemporaryDirectory() as pasta:
            with self.assertRaises(samet.subprocess.CalledProcessError):
                samet._ler(self.arquivo(pasta, -35), Path(pasta) / "g.i16")
