"""Converte um arquivo do SAMeT (INPE) para números inteiros. Roda sozinho, num processo separado:
assim o leitor de HDF5 não ocupa a memória do painel entre um arquivo e outro.
"""

import json
import os
import sys
from array import array
from pathlib import Path

LIMITE = 5_000_000
SUL, OESTE = -35.05, -75.05  # Centro da primeira célula, a sudoeste.
TAMANHO, PASSO = 821, 0.05
BYTES, VAZIO = 2 * TAMANHO * TAMANHO, -32768
SEM_LEITOR = "Falta o leitor dos arquivos do INPE: instale o pacote python3-h5py e reinicie o painel."


def converter(origem, destino):
    """Grava a grade inteira em décimos de grau, do sul para o norte."""
    for nome, inicio in (("lat", SUL), ("lon", OESTE)):
        eixo = origem[nome]
        if (eixo.shape != (TAMANHO,) or eixo.dtype.kind != "f"
                or any(not abs(float(v) - (inicio + i * PASSO)) <= 1e-5 for i, v in enumerate(eixo[:]))):
            raise ValueError("Grade irregular do INPE.")
    campo = origem["tt2m"]
    if campo.shape != (1, TAMANHO, TAMANHO) or campo.dtype.kind != "f" or campo.dtype.itemsize != 4:
        raise ValueError("Campo de temperatura inválido.")
    decimos = array("h", (round(float(t) * 10) if -40 <= t <= 60 else VAZIO for linha in campo[0] for t in linha))
    if sys.byteorder != "little":
        decimos.byteswap()
    destino.write_bytes(decimos.tobytes())


def main():
    resultado = {}
    try:
        import h5py
    except ImportError:
        resultado = {"erro": SEM_LEITOR}
    else:
        caminho, destino = sys.argv[1:]
        if os.path.getsize(caminho) > LIMITE:
            raise ValueError("Arquivo do INPE acima do limite de tamanho.")
        with h5py.File(caminho, "r") as arquivo:
            converter(arquivo, Path(destino))
    print(json.dumps(resultado))


if __name__ == "__main__":
    main()
