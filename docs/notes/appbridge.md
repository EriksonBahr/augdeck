# AppBridge — decision on `@modelcontextprotocol/ext-apps` (F17)

2026-08-03, assessment made on `@modelcontextprotocol/ext-apps@1.7.5` (npm, published ~1
week ago; MCP Apps spec `2026-01-26`). Cage measurements in Google Chrome 150.0.7871.183 via
Playwright.

## Decision

**Do not adopt now. F17 keeps its own wrapper (`packages/ui/src/panels/kinds/html/`) and no
new dependency enters the repo.** The package is the right target for the next step (hosting MCP Apps
from third-party servers), but it does not fit what F17 delivers.

### Why

The SDK has two sides and **both** mismatch the content model of the `html` kind:

1. **View side.** The official dialect (`ui/initialize`, `ui/notifications/size-changed`,
   `tools/call`) is JSON-RPC: whatever is inside the iframe needs the SDK's `App` class to
   talk. Our content is raw HTML written by the model, served via `srcdoc` under
   `default-src 'none'` — there is no import, no bundler, no way to fetch an external script. The
   only way would be to embed `app-with-deps.js` (**330 KB**) in every `srcdoc`: 65% of C3's
   512 KB ceiling spent on runtime, and the model would still have to program against a JSON-RPC handshake
   instead of writing an `onclick`.
2. **Host side.** `new AppBridge(client, hostInfo, capabilities)` expects a `Client` from
   `@modelcontextprotocol/sdk` connected to the MCP server to forward `tools/call`,
   `resources/*` and `prompts/*` to the view. Today the UI is not an MCP client of anything: what speaks MCP with the
   daemon is `claude`. It accepts `null` in place of the client, but then the handshake remains and the
   reason to use it disappears. Besides, the official sandbox flow is *double-iframe* (external proxy +
   `ui/notifications/sandbox-proxy-ready` + `sendSandboxResourceReady`), an architecture that only pays off
   when the HTML comes from a third-party `ui://` — ours comes from the panel, via C1.

The repo's own README confirms the state: *"There's no supported host implementation in this
repo (beyond the `examples/basic-host` example)"*.

### Migration path (when F17+ becomes a real MCP Apps host)

Dependency order, from cheapest to most expensive:

1. **Align the dialect without switching libraries.** `augdeck:resize` ⇄
   `ui/notifications/size-changed {width?, height?}`; `augdeck:init` ⇄ `ui/initialize` +
   `ui/notifications/tool-input`; `augdeck:action` ⇄ `tools/call`. All three already carry the same
   information — the difference is the JSON-RPC envelope.
2. **C3 starts accepting `ui://` in the panel** (a resource with the HTML) besides inline `html`. Without this
   there is nothing for `AppBridge` to resolve.
3. **The UI becomes an MCP client** of the daemon's `/mcp` (or of a proxy of it), which is the real prerequisite
   of `AppBridge` — and the real security decision: giving `tools/call` to a widget is giving
   tool execution to model-authored HTML. That is a contract decision, not a code one.
4. **Replace the wrapper with `AppBridge` + `PostMessageTransport`**, adopting the double-iframe.

None of this is on F17's critical path: steps 2 and 3 touch contracts.

## The cage (what actually protects the machine)

- `sandbox="allow-scripts"` **without** `allow-same-origin`. The two together let the document
  rewrite its own `sandbox` attribute — equivalent to having no sandbox.
- CSP injected **before** the model's HTML, inside the `srcdoc`:
  `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:;`
- `srcdoc`, never `src`: there is no URL for the content, so there is no navigation to it.

Measured in Chrome 150 (script in `packages/ui/test/panels/html.test.tsx` for what jsdom
covers; the rest requires a real browser):

| Attempt inside the iframe | Result |
|---|---|
| `fetch('https://example.com/')` | `TypeError: Failed to fetch` — CSP `default-src 'none'` (fallback for `connect-src`) |
| `fetch(<host origin>)` | same |
| `XMLHttpRequest` to the outside | `NetworkError` |
| `new WebSocket('wss://…')` | connection refused, `readyState=3` (the constructor does **not** throw; it is the handshake that dies) |
| `window.top.location.href` | `SecurityError: Blocked a frame with origin "null"` |
| `window.top.document` | `SecurityError` |
| `document.cookie` (read or write) | `SecurityError: The document is sandboxed and lacks the 'allow-same-origin' flag` |
| `localStorage` | `SecurityError` (same reason) |
| `<img src="https://…">` | blocked by `img-src data:` |
| `window.open(…)` | returns `null` (sandbox without `allow-popups`) |
| navigating the top | `SecurityError` (sandbox without `allow-top-navigation`) |

Two reading traps: the `WebSocket` constructor returns an object normally (only the
connection is blocked), and `window.open` returns `null` instead of throwing. Whoever writes a
regression test for these two must wait for the event, not the `throw`.

## Origin check with `origin: "null"`

A sandboxed iframe without `allow-same-origin` has an **opaque origin**: the host literally receives
`event.origin === "null"` — and would receive the same from any other opaque document on the page.
**Origin does not identify the sender here.** The identity is the *window handle*:

```
event.source === iframe.contentWindow
```

`contentWindow` is the object the host itself created; no other document can forge it, and
comparison is by reference. `event.origin === "null"` stays as a second barrier — it rejects
senders that are *not* opaque (an extension, an HMR, another app window), which would have no
reason to impersonate the widget. It is the same choice as the official SDK: `PostMessageTransport` receives a
mandatory `eventSource` and validates `event.source`, not the origin.

In the host→iframe direction, `postMessage` needs `targetOrigin: '*'`: there is no origin string
that matches an opaque origin. That is acceptable because the message goes to **one** specific
window (the `contentWindow` we hold), and the `props` of `augdeck:init` only carries
`panelId` and `sid` — nothing that is not public to the panel.

## Known v1 limits

- The widget's internal state is disposable: a hidden panel unmounts the iframe (F10) and re-show
  reloads from `content`. There is no persistence of view state.
- `augdeck:action` does not reach the daemon yet: C1 1.9.0 declares `panel.action` only in the
  server→client direction, and there is no client→server message that carries it. The UI already produces the exact shape
  (`{panelId, sid, action, payload}`) and delivers it to a registrable sender
  (`setPanelActionSender`); the contract is missing.
