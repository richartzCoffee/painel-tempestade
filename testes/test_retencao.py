import sqlite3
import tempfile
import unittest
from contextlib import closing
from datetime import datetime
from pathlib import Path

from tempestade.banco import Banco, MIGRACOES
from tempestade.retencao import PADRAO

HOJE = datetime(2026, 12, 29, 12)


class TesteRetencao(unittest.TestCase):
    def setUp(self):
        self.caminho = Path(self.enterContext(tempfile.TemporaryDirectory())) / "t.db"
        self.banco = Banco(self.caminho)
        self.guarda = self.banco.retencao

    def preencher(self, dias, tamanho=10):
        with closing(sqlite3.connect(self.caminho)) as con, con:
            con.executemany("INSERT INTO observacao (local_id, codigo, hora_utc, bruto) VALUES (1, 'X', ?, ?)",
                            [(f"2026-12-{d:02}T10:00:00Z", "x" * tamanho) for d in dias])
            con.executemany("INSERT INTO previsao (local_id, coletado, hora, risco) VALUES (1, ?, ?, 1)",
                            [(f"2026-12-{d:02}T09:00:00", f"2026-12-{d:02}T10:00") for d in dias])

    def dias(self):
        return [o["hora_utc"][8:10] for o in self.banco.observacoes_desde(1, "")]

    def test_limite_de_tempo(self):
        self.preencher([1, 25, 28])
        self.banco.gravar_medicoes(1, [{"hora": "2020-01-01T00:00", **dict.fromkeys(
            ("temperatura", "umidade", "pressao", "chuva_mm", "vento_kmh", "vento_dir", "tempestade"), 1)}])
        self.guarda.configurar({**PADRAO, "limite_dias": 10})
        self.assertEqual(self.guarda.limpar(HOJE), 2)
        self.assertEqual(self.dias(), ["25", "28"])
        self.assertEqual(self.banco.total_medicoes(1), 1)

    def test_limite_de_espaco_apaga_os_dias_mais_antigos(self):
        self.guarda.configurar({**PADRAO, "limite_mb": 20})  # 12 MB para o banco.
        self.preencher(range(1, 11), 2_000_000)
        self.guarda.limpar(HOJE)
        self.assertEqual(self.dias(), ["06", "07", "08", "09", "10"])
        self.assertLess(self.guarda.uso()["banco_bytes"], 12_000_000)
        self.assertEqual(self.guarda.uso()["mais_antigo"], "2026-12-06")

    def test_banco_da_versao_anterior_ganha_a_configuracao(self):
        antigo = self.caminho.with_name("antigo.db")
        with closing(sqlite3.connect(antigo)) as con:
            con.executescript(MIGRACOES[0] + "PRAGMA user_version = 1;")
        self.assertEqual(Banco(antigo).retencao.configuracao(), PADRAO)
