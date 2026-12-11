#!/usr/bin/env bash
# Runs augdeckd and the Vite dev server together. Ctrl-C stops both.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

pnpm --filter @augdeck/shared build

pids=()
cleanup() {
  for pid in "${pids[@]:-}"; do
    kill "$pid" 2>/dev/null || true
  done
}
trap cleanup EXIT INT TERM

pnpm --filter @augdeck/daemon dev &
pids+=($!)

pnpm --filter @augdeck/ui dev &
pids+=($!)

wait
