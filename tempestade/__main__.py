"""Linha de comando: inicia o servidor ou conversa com um que já está no ar."""

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import quote

from . import VERSAO
from .medicoes import CAMPOS

PORTA = int(os.environ.get("TEMPESTADE_PORTA", "8080"))
_http = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # O painel é local.
URL = os.environ.get("TEMPESTADE_URL", f"http://127.0.0.1:{PORTA}").rstrip("/")


def _pasta_padrao():
    # O systemd define STATE_DIRECTORY. Fora dele, vale a pasta de dados do usuário.
    for variavel in ("TEMPESTADE_DADOS", "STATE_DIRECTORY"):
        if os.environ.get(variavel):
            return Path(os.environ[variavel])
    # Só aqui: o usuário temporário do serviço não tem pasta pessoal.
    return Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share") / "tempestade"


def _pedir(caminho, corpo=None, tipo="application/json", metodo=None):
    if corpo is not None and not isinstance(corpo, bytes):
        corpo = json.dumps(corpo).encode()
    pedido = urllib.request.Request(URL + caminho, corpo, {"Content-Type": tipo}, method=metodo)
    try:
        with _http.open(pedido, timeout=60) as resposta:
            return resposta.read().decode()
    except urllib.error.HTTPError as erro:
        try:
            mensagem = json.load(erro)["erro"]
        except (ValueError, KeyError, TypeError):
            mensagem = f"HTTP {erro.code}"
        sys.exit("Erro: " + mensagem)
    except OSError:
        sys.exit(f"Erro: o painel não respondeu em {URL}. Ele está ligado?")


def servir(args):
    from .servidor import servir as iniciar
    nomes = [n.strip() for n in os.environ.get("TEMPESTADE_NOMES", "").split(",") if n.strip()]
    try:
        iniciar(args.host, args.porta, args.dados or _pasta_padrao(), nomes)
    except KeyboardInterrupt:
        pass


def _descrever(local):
    regiao = f", {local['regiao']}" if local["regiao"] else ""
    return f"{local['nome']}{regiao} ({local['lat']}, {local['lon']})"


def local(args):
    if args.lat is not None or args.lon is not None:
        if args.lat is None or args.lon is None or not args.cidade:
            sys.exit("Erro: para usar um ponto, informe o nome, --lat e --lon.")
        escolhido = {"nome": args.cidade, "lat": args.lat, "lon": args.lon}
    elif args.cidade:
        cidades = json.loads(_pedir("/api/cidades?q=" + quote(args.cidade)))["cidades"]
        if not 1 <= args.opcao <= len(cidades):
            sys.exit("Erro: nenhum lugar encontrado para essa busca.")
        for i, cidade in enumerate(cidades, 1):
            print("→" if i == args.opcao else " ", f"{i}. {_descrever(cidade)}")
        escolhido = cidades[args.opcao - 1]
    else:
        print("Monitorando", _descrever(json.loads(_pedir("/api/local"))))
        return
    print("Monitorando", _descrever(json.loads(_pedir("/api/local", escolhido))))


def medicao(args):
    dados = {c: v for c in ("hora", *CAMPOS) if (v := getattr(args, c)) is not None}
    _pedir("/api/medicoes", dados)
    print("Medição gravada.")


def importar(args):
    resposta = json.loads(_pedir("/api/medicoes", args.arquivo.read_bytes(), "text/csv"))
    print(resposta["gravadas"], "medições gravadas.")


def exportar(args):
    texto = _pedir("/api/medicoes.csv")
    if args.arquivo:
        args.arquivo.write_text(texto, encoding="utf-8")
    else:
        sys.stdout.write(texto)


def apagar_medicoes(args):
    if not args.sim:
        sys.exit("Isto apaga todas as medições próprias do lugar monitorado. Repita com --sim para confirmar.")
    print(json.loads(_pedir("/api/medicoes", metodo="DELETE"))["apagadas"], "medições apagadas.")


def apagar_tudo(args):
    if not args.sim:
        sys.exit("Isto apaga todos os lugares, as previsões, as observações e as medições. Repita com --sim para confirmar.")
    _pedir("/api/tudo", metodo="DELETE")
    print("Tudo apagado. O painel voltou para São Paulo.")


def _argumentos():
    principal = argparse.ArgumentParser(prog="tempestade", description="Painel de risco de tempestade.")
    principal.add_argument("--version", action="version", version=VERSAO)
    comandos = principal.add_subparsers(required=True, metavar="comando")

    def comando(funcao, nome, ajuda):
        sub = comandos.add_parser(nome, help=ajuda, description=ajuda)
        sub.set_defaults(funcao=funcao)
        return sub

    c = comando(servir, "servir", "Inicia o painel.")
    c.add_argument("--host", default=os.environ.get("TEMPESTADE_HOST", "127.0.0.1"))
    c.add_argument("--porta", type=int, default=PORTA)
    c.add_argument("--dados", type=Path, help="pasta do banco SQLite")

    c = comando(local, "local", "Mostra ou troca o lugar monitorado.")
    c.add_argument("cidade", nargs="?", help='nome para buscar, por exemplo "São Paulo"')
    c.add_argument("--opcao", type=int, default=1, help="número do resultado da busca (padrão: 1)")
    c.add_argument("--lat", type=float)
    c.add_argument("--lon", type=float)

    c = comando(medicao, "medicao", "Grava uma medição própria.")
    c.add_argument("--hora", help="hora local; sem ela, vale agora")
    for campo in CAMPOS:
        c.add_argument("--" + campo.replace("_", "-"), help="sim ou não" if campo == "tempestade" else None)

    c = comando(importar, "importar", "Importa medições de um arquivo CSV.")
    c.add_argument("arquivo", type=Path)
    c = comando(exportar, "exportar", "Exporta as medições em CSV.")
    c.add_argument("arquivo", type=Path, nargs="?")
    for funcao, nome, ajuda in (
        (apagar_medicoes, "apagar-medicoes", "Apaga as medições próprias do lugar monitorado."),
        (apagar_tudo, "apagar-tudo", "Apaga tudo o que está no banco."),
    ):
        comando(funcao, nome, ajuda).add_argument("--sim", action="store_true", help="confirma a exclusão")
    return principal.parse_args()


def main():
    args = _argumentos()
    try:
        args.funcao(args)
    except OSError as erro:
        sys.exit(f"Erro: {erro}")


if __name__ == "__main__":
    main()
