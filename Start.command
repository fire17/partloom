#!/bin/zsh
set -e
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if [[ ! -d node_modules ]]; then npm ci; fi
if [[ ! -f dist/index.html ]]; then npm run build; fi
if ! curl -fsS http://127.0.0.1:4317/api/state >/dev/null 2>&1; then
  node server/index.js &
  studio=$!
  trap 'kill "$studio" 2>/dev/null || true' EXIT
  for n in {1..60}; do
    if curl -fsS http://127.0.0.1:4317/api/state >/dev/null 2>&1; then break; fi
    sleep 0.1
  done
fi
open http://127.0.0.1:4317
if [[ -n "$studio" ]]; then wait "$studio"; fi
