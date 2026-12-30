import json
import os
import tempfile
import threading
import time
import urllib.error
from pathlib import Path
from unittest.mock import patch

from tempestade import mosaicos
from tempestade.rede import FonteIndisponivel

from .apoio import PNG, Resposta, SemRede

SP = {"lat": -23.55, "lon": -46.64}
TILE = (7, 47, 72)
RADAR = {"host": "https://tilecache.rainviewer.com", "radar": {"past": [
    {"time": 1798581600 + 600 * i, "path": f"/v2/radar/quadro{i}"} for i in range(15)]}}


class Mapa(SemRede):
    def setUp(self):
        super().setUp()
        self.pasta = Path(self.enterContext(tempfile.TemporaryDirectory())) / "mapa"
        self.mapa = mosaicos.Mosaicos(self.pasta, 10_000)

    def test_varios_aparelhos_geram_um_pedido_so(self):
        liberar = threading.Event()

        def lenta(*_, **__):
            liberar.wait(5)
            return Resposta(PNG)

        self.imagens.side_effect = lenta
        obtidas = []
        aparelhos = [threading.Thread(target=lambda: obtidas.append(self.mapa.obter(SP, "escuro", "atual", *TILE)))
                     for _ in range(8)]
        for a in aparelhos:
            a.start()
        time.sleep(0.05)
        liberar.set()
        for a in aparelhos:
            a.join()
        self.assertEqual(obtidas, [(PNG, "image/png", 86400)] * 8)
        self.assertEqual(self.imagens.call_count, 1)

    def test_reiniciar_reaproveita_o_disco(self):
        self.imagens.side_effect = [Resposta(PNG)]
        self.mapa.obter(SP, "escuro", "atual", *TILE)
        self.assertEqual(mosaicos.Mosaicos(self.pasta, 10_000).obter(SP, "escuro", "atual", *TILE)[0], PNG)

    def test_base_antiga_serve_quando_a_fonte_cai(self):
        self.imagens.side_effect = [Resposta(PNG), TimeoutError(), TimeoutError()]
        self.mapa.obter(SP, "escuro", "atual", *TILE)
        arquivo = self.pasta / "escuro" / "atual" / "7-47-72"
        os.utime(arquivo, (time.time() - 2 * 86400,) * 2)
        self.assertEqual(mosaicos.Mosaicos(self.pasta, 10_000).obter(SP, "escuro", "atual", *TILE)[0], PNG)
        self.mapa.limpar()
        with self.assertRaises(FonteIndisponivel):
            self.mapa.obter(SP, "escuro", "atual", *TILE)

    def test_radar(self):
        self.imagens.side_effect = [Resposta(RADAR), Resposta(PNG)]
        quadros, defasado = self.mapa.quadros_radar()
        self.assertEqual((len(quadros), quadros[-1]["id"], defasado), (13, "quadro14", False))
        self.mapa.obter(SP, "radar", "quadro14", *TILE)
        self.assertEqual(self.imagens.call_args.args[0].full_url,
                         "https://tilecache.rainviewer.com/v2/radar/quadro14/256/7/47/72/2/1_1.png")
        with self.assertRaises(FonteIndisponivel):
            self.mapa.obter(SP, "radar", "desconhecido", *TILE)
        for host in ("http://tilecache.rainviewer.com", "https://exemplo.com", "https://x.rainviewer.com.exemplo.com"):
            outra = mosaicos.Mosaicos(self.pasta, 10_000)
            self.imagens.side_effect = [Resposta(json.dumps({**RADAR, "host": host}).encode())]
            with self.assertRaises(FonteIndisponivel):
                outra.quadros_radar()

    def test_recusa_da_fonte_pausa_os_pedidos(self):
        self.imagens.side_effect = urllib.error.HTTPError("", 429, "", {}, None)
        for x in (46, 47, 48):
            with self.assertRaises(FonteIndisponivel):
                self.mapa.obter(SP, "escuro", "atual", 7, x, 72)
        self.assertEqual(self.imagens.call_count, 1)

    def test_limite_por_minuto(self):
        ritmo = mosaicos._Ritmo(2)
        with patch.object(ritmo, "ESPERA", 0):
            for _ in range(2):
                with ritmo.vez():
                    pass
            with self.assertRaises(FonteIndisponivel), ritmo.vez():
                pass

    def test_so_a_regiao_configurada(self):
        for lat, lon, z, x, y, dentro in ((-23.55, -46.64, 7, 47, 72, True), (-23.55, -46.64, 7, 60, 72, False),
                                          (-23.55, -46.64, 7, 47, 40, False), (-18, 179.5, 7, 0, 70, True),
                                          (-18, 179.5, 7, 64, 70, False), (89, 0, 7, 100, 0, True)):
            self.assertEqual(mosaicos.na_regiao(lat, lon, z, x, y), dentro, (lat, lon, z, x, y))

    def test_relevo_em_toda_a_area_do_inpe(self):
        self.imagens.side_effect = lambda *a, **k: Resposta(PNG)
        self.assertEqual(self.mapa.obter(SP, "relevo", "atual", 12, 1517, 2322)[2], 7 * 86400)
        self.assertIn("terrarium/12/1517/2322.png", self.imagens.call_args.args[0].full_url)
        self.mapa.obter(SP, "relevo", "atual", 12, 1365, 2083)  # Manaus, a mais de 500 km.
        for z, x, y in ((14, 6069, 9291), (12, 1950, 1569), (8, 85, 130)):  # Zoom demais, Lisboa e zoom de menos.
            with self.assertRaises(mosaicos.ForaDaRegiao):
                self.mapa.obter(SP, "relevo", "atual", z, x, y)
        with self.assertRaises(mosaicos.ForaDaRegiao):
            self.mapa.obter(SP, "escuro", "atual", 12, 1365, 2083)

    def test_ruas_usam_o_endereco_do_indice(self):
        indice = {"tiles": ["https://tiles.openfreemap.org/planet/2026_pt/{z}/{x}/{y}.pbf"]}
        self.imagens.side_effect = [Resposta(indice), Resposta(b"\x1aabc")]
        self.assertEqual(self.mapa.obter(SP, "ruas", "atual", 14, 6069, 9291)[1], "application/x-protobuf")
        self.assertEqual(self.imagens.call_args.args[0].full_url,
                         "https://tiles.openfreemap.org/planet/2026_pt/14/6069/9291.pbf")
        outra = mosaicos.Mosaicos(self.pasta / "outra", 10_000)
        self.imagens.side_effect = [Resposta({"tiles": ["https://exemplo.com/{z}/{x}/{y}.pbf"]})]
        with self.assertRaises(FonteIndisponivel):
            outra.obter(SP, "ruas", "atual", 14, 6069, 9291)

    def test_resposta_que_nao_e_imagem(self):
        self.imagens.side_effect = [Resposta(b"<html>")]
        with self.assertRaises(FonteIndisponivel):
            self.mapa.obter(SP, "escuro", "atual", *TILE)
        self.assertFalse(self.pasta.exists())
