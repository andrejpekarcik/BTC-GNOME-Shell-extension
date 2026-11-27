#!/usr/bin/env bash
set -euo pipefail

UUID="btc-price-ticker@local"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST_DIR="${HOME}/.local/share/gnome-shell/extensions/${UUID}"

glib-compile-schemas "${SRC_DIR}/schemas"

mkdir -p "$(dirname "${DEST_DIR}")"
if [ -L "${DEST_DIR}" ] || [ -e "${DEST_DIR}" ]; then
    rm -rf "${DEST_DIR}"
fi

ln -s "${SRC_DIR}" "${DEST_DIR}"
echo "Installed symlink: ${DEST_DIR} -> ${SRC_DIR}"

if command -v gnome-extensions >/dev/null 2>&1; then
    gnome-extensions enable "${UUID}" 2>/dev/null || true
    echo "If GNOME Shell did not pick up the new extension yet, log out and log back in, then run:"
    echo "  gnome-extensions enable ${UUID}"
fi
