#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

cd "$PROJECT_DIR"

WAKE_LOCK_ACQUIRED=0

cleanup() {
  if [ "$WAKE_LOCK_ACQUIRED" -eq 1 ] && command -v termux-wake-unlock >/dev/null 2>&1; then
    termux-wake-unlock || true
  fi
}

trap cleanup EXIT INT TERM

if command -v termux-wake-lock >/dev/null 2>&1; then
  if termux-wake-lock; then
    WAKE_LOCK_ACQUIRED=1
    echo "==> Wake-lock de Termux activado para evitar suspensión."
  fi
fi

PORT_TO_USE="${PORT:-3000}"
echo "==> Iniciando WA Sender Local en http://localhost:${PORT_TO_USE}"
echo "==> Abrí esa dirección en Chrome desde tu celular (Ctrl+C para detener)."

node src/index.js
