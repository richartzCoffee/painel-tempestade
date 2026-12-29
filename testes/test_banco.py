import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from tempestade.banco import Banco, LOCAL_INICIAL, MIGRACOES
from tempestade.medicoes import CAMPOS
from tempestade.risco import VARIAVEIS, avaliar

LISBOA = {"nome": "Lisboa", "regiao": "", "pais": "PT", "lat": 38.7, "lon": -9.1, "fuso": "Europe/Lisbon"}


def medicao(hora, **valores):
    return {"hora": hora, **dict.fromkeys(CAMPOS), **valores}


def previsao(coletado, *horas, chuva=1.0):
    return {"atualizado": coletado, "horas": [
        avaliar({"hora": h, **dict.fromkeys(VARIAVEIS), "precipitation": chuva}) for h in horas]}


class TesteBanco(unittest.TestCase):
    def setUp(self):
        pasta = self.enterContext(tempfile.TemporaryDirectory())
        self.caminho = Path(pasta) / "nova" / "tempestade.db"
        self.banco = Banco(self.caminho)
        self.local = self.banco.local_monitorado()["id"]

    def sql(self, comando):
        with closing(sqlite3.connect(self.caminho)) as con, con:
            return con.execute(comando).fetchall()

    def test_cria_o_banco_com_o_local_inicial(self):
        self.assertEqual(self.sql("PRAGMA user_version"), [(len(MIGRACOES),)])
        self.assertEqual(self.banco.local_monitorado()["nome"], LOCAL_INICIAL["nome"])
        Banco(self.caminho)  # Abrir de novo não recria nada.
        self.assertEqual(self.sql("SELECT count(*) FROM local"), [(1,)])

    def test_recusa_banco_mais_novo(self):
        self.sql("PRAGMA user_version = 99")
        with self.assertRaisesRegex(RuntimeError, "mais nova"):
            Banco(self.caminho)

    def test_trocar_de_lugar_mantem_o_historico(self):
        self.banco.gravar_medicoes(self.local, [medicao("2026-01-01T10:00", umidade=5)])
        self.banco.monitorar(LISBOA)
        outro = self.banco.local_monitorado()["id"]
        self.assertEqual(self.banco.total_medicoes(outro), 0)
        self.banco.monitorar({**LOCAL_INICIAL, "nome": "Sampa", "lat": -23.547, "lon": -46.636})
        self.assertEqual(self.banco.local_monitorado()["id"], self.local)
        self.assertEqual(self.banco.local_monitorado()["nome"], "Sampa")
        self.assertEqual(self.banco.total_medicoes(self.local), 1)

    def test_repetir_a_hora_completa_a_medicao(self):
        self.banco.gravar_medicoes(self.local, [medicao("2026-01-01T10:00", umidade=5, temperatura=20)])
        self.banco.gravar_medicoes(self.local, [medicao("2026-01-01T10:00", umidade=6, chuva_mm=1)])
        [m] = self.banco.medicoes(self.local)
        self.assertEqual((m["umidade"], m["temperatura"], m["chuva_mm"]), (6, 20, 1))
        self.assertEqual(self.banco.apagar_medicoes(self.local), 1)
        self.assertEqual(self.banco.medicoes(self.local), [])

    def test_previsao_ultima_e_limpeza(self):
        self.banco.gravar_previsao(self.local, previsao("2026-01-01T10:05:00", "2026-01-01T10:00", "2026-01-03T10:00"))
        self.banco.gravar_previsao(self.local, previsao("2026-01-04T10:05:00", "2026-01-04T10:00"))
        coletado, horas = self.banco.ultima_previsao(self.local)
        self.assertEqual((coletado, [h["hora"] for h in horas]), ("2026-01-04T10:05:00", ["2026-01-04T10:00"]))
        self.assertEqual(self.sql("SELECT hora FROM previsao ORDER BY hora"),
                         [("2026-01-01T10:00",), ("2026-01-04T10:00",)])
        self.assertEqual(self.banco.ultima_previsao(999), (None, []))

    def test_comparacao_usa_a_previsao_feita_antes(self):
        self.banco.gravar_previsao(self.local, previsao("2026-01-01T09:00:00", "2026-01-01T10:00", chuva=3))
        self.banco.gravar_previsao(self.local, previsao("2026-01-01T10:50:00", "2026-01-01T10:00", chuva=9))
        self.banco.gravar_medicoes(self.local, [medicao("2026-01-01T10:30", tempestade=1)])
        self.assertEqual(self.sql("SELECT hora, tempestade, chuva_prevista_mm FROM comparacao"),
                         [("2026-01-01T10:30", 1, 3)])
