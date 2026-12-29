import json

from tempestade.fontes import inmet, satelite
from tempestade.rede import FonteIndisponivel

from .apoio import SemRede

EXTERNO = [[-50, -25], [-40, -25], [-40, -15], [-50, -15], [-50, -25]]
FURO = [[-48, -21], [-48, -19], [-46, -19], [-46, -21], [-48, -21]]


def poligono(*aneis):
    return json.dumps({"type": "Polygon", "coordinates": aneis})


class Avisos(SemRede):
    def descricoes(self, lat, lon, *itens):
        return [a["descricao"] for a in inmet.filtrar(lat, lon, {"hoje": list(itens), "futuro": []})]

    def test_poligono_com_furo_e_borda(self):
        aviso = {"poligono": poligono(EXTERNO, FURO), "descricao": "Chuva"}
        for lat, lon, dentro in ((-23.5, -46.6, 1), (-20, -47, 0), (-20, -50, 1), (-10, -45, 0), (-26, -45, 0)):
            with self.subTest(lat=lat, lon=lon):
                self.assertEqual(len(self.descricoes(lat, lon, aviso)), dentro)

    def test_multipoligono(self):
        outro = [[-60, 0], [-50, 0], [-60, 5], [-60, 0]]
        aviso = {"descricao": "Chuva",
                 "poligono": json.dumps({"type": "MultiPolygon", "coordinates": [[outro], [EXTERNO]]})}
        self.assertEqual(self.descricoes(1, -58, aviso), ["Chuva"])
        self.assertEqual(self.descricoes(-20, -45, aviso), ["Chuva"])

    def test_ignora_encerrados_vencidos_e_repetidos(self):
        base = {"poligono": poligono(EXTERNO), "descricao": "Vale"}
        self.assertEqual(self.descricoes(
            -20, -45, base, {**base, "id": "outro número"}, {**base, "encerrado": "True"},
            {**base, "descricao": "Venceu", "fim": "2026-12-29 15:45"},   # 18:45 UTC
            {**base, "descricao": "Vigente", "fim": "2026-12-29 15:46"}), ["Vale", "Vigente"])

    def test_isola_geometrias_invalidas(self):
        invalidos = [None, "", "{", "[]", "null", '{"type":"Point","coordinates":[1,2]}', poligono(),
                     poligono([]), poligono(EXTERNO[:-1]), poligono(EXTERNO, None),
                     poligono([[0, 0], [181, 3], [4, 4], [0, 0]])]
        itens = [None, *({"poligono": p, "descricao": "Inválido"} for p in invalidos)]
        self.assertEqual(self.descricoes(-20, -45, *itens, {"poligono": poligono(EXTERNO), "descricao": "Válido"}),
                         ["Válido"])

    def test_listas_escritas_como_texto(self):
        self.assertEqual(inmet._textos("[' Chuva, vento ', 'Raios']"), ["Chuva, vento", "Raios"])
        self.assertEqual(inmet._textos('["Abrigue-se", "", 1]'), ["Abrigue-se"])
        self.assertEqual(inmet._textos("vento"), ["vento"])

    def test_consulta_e_cache(self):
        self.responder({"hoje": [{"poligono": poligono(EXTERNO), "descricao": "Chuva", "icone": "grande"}],
                        "futuro": []})
        for _ in range(2):
            resposta, defasado = inmet.avisos(-20, -45)
        self.assertEqual((resposta["avisos"][0]["descricao"], defasado), ("Chuva", False))
        self.http.assert_called_once()

    def test_resposta_invalida(self):
        for dados in (None, [], {}, {"hoje": {}, "futuro": []}):
            self.segundos += 60
            self.responder(dados)
            with self.assertRaises(FonteIndisponivel):
                inmet.avisos(0, -50)


def dominio(texto):
    return f'<D xmlns="urn:x"><Domain>{texto}</Domain></D>'.encode()


class Satelite(SemRede):
    def test_intervalos_e_lacunas(self):
        horarios = satelite.ler_horarios(dominio(
            "2026-01-01T00:00:00Z/2026-12-29T10:00:00Z/PT10M,2026-12-29T10:30:00Z/2026-12-29T10:30:00Z/PT10M"))
        self.assertEqual(len(horarios), 13)
        self.assertEqual(horarios[-2:], ["2026-12-29T10:00:00Z", "2026-12-29T10:30:00Z"])

    def test_uma_camada_nao_derruba_a_outra(self):
        self.responder(dominio("2026-12-29T10:00:00Z"), TimeoutError())
        self.assertEqual(satelite.horarios("leste"), {
            "camadas": {"geocolor": ["2026-12-29T10:00:00Z"], "infravermelho": []}, "falhas": ["infravermelho"]})

    def test_invalidos(self):
        with self.assertRaises(ValueError):
            satelite.horarios("sul")
        self.responder(b"<quebrado", dominio(""))
        self.assertEqual(satelite.horarios("oeste")["falhas"], ["geocolor", "infravermelho"])
