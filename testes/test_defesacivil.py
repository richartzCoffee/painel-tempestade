import io

from tempestade.fontes import defesacivil
from tempestade.rede import FonteIndisponivel

from .apoio import Resposta, SemRede

LAT, LON = -23.55, -46.64
QUADRADO = "-23,-47 -23,-46 -24,-46 -24,-47 -23,-47"


def alerta(numero="1/2026", poligono=QUADRADO, evento="CHUVAS INTENSAS", gravidade="Severe", tipo="Alert",
           enviado="2026-12-29T12:00:00-03:00", fim="2026-12-30T21:00:00-03:00", referencia="", orgao="Defesa Civil X"):
    return f"""<entry><id>{numero}</id><content type="text/xml"><alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">
      <identifier>{numero}</identifier><sender>CENAD</sender><sent>{enviado}</sent><status>Actual</status>
      <msgType>{tipo}</msgType><references>{referencia}</references><info><event>{evento}</event>
      <severity>{gravidade}</severity><onset>2026-12-29T13:00:00-03:00</onset><expires>{fim}</expires>
      <senderName>{orgao}</senderName><description>Risco.</description><instruction>Um.\n\nDois.</instruction>
      <area><areaDesc>X</areaDesc><polygon>{poligono}</polygon></area></info></alert></content></entry>"""


def feed(*alertas):
    return f'<feed xmlns="http://www.w3.org/2005/Atom">{"".join(alertas)}</feed>'.encode()


class DefesaCivil(SemRede):
    def ler(self, *alertas):
        return [a["aviso"] for a in defesacivil.ler_alertas(io.BytesIO(feed(*alertas)), LAT, LON)]

    def test_alerta_do_lugar(self):
        self.assertEqual(self.ler(alerta()), [{
            "fonte": "Defesa Civil", "orgao": "Defesa Civil X", "descricao": "Chuvas intensas",
            "severidade": "Severo", "aviso_cor": "#ff8c1a", "inicio": "2026-12-29T13:00:00",
            "fim": "2026-12-30T21:00:00", "riscos": ["Risco."], "instrucoes": ["Um.", "Dois."]}])

    def test_ignora_outros_lugares_vencidos_e_malformados(self):
        self.assertEqual(self.ler(
            alerta(poligono="10,10 10,11 11,11 10,10"), alerta(fim="2026-12-29T10:00:00-03:00"),
            alerta(fim="amanhã"), alerta(poligono="a,b c,d"), alerta(tipo="Cancel")), [])

    def test_cancelamento_e_reenvio(self):
        self.assertEqual(self.ler(alerta("1"), alerta("2", tipo="Cancel", referencia="CENAD,1,2026-12-29T12:00:00-03:00")), [])
        novo = alerta("3", gravidade="Extreme", enviado="2026-12-29T14:00:00-03:00")
        self.assertEqual([a["severidade"] for a in self.ler(novo, alerta("1"))], ["Extremo"])

    def test_mais_grave_primeiro(self):
        ordem = self.ler(alerta("1", gravidade="Moderate", evento="A"), alerta("2", gravidade="Extreme", evento="B"))
        self.assertEqual([a["severidade"] for a in ordem], ["Extremo", "Moderado"])

    def test_estado_por_lugar_e_falha(self):
        self.assertTrue(defesacivil.avisos(LAT, LON)[0]["pendente"])
        self.alertas.side_effect = [Resposta(feed(alerta())), TimeoutError(), Resposta(b"<feed>")]
        defesacivil.atualizar(LAT, LON)
        self.assertEqual(len(defesacivil.avisos(LAT, LON)[1]), 1)
        self.assertEqual(defesacivil.avisos(1, 1)[1], [])
        for _ in range(2):
            with self.assertRaises(FonteIndisponivel):
                defesacivil.atualizar(LAT, LON)
            estado, avisos = defesacivil.avisos(LAT, LON)
            self.assertTrue(estado["erro"])
            self.assertEqual(len(avisos), 1)  # Continua valendo até o fim.
        self.segundos = 2 * 86400
        self.assertEqual(defesacivil.avisos(LAT, LON)[1], [])
