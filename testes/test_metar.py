from tempestade.fontes import metar
from tempestade.rede import FonteIndisponivel

from .apoio import Resposta, SemRede, amostra, parametros


def caixa(chamada):
    return tuple(map(float, parametros(chamada.args[0])["bbox"].split(",")))


class Aeroportos(SemRede):
    def boletim(self, idade=600, **campos):
        return {"icaoId": "TEST", "lat": 0, "lon": 0, "rawOb": "METAR TEST 291835Z CAVOK",
                "obsTime": int(self.agora().timestamp()) - idade, **campos}

    def test_escolhe_o_mais_proximo_e_mais_novo(self):
        dados = amostra("metar_lisboa")
        self.responder(dados[::-1])
        resultado, defasado = metar.aeroporto(38.721, -9.139)
        self.assertFalse(defasado)
        self.assertEqual(resultado, {
            "codigo": "LPPT", "nome": dados[0]["name"], "lat": 38.781, "lon": -9.136,
            "distancia_km": 6.8, "hora_utc": "2026-12-29T18:30:00Z", "bruto": dados[0]["rawOb"],
            "trovoada": False, "trovoada_recente": False, "temperatura": 12, "umidade": 82,
            "vento_kmh": 0, "rajada_kmh": None, "vento_dir": 0, "pressao": 1024})
        self.assertEqual(caixa(self.http.call_args), (37.72, -10.42, 39.72, -7.86))

    def test_descarta_invalidos_e_amplia_a_busca(self):
        ruins = [None, {}, self.boletim(7201), self.boletim(-60), self.boletim(rawOb="METAR TEST NIL="),
                 self.boletim(rawOb="  "), self.boletim(lat=95), self.boletim(obsTime="ontem"),
                 self.boletim(icaoId=None), self.boletim(obsTime=None, reportTime=None)]
        perto = self.boletim(7200, icaoId="PERTO", lat=1.25, wspd=10, wgst=25, wdir="VRB",
                             rawOb="METAR PERTO +TSRAGR RETS NOSIG")
        self.responder(ruins, [self.boletim(60, icaoId="LONGE", lat=2), perto])
        resultado, _ = metar.aeroporto(0, 0)
        self.assertEqual([caixa(c) for c in self.http.call_args_list], [(-1, -1, 1, 1), (-2.5, -2.5, 2.5, 2.5)])
        self.assertEqual((resultado["codigo"], resultado["vento_kmh"], resultado["rajada_kmh"]), ("PERTO", 18.5, 46.3))
        self.assertIsNone(resultado["vento_dir"])
        self.assertTrue(resultado["trovoada"] and resultado["trovoada_recente"])

    def test_trovoadas(self):
        casos = {
            "TS": (True, False), "vcts": (True, False), "-TSRA RETSRA=": (True, True),
            "RETSGR": (False, True), "KTSN TSXYZ 12KTS": (False, False), "FM1815 TS": (False, False),
            "RMK TS": (False, False), "BECMG TSRAGR": (False, False), "RETS TEMPO TS": (False, True),
        }
        for bruto, esperado in casos.items():
            with self.subTest(bruto=bruto):
                self.assertEqual(metar.trovoadas("METAR TEST " + bruto), esperado)

    def test_umidade(self):
        self.assertEqual(metar.umidade(20, 20), 100)
        self.assertEqual(metar.umidade(30, 20), 55)
        for invalido in ((None, 5), (5, None), (-300, -300)):
            self.assertIsNone(metar.umidade(*invalido))

    def test_sem_aeroporto_tambem_fica_no_cache(self):
        self.responder(Resposta(b"", 204), [], {}, [self.boletim(-600)], )
        self.assertEqual(metar.aeroporto(0, 0), (None, False))
        self.segundos = 599
        self.assertEqual(metar.aeroporto(0, 0), (None, False))
        self.assertEqual(self.http.call_count, 2)
        with self.assertRaises(FonteIndisponivel):
            metar.aeroporto(1, 0)
        self.segundos = 600
        self.assertIsNotNone(metar.aeroporto(0, 0)[0])

    def test_linha_de_data(self):
        self.responder([self.boletim(lat=60, lon=178.5, icaoId="LADO")],
                       [self.boletim(lat=60, lon=-179.9, icaoId="OUTRO")])
        self.assertEqual(metar.aeroporto(60, 179.8)[0]["codigo"], "OUTRO")
        self.assertEqual([caixa(c) for c in self.http.call_args_list],
                         [(59, 177.8, 61, 180), (59, -180, 61, -178.2)])

    def test_polos(self):
        for sinal in (1, -1):
            self.responder([], [self.boletim(lat=sinal * 88.5)])
            self.assertAlmostEqual(metar.aeroporto(sinal * 90, 180)[0]["distancia_km"], 166.8, places=1)
            sul, oeste, norte, leste = caixa(self.http.call_args)
            self.assertTrue(-90 <= sul < norte <= 90)
            self.assertEqual((oeste, leste), (-180, 180))

    def test_prazo_compartilhado_entre_caixas(self):
        def demorada(pedido, timeout):
            self.segundos += 20
            return Resposta([])

        self.http.side_effect = demorada
        with self.assertRaises(FonteIndisponivel):
            metar.aeroporto(0, 180)
        self.assertEqual([c.kwargs["timeout"] for c in self.http.call_args_list], [25, 5])

    def test_temperaturas_da_area(self):
        def leitura(horas, temp, **campos):
            return self.boletim(horas * 3600, temp=temp, name="Teste Intl, SP, BR", **campos)

        self.responder([leitura(1, 31), leitura(2, 30), leitura(3, None), leitura(4, "9"), leitura(5, 99),
                        leitura(25, 12), leitura(1, 20, icaoId="LONGE", lat=1.5), None])
        lista, defasado = metar.temperaturas(0.2, 0.2, .6)
        self.assertFalse(defasado)
        self.assertEqual([(a["codigo"], a["nome"], [m["temperatura"] for m in a["serie"]]) for a in lista],
                         [("TEST", "Aeroporto Teste Intl", [30, 31])])
        self.assertEqual(lista[0]["ultima"], lista[0]["serie"][-1])
        self.assertEqual(caixa(self.http.call_args), (-1, -1, 2, 2))
        metar.temperaturas(0.9, 0.9, .6)  # A mesma área serve a pontos próximos.
        self.assertEqual(self.http.call_count, 1)
