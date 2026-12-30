"""Banco SQLite do painel. As tabelas estão descritas em docs/BANCO.md."""

import sqlite3
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path

from .medicoes import CAMPOS
from .retencao import Retencao
from .risco import VARIAVEIS

LOCAL_INICIAL = {"nome": "São Paulo", "regiao": "São Paulo, Brasil", "pais": "BR",
                 "lat": -23.5475, "lon": -46.63611, "fuso": "America/Sao_Paulo"}
_CAMPOS_LOCAL = tuple(LOCAL_INICIAL)
_CAMPOS_OBSERVACAO = ("codigo", "hora_utc", "temperatura", "umidade", "pressao", "vento_kmh",
                      "vento_dir", "rajada_kmh", "trovoada", "trovoada_recente", "bruto")


def _reais(campos):
    return ", ".join(f"{campo} REAL" for campo in campos)


# Cada item leva o banco de uma versão para a seguinte. Nunca altere um item já
# publicado: acrescente outro ao fim. A versão atual fica em PRAGMA user_version.
MIGRACOES = (
    f"""
    CREATE TABLE local (
        id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, regiao TEXT NOT NULL, pais TEXT NOT NULL,
        lat REAL NOT NULL, lon REAL NOT NULL, fuso TEXT NOT NULL,
        monitorado INTEGER NOT NULL DEFAULT 0, UNIQUE (lat, lon)
    );
    CREATE UNIQUE INDEX local_monitorado ON local (monitorado) WHERE monitorado = 1;

    CREATE TABLE previsao (
        local_id INTEGER NOT NULL REFERENCES local (id) ON DELETE CASCADE,
        coletado TEXT NOT NULL, hora TEXT NOT NULL, risco INTEGER NOT NULL, {_reais(VARIAVEIS)},
        PRIMARY KEY (local_id, coletado, hora)
    ) WITHOUT ROWID;

    CREATE TABLE observacao (
        local_id INTEGER NOT NULL REFERENCES local (id) ON DELETE CASCADE,
        codigo TEXT NOT NULL, hora_utc TEXT NOT NULL,
        temperatura REAL, umidade REAL, pressao REAL, vento_kmh REAL, vento_dir REAL,
        rajada_kmh REAL, trovoada INTEGER, trovoada_recente INTEGER, bruto TEXT,
        PRIMARY KEY (local_id, hora_utc, codigo)
    ) WITHOUT ROWID;

    CREATE TABLE medicao (
        id INTEGER PRIMARY KEY,
        local_id INTEGER NOT NULL REFERENCES local (id) ON DELETE CASCADE,
        hora TEXT NOT NULL, {_reais(CAMPOS)}, UNIQUE (local_id, hora)
    );

    CREATE VIEW comparacao AS
    SELECT l.nome AS local, m.hora, m.tempestade, m.chuva_mm, p.risco,
           p.precipitation AS chuva_prevista_mm, p.precipitation_probability AS chance_chuva,
           p.coletado AS previsto_em
    FROM medicao m
    JOIN local l ON l.id = m.local_id
    JOIN previsao p ON p.local_id = m.local_id AND p.hora = substr(m.hora, 1, 13) || ':00'
     AND p.coletado = (SELECT max(coletado) FROM previsao
                       WHERE local_id = p.local_id AND hora = p.hora AND coletado <= m.hora || ':59');
    """,
    "CREATE TABLE configuracao (chave TEXT PRIMARY KEY, valor INTEGER NOT NULL) WITHOUT ROWID;",
)


