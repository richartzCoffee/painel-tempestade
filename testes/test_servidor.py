import html
import http.client
import json
import sqlite3
import tempfile
import threading
from pathlib import Path
from unittest.mock import patch

from tempestade import coletor, consulta
from tempestade.banco import Banco
from tempestade.fontes import defesacivil, inmet, metar, openmeteo, samet
from tempestade.rede import FonteIndisponivel
from tempestade.servidor import Servidor

from .apoio import PNG, Resposta, SemRede, amostra

BOLETIM = {"codigo": "TEST", "hora_utc": "2026-12-29T18:00:00Z", "temperatura": 20, "umidade": 50, "pressao": 1010,
           "vento_kmh": 5, "vento_dir": 90, "rajada_kmh": None, "trovoada": False, "trovoada_recente": False,
           "bruto": "METAR TEST"}


class ComBanco(SemRede):
    def setUp(self):
        super().setUp()
        self.banco = Banco(Path(self.enterContext(tempfile.TemporaryDirectory())) / "teste.db")


class API(ComBanco):
    def setUp(self):
        super().setUp()
        self.servidor = Servidor(("127.0.0.1", 0), self.banco, ["painel.exemplo"])
        threading.Thread(target=self.servidor.serve_forever, args=(0.02,), daemon=True).start()
        self.addCleanup(self.servidor.server_close)
        self.addCleanup(self.servidor.shutdown)

    def pedir(self, metodo, caminho, corpo=None, tipo="application/json", host="localhost"):
        con = http.client.HTTPConnection("127.0.0.1", self.servidor.server_port, timeout=10)
        self.addCleanup(con.close)
        if corpo is not None and not isinstance(corpo, (str, bytes)):
            corpo = json.dumps(corpo)
        con.request(metodo, caminho, corpo and (corpo.encode() if isinstance(corpo, str) else corpo),
                    {"Content-Type": tipo, "Host": host})
        resposta = con.getresponse()
        texto = resposta.read().decode(errors="replace")
        json_ = resposta.headers.get_content_type() == "application/json"
        return resposta.status, json.loads(texto) if json_ else texto

    def test_pagina_e_arquivos(self):
        codigo, pagina = self.pedir("GET", "/")
        self.assertEqual(codigo, 200)
        for arquivo in [t.split('"')[0] for t in pagina.split('src="/')[1:]]:
            self.assertEqual(self.pedir("GET", "/" + arquivo)[0], 200, arquivo)
        local = html.unescape(pagina.partition('name="lugar-monitorado" content="')[2].partition('"')[0])
        self.assertEqual(json.loads(local)["lat"], -23.5475)
        for caminho in ("/index.html", "/../banco.py", "/%2e%2e/banco.py", "/api/x"):
            self.assertEqual(self.pedir("GET", caminho)[0], 404, caminho)

    def test_host_desconhecido_e_recusado(self):
        for host, codigo in (("malicioso.exemplo", 403), ("painel.exemplo:8080", 200), ("192.0.2.5:8080", 200),
                             ("[::1]:8080", 200), ("LOCALHOST", 200)):
            self.assertEqual(self.pedir("GET", "/api/local", host=host)[0], codigo, host)

    def test_medicoes_json_csv_e_exclusao(self):
        self.assertEqual(self.pedir("POST", "/api/medicoes", {"hora": "2026-01-01T10:00", "umidade": 40}),
                         (201, {"gravadas": 1}))
        csv = "hora;temperatura\n01/01/2026 10:00;21,5\n01/01/2026 11:00;22\n"
        self.assertEqual(self.pedir("POST", "/api/medicoes", csv, "text/csv; charset=utf-8"), (201, {"gravadas": 2}))
        dados = self.pedir("GET", "/api/medicoes")[1]
        self.assertEqual((dados["total"], dados["medicoes"][1]["temperatura"], dados["medicoes"][1]["umidade"]),
                         (2, 21.5, 40))
        self.assertEqual(self.pedir("GET", "/api/medicoes.csv")[1].splitlines()[2], "2026-01-01T10:00,21.5,40.0,,,,,")
        self.assertEqual(self.pedir("DELETE", "/api/medicoes"), (200, {"apagadas": 2}))

    def test_csv_do_excel_em_windows_1252(self):
        csv = "hora;tempestade\r\n01/01/2026 10:00;não\r\n".encode("cp1252")
        self.assertEqual(self.pedir("POST", "/api/medicoes", csv, "text/csv"), (201, {"gravadas": 1}))
        self.assertEqual(self.pedir("GET", "/api/medicoes")[1]["medicoes"][0]["tempestade"], 0)

    def test_apagar_tudo(self):
        self.banco.monitorar({"nome": "Lisboa", "regiao": "", "pais": "PT", "lat": 38.7, "lon": -9.1,
                              "fuso": "Europe/Lisbon"})
        self.pedir("POST", "/api/medicoes", {"umidade": 1})
        codigo, local = self.pedir("DELETE", "/api/tudo")
        self.assertEqual((codigo, local["nome"]), (200, "São Paulo"))
        for tabela in ("medicao", "previsao", "observacao"):
            self.assertEqual(self.banco._ler(f"SELECT * FROM {tabela}"), [])
        self.assertEqual(len(self.banco._ler("SELECT * FROM local")), 1)

    def test_envios_recusados(self):
        for corpo, tipo, codigo in (("{", "application/json", 400), ('{"umidade":1}', "text/plain", 415),
                                    ("", "application/json", 400), (b"{\xff}", "application/json", 400),
                                    ([{"umidade": 1}, {"umidade": 900}], "application/json", 400)):
            with self.subTest(corpo=corpo):
                self.assertEqual(self.pedir("POST", "/api/medicoes", corpo, tipo)[0], codigo)
        self.assertEqual(self.pedir("GET", "/api/medicoes")[1]["total"], 0)

    def test_erro_interno_nao_expoe_detalhes(self):
        with patch.object(self.banco, "gravar_medicoes", side_effect=sqlite3.OperationalError("disco cheio")):
            with patch("builtins.print") as registro:
                resposta = self.pedir("POST", "/api/medicoes", {"umidade": 1})
        self.assertEqual(resposta, (500, {"erro": "Erro interno do painel."}))
        self.assertNotIn("disco", str(registro.call_args))

    def test_nome_do_lugar_nao_vira_html(self):
        self.banco.monitorar({**self.banco.local_monitorado(), "nome": '"><script>alert(1)</script>'})
        self.assertNotIn("<script>alert", self.pedir("GET", "/")[1])

    def test_trocar_local(self):
        self.responder(amostra("previsao_toquio"))
        codigo, local = self.pedir("POST", "/api/local", {"nome": "Ponto", "lat": 35.69, "lon": 139.69})
        self.assertEqual((codigo, local["fuso"]), (200, "Asia/Tokyo"))
        self.assertEqual(self.banco.local_monitorado()["nome"], "Ponto")
        for ruim in ([], {"nome": "x"}, {"lat": 1, "lon": 1}, {"nome": "x", "lat": 1, "lon": 1, "fuso": "../etc"}):
            with self.subTest(ruim=ruim):
                self.assertEqual(self.pedir("POST", "/api/local", ruim)[0], 400)

    def test_trocar_de_regiao_descarta_as_imagens(self):
        pasta = self.servidor.aplicacao.mosaicos.pasta
        (pasta / "radar").mkdir(parents=True)
        atual = self.pedir("GET", "/api/local")[1]
        self.assertEqual(self.pedir("POST", "/api/local", atual)[0], 200)
        self.assertTrue(pasta.exists())  # É a mesma região.
        self.pedir("POST", "/api/local", {"nome": "Manaus", "lat": -3.1, "lon": -60.02, "fuso": "America/Manaus"})
        self.assertFalse(pasta.exists())

    def test_imagens_do_mapa(self):
        self.imagens.side_effect = lambda *a, **k: Resposta(PNG)
        self.assertEqual(self.pedir("GET", "/mapa/escuro/atual/7/47/72")[0], 200)
        self.assertEqual(self.pedir("GET", "/mapa/escuro/atual/7/47/72")[0], 200)
        self.assertEqual(self.imagens.call_count, 1)
        for ruim in ("escuro/atual/7/90/72", "escuro/../7/47/72", "x/atual/7/47/72", "escuro/atual/14/1/1",
                     "escuro/atual/-1/0/0", "escuro/atual/7/47", "radar/%2e%2e/7/47/72"):
            self.assertEqual(self.pedir("GET", "/mapa/" + ruim)[0], 404, ruim)
        self.assertEqual(self.imagens.call_count, 1)

    def test_calor(self):
        self.http.side_effect = TimeoutError()
        codigo, dados = self.pedir("GET", "/api/calor")
        self.assertEqual((codigo, dados["ponto"], dados["regiao"]["lat"]), (200, {"lat": -23.55, "lon": -46.64}, -23.5475))
        self.assertEqual((dados["cobertura"], dados["grade"], dados["estacoes"]), (True, None, []))
        self.assertTrue(dados["fontes"]["metar"]["erro"])
        self.assertFalse(self.pedir("GET", "/api/calor?lat=38.7&lon=-9.1")[1]["cobertura"])
        for ruim in ("lat=abc&lon=1", "lat=nan&lon=1", "lat=91&lon=1", "lat=-23"):
            self.assertEqual(self.pedir("GET", "/api/calor?" + ruim)[0], 400, ruim)

    def test_administracao(self):
        self.banco.gravar_observacao(1, BOLETIM)
        self.pedir("POST", "/api/medicoes", {"umidade": 1})
        dados = self.pedir("GET", "/api/admin")[1]
        self.assertEqual((dados["configuracao"]["guardar"], dados["uso"]["registros"]), (True, 1))
        nova = {"guardar": False, "limite_mb": 50, "limite_dias": 30}
        codigo, dados = self.pedir("POST", "/api/admin", nova)
        self.assertEqual((codigo, dados["configuracao"]), (200, nova))
        self.assertEqual(self.servidor.aplicacao.mosaicos.limite_bytes, 20_000_000 - 7 * samet.BYTES)
        self.assertEqual(self.servidor.aplicacao.calor.quantas, 7)
        for ruim in ({}, {**nova, "limite_mb": 1}, {**nova, "limite_dias": "30"}, {**nova, "guardar": 1},
                     {**nova, "limite_mb": True}, {**nova, "outro": 1}):
            self.assertEqual(self.pedir("POST", "/api/admin", ruim)[0], 400, ruim)
        self.assertEqual(self.pedir("DELETE", "/api/historico")[1]["uso"]["registros"], 0)
        self.assertEqual(self.pedir("GET", "/api/medicoes")[1]["total"], 1)

    def test_fonte_fora_do_ar(self):
        self.http.side_effect = TimeoutError()
        self.assertEqual(self.pedir("GET", "/api/cidades?q=lisboa")[0], 503)


