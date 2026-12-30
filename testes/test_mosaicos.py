import http.client
import http.server
import json
import os
import tempfile
import threading
import time
import unittest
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
        self.blocos.side_effect = lambda *_: (200, PNG)
        self.assertEqual(self.mapa.obter(SP, "relevo", "atual", 12, 1517, 2322)[2], 180 * 86400)
        self.assertIn("terrarium/12/1517/2322.png", self.blocos.call_args.args[0])
        self.mapa.obter(SP, "relevo", "atual", 12, 1365, 2083)  # Manaus, a mais de 500 km.
        for z, x, y in ((14, 6069, 9291), (12, 1950, 1569), (8, 85, 130)):  # Zoom demais, Lisboa e zoom de menos.
            with self.assertRaises(mosaicos.ForaDaRegiao):
                self.mapa.obter(SP, "relevo", "atual", z, x, y)
        with self.assertRaises(mosaicos.ForaDaRegiao):
            self.mapa.obter(SP, "escuro", "atual", 12, 1365, 2083)

    def test_ruas_usam_o_endereco_do_indice(self):
        indice = {"tiles": ["https://tiles.openfreemap.org/planet/2026_pt/{z}/{x}/{y}.pbf"]}
        self.blocos.side_effect = [(200, json.dumps(indice).encode()), (200, b"\x1aabc")]
        self.assertEqual(self.mapa.obter(SP, "ruas", "atual", 14, 6069, 9291)[1], "application/x-protobuf")
        self.assertEqual(self.blocos.call_args.args[0],
                         "https://tiles.openfreemap.org/planet/2026_pt/14/6069/9291.pbf")
        outra = mosaicos.Mosaicos(self.pasta / "outra", 10_000)
        self.blocos.side_effect = [(200, b'{"tiles": ["https://exemplo.com/{z}/{x}/{y}.pbf"]}')]
        with self.assertRaises(FonteIndisponivel):
            outra.obter(SP, "ruas", "atual", 14, 6069, 9291)

    def test_resposta_que_nao_e_imagem(self):
        self.imagens.side_effect = [Resposta(b"<html>")]
        with self.assertRaises(FonteIndisponivel):
            self.mapa.obter(SP, "escuro", "atual", *TILE)
        self.assertFalse(self.pasta.exists())

    def test_relevo_pelo_proxy_do_sistema(self):
        self.imagens.side_effect = lambda *a, **k: Resposta(PNG)
        self.blocos.side_effect = lambda *_: (200, PNG)
        with patch.dict(os.environ, {"https_proxy": "http://proxy.exemplo:3128", "no_proxy": ""}):
            self.mapa.obter(SP, "relevo", "atual", 12, 1517, 2322)
            self.assertEqual((self.imagens.call_count, self.blocos.call_count), (1, 0))
            with patch.dict(os.environ, {"no_proxy": "s3.amazonaws.com"}):
                self.mapa.obter(SP, "relevo", "atual", 12, 1517, 2323)
        self.assertEqual((self.imagens.call_count, self.blocos.call_count), (1, 1))

    def test_codigo_de_erro_do_relevo(self):
        self.blocos.side_effect = lambda *_: (404, b"")
        with self.assertRaises(FonteIndisponivel):
            self.mapa.obter(SP, "relevo", "atual", 12, 1517, 2322)


class Conexoes(unittest.TestCase):
    def test_conexao_reusada_e_refeita(self):
        portas = []

        class Fonte(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def do_GET(self):
                portas.append(self.client_address[1])
                self.send_response(404 if self.path == "/falta" else 200)
                self.send_header("Content-Length", "3")
                self.end_headers()
                self.wfile.write(b"abc")
                if self.path == "/fecha":
                    self.close_connection = True  # Sem avisar, como faz uma fonte após a espera.

            def log_message(self, *_):
                pass

        fonte = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Fonte)
        threading.Thread(target=fonte.serve_forever, daemon=True).start()
        self.addCleanup(fonte.server_close)
        self.addCleanup(fonte.shutdown)
        self.enterContext(patch.object(mosaicos, "HTTPSConnection", http.client.HTTPConnection))
        c, base = mosaicos._Conexoes(), "http://127.0.0.1:%d" % fonte.server_port
        self.assertEqual([c.baixar(base + u, 9) for u in ("/a", "/falta", "/fecha", "/b")],
                         [(200, b"abc"), (404, b"abc"), (200, b"abc"), (200, b"abc")])
        self.assertEqual(len(set(portas[:3])), 1)
        self.assertNotEqual(portas[3], portas[2])
        self.assertEqual(c.baixar(base + "/a", 2), (200, b"ab"))  # Acima do limite, a conexão não volta.
        self.assertEqual(c._livres[base[7:]], [])

    def test_bloco_cortado_e_fonte_lenta(self):
        pedidos, soltar = [], threading.Event()

        class Fonte(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def do_GET(self):
                pedidos.append(self.path)
                if self.path == "/lenta":
                    soltar.wait(5)
                    self.close_connection = True
                    return
                self.send_response(200)
                self.send_header("Content-Length", "1000" if self.path == "/cortado" else "3")
                self.end_headers()
                self.wfile.write(b"abc")
                self.close_connection = self.path == "/cortado"

            def log_message(self, *_):
                pass

        fonte = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Fonte)
        threading.Thread(target=fonte.serve_forever, daemon=True).start()
        self.addCleanup(fonte.server_close)
        self.addCleanup(fonte.shutdown)
        self.addCleanup(soltar.set)
        maquina = "127.0.0.1:%d" % fonte.server_port
        c, base = mosaicos._Conexoes(), "http://" + maquina
        with patch.object(mosaicos, "HTTPSConnection", lambda m, timeout: http.client.HTTPConnection(m, timeout=0.3)):
            with self.assertRaises(http.client.IncompleteRead):
                c.baixar(base + "/cortado", 5000)
            guardadas = [http.client.HTTPConnection(maquina, timeout=0.3) for _ in range(3)]
            c._livres[maquina] = [(g, time.monotonic()) for g in guardadas]
            with self.assertRaises(TimeoutError):
                c.baixar(base + "/lenta", 9)
        self.assertEqual(pedidos.count("/lenta"), 1)  # As outras conexões guardadas não repetem a espera.
        self.assertEqual(len(c._livres[maquina]), 2)