class Banco:
    """Uma conexão por operação: simples e seguro entre as threads do servidor."""

    def __init__(self, caminho):
        self.caminho = Path(caminho)
        self.caminho.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.caminho.touch(mode=0o600)  # O banco indica onde a pessoa mora.
        self._migrar()
        if self.local_monitorado() is None:
            self.monitorar(LOCAL_INICIAL)
        self.retencao = Retencao(self.caminho, {"previsao": "coletado", "observacao": "hora_utc"})

    def _conectar(self):
        con = sqlite3.connect(self.caminho, timeout=15)
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA foreign_keys = ON")
        return closing(con)

    def _migrar(self):
        with self._conectar() as con:
            con.execute("PRAGMA journal_mode = WAL")
            versao = con.execute("PRAGMA user_version").fetchone()[0]
            if versao > len(MIGRACOES):
                raise RuntimeError("O banco foi criado por uma versão mais nova do painel.")
            for i, sql in enumerate(MIGRACOES[versao:], versao + 1):
                con.executescript(f"BEGIN; {sql} PRAGMA user_version = {i}; COMMIT;")

    def _ler(self, sql, args=()):
        with self._conectar() as con:
            return [dict(linha) for linha in con.execute(sql, args)]

    # Lugar monitorado

    def local_monitorado(self):
        linhas = self._ler("SELECT * FROM local WHERE monitorado = 1")
        return linhas[0] if linhas else None

    @staticmethod
    def _inserir_monitorado(con, local):
        campos = ", ".join(_CAMPOS_LOCAL)
        marcas = ", ".join(":" + c for c in _CAMPOS_LOCAL)
        con.execute(f"INSERT INTO local ({campos}, monitorado) VALUES ({marcas}, 1)", local)

    def monitorar(self, local):
        """Troca o lugar monitorado. O histórico dos outros lugares é mantido."""
        with self._conectar() as con, con:
            con.execute("UPDATE local SET monitorado = 0 WHERE monitorado = 1")
            # As coordenadas da mesma cidade variam nas últimas casas conforme a origem.
            mesmo = con.execute("""
                SELECT id FROM local WHERE abs(lat - :lat) < 0.01 AND abs(lon - :lon) < 0.01
                ORDER BY abs(lat - :lat) + abs(lon - :lon) LIMIT 1
            """, local).fetchone()
            if mesmo:
                con.execute("""
                    UPDATE local SET monitorado = 1, nome = :nome, regiao = :regiao, pais = :pais, fuso = :fuso
                    WHERE id = :id
                """, {**local, "id": mesmo["id"]})
            else:
                self._inserir_monitorado(con, local)

    def apagar_tudo(self):
        """Apaga os lugares e, em cascata, tudo o que foi gravado sobre eles."""
        with self._conectar() as con, con:
            con.execute("PRAGMA secure_delete = ON")
            con.execute("DELETE FROM local")
            self._inserir_monitorado(con, LOCAL_INICIAL)

    # Previsão

    def gravar_previsao(self, local_id, previsao):
        coletado = previsao["atualizado"]
        campos = ("hora", "risco", *VARIAVEIS)
        marcas = ", ".join("?" * (2 + len(campos)))
        with self._conectar() as con, con:
            con.executemany(
                f"INSERT OR REPLACE INTO previsao (local_id, coletado, {', '.join(campos)}) VALUES ({marcas})",
                [(local_id, coletado, *(h[c] for c in campos)) for h in previsao["horas"]])
            # Das coletas antigas ficam só as primeiras 24 horas previstas.
            limite = datetime.fromisoformat(coletado) - timedelta(days=2)
            con.execute("""
                DELETE FROM previsao WHERE local_id = ? AND coletado < ?
                AND julianday(hora) - julianday(coletado) > 1
            """, (local_id, limite.isoformat(timespec="seconds")))

    def ultima_previsao(self, local_id):
        """(momento da coleta, horas) ou (None, [])."""
        linhas = self._ler("""
            SELECT * FROM previsao WHERE local_id = :local AND coletado =
                (SELECT max(coletado) FROM previsao WHERE local_id = :local) ORDER BY hora
        """, {"local": local_id})
        horas = [{c: linha[c] for c in ("hora", *VARIAVEIS)} for linha in linhas]
        return (linhas[0]["coletado"] if linhas else None), horas

    # Observações de aeroporto

    def gravar_observacao(self, local_id, boletim):
        colunas = ", ".join(_CAMPOS_OBSERVACAO)
        marcas = ", ".join("?" * (1 + len(_CAMPOS_OBSERVACAO)))
        with self._conectar() as con, con:
            con.execute(f"INSERT OR REPLACE INTO observacao (local_id, {colunas}) VALUES ({marcas})",
                        (local_id, *(boletim[c] for c in _CAMPOS_OBSERVACAO)))

    def observacoes_desde(self, local_id, inicio_utc):
        return self._ler("""
            SELECT hora_utc, codigo, temperatura, umidade, pressao, vento_kmh, rajada_kmh
            FROM observacao WHERE local_id = ? AND hora_utc >= ? ORDER BY hora_utc
        """, (local_id, inicio_utc))

    # Medições próprias

    def gravar_medicoes(self, local_id, medicoes):
        """Repetir a mesma hora corrige ou completa a medição, sem duplicar."""
        campos = ", ".join(CAMPOS)
        marcas = ", ".join(":" + c for c in CAMPOS)
        trocas = ", ".join(f"{c} = coalesce(excluded.{c}, {c})" for c in CAMPOS)
        with self._conectar() as con, con:
            con.executemany(f"""
                INSERT INTO medicao (local_id, hora, {campos}) VALUES (:local_id, :hora, {marcas})
                ON CONFLICT (local_id, hora) DO UPDATE SET {trocas}
            """, [{**m, "local_id": local_id} for m in medicoes])

    def medicoes(self, local_id, limite=-1):
        """Da mais nova para a mais antiga. Limite negativo significa todas."""
        return self._ler(f"""
            SELECT hora, {', '.join(CAMPOS)} FROM medicao
            WHERE local_id = ? ORDER BY hora DESC LIMIT ?
        """, (local_id, limite))

    def total_medicoes(self, local_id):
        return self._ler("SELECT count(*) AS n FROM medicao WHERE local_id = ?", (local_id,))[0]["n"]

    def apagar_medicoes(self, local_id):
        with self._conectar() as con, con:
            con.execute("PRAGMA secure_delete = ON")
            return con.execute("DELETE FROM medicao WHERE local_id = ?", (local_id,)).rowcount
