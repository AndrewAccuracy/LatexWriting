#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-3030}"

has_command() {
  command -v "$1" >/dev/null 2>&1
}

print_header() {
  echo "== Local LaTeX Studio =="
  echo "Project: $ROOT_DIR"
  echo "URL: http://$HOST:$PORT"
  echo
}

detect_compiler() {
  if [[ -n "${LATEX_COMPILER:-}" ]]; then
    if has_command "$LATEX_COMPILER"; then
      echo "Using LATEX_COMPILER=$LATEX_COMPILER"
      return 0
    fi
    echo "LATEX_COMPILER is set but not found: $LATEX_COMPILER"
    return 1
  fi

  for compiler in latexmk tectonic pdflatex; do
    if has_command "$compiler"; then
      echo "Detected LaTeX compiler: $compiler"
      return 0
    fi
  done

  echo "No LaTeX compiler found."
  echo "The editor and LLM features will still work, but PDF compilation will fail until you install one of:"
  echo "  - latexmk"
  echo "  - tectonic"
  echo "  - pdflatex"
  return 1
}

print_header

if ! has_command node; then
  echo "Node.js is not installed. Please install Node.js 18+ first."
  exit 1
fi

echo "Node: $(node -v)"

if has_command npm; then
  echo "npm: $(npm -v)"
else
  echo "npm is not installed."
  exit 1
fi

echo
detect_compiler || true
echo
echo "Starting server..."
cd "$ROOT_DIR"
exec npm start
