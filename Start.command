#!/bin/zsh
set -e
cd "$(dirname "$0")"
if [[ -f .data/remote-host ]]; then
  open https://3d.akeyo.io/
  exit 0
fi
export PATH="$HOME/.bun/bin:/usr/local/bin:/opt/homebrew/bin:$PATH"
if [[ -x .venv/bin/python3 ]]; then export PARTLOOM_PYTHON="$PWD/.venv/bin/python3"; fi
if [[ ! -d node_modules ]]; then npm ci; fi
if [[ ! -f dist/index.html ]]; then npm run build; fi
if ! curl -fsS http://127.0.0.1:4317/api/state >/dev/null 2>&1; then
  launcher=server/index.js
  if [[ -s .data/thread.id ]]; then launcher=scripts/linked.js; fi
  node "$launcher" &
  studio=$!
  trap 'kill "$studio" 2>/dev/null || true' EXIT
  for n in {1..60}; do
    if curl -fsS http://127.0.0.1:4317/api/state >/dev/null 2>&1; then break; fi
    sleep 0.1
  done
fi
open http://127.0.0.1:4317
if [[ -n "$studio" ]]; then wait "$studio"; fi
