import unittest

from tempestade import risco


class Risco(unittest.TestCase):
    def test_exige_energia_e_gatilho(self):
        self.assertEqual(risco.calcular({"cape": 4000, "lifted_index": -9}), 0)
        self.assertEqual(risco.calcular({"precipitation_probability": 100}), 0)
        self.assertEqual(risco.calcular({"cape": 2500, "lifted_index": -6, "precipitation_probability": 100}), 100)

    def test_valor_conhecido(self):
        hora = {"cape": 1250, "lifted_index": -3, "precipitation_probability": 50}
        self.assertEqual(risco.calcular(hora), 50)
        self.assertEqual(risco.calcular({**hora, "convective_inhibition": -250}), 20)
        self.assertEqual(risco.calcular({**hora, "wind_gusts_10m": 90}), 60)

    def test_limites_dos_niveis(self):
        self.assertEqual([risco.nivel(r) for r in (0, 24, 25, 49, 50, 74, 75, 100)],
                         ["Baixo"] * 2 + ["Atenção"] * 2 + ["Alto"] * 2 + ["Muito alto"] * 2)

    def test_sem_dados(self):
        self.assertEqual(risco.calcular({}), 0)
        self.assertEqual(risco.explicar(dict.fromkeys(risco.VARIAVEIS)), [
            "Sem dados de chuva para esta hora, e por isso o índice pode estar baixo demais",
            "Sem dados de energia da atmosfera para esta hora"])

    def test_motivos(self):
        base = {"cape": 2600, "lifted_index": -6.5}
        casos = (
            ({"weather_code": 95, "precipitation_probability": 10},
             "O modelo indica trovoada nesta hora, embora a chance de chuva seja baixa (10%)"),
            ({"precipitation": 4.2, "precipitation_probability": 30}, "Volume de chuva previsto de 4,2 mm nesta hora"),
            ({"precipitation_probability": 60}, "Chance de chuva de 60% nesta hora"),
            ({"precipitation_probability": 5}, "Pouca chuva prevista para iniciar uma tempestade (chance de 5%)"),
        )
        for campos, esperado in casos:
            with self.subTest(esperado=esperado):
                motivos = risco.explicar({**base, **campos})
                self.assertEqual(motivos[0], esperado)
                self.assertEqual(motivos[1], "Atmosfera com muita energia para formar tempestade "
                                             "(CAPE 2.600, índice de levantamento −6,5)")
                self.assertEqual(len(motivos), 2)

    def test_terceiro_motivo_e_o_que_mais_pesou(self):
        hora = {"cape": 2500, "lifted_index": -6, "precipitation_probability": 80, "wind_gusts_10m": 80}
        self.assertIn("Rajadas fortes de 80 km/h", risco.explicar(hora)[2])
        self.assertIn("ar estável", risco.explicar({**hora, "convective_inhibition": -200})[2])
