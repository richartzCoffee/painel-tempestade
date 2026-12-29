"""Entrada de medições próprias: validação e leitura de CSV."""

import csv
import io
import math
from datetime import datetime
from zoneinfo import ZoneInfo

# campo: (mínimo, máximo) aceitos
CAMPOS = {
    "temperatura": (-90, 60), "umidade": (0, 100), "pressao": (850, 1100),
    "chuva_mm": (0, 500), "vento_kmh": (0, 450), "vento_dir": (0, 360), "tempestade": (0, 1),
}
COLUNAS = ("hora", *CAMPOS)
MAXIMO_LINHAS = 20_000
_SIM_NAO = {"sim": 1, "s": 1, "não": 0, "nao": 0, "n": 0}


def _ler_hora(valor, fuso):
    """Hora local do lugar, sem fuso, com precisão de minutos."""
    zona = ZoneInfo(fuso)
    if not valor:
        return datetime.now(zona).strftime("%Y-%m-%dT%H:%M")
    valor = str(valor).strip()
    try:
        hora = datetime.fromisoformat(valor)
    except ValueError:
        try:
            hora = datetime.strptime(valor, "%d/%m/%Y %H:%M")
        except ValueError:
            raise ValueError("hora inválida: use 2026-01-31T15:00 ou 31/01/2026 15:00") from None
    if hora.tzinfo:
        hora = hora.astimezone(zona)
    return hora.strftime("%Y-%m-%dT%H:%M")


def _ler_valor(campo, valor):
    if isinstance(valor, str):
        valor = valor.strip().lower().replace(",", ".")
        if campo == "tempestade":
            valor = _SIM_NAO.get(valor, valor)
    if valor is None or valor == "":
        return None
    minimo, maximo = CAMPOS[campo]
    try:
        numero = float(valor)
    except (TypeError, ValueError):
        raise ValueError(f"{campo}: número inválido") from None
    if not math.isfinite(numero) or not minimo <= numero <= maximo:
        raise ValueError(f"{campo} deve ficar entre {minimo} e {maximo}")
    if campo == "tempestade" and numero not in (0, 1):
        raise ValueError("tempestade deve ser sim ou não")
    return numero


def validar(dados, fuso):
    """Uma medição pronta para gravar. Sem hora, vale o momento atual."""
    if not isinstance(dados, dict):
        raise ValueError("cada medição deve ser um objeto")
    desconhecidos = sorted(str(k) for k in dados if k not in COLUNAS)
    if desconhecidos:
        raise ValueError("campo desconhecido: " + ", ".join(desconhecidos))
    medicao = {campo: _ler_valor(campo, dados.get(campo)) for campo in CAMPOS}
    if all(v is None for v in medicao.values()):
        raise ValueError("informe pelo menos um valor")
    return {"hora": _ler_hora(dados.get("hora"), fuso), **medicao}


def validar_lista(itens, fuso):
    """Tudo ou nada: um erro indica o item e nenhuma medição é gravada."""
    if not itens:
        raise ValueError("nenhuma medição informada")
    if len(itens) > MAXIMO_LINHAS:
        raise ValueError(f"envie no máximo {MAXIMO_LINHAS} medições por vez")
    medicoes = []
    for i, item in enumerate(itens, 1):
        try:
            medicoes.append(validar(item, fuso))
        except ValueError as erro:
            raise ValueError(f"medição {i}: {erro}") from None
    return medicoes


def decodificar(dados):
    """UTF-8 ou, se não for, o Windows-1252 que o Excel em português costuma gravar."""
    try:
        return dados.decode("utf-8")
    except UnicodeDecodeError:
        return dados.decode("cp1252", errors="replace")


def ler_csv(texto):
    """Aceita vírgula ou ponto e vírgula. O decimal pode ter vírgula."""
    texto = texto.removeprefix("\ufeff")
    separador = ";" if ";" in texto.partition("\n")[0] else ","
    leitor = csv.DictReader(io.StringIO(texto), delimiter=separador, skipinitialspace=True)
    colunas = [(c or "").strip().lower() for c in leitor.fieldnames or []]
    if "hora" not in colunas:
        raise ValueError("o CSV precisa de um cabeçalho com a coluna hora")
    if len(set(colunas)) != len(colunas):
        raise ValueError("o CSV tem colunas repetidas")
    leitor.fieldnames = colunas
    itens = []
    try:
        for linha in leitor:
            if None in linha:
                raise ValueError(f"linha {leitor.line_num}: há mais valores do que colunas")
            if not (linha["hora"] or "").strip():
                raise ValueError(f"linha {leitor.line_num}: informe a hora")
            itens.append(linha)
    except csv.Error as erro:
        raise ValueError(f"CSV inválido: {erro}") from None
    return itens


def escrever_csv(medicoes):
    saida = io.StringIO()
    escritor = csv.DictWriter(saida, COLUNAS, extrasaction="ignore", lineterminator="\n")
    escritor.writeheader()
    escritor.writerows(medicoes)
    return saida.getvalue()
