"""Coleta periódica do lugar monitorado para o banco, numa única thread."""

import sqlite3
import threading
import time

from .fontes import defesacivil, inmet, metar, openmeteo
from .rede import FonteIndisponivel

ESPERA_MINIMA = 60
ESPERA_MAXIMA = 1800


class Coletor:
    def __init__(self, banco):
        self.banco = banco
        self._tarefas = {"previsão": (self._previsao, 3600), "observação": (self._observacao, 900),
                         "limpeza": (self._limpeza, 3600), "alertas": (self._alertas, 900)}
        self._acordar = threading.Event()
        self._reiniciar(None)

    def _reiniciar(self, local_id):
        self._local_id = local_id
        self._proxima = dict.fromkeys(self._tarefas, 0)
        self._falhas = dict.fromkeys(self._tarefas, 0)

    def iniciar(self):
        threading.Thread(target=self._executar, daemon=True, name="coletor").start()

    def acordar(self):
        """Chame depois de trocar o lugar monitorado."""
        self._acordar.set()

    def _executar(self):
        while True:
            try:
                espera = self.rodada()
            except Exception as erro:  # A coleta não pode parar por um erro imprevisto.
                print("falha inesperada na coleta:", repr(erro), flush=True)
                espera = ESPERA_MINIMA
            self._acordar.wait(espera)
            self._acordar.clear()

    def rodada(self):
        """Executa as tarefas vencidas e devolve os segundos até a próxima."""
        local = self.banco.local_monitorado()
        if local["id"] != self._local_id:
            self._reiniciar(local["id"])
        for nome, (coletar, intervalo) in self._tarefas.items():
            if time.monotonic() < self._proxima[nome]:
                continue
            try:
                coletar(local)
                self._falhas[nome] = 0
                espera = intervalo
            except (FonteIndisponivel, sqlite3.Error) as erro:
                # Depois de uma queda de luz, o servidor costuma ligar antes do roteador.
                espera = min(ESPERA_MAXIMA, ESPERA_MINIMA * 2 ** min(self._falhas[nome], 10))
                self._falhas[nome] += 1
                print(f"falha ao coletar {nome}: {erro}", flush=True)
            self._proxima[nome] = time.monotonic() + espera
        return max(1, min(self._proxima.values()) - time.monotonic())

    def _limpeza(self, _):
        self.banco.retencao.limpar()

    def _previsao(self, local):
        if not self.banco.retencao.configuracao()["guardar"]:
            return
        previsao, defasada = openmeteo.previsao(local["lat"], local["lon"])
        if defasada:
            raise FonteIndisponivel("a fonte não respondeu")
        self.banco.gravar_previsao(local["id"], previsao)

    def _alertas(self, local):
        if inmet.cobre(local["lat"], local["lon"]):
            defesacivil.atualizar(local["lat"], local["lon"])

    def _observacao(self, local):
        if not self.banco.retencao.configuracao()["guardar"]:
            return
        boletim, defasado = metar.aeroporto(local["lat"], local["lon"])
        if defasado:
            raise FonteIndisponivel("a fonte não respondeu")
        if boletim:
            self.banco.gravar_observacao(local["id"], boletim)