class Consulta(ComBanco):
    def test_uma_fonte_nao_derruba_as_outras(self):
        self.banco.monitorar({"nome": "Tóquio", "regiao": "", "pais": "JP", "lat": 35.69, "lon": 139.69,
                              "fuso": "Asia/Tokyo"})
        self.responder(amostra("previsao_toquio"))
        with (patch.object(metar, "aeroporto", side_effect=FonteIndisponivel("fora")),
              patch.object(inmet, "avisos") as avisos):
            dados = consulta.lugar(self.banco)
        avisos.assert_not_called()  # Fora do Brasil.
        self.assertEqual(len(dados["horas"]), 72)
        self.assertEqual(dados["fontes"]["metar"]["erro"], "fora")
        self.assertNotIn("defesacivil", dados["fontes"])

    def test_previsao_guardada_no_banco(self):
        self.responder({**amostra("previsao_toquio"), "timezone": "America/Sao_Paulo", "utc_offset_seconds": -10800})
        local = self.banco.local_monitorado()
        self.banco.gravar_previsao(local["id"], openmeteo.previsao(local["lat"], local["lon"])[0])
        openmeteo._previsoes.itens.clear()
        self.http.side_effect = TimeoutError()
        with (patch.object(metar, "aeroporto", return_value=(None, False)),
              patch.object(inmet, "avisos", side_effect=FonteIndisponivel("fora"))):
            dados = consulta.lugar(self.banco)
        self.assertEqual(dados["horas"][0]["hora"], "2026-12-30T00:00")
        self.assertTrue(dados["fontes"]["previsao"]["erro"])
        self.assertTrue(dados["fontes"]["defesacivil"]["pendente"])


