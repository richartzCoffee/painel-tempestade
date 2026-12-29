#!/bin/sh
# -P impede que arquivos .py da pasta atual sejam importados no lugar da biblioteca padrão.
PYTHONPATH=/usr/lib/tempestade exec /usr/bin/python3 -BP -m tempestade "$@"
