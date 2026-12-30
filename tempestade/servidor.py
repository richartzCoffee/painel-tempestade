"""Servidor HTTP do painel. A API está descrita em docs/API.md."""

import html
import ipaddress
import json
import socket
import urllib.parse
from datetime import timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo

from . import VERSAO, consulta, medicoes, retencao
from .banco import Banco
from .coletor import Coletor
from .fontes import metar, openmeteo, samet, satelite
from .mosaicos import ForaDaRegiao, Mosaicos
from .rede import FonteIndisponivel, agora_utc, arredondar, texto, validar_coordenadas

WEB = Path(__file__).with_name("web")
TIPOS = {".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".txt": "text/plain"}
TAMANHO_MAXIMO = 2_000_000
SEGURANCA = {
    "Content-Security-Policy": "; ".join((
        "default-src 'self'",
        "img-src 'self' data:",
        "style-src 'self' 'unsafe-inline'",  # O Leaflet posiciona as camadas com estilos.
        "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'", "object-src 'none'")),
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
}


class ErroHTTP(Exception):
    def __init__(self, codigo, mensagem):
        super().__init__(mensagem)
        self.codigo = codigo


def carregar_estaticos():
    """Só os arquivos lidos aqui são servidos. Nenhum caminho do pedido chega ao disco."""
    arquivos = {"/" + p.name: (p.read_bytes(), TIPOS[p.suffix]) for p in WEB.iterdir() if p.suffix in TIPOS}
    return arquivos, arquivos.pop("/index.html")[0].decode()


def validar_local(dados):
    if not isinstance(dados, dict):
        raise ValueError("Envie um objeto JSON.")
    lat, lon = dados.get("lat"), dados.get("lon")
    validar_coordenadas(lat, lon)
    local = {campo: texto(dados.get(campo))[:120] for campo in ("nome", "regiao", "pais", "fuso")}
    if not local["nome"]:
        raise ValueError("Informe o nome do lugar.")
    if not local["fuso"]:
        # Um ponto do mapa não traz fuso. A previsão informa.
        local["fuso"] = openmeteo.previsao(lat, lon)[0]["fuso"]
    try:
        ZoneInfo(local["fuso"])
    except (KeyError, ValueError, OSError):
        raise ValueError("Fuso horário desconhecido.") from None
    return {**local, "lat": round(lat, 3), "lon": round(lon, 3)}


class Aplicacao:
    """Regras da API, sem detalhes de HTTP."""

    def __init__(self, banco, coletor, mosaicos, calor):
        self.banco = banco
        self.coletor = coletor
        self.mosaicos = mosaicos
        self.calor = calor
        self._repartir()

    def local(self):
        local = self.banco.local_monitorado()
        return {k: local[k] for k in ("nome", "regiao", "pais", "lat", "lon", "fuso")}

    def trocar_local(self, dados):
        anterior = self.banco.local_monitorado()["id"]
        self.banco.monitorar(validar_local(dados))
        if self.banco.local_monitorado()["id"] != anterior:
            self.mosaicos.limpar()
            self.coletor.acordar()
        return self.local()

    def admin(self):
        guarda = self.banco.retencao
        return {"configuracao": guarda.configuracao(), "limites": retencao.LIMITES,
                "uso": {**guarda.uso(), "imagens_bytes": self.mosaicos.tamanho(),
                        "calor_bytes": self.calor.tamanho()}}

    def _repartir(self):
        limite = self.banco.retencao.configuracao()["limite_mb"]
        self.mosaicos.limite_bytes = retencao.dividir_imagens(limite, self.calor)

    def configurar(self, dados):
        self.banco.retencao.configurar(dados)
        self._repartir()
        self.mosaicos.descartar()
        self.banco.retencao.limpar()
        return self.admin()

    def apagar_historico(self):
        self.banco.retencao.apagar_historico()
        return self.admin()

    def radar(self):
        quadros, defasado = self.mosaicos.quadros_radar()
        return {"quadros": quadros, "falhou": defasado}

    def temperatura(self, lat, lon):
        """Estimativa do INPE e medições dos aeroportos em volta do ponto ou, sem ele, da região."""
        local = self.local()
        if lat or lon:
            lat, lon = float(lat), float(lon)
        else:
            lat, lon = local["lat"], local["lon"]
        lat, lon = arredondar(lat, lon)
        dados = self.calor.obter(lat, lon)
        dados["regiao"] = {"lat": local["lat"], "lon": local["lon"]}
        try:
            dados["estacoes"], defasado = metar.temperaturas(lat, lon, samet.RAIO)
            erro = "Dados antigos: a fonte não respondeu." if defasado else None
        except FonteIndisponivel as falha:
            dados["estacoes"], erro = [], str(falha)
        dados["fontes"]["metar"] = {"erro": erro}
        return dados

    def historico(self):
        inicio = (agora_utc() - timedelta(hours=24)).strftime("%Y-%m-%dT%H:%M:%SZ")
        return {"leituras": self.banco.observacoes_desde(self.banco.local_monitorado()["id"], inicio)}

    def medicoes(self):
        local_id = self.banco.local_monitorado()["id"]
        return {"medicoes": self.banco.medicoes(local_id, 10), "total": self.banco.total_medicoes(local_id)}

    def medicoes_csv(self):
        return medicoes.escrever_csv(self.banco.medicoes(self.banco.local_monitorado()["id"]))

    def gravar_medicoes(self, itens):
        local = self.banco.local_monitorado()
        validas = medicoes.validar_lista(itens, local["fuso"])
        self.banco.gravar_medicoes(local["id"], validas)
        return {"gravadas": len(validas)}

    def apagar_medicoes(self):
        return {"apagadas": self.banco.apagar_medicoes(self.banco.local_monitorado()["id"])}

    def apagar_tudo(self):
        self.banco.apagar_tudo()
        self.mosaicos.limpar()
        self.coletor.acordar()
        return self.local()


class Pedido(BaseHTTPRequestHandler):
    server_version = "tempestade"
    sys_version = ""
    timeout = 20

    def do_GET(self):
        self._atender(self._get)

    def do_POST(self):
        self._atender(self._post)

    def do_DELETE(self):
        self._atender(self._delete)

    def _atender(self, rota):
        try:
            self._conferir_host()
            caminho, _, consulta_url = self.path.partition("?")
            rota(caminho, urllib.parse.parse_qs(consulta_url, max_num_fields=5))
        except ForaDaRegiao as erro:
            self._json({"erro": str(erro)}, 404)
        except ErroHTTP as erro:
            self._json({"erro": str(erro)}, erro.codigo)
        except FonteIndisponivel as erro:
            self._json({"erro": str(erro)}, 503)
        except ValueError as erro:
            self._json({"erro": str(erro)}, 400)
        except (ConnectionError, TimeoutError):
            self.close_connection = True  # O navegador fechou a página antes da resposta.
        except Exception as erro:
            # Só o tipo: a mensagem poderia trazer dados do pedido.
            print("falha inesperada na API:", type(erro).__name__, flush=True)
            self._json({"erro": "Erro interno do painel."}, 500)

    def _conferir_host(self):
        """Impede que um site externo aponte o próprio domínio para o painel (DNS rebinding)."""
        nome = urllib.parse.urlsplit("//" + self.headers.get("Host", "")).hostname or ""
        if nome in self.server.nomes:
            return
        try:
            ipaddress.ip_address(nome)
        except ValueError:
            raise ErroHTTP(403, "Endereço não autorizado. Veja TEMPESTADE_NOMES na documentação.") from None

    def _get(self, caminho, parametros):
        app = self.server.aplicacao

        def parametro(nome):
            return parametros.get(nome, [""])[0]

        if caminho == "/":
            # O lugar vai dentro da página. Num script ou JSON avulso, outro site poderia lê-lo.
            local = html.escape(json.dumps(app.local(), ensure_ascii=False))
            self._responder(self.server.pagina.replace("{{LOCAL_MONITORADO}}", local), "text/html")
        elif caminho in self.server.estaticos:
            corpo, tipo = self.server.estaticos[caminho]
            self._responder(corpo, tipo, cache="no-cache")
        elif caminho == "/api/local":
            self._json(app.local())
        elif caminho == "/api/lugar":
            self._json(consulta.lugar(app.banco))
        elif caminho == "/api/cidades":
            self._json({"cidades": openmeteo.buscar_cidades(parametro("q"))})
        elif caminho.startswith("/mapa/"):
            self._imagem(caminho)
        elif caminho == "/api/admin":
            self._json(app.admin())
        elif caminho == "/api/radar":
            self._json(app.radar())
        elif caminho == "/api/satelite":
            self._json(satelite.horarios(parametro("regiao")))
        elif caminho == "/api/calor":
            self._json(app.temperatura(parametro("lat"), parametro("lon")))
        elif caminho == "/api/historico":
            self._json(app.historico())
        elif caminho == "/api/medicoes":
            self._json(app.medicoes())
        elif caminho == "/api/medicoes.csv":
            self._responder(app.medicoes_csv(), "text/csv", anexo="medicoes.csv")
        else:
            raise ErroHTTP(404, "Não encontrado.")

    def _imagem(self, caminho):
        """/mapa/camada/momento/z/x/y"""
        partes = caminho.split("/")[2:]
        if len(partes) != 5 or not all(p.isascii() and p.isdecimal() and len(p) < 6 for p in partes[2:]):
            raise ErroHTTP(404, "Não encontrado.")
        app = self.server.aplicacao
        corpo, tipo, validade = app.mosaicos.obter(app.local(), *partes[:2], *map(int, partes[2:]))
        self._responder(corpo, tipo, cache=f"private, max-age={validade}")

    def _post(self, caminho, _):
        app = self.server.aplicacao
        if caminho == "/api/local":
            self._json(app.trocar_local(self._corpo_json()))
        elif caminho == "/api/admin":
            self._json(app.configurar(self._corpo_json()))
        elif caminho == "/api/medicoes":
            if self._tipo() == "text/csv":
                itens = medicoes.ler_csv(medicoes.decodificar(self._corpo()))
            else:
                dados = self._corpo_json()
                itens = dados if isinstance(dados, list) else [dados]
            self._json(app.gravar_medicoes(itens), 201)
        else:
            raise ErroHTTP(404, "Não encontrado.")

    def _delete(self, caminho, _):
        app = self.server.aplicacao
        if caminho == "/api/medicoes":
            self._json(app.apagar_medicoes())
        elif caminho == "/api/historico":
            self._json(app.apagar_historico())
        elif caminho == "/api/tudo":
            self._json(app.apagar_tudo())
        else:
            raise ErroHTTP(404, "Não encontrado.")

    def _tipo(self):
        return self.headers.get("Content-Type", "").partition(";")[0].strip().lower()

    def _corpo_json(self):
        # Exigir este tipo também impede o envio por formulários de outros sites.
        if self._tipo() != "application/json":
            raise ErroHTTP(415, "Use Content-Type application/json ou, para medições, text/csv.")
        try:
            return json.loads(self._corpo())
        except UnicodeDecodeError:
            raise ValueError("O texto precisa estar em UTF-8.") from None

    def _corpo(self):
        try:
            tamanho = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            raise ValueError("Tamanho inválido.") from None
        if tamanho > TAMANHO_MAXIMO:
            raise ErroHTTP(413, "Envio acima de 2 MB.")
        if tamanho <= 0:
            raise ValueError("Envio vazio.")
        return self.rfile.read(tamanho)

    def _json(self, dados, codigo=200):
        self._responder(json.dumps(dados, ensure_ascii=False), "application/json", codigo)

    def _responder(self, corpo, tipo, codigo=200, cache="no-store", anexo=None):
        if isinstance(corpo, str):
            corpo = corpo.encode()
        self.send_response(codigo)
        self.send_header("Content-Type", tipo if tipo.startswith("image/") else tipo + "; charset=utf-8")
        self.send_header("Content-Length", str(len(corpo)))
        self.send_header("Cache-Control", cache)
        if anexo:
            self.send_header("Content-Disposition", f'attachment; filename="{anexo}"')
        for nome, valor in SEGURANCA.items():
            self.send_header(nome, valor)
        try:
            self.end_headers()
            self.wfile.write(corpo)
        except ConnectionError:
            self.close_connection = True  # O aparelho saiu da página antes da resposta.

    def log_message(self, *args):
        """Não registra acessos: endereços IP e lugares consultados são dados pessoais."""


class Servidor(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, endereco, banco, nomes=()):
        super().__init__(endereco, Pedido)
        maquina = socket.gethostname().lower()
        self.nomes = {"localhost", maquina, maquina + ".local", *(n.lower() for n in nomes)}
        self.estaticos, self.pagina = carregar_estaticos()
        self.aplicacao = Aplicacao(banco, Coletor(banco), Mosaicos(
            banco.caminho.parent / "mapa",
            retencao.espaco_imagens(banco.retencao.configuracao()["limite_mb"])),
            samet.Calor(banco.caminho.parent / "calor"))

    def handle_error(self, request, client_address):
        """Uma conexão cortada não é registrada: o padrão escreveria o IP de quem acessa."""


def servir(host, porta, dados, nomes=()):
    servidor = Servidor((host, porta), Banco(Path(dados) / "tempestade.db"), nomes)
    servidor.aplicacao.coletor.iniciar()
    servidor.aplicacao.calor.iniciar()
    print(f"tempestade {VERSAO} em http://{host}:{porta}", flush=True)
    servidor.serve_forever()