class Coleta(ComBanco):
    def setUp(self):
        super().setUp()
        self.enterContext(patch.object(coletor, "time", metar.time))
        self.enterContext(patch("builtins.print"))
        self.enterContext(patch.object(defesacivil, "atualizar"))
        self.coletor = coletor.Coletor(self.banco)

    def test_grava_e_respeita_os_intervalos(self):
        self.responder({**amostra("previsao_toquio"), "utc_offset_seconds": -10800})
        with patch.object(metar, "aeroporto", return_value=(BOLETIM, False)) as aeroporto:
            self.assertEqual(self.coletor.rodada(), 900)
            self.segundos = 899
            self.coletor.rodada()
            self.assertEqual(aeroporto.call_count, 1)
            self.segundos = 900
            self.coletor.rodada()
            self.assertEqual(aeroporto.call_count, 2)
        self.assertEqual(len(self.banco.observacoes_desde(1, "2026-12-29T00:00:00Z")), 1)
        self.assertTrue(self.banco.ultima_previsao(1)[1])

    def test_nao_guarda_quando_desligado(self):
        self.banco.retencao.configurar({"guardar": False, "limite_mb": 50, "limite_dias": 30})
        self.coletor.rodada()  # Qualquer requisição faria o teste falhar.
        self.assertEqual(self.banco.retencao.uso()["registros"], 0)

    def test_espera_dobra_ate_meia_hora(self):
        with patch.object(metar, "aeroporto", side_effect=FonteIndisponivel("fora")):
            with patch.object(openmeteo, "previsao", side_effect=FonteIndisponivel("fora")):
                esperas = []
                for _ in range(7):
                    esperas.append(self.coletor.rodada())
                    self.segundos += esperas[-1]
        # Os alertas seguem respondendo a cada 900 s, sem mudar a espera das outras.
        self.assertEqual(esperas[:4], [60, 120, 240, 480])
        self.assertEqual(self.coletor._falhas["previsão"], self.coletor._falhas["observação"])
        self.coletor._falhas["previsão"] = 20
        self.assertLessEqual(self.coletor.rodada(), 1800)
