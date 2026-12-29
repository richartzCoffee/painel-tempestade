import io
import json
import urllib.error
import urllib.request
from datetime import datetime
from unittest.mock import patch

from tempestade import rede, risco
from tempestade.fontes import openmeteo
from tempestade.rede import FonteIndisponivel

from .apoio import Resposta, SemRede, amostra, parametros

TOQUIO = (35.6895, 139.69171)


class Cidades(SemRede):
    def test_formato_e_codificacao(self):
        self.responder(amostra("cidades_toquio"))
        nome = "東京 &count=900?#/+%"
        lugar = openmeteo.buscar_cidades(f" {nome} ")[0]
        self.assertEqual(lugar, {"nome": "Tóquio", "regiao": "Tóquio, Japão", "pais": "JP",
                                 "lat": 35.6895, "lon": 139.69171, "fuso": "Asia/Tokyo"})
        pedido = self.http.call_args.args[0]
        self.assertEqual(pedido.full_url.partition("?")[0], openmeteo.URL_BUSCA)
        self.assertEqual(parametros(pedido), {"name": nome, "language": "pt", "format": "json", "count": "8"})
        self.assertEqual(pedido.get_header("User-agent"), rede.AGENTE)

    def test_limite_e_copias(self):
        itens = [{"name": "Inválido", "latitude": 100, "longitude": 1}, None]
        itens.extend({"name": f"Lugar {i}", "latitude": i, "longitude": 180} for i in range(10))
        self.responder({"results": itens})
        lugares = openmeteo.buscar_cidades("Lugar")
        self.assertEqual([l["lat"] for l in lugares], list(range(8)))
        lugares[0]["lat"] = 5
        self.assertEqual(openmeteo.buscar_cidades("  lugar ")[0]["lat"], 0)
        self.http.assert_called_once()

    def test_entradas_invalidas(self):
        for nome in ("", "   ", " x ", "a" * 81, "\ud800x", 123, None):
            with self.subTest(nome=nome), self.assertRaises(ValueError):
                openmeteo.buscar_cidades(nome)
        self.http.assert_not_called()

    def test_falhas_da_fonte(self):
        falhas = (TimeoutError(), urllib.error.URLError("DNS"), Resposta(b"", 503),
                  urllib.error.HTTPError("https://exemplo", 429, "", {}, io.BytesIO()),
                  b"{", b"\xff", b'{"results": [NaN]}', [], None, {"error": True},
                  {"results": None}, {"results": [{}]}, b"{}" + b" " * 128_001)
        self.responder(*falhas)
        for i in range(len(falhas)):
            with self.subTest(i=i), self.assertRaises(FonteIndisponivel):
                openmeteo.buscar_cidades(f"lugar {i}")

    def test_nao_segue_redirecionamento(self):
        self.http.side_effect = urllib.request.OpenerDirector.open.__get__(rede._http)
        resposta = Resposta(b"", 302)
        resposta.code, resposta.msg = 302, "Found"
        resposta.info = lambda: {"location": "https://outro.invalid/"}
        with patch.object(urllib.request.HTTPSHandler, "https_open", return_value=resposta) as https:
            with self.assertRaisesRegex(FonteIndisponivel, "302"):
                openmeteo.buscar_cidades("cidade")
            https.assert_called_once()


