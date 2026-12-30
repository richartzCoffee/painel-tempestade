#!/bin/sh
# Gera dist/tempestade_<versão>_all.deb. Precisa só de dpkg-deb e python3.
set -eu
cd "$(dirname "$0")/.."
versao=$(python3 -Bc 'from tempestade import VERSAO; print(VERSAO)')
raiz=$(mktemp -d)
trap 'rm -rf "$raiz"' EXIT
chmod 755 "$raiz"

install -d "$raiz/usr/lib/tempestade"
cp -r tempestade "$raiz/usr/lib/tempestade/"
find "$raiz/usr/lib" -name __pycache__ -type d -prune -exec rm -rf {} +
install -Dm755 empacotamento/tempestade.sh "$raiz/usr/bin/tempestade"
install -Dm644 empacotamento/tempestade.service "$raiz/usr/lib/systemd/system/tempestade.service"
install -Dm644 empacotamento/tempestade.default "$raiz/etc/default/tempestade"
install -Dm644 README.md "$raiz/usr/share/doc/tempestade/README.md"
install -Dm644 -t "$raiz/usr/share/doc/tempestade/docs" docs/*.md
install -Dm644 LICENSE "$raiz/usr/share/doc/tempestade/copyright"
{
    printf '\n---\nLeaflet (tempestade/web/leaflet.js e leaflet.css):\n\n'
    cat tempestade/web/leaflet-LICENSE.txt
} >> "$raiz/usr/share/doc/tempestade/copyright"
for etapa in postinst prerm postrm; do
    install -Dm755 "empacotamento/$etapa" "$raiz/DEBIAN/$etapa"
done
echo /etc/default/tempestade > "$raiz/DEBIAN/conffiles"
cat > "$raiz/DEBIAN/control" <<CONTROLE
Package: tempestade
Version: $versao
Architecture: all
Maintainer: Colaboradores do painel-tempestade <64697700+richartzCoffee@users.noreply.github.com>
Depends: python3 (>= 3.11), tzdata, ca-certificates
Suggests: python3-h5py
Section: science
Priority: optional
Homepage: https://github.com/richartzCoffee/painel-tempestade
Description: Painel de risco de tempestade para qualquer cidade
 Mostra índice de risco, radar, satélite, medições de aeroporto e avisos
 oficiais, e grava o histórico em SQLite. Funciona no navegador.
CONTROLE

chmod -R u=rwX,go=rX "$raiz/usr" "$raiz/etc"
mkdir -p dist
dpkg-deb -Zxz --root-owner-group --build "$raiz" "dist/tempestade_${versao}_all.deb"
