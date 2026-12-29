import unittest

from tempestade import medicoes

FUSO = "America/Sao_Paulo"


class Medicoes(unittest.TestCase):
    def test_formatos_de_hora(self):
        for hora in ("2026-01-31T15:00", "2026-01-31 15:00:59", "31/01/2026 15:00", "2026-01-31T18:00Z"):
            with self.subTest(hora=hora):
                self.assertEqual(medicoes.validar({"hora": hora, "umidade": "50"}, FUSO)["hora"], "2026-01-31T15:00")
        self.assertRegex(medicoes.validar({"umidade": 1}, FUSO)["hora"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d$")

    def test_decimal_com_virgula(self):
        self.assertEqual(medicoes.validar({"temperatura": "28,5"}, FUSO)["temperatura"], 28.5)

    def test_recusas(self):
        for dados, erro in (
            ([], "objeto"), ({}, "pelo menos um"), ({"hora": "ontem", "umidade": 1}, "hora inválida"),
            ({"umidade": 101}, "entre 0 e 100"), ({"umidade": "nan"}, "entre"), ({"umidade": [1]}, "número inválido"),
            ({"tempestade": "0.5"}, "sim ou não"), ({"nome": "x", "umidade": 1}, "campo desconhecido: nome"),
        ):
            with self.subTest(dados=dados), self.assertRaisesRegex(ValueError, erro):
                medicoes.validar(dados, FUSO)

    def test_csv_com_virgula_ou_ponto_e_virgula(self):
        americano = "hora,temperatura,tempestade\n2026-01-31T15:00,28.5,sim\n"
        brasileiro = "\ufeffHora;Temperatura;Tempestade\r\n31/01/2026 15:00;28,5;Sim\r\n"
        for texto in (americano, brasileiro):
            with self.subTest(texto=texto):
                [m] = medicoes.validar_lista(medicoes.ler_csv(texto), FUSO)
                self.assertEqual((m["hora"], m["temperatura"], m["tempestade"], m["umidade"]),
                                 ("2026-01-31T15:00", 28.5, 1, None))

    def test_csv_invalido(self):
        for texto, erro in (("", "cabeçalho"), ("temperatura\n1\n", "cabeçalho"), ("hora,hora\n", "repetidas"),
                            ("hora,umidade\n,5\n", "linha 2: informe a hora"),
                            ("hora,umidade\n2026-01-31T15:00,5,6\n", "linha 2")):
            with self.subTest(texto=texto), self.assertRaisesRegex(ValueError, erro):
                medicoes.ler_csv(texto)
        with self.assertRaisesRegex(ValueError, "medição 2"):
            medicoes.validar_lista([{"umidade": 1}, {"umidade": -1}], FUSO)
        with self.assertRaisesRegex(ValueError, "nenhuma"):
            medicoes.validar_lista([], FUSO)

    def test_ida_e_volta(self):
        original = medicoes.validar({"hora": "2026-01-31T15:00", "chuva_mm": 2.5, "tempestade": "não"}, FUSO)
        lidas = medicoes.ler_csv(medicoes.escrever_csv([original]))
        self.assertEqual(medicoes.validar_lista(lidas, FUSO), [original])
