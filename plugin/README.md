# augdeck (Claude Code plugin)

Mirrors a Claude Code session into the augdeck daemon.

- `hooks/hooks.json` + `hooks/shim` — every C2 event is POSTed to
  `http://127.0.0.1:${AUGDECK_PORT:-7777}/hooks/<Event>` with the session in the
  `x-augdeck-session` header and the firing claude's pid in `x-augdeck-claude-pid`.
  Fire-and-forget: `--max-time 2`, `|| true`, `exit 0`. A daemon that is down or slow
  never delays or breaks the session.
- `.mcp.json` — the `augdeck` MCP server (streamable HTTP) on the same port,
  identified by the same header.

## Install (dev)

```bash
claude --plugin-dir /path/to/augdeck/plugin
```

The daemon spawns sessions with `AUGDECK_SESSION` (and `AUGDECK_PORT` when it is
not the default) already in the environment, so nothing else is needed. Run
`/reload-plugins` after editing `hooks/hooks.json` or `.mcp.json`; changes to
those files do not apply live.

Verify inside the session:

- `/mcp` lists `augdeck`.
- `claude --debug` shows each hook command and its exit code.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `AUGDECK_PORT` | `7777` | daemon HTTP port |
| `AUGDECK_SESSION` | `unknown` | augdeck session id; the daemon discards hooks it cannot correlate |
| `CLAUDE_PID` | — | set by Claude Code for its own hooks; any claude spawned under the tab inherits `AUGDECK_SESSION` too, and this is what tells the tab's process apart |

`${AUGDECK_PORT:-7777}` and `${AUGDECK_SESSION}` are expanded by Claude Code in
`.mcp.json` (`url` and `headers`); the shim expands them itself in bash.
