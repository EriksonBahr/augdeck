import { request, type OutgoingHttpHeaders } from 'node:http';
import { connect as netConnect } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket, type ClientOptions } from 'ws';
import { augdeckHome, encodeClientMessage, parseServerMessage } from '@augdeck/shared';
import { C2_VALID_EVENTS } from '../src/hooks/index.js';
import { isLoopbackRequest } from '../src/loopback.js';
import { startDaemon, type Daemon } from '../src/server.js';

const HOST = '127.0.0.1:7777';

describe('isLoopbackRequest', () => {
  it.each([
    '127.0.0.1:7777',
    'localhost:7777',
    '[::1]:7777',
    '127.0.0.1',
    'localhost',
    '[::1]',
    'LOCALHOST:7777',
    'LocalHost',
    'localhost:80',
  ])('accepts Host %j without an Origin', (host) => {
    expect(isLoopbackRequest({ host })).toBe(true);
    expect(isLoopbackRequest({ host, origin: undefined })).toBe(true);
  });

  it.each([
    '',
    ' ',
    'evil.example',
    'evil.example:7777',
    'localhost.evil.com',
    '127.0.0.1.evil.com',
    'localhost.',
    'localhost.:7777',
    '127.0.0.1@evil.com',
    '127.0.0.1:7777@evil.com',
    'evil.com@127.0.0.1',
    'user:pass@localhost',
    '127.0.0.1/evil',
    '127.0.0.1\\evil',
    '127.0.0.1?x',
    '127.0.0.1#x',
    '::1',
    '[::1',
    '[::ffff:127.0.0.1]',
    '0.0.0.0',
    '127.0.0.2',
    '127.0.0.1:99999',
    'localhost:abc',
    '127.0.0.1:7777, evil.example',
  ])('refuses Host %j', (host) => {
    expect(isLoopbackRequest({ host })).toBe(false);
    expect(isLoopbackRequest({ host, origin: 'http://localhost:5173' })).toBe(false);
  });

  it('refuses a missing Host, with or without an Origin', () => {
    expect(isLoopbackRequest({})).toBe(false);
    expect(isLoopbackRequest({ host: undefined, origin: 'http://127.0.0.1:7777' })).toBe(false);
  });

  it.each([
    'http://127.0.0.1:7777',
    'http://localhost:5173',
    'http://[::1]:5173',
    'http://127.0.0.1',
    'http://localhost',
    'http://[::1]',
    'http://LOCALHOST:5173',
    'http://LocalHost',
    'http://localhost:80',
    'http://localhost:5173/',
  ])('accepts Origin %j', (origin) => {
    expect(isLoopbackRequest({ origin, host: HOST })).toBe(true);
  });

  // WHATWG URL canonicalizes these IP literals to the loopback address itself; no name lookup
  // is involved, so no rebinding either. A browser on such a page sends the canonical form.
  it.each(['http://127.1', 'http://0x7f000001', 'http://127.0.0.1.', 'http://[0:0:0:0:0:0:0:1]:9'])(
    'accepts Origin %j, an alternative spelling of a loopback literal',
    (origin) => {
      expect(isLoopbackRequest({ origin, host: HOST })).toBe(true);
    },
  );

  it.each([
    'null',
    'NULL',
    '',
    ' ',
    'http://evil.example',
    'https://evil.example',
    'http://evil.example:7777',
    'https://localhost:5173',
    'https://127.0.0.1',
    'ws://localhost:7777',
    'file://',
    'file:///etc/passwd',
    'chrome-extension://abcdef',
    'http://localhost.evil.com',
    'http://127.0.0.1.evil.com',
    'http://localhost.',
    'http://localhost.:5173',
    'http://127.0.0.1@evil.com',
    'http://127.0.0.1:5173@evil.com',
    'http://evil.com@127.0.0.1',
    'http://user:pass@localhost',
    'http://localhost:5173/path',
    'http://localhost?x',
    'http://localhost#x',
    'localhost',
    'localhost:5173',
    '127.0.0.1:5173',
    '//localhost',
    'http://',
    'http://[::1',
    'http://::1',
    'http://[::ffff:127.0.0.1]',
    'http://0.0.0.0',
    'http://127.0.0.2',
    'http://localhost:99999',
    'http://localhost:5173, http://evil.example',
  ])('refuses Origin %j', (origin) => {
    expect(isLoopbackRequest({ origin, host: HOST })).toBe(false);
  });
});

