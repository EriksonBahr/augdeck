import { createConnection, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { augdeckHome } from '@augdeck/shared';
import { startDaemon, type Daemon } from '../src/server.js';
import { connect, type Inbox } from './harness.js';

/** Graceful shutdown's ceiling with clients connected; the desktop app forces a kill at 5s. */
const BOUND_MS = 4_000;

const sockets: Socket[] = [];
const inboxes: Inbox[] = [];
const daemons: Daemon[] = [];
const previousCmd = process.env['AUGDECK_CMD'];

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy();
  for (const inbox of inboxes.splice(0)) inbox.socket.terminate();
  for (const daemon of daemons.splice(0)) await daemon.close();
  if (previousCmd === undefined) delete process.env['AUGDECK_CMD'];
  else process.env['AUGDECK_CMD'] = previousCmd;
});

async function boot(): Promise<Daemon> {
  const daemon = await startDaemon({ port: 0 });
  daemons.push(daemon);
  return daemon;
}

async function client(port: number): Promise<Inbox> {
  const inbox = await connect(port);
  inboxes.push(inbox);
  inbox.send('hello.client', {});
  await inbox.waitForType('hello');
  return inbox;
}

async function tcp(port: number, bytes?: string): Promise<Socket> {
  const socket = createConnection(port, '127.0.0.1');
  sockets.push(socket);
  socket.on('error', () => undefined);
  await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
  if (bytes !== undefined) socket.write(bytes);
  return socket;
}

function settlesWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  return Promise.race([promise.then(() => true), late]).finally(() => clearTimeout(timer));
}

describe('graceful shutdown with clients connected', () => {
  it('ends in bounded time, and a second signal during it is harmless', async () => {
    const daemon = await boot();
    await client(daemon.port);
    // What a browser leaves behind: a spare connection it never used, and a request mid-way.
    await tcp(daemon.port);
    await tcp(daemon.port, 'GET /healthz HTTP/1.1\r\nHost: 127.0.0.1\r\n');

    const first = daemon.close();
    const second = daemon.close();
    expect(await settlesWithin(Promise.all([first, second]), BOUND_MS)).toBe(true);
  });
});

describe('work in flight at shutdown', () => {
  it('writes an archive accepted before the signal, and accepts nothing after it', async () => {
    // An interactive shell ignores SIGTERM, so the park is still waiting on it when the signal lands.
    process.env['AUGDECK_CMD'] = 'sh';
    const daemon = await boot();
    const { sid } = daemon.context.registry.create({ cwd: augdeckHome(), name: 'old' });
    const inbox = await client(daemon.port);
    const parked = new Promise<void>((resolve) => {
      daemon.context.registry.onUpsert((session) => {
        if (session.sid === sid && session.state === 'parked') resolve();
      });
    });
    inbox.send('session.archive', { sid });
    await parked;

    const closing = daemon.close();
    inbox.send('session.create', { cwd: augdeckHome(), name: 'too late' });
    expect(await settlesWithin(closing, BOUND_MS)).toBe(true);

    const { registry } = (await boot()).context;
    expect(registry.get(sid)?.archivedAt).toBeDefined();
    expect(registry.list().map((session) => session.sid)).toEqual([sid]);
  });
});
