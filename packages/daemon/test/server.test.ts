import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { encodeClientMessage, parseServerMessage, type ServerMessage } from '@augdeck/shared';
import { startDaemon, VERSION, type Daemon } from '../src/server.js';

let daemon: Daemon;
let base: string;

beforeAll(async () => {
  daemon = await startDaemon({ port: 0 });
  base = `http://127.0.0.1:${daemon.port}`;
});

afterAll(async () => {
  await daemon.close();
});

function nextMessage(socket: WebSocket): Promise<ServerMessage> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out waiting for message')), 5000);
    socket.once('message', (raw) => {
      clearTimeout(timer);
      const parsed = parseServerMessage(String(raw));
      if (!parsed.ok) {
        reject(new Error(parsed.error));
        return;
      }
      resolve(parsed.value);
    });
  });
}

async function connect(): Promise<WebSocket> {
  const socket = new WebSocket(`ws://127.0.0.1:${daemon.port}/ws`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', () => resolve());
    socket.once('error', reject);
  });
  return socket;
}

describe('http routes', () => {
  it('answers healthz', async () => {
    const res = await fetch(`${base}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, version: VERSION });
  });

  it('accepts hook posts without processing them inline', async () => {
    const res = await fetch(`${base}/hooks/SessionStart`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-augdeck-session': 's_test' },
      body: JSON.stringify({ session_id: 'abc', hook_event_name: 'SessionStart' }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({});
  });

  it('rejects mcp requests that carry no session', async () => {
    const res = await fetch(`${base}/mcp`);
    expect(res.status).toBe(400);
  });
});

describe('websocket bus', () => {
  it('answers hello.client with a full snapshot', async () => {
    const socket = await connect();
    socket.send(encodeClientMessage('hello.client', {}, Date.now()));
    const message = await nextMessage(socket);
    expect(message.t).toBe('hello');
    if (message.t !== 'hello') throw new Error('unexpected message');
    expect(message.data.serverVersion).toBe(VERSION);
    expect(message.data.sessions).toEqual([]);
    expect(message.data.panels).toEqual([]);
    socket.close();
  });

  it('answers ping with pong', async () => {
    const socket = await connect();
    socket.send(encodeClientMessage('ping', {}, Date.now()));
    const message = await nextMessage(socket);
    expect(message.t).toBe('pong');
    socket.close();
  });

  it('rejects malformed frames without dropping the connection', async () => {
    const socket = await connect();
    socket.send('{"v":1,"seq":0,"ts":1,"t":"attach","data":{"sid":"x","cols":0,"rows":10}}');
    const message = await nextMessage(socket);
    expect(message.t).toBe('error');
    if (message.t !== 'error') throw new Error('unexpected message');
    expect(message.data.code).toBe('bad_message');
    expect(socket.readyState).toBe(WebSocket.OPEN);
    socket.close();
  });

  it('broadcasts session lifecycle to every client', async () => {
    const a = await connect();
    const b = await connect();
    const inbox = Promise.all([nextMessage(a), nextMessage(b)]);
    daemon.context.registry.create({ cwd: '/tmp/demo', name: 'demo' });
    const [first, second] = await inbox;
    expect(first.t).toBe('session.upsert');
    expect(second.t).toBe('session.upsert');
    if (first.t !== 'session.upsert') throw new Error('unexpected message');
    expect(first.data.session.name).toBe('demo');
    expect(first.data.session.state).toBe('starting');
    a.close();
    b.close();
  });
});