interface RawResponse {
  status: number;
  body: string;
}

interface RawRequest {
  method?: string;
  headers?: OutgoingHttpHeaders;
  body?: string;
  setHost?: boolean;
}

function httpRequest(port: number, path: string, options: RawRequest = {}): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: options.method ?? 'GET',
        headers: options.headers ?? {},
        setHost: options.setHost ?? true,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', reject);
    req.end(options.body);
  });
}

type UpgradeOutcome = { status: 101; first: string } | { status: number; body: string };

/** Opens `/ws`, sends `hello.client` and reports either the first frame or the refusal. */
function upgrade(port: number, options: ClientOptions = {}): Promise<UpgradeOutcome> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, options);
    socket.on('unexpected-response', (req, res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        req.destroy();
        resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') });
      });
    });
    socket.once('open', () => socket.send(encodeClientMessage('hello.client', {}, Date.now())));
    socket.once('message', (raw) => {
      const parsed = parseServerMessage(String(raw));
      socket.close();
      resolve({ status: 101, first: parsed.ok ? parsed.value.t : `invalid: ${parsed.error}` });
    });
    socket.once('error', reject);
  });
}

/** A hand-written handshake, for what no client library sends: an upgrade without `Host`. */
function rawUpgradeWithoutHost(port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = netConnect(port, '127.0.0.1');
    let received = '';
    socket.on('data', (chunk) => (received += chunk.toString('utf8')));
    socket.on('close', () => resolve(received));
    socket.on('error', reject);
    socket.write(
      'GET /ws HTTP/1.1\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
        'Sec-WebSocket-Version: 13\r\n\r\n',
    );
  });
}

