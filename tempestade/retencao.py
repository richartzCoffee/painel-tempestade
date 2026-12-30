"""Quanto do histórico guardar: a escolha da tela Administração e a limpeza que a cumpre.

As medições digitadas ou importadas pela pessoa nunca são apagadas aqui.
"""

import shutil
import sqlite3
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path

PADRAO = {"guardar": True, "limite_mb": 500, "limite_dias": 365}
LIMITES = {"limite_mb": (20, 20_000), "limite_dias": (1, 3650)}
NOMES = {"limite_mb": "O limite de espaço (MB)", "limite_dias": "O limite de tempo (dias)"}
MB = 1_000_000
IMAGENS_MAXIMO = 300 * MB


def validar(dados):
    if not isinstance(dados, dict) or set(dados) != set(PADRAO):
        raise ValueError("Envie guardar, limite_mb e limite_dias.")
    if type(dados["guardar"]) is not bool:
        raise ValueError("Guardar deve ser verdadeiro ou falso.")
    for campo, (minimo, maximo) in LIMITES.items():
        if type(dados[campo]) is not int or not minimo <= dados[campo] <= maximo:
            raise ValueError(f"{NOMES[campo]} deve ser um número inteiro entre {minimo} e {maximo}.")
    return dados


def espaco_imagens(limite_mb):
    """Parte do limite para as imagens do mapa e a temperatura. O resto é do banco."""
    return min(IMAGENS_MAXIMO, limite_mb * MB * 2 // 5)


def dividir_imagens(limite_mb, calor):
    """Da parte das imagens, até metade vai para as grades de temperatura. Devolve o resto."""
    total = espaco_imagens(limite_mb)
    return total - calor.limitar(total // 2)


class Retencao:
    def __init__(self, banco, tabelas):
        """`tabelas`: {nome da tabela: coluna com a data ISO}, só as que podem ser limpas."""
        self.banco = Path(banco)
        self.tabelas = tabelas

    def _conectar(self):
        return closing(sqlite3.connect(self.banco, timeout=15))

    def configuracao(self):
        with self._conectar() as con:
            guardada = dict(con.execute("SELECT chave, valor FROM configuracao"))
        config = {campo: guardada.get(campo, padrao) for campo, padrao in PADRAO.items()}
        return {**config, "guardar": bool(config["guardar"])}

    def configurar(self, dados):
        validar(dados)
        with self._conectar() as con, con:
            con.executemany("INSERT OR REPLACE INTO configuracao (chave, valor) VALUES (?, ?)",
                            [(campo, int(valor)) for campo, valor in dados.items()])

    def uso(self):
        """Tamanho em disco, número de registros e data do mais antigo."""
        with self._conectar() as con:
            registros = sum(con.execute(f"SELECT count(*) FROM {t}").fetchone()[0] for t in self.tabelas)
            antigo = self._mais_antigo(con)
        arquivos = (self.banco, self.banco.with_name(self.banco.name + "-wal"))
        return {"banco_bytes": sum(a.stat().st_size for a in arquivos if a.exists()), "registros": registros,
                "mais_antigo": antigo and antigo[:10], "livre_bytes": shutil.disk_usage(self.banco.parent).free}

    def _mais_antigo(self, con):
        datas = [con.execute(f"SELECT min({coluna}) FROM {t}").fetchone()[0] for t, coluna in self.tabelas.items()]
        return min(filter(None, datas), default=None)

    def _apagar_antes(self, con, data):
        with con:
            return sum(con.execute(f"DELETE FROM {t} WHERE {coluna} < ?", (data,)).rowcount
                       for t, coluna in self.tabelas.items())

    @staticmethod
    def _ocupado(con):
        paginas, livres, tamanho = (con.execute(f"PRAGMA {p}").fetchone()[0]
                                    for p in ("page_count", "freelist_count", "page_size"))
        return (paginas - livres) * tamanho

    def limpar(self, hoje=None):
        """Apaga primeiro o que passou do prazo e depois os dias mais antigos, até caber no espaço."""
        config = self.configuracao()
        hoje = hoje or datetime.now()
        limite = config["limite_mb"] * MB - espaco_imagens(config["limite_mb"])
        with self._conectar() as con:
            apagados = self._apagar_antes(con, (hoje - timedelta(days=config["limite_dias"])).isoformat())
            while self._ocupado(con) > limite:
                antigo = self._mais_antigo(con)
                if antigo is None:
                    break
                dia_seguinte = datetime.fromisoformat(antigo[:10]) + timedelta(days=1)
                apagados += self._apagar_antes(con, dia_seguinte.strftime("%Y-%m-%d"))
            self._devolver_espaco(con, apagados)
        return apagados

    def apagar_historico(self):
        with self._conectar() as con:
            con.execute("PRAGMA secure_delete = ON")
            apagados = self._apagar_antes(con, "9999")
            self._devolver_espaco(con, apagados)
        return apagados

    @staticmethod
    def _devolver_espaco(con, apagados):
        """O SQLite só reduz o arquivo com VACUUM, que o regrava inteiro. Fazer quando compensa."""
        paginas, livres = (con.execute(f"PRAGMA {p}").fetchone()[0] for p in ("page_count", "freelist_count"))
        if apagados and livres > paginas // 10:
            con.execute("VACUUM")
            con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
