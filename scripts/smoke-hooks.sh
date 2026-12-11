#!/usr/bin/env bash
# F06 smoke: runs a real claude session with the augdeck plugin and prints the hooks the
# daemon received. Usage: scripts/smoke-hooks.sh ["prompt"]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PROMPT="${1:-diga oi}"
SID="${AUGDECK_SESSION:-test}"

# claude v1 shipped no plugin support; a stale binary earlier in PATH silently skips the hooks.
resolve_claude() {
  local candidate
  for candidate in "${AUGDECK_CMD:-}" "$HOME/.local/bin/claude" "$(command -v claude || true)"; do
    [ -n "$candidate" ] || continue
    [ -x "$candidate" ] || continue
    if "$candidate" --help 2>/dev/null | grep -q -- '--plugin-dir'; then
      echo "$candidate"
      return 0
    fi
  done
  return 1
}

if ! CLAUDE_BIN="$(resolve_claude)"; then
  echo "no claude with --plugin-dir found; set AUGDECK_CMD to one" >&2
  exit 1
fi

PORT="${AUGDECK_PORT:-$(node -e 'const s=require("node:net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')}"
export AUGDECK_PORT="$PORT"
export AUGDECK_SESSION="$SID"

pnpm --filter @augdeck/shared build >/dev/null
pnpm --filter @augdeck/daemon build >/dev/null

LOG="$(mktemp -t augdeck-smoke)"
cleanup() {
  [ -n "${DAEMON_PID:-}" ] && kill "$DAEMON_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

# The registry entry is what makes the session known; without it C2 discards every hook.
LOG_LEVEL=debug node --input-type=module -e "
import { startDaemon } from '$ROOT/packages/daemon/dist/server.js';
const daemon = await startDaemon();
const now = Date.now();
daemon.context.registry.upsert({
  sid: '$SID', name: 'smoke', cwd: process.cwd(), state: 'starting', needsYou: [],
  flags: { unread: false, compacting: false, bgTasks: 0, keepHot: false },
  createdAt: now, lastEventAt: now,
});
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => daemon.close().then(() => process.exit(0)));
" >"$LOG" 2>&1 &
DAEMON_PID=$!

for _ in $(seq 1 50); do
  curl -sf "http://127.0.0.1:$PORT/healthz" >/dev/null && break
  sleep 0.1
done

echo "daemon on :$PORT  session=$SID  claude=$CLAUDE_BIN"
echo "--- claude ---"
"$CLAUDE_BIN" --plugin-dir "$ROOT/plugin" -p "$PROMPT" || true

sleep 1
echo "--- hooks received ---"
grep -E '"msg":"(hook ingested|unknown hook event accepted|bound claude session|discarding)' "$LOG" || echo "(none)"
echo "--- log: $LOG ---"