class Previsao(SemRede):
    def test_formato_e_risco(self):
        dados = amostra("previsao_toquio")
        self.responder(dados)
        previsao, defasada = openmeteo.previsao(*TOQUIO)
        enviados = parametros(self.http.call_args.args[0])
        self.assertEqual((enviados["latitude"], enviados["longitude"]), ("35.69", "139.69"))
        self.assertFalse(defasada)
        self.assertEqual(previsao["fuso"], "Asia/Tokyo")
        self.assertEqual(previsao["atualizado"], "2026-12-30T03:45:12")
        horas = previsao["horas"]
        self.assertEqual((len(horas), horas[0]["hora"], horas[-1]["hora"]),
                         (72, "2026-12-30T03:00", "2027-01-02T02:00"))
        self.assertEqual(horas[0]["risco"], risco.calcular(horas[0]))
        self.assertEqual(horas[5]["cape"], dados["hourly"]["cape"][8])
        self.assertIsNone(horas[0]["temperature_2m"])  # Ausente na amostra.
        json.dumps(previsao, allow_nan=False)

    def test_fuso_com_minutos_e_virada_do_dia(self):
        for desvio, utc, local in (
            (19800, "2026-12-29T18:45:00Z", "2026-12-30T00:00"),
            (-12600, "2026-12-31T03:15:00Z", "2026-12-30T23:00"),
        ):
            with self.subTest(desvio=desvio):
                self.inicio = datetime.fromisoformat(utc)
                self.responder({**amostra("previsao_toquio"), "utc_offset_seconds": desvio})
                self.assertEqual(openmeteo.previsao(0, desvio / 3600)[0]["horas"][0]["hora"], local)

    def test_cache_acompanha_o_relogio(self):
        self.responder(amostra("previsao_toquio"))
        openmeteo.previsao(*TOQUIO)[0]["horas"][1]["cape"] = -5
        self.segundos = 900
        previsao, _ = openmeteo.previsao(35.69, 139.69)
        self.assertEqual(previsao["horas"][0]["hora"], "2026-12-30T04:00")
        self.assertNotEqual(previsao["horas"][0]["cape"], -5)
        self.http.assert_called_once()

    def test_falha_usa_a_ultima_por_ate_seis_horas(self):
        self.responder(amostra("previsao_toquio"), *[TimeoutError()] * 3)
        openmeteo.previsao(*TOQUIO)
        self.segundos = 1800
        self.assertTrue(openmeteo.previsao(*TOQUIO)[1])
        self.segundos = 1829  # Ainda no intervalo de espera após a falha.
        self.assertTrue(openmeteo.previsao(*TOQUIO)[1])
        self.assertEqual(self.http.call_count, 2)
        self.segundos = 6 * 3600 + 1
        with self.assertRaises(FonteIndisponivel):
            openmeteo.previsao(*TOQUIO)

    def test_respostas_invalidas(self):
        dados = amostra("previsao_toquio")
        horario = dados["hourly"]
        for i, invalido in enumerate((
            {}, None, {**dados, "timezone": None}, {**dados, "utc_offset_seconds": "0"},
            {**dados, "hourly": None}, {**dados, "hourly": {"time": []}},
            {**dados, "hourly": {"time": ["2026-12-30T03:00"]}},
            {**dados, "hourly": {**horario, "cape": [0]}},
            {**dados, "hourly": {**horario, "cape": ["x"] * 96}},
            {**dados, "hourly": {**horario, "time": ["ontem"] * 96}},
            {**dados, "hourly": {**horario, "time": ["2001-12-30T03:00"] * 96}},
        )):
            with self.subTest(i=i), self.assertRaises(FonteIndisponivel):
                self.responder(invalido)
                openmeteo.previsao(i, 0)

    def test_coordenadas_invalidas(self):
        for invalido in (None, True, "", "1.0", float("nan"), float("inf"), [], 10**500, 181):
            for ponto in ((invalido, 0), (0, invalido)):
                with self.subTest(ponto=ponto), self.assertRaises(ValueError):
                    openmeteo.previsao(*ponto)
        self.http.assert_not_called()

    def test_limite_por_minuto(self):
        self.responder(*[{"results": []}] * rede.CONSULTAS_POR_MINUTO)
        for i in range(rede.CONSULTAS_POR_MINUTO):
            openmeteo.buscar_cidades(f"lugar {i}")
        with self.assertRaisesRegex(FonteIndisponivel, "por minuto"):
            openmeteo.buscar_cidades("mais um")