describe('loopback guard on a live daemon', () => {
  let daemon: Daemon;
  let port: number;
  let warn: ReturnType<typeof vi.spyOn> | undefined;
  const previousCmd = process.env['AUGDECK_CMD'];

  beforeAll(async () => {
    // Tabs run `cat`: alive, and silent unless a test speaks for them.
    process.env['AUGDECK_CMD'] = 'cat';
    daemon = await startDaemon({ port: 0 });
    port = daemon.port;
  });

  afterAll(async () => {
    await daemon.close();
    if (previousCmd === undefined) delete process.env['AUGDECK_CMD'];
    else process.env['AUGDECK_CMD'] = previousCmd;
  });

  afterEach(() => {
    warn?.mockRestore();
    warn = undefined;
  });

  function refusals(): unknown[][] {
    return (warn?.mock.calls ?? []).filter((call) => /refused non-loopback/.test(String(call[1])));
  }

  it('upgrades /ws without an Origin and answers hello', async () => {
    expect(await upgrade(port)).toEqual({ status: 101, first: 'hello' });
  });

  it('upgrades /ws from a loopback Origin', async () => {
    expect(await upgrade(port, { origin: `http://127.0.0.1:${port}` })).toEqual({
      status: 101,
      first: 'hello',
    });
    expect(await upgrade(port, { origin: 'http://localhost:5173' })).toEqual({
      status: 101,
      first: 'hello',
    });
  });

  it.each(['https://evil.example', 'null'])(
    'refuses the /ws handshake from Origin %j with an empty 403 and logs it once',
    async (origin) => {
      warn = vi.spyOn(daemon.context.log, 'warn');
      expect(await upgrade(port, { origin })).toEqual({ status: 403, body: '' });
      expect(refusals()).toHaveLength(1);
      expect(refusals()[0]?.[0]).toMatchObject({ origin });
    },
  );

  it('refuses the /ws handshake for a foreign Host or none at all', async () => {
    expect(await upgrade(port, { headers: { host: 'evil.example' } })).toEqual({
      status: 403,
      body: '',
    });
    const raw = await rawUpgradeWithoutHost(port);
    expect(raw.startsWith('HTTP/1.1 403 ')).toBe(true);
    expect(raw.endsWith('\r\n\r\n')).toBe(true);
  });

  it('refuses POST /hooks/Stop from a foreign Origin and the tab never sees it', async () => {
    const { registry } = daemon.context;
    const target = registry.create({ cwd: augdeckHome(), name: 'target' }).sid;
    const fence = registry.create({ cwd: augdeckHome(), name: 'fence' }).sid;
    const hook = (sid: string, event: string, origin?: string) =>
      httpRequest(port, `/hooks/${event}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-augdeck-session': sid,
          ...(origin === undefined ? {} : { origin }),
        },
        body: JSON.stringify(C2_VALID_EVENTS.find((fixture) => fixture.event === event)?.body),
      });

    expect((await hook(target, 'UserPromptSubmit')).status).toBe(200);
    await vi.waitFor(() => expect(registry.get(target)?.state).toBe('working'));
    const before = structuredClone(registry.get(target));

    warn = vi.spyOn(daemon.context.log, 'warn');
    expect(await hook(target, 'Stop', 'https://evil.example')).toMatchObject({
      status: 403,
      body: '',
    });
    expect(refusals()).toHaveLength(1);

    // Hooks drain through one FIFO: once the fence lands, a queued Stop would have landed first.
    expect((await hook(fence, 'UserPromptSubmit')).status).toBe(200);
    await vi.waitFor(() => expect(registry.get(fence)?.state).toBe('working'));
    expect(registry.get(target)).toEqual(before);

    // The probe is live: the same Stop without the foreign Origin does end the turn.
    expect((await hook(target, 'Stop')).status).toBe(200);
    await vi.waitFor(() => expect(registry.get(target)?.state).not.toBe('working'));
  });

  it.each(['/healthz', '/hooks/Stop', '/mcp', '/', '/no-such-route'])(
    'refuses %s for a foreign Host',
    async (path) => {
      const method = path.startsWith('/hooks') ? 'POST' : 'GET';
      const res = await httpRequest(port, path, { method, headers: { host: 'evil.example' } });
      expect(res.status).toBe(403);
      expect(res.body).toBe('');
    },
  );

  it('refuses an HTTP/1.1 request without a Host', async () => {
    const res = await httpRequest(port, '/healthz', { setHost: false });
    expect(res.status).toBe(403);
    expect(res.body).toBe('');
  });

  it('refuses /healthz from Origin null and from a foreign Origin', async () => {
    for (const origin of ['null', 'http://evil.example']) {
      const res = await httpRequest(port, '/healthz', { headers: { origin } });
      expect(res.status).toBe(403);
      expect(res.body).toBe('');
    }
  });

  it('serves curl-style requests exactly as before', async () => {
    const health = await httpRequest(port, '/healthz');
    expect(health.status).toBe(200);
    expect(JSON.parse(health.body)).toMatchObject({ ok: true });

    for (const host of [`localhost:${port}`, `[::1]:${port}`]) {
      expect((await httpRequest(port, '/healthz', { headers: { host } })).status).toBe(200);
    }

    const hook = await httpRequest(port, '/hooks/Stop', { method: 'POST', body: '{}' });
    expect(hook.status).toBe(200);
    expect(JSON.parse(hook.body)).toEqual({});

    expect((await httpRequest(port, '/mcp')).status).toBe(400);
  });

  it('keeps answering the vite dev origin', async () => {
    const res = await httpRequest(port, '/healthz', {
      headers: { origin: 'http://localhost:5173' },
    });
    expect(res.status).toBe(200);
  });
});
