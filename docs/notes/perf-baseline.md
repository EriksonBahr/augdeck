# Perf baseline — measured on Windows, to be compared against macOS

First numbers ever taken for the augdeck. Everything here was measured on Windows at commit
`ec7be9c`; the macOS column is empty on purpose — run §Method as written and fill it in. The
numbers only compare if the method is identical, so the scripts are inline rather than described.

## Rig

| | Windows (measured) | macOS (fill in) |
|---|---|---|
| CPU | AMD Ryzen 9 9900X, 12c/24t | |
| RAM | 31 GB | |
| OS | Windows 11 Pro, build 10.0.26200 | |
| Node | 22.17.0 | |
| `claude` | 2.1.220 | |
| Browser | headless Chromium (Playwright), WebGL renderer | |

`claude` must match: every end-to-end number below has its TUI render loop inside it.

## Results

| # | Metric | Windows | macOS | Notes |
|---|---|---|---|---|
| 1 | Keystroke → frame (p50) | **45 ms** | | p90 46 ms, min 29 ms, n=20 |
| 2 | PTY read throughput | **3.2 MB/s** | | 8 MB payload, 3 runs, ±0.1 |
| 3 | PTY first byte | **44 ms** | | same run as #2 |
| 4 | `claude` spawn → first byte | **52–84 ms** | | 3 runs |
| 5 | `claude` spawn → TUI painted | **1.0–1.3 s** | | first 1500 bytes, 3 runs |
| 6 | Hook shim, daemon up (p50) | **29 ms** | 10 ms | macOS figure predates this doc |
| 7 | Hook shim, daemon down | **~2 s** | ~0 ms | see caveat 3 |
| 8 | `GET /healthz` (p50) | **9 ms** | | loopback |

### Reading #1

45 ms is the round trip: `keydown` → xterm `onData` → WS → daemon → PTY write → `claude`
re-renders → PTY data → daemon coalesce → WS frame. It does **not** include the final xterm
paint. Fixed floor inside it: `PTY_COALESCE_MS = 16`. The spread is tight (29–46 ms), so the
budget is dominated by constant costs, not jitter.

## Method

Run from the repo root with the daemon and the UI up. Scripts go under `packages/daemon/`
(they need its `node-pty`); delete them afterwards, they are not part of the repo.

### #2, #3 — PTY throughput (`perf-pty.mjs`)

Portable generator: the same `node -e` payload on every OS, so nothing depends on `dir` vs `ls`.

```js
import { spawn } from 'node-pty';
const MB = Number(process.argv[2] ?? 8);
const gen = `const l='${'x'.repeat(199)}\\n';const n=${Math.round((8 * 1024 * 1024) / 200)};for(let i=0;i<n;i++)process.stdout.write(l);`;
let bytes = 0, first = null;
const t0 = performance.now();
const p = spawn(process.execPath, ['-e', gen], { name: 'xterm-256color', cols: 200, rows: 50, cwd: process.cwd(), encoding: null });
p.onData((d) => { if (first === null) first = performance.now(); bytes += typeof d === 'string' ? Buffer.byteLength(d, 'utf8') : d.length; });
await new Promise((resolve) => p.onExit(resolve));
await new Promise((r) => setTimeout(r, 400));
const ms = performance.now() - t0;
console.log(`received=${(bytes / 1048576).toFixed(2)}MB time=${ms.toFixed(0)}ms ttfb=${(first - t0).toFixed(1)}ms throughput=${(bytes / 1048576 / (ms / 1000)).toFixed(1)}MB/s`);
process.exit(0);
```

`node perf-pty.mjs 8`, three times, take the middle run.

### #4, #5 — session boot (`perf-boot.mjs`)

```js
import { spawn } from 'node-pty';
const PAINTED = 1500;
for (let i = 0; i < 3; i++) {
  let bytes = 0, first = null, painted = null;
  const t0 = performance.now();
  const p = spawn('claude', ['--dangerously-skip-permissions'], { name: 'xterm-256color', cols: 143, rows: 44, cwd: process.cwd(), encoding: null });
  p.onData((d) => {
    if (first === null) first = performance.now();
    bytes += typeof d === 'string' ? Buffer.byteLength(d, 'utf8') : d.length;
    if (painted === null && bytes >= PAINTED) painted = performance.now();
  });
  await new Promise((r) => setTimeout(r, 20000));
  try { p.kill(); } catch {}
  const ms = (t) => (t === null ? 'n/a' : `${(t - t0).toFixed(0)}ms`);
  console.log(`run${i + 1}: first_byte=${ms(first)} tui_painted=${ms(painted)} bytes=${bytes}`);
}
process.exit(0);
```

### #1 — keystroke latency (browser)

Drive the real UI. The init script wraps **only** the `onmessage` setter — wrapping the
`WebSocket` constructor breaks the app, because `Object.assign` does not copy the non-enumerable
statics and `WebSocket.OPEN` becomes `undefined`.

```js
await page.addInitScript(() => {
  window.__keys = []; window.__frames = [];
  window.addEventListener('keydown', () => window.__keys.push(performance.now()), true);
  const desc = Object.getOwnPropertyDescriptor(WebSocket.prototype, 'onmessage');
  Object.defineProperty(WebSocket.prototype, 'onmessage', {
    configurable: true,
    get() { return desc.get.call(this); },
    set(fn) { desc.set.call(this, function (ev) { if (typeof ev.data !== 'string') window.__frames.push(performance.now()); return fn.call(this, ev); }); },
  });
});
// create a session, wait ~12s for the TUI, click the terminal surface, then:
// reset both arrays, press KeyA 20x with 450ms between presses, and pair each
// keydown with the first frame after it.
```

Pair 1:1 — if `frames` and `keys` differ, the run is invalid (a repaint unrelated to the
keystroke landed in the window).

### #6, #7, #8 — shim and daemon

```powershell
$t = 1..20 | ForEach-Object { (Measure-Command { '{}' | cmd /c "plugin\hooks\shim.cmd Stop" }).TotalMilliseconds }
($t | Sort-Object)[10]
```

On macOS: `plugin/hooks/shim` and `/usr/bin/time`, same 20 runs.

## Caveats

1. **#1 excludes the final paint.** It stops at the WS frame. Add xterm's render on top for what
   the eye sees; with the WebGL renderer that is small, with the DOM fallback it is not.
2. **The browser is headless Chromium.** A real window has a compositor doing more work. Treat #1
   as a floor for the client leg.
3. **#7 is machine-specific, not OS-specific.** On this box a raw TCP `connect()` to a closed
   loopback port takes ~2 s to return `ConnectionRefused` — something in the network stack holds
   the RST back. The shim still exits 0 and never exceeds its own 2 s cap, but "a dead daemon
   costs nothing" does not hold here. Re-measure on any new machine before blaming the shim.
4. **#5 contradicts what the UI showed.** Under a bare PTY the TUI paints in ~1.2 s, but a
   freshly created session took >8 s to show anything in the browser in one automated run. The
   gap is in the attach path, not in `claude` — unmeasured, worth a look.
