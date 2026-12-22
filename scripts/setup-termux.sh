#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

cd "$PROJECT_DIR"

echo "==> Preparando WA Sender Local..."

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  if [ -n "${TERMUX_VERSION:-}" ] || command -v pkg >/dev/null 2>&1; then
    echo "==> Node.js no está instalado. Instalando nodejs-lts en Termux..."
    pkg update -y
    pkg install -y nodejs-lts
  else
    echo "Error: Node.js y npm no están instalados." >&2
    echo "Instalá Node.js (v20+ LTS) y volvé a ejecutar este script." >&2
    exit 1
  fi
fi

echo "==> Node detectado: $(node -v) | npm: $(npm -v)"
echo "==> Instalando dependencias..."
npm install

echo ""
echo "¡Listo! Para iniciar WA Sender Local ejecutá:"
echo "  bash scripts/start.sh"
