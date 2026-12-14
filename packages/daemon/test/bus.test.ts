import { Buffer } from 'node:buffer';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  encodeServerMessage,
  parseServerMessage,
  type ServerData,
  type ServerMessage,
  type ServerMessageType,
} from '@augdeck/shared';
import { connect, startBus, TEST_VERSION, type Harness } from './harness.js';

interface Fixture {
  dir: 's2c' | 'c2s';
  t: string;
  valid: unknown[];
  invalid: unknown[];
}

const fixturesDir = fileURLToPath(new URL('../../shared/fixtures', import.meta.url));
const fixtures = readdirSync(fixturesDir)
  .filter((file) => file.endsWith('.json'))
  .map((file) => JSON.parse(readFileSync(`${fixturesDir}/${file}`, 'utf8')) as Fixture);

const c2s = fixtures.filter((f) => f.dir === 'c2s');
const s2c = fixtures.filter((f) => f.dir === 's2c');

function reencode(message: ServerMessage): string {
  return encodeServerMessage(
    message.t as ServerMessageType,
    message.data as ServerData[ServerMessageType],
    message.seq,
    message.ts,
  );
}

let h: Harness;

beforeAll(async () => {
  h = await startBus();
});

afterAll(async () => {
  await h.close();
});

describe('c1 fixtures', () => {
  it('accepts every valid client fixture and rejects every invalid one', async () => {
    const client = await connect(h.port);
    for (const fixture of c2s) {
      for (const message of fixture.valid) client.sendRaw(JSON.stringify(message));
    }
    client.send('ping', {});
    await client.waitForType('pong');

    const errors = client.messages.filter((m) => m.t === 'error');
    expect(errors.map((m) => (m.t === 'error' ? m.data.code : ''))).not.toContain('bad_message');

    const invalid = c2s.flatMap((fixture) => fixture.invalid);
    for (const message of invalid) client.sendRaw(JSON.stringify(message));
    await client.waitFor(
      (m) =>
        m.t === 'error' &&
        m.data.code === 'bad_message' &&
        client.messages.filter((x) => x.t === 'error' && x.data.code === 'bad_message').length ===
          invalid.length,
    );
    await client.close();
  });

  it('round-trips every server fixture through the daemon codec', () => {
    for (const fixture of s2c) {
      for (const message of fixture.valid) {
        const parsed = parseServerMessage(JSON.stringify(message));
        expect(parsed.ok, JSON.stringify(parsed.ok ? {} : parsed.error)).toBe(true);
        if (!parsed.ok) continue;
        const again = parseServerMessage(reencode(parsed.value));
        expect(again.ok).toBe(true);
        if (again.ok) expect(again.value).toEqual(parsed.value);
      }
    }
  });
});

describe('handler fan-out', () => {
  it('runs every handler for a type, even when one of them throws', async () => {
    const local = await startBus();
    const seen: string[] = [];
    local.bus.handle('session.focus', () => {
      seen.push('first');
      throw new Error('boom');
    });
    local.bus.handle('session.focus', (data) => {
      seen.push(`second:${(data as { sid: string | null }).sid}`);
    });

    const client = await connect(local.port);
    client.send('session.focus', { sid: 's_focus' });
    const error = await client.waitForType('error');
    expect(error.t === 'error' && error.data.code).toBe('handler_failed');
    expect(seen).toEqual(['first', 'second:s_focus']);

    await client.close();
    await local.close();
  });
});

describe('fan-out and replay', () => {
  it('delivers a publish to every connected client with the same seq', async () => {
    const a = await connect(h.port);
    const b = await connect(h.port);
    a.send('hello.client', {});
    b.send('hello.client', {});
    const hello = await a.waitForType('hello');
    expect(hello.t === 'hello' && hello.data.serverVersion).toBe(TEST_VERSION);
    await b.waitForType('hello');

    h.bus.publish('panel.removed', { panelId: 'first', sid: 's_1' });
    const fromA = await a.waitForType('panel.removed');
    const fromB = await b.waitForType('panel.removed');
    expect(fromA.seq).toBe(fromB.seq);

    await a.close();
    h.bus.publish('panel.removed', { panelId: 'second', sid: 's_1' });
    h.bus.publish('panel.removed', { panelId: 'third', sid: 's_1' });

    const back = await connect(h.port);
    back.send('hello.client', { lastSeq: fromA.seq });
    await back.waitFor((m) => m.t === 'panel.removed' && m.data.panelId === 'third');
    expect(back.types()).toEqual(['panel.removed', 'panel.removed']);
    expect(back.messages.map((m) => (m.t === 'panel.removed' ? m.data.panelId : ''))).toEqual([
      'second',
      'third',
    ]);

    await b.close();
    await back.close();
  });

  it('delivers a command to the viewers connected now and never replays it', async () => {
    const command = s2c.find((f) => f.t === 'feedback.open')?.valid[0] as ServerMessage;
    const data = command.data as ServerData['feedback.open'];
    const away = await connect(h.port);
    away.send('hello.client', {});
    const hello = await away.waitForType('hello');
    await away.close();
    const live = await connect(h.port);
    live.send('hello.client', {});
    await live.waitForType('hello');

    h.bus.publish('feedback.open', data);
    h.bus.publish('panel.removed', { panelId: 'after-command', sid: 's_1' });
    await live.waitForType('feedback.open');

    const back = await connect(h.port);
    back.send('hello.client', { lastSeq: hello.seq });
    await back.waitFor((m) => m.t === 'panel.removed' && m.data.panelId === 'after-command');
    expect(back.types()).toEqual(['panel.removed']);

    await live.close();
    await back.close();
  });

  it('falls back to a full snapshot when lastSeq is not in the ring', async () => {
    const client = await connect(h.port);
    client.send('hello.client', { lastSeq: 9_999_999 });
    const hello = await client.waitForType('hello');
    expect(hello.t).toBe('hello');
    await client.close();
  });
});

describe('session handlers', () => {
  const folders = mkdtempSync(join(tmpdir(), 'augdeck-bus-'));
  const folder = (name: string): string => {
    mkdirSync(join(folders, name), { recursive: true });
    return join(folders, name);
  };
  afterAll(() => rmSync(folders, { recursive: true, force: true }));

  it('refuses a cwd that is not an existing directory and creates nothing', async () => {
    const file = join(folders, 'a-file');
    writeFileSync(file, '');
    const client = await connect(h.port);
    const spawned = h.pty.spawned.length;
    const sessions = h.registry.list().length;
    for (const cwd of [join(folders, 'missing'), file]) {
      const from = client.messages.length;
      client.send('session.create', { cwd, name: 'nowhere' });
      const error = await client.waitFor(
        (m) => m.t === 'error' && client.messages.indexOf(m) >= from,
      );
      expect(error.t === 'error' && error.data.code).toBe('bad_cwd');
    }
    expect(h.registry.list()).toHaveLength(sessions);
    expect(h.pty.spawned).toHaveLength(spawned);
    await client.close();
  });

  it('creates a session, spawns its pty and broadcasts the upsert', async () => {
    const client = await connect(h.port);
    client.send('session.create', { cwd: folder('api'), name: 'api' });
    const upsert = await client.waitFor((m) => m.t === 'session.upsert');
    if (upsert.t !== 'session.upsert') throw new Error('unexpected message');
    const { sid } = upsert.data.session;
    expect(upsert.data.session.name).toBe('api');
    expect(h.pty.spawned.at(-1)?.sid).toBe(sid);

    client.send('session.rename', { sid, name: 'api-2' });
    const renamed = await client.waitFor(
      (m) => m.t === 'session.upsert' && m.data.session.name === 'api-2',
    );
    expect(renamed.t).toBe('session.upsert');

    client.send('session.close', { sid });
    await client.waitFor((m) => m.t === 'session.removed' && m.data.sid === sid);
    expect(h.pty.killed).toContain(sid);
    expect(h.registry.get(sid)).toBeUndefined();
    await client.close();
  });

  it('resolves the registry through the state seam when none is injected', async () => {
    const local = await startBus({ singletonRegistry: true });
    const client = await connect(local.port);
    client.send('session.create', { cwd: folder('seam') });
    const upsert = await client.waitFor((m) => m.t === 'session.upsert');
    if (upsert.t !== 'session.upsert') throw new Error('unexpected message');
    expect(upsert.data.session.name).toBe('seam');
    expect(local.pty.spawned).toHaveLength(1);
    await client.close();
    await local.close();
  });

  it('answers an unknown sid with a typed error', async () => {
    const client = await connect(h.port);
    client.send('attach', { sid: 's_missing', cols: 80, rows: 24 });
    const error = await client.waitForType('error');
    expect(error.t === 'error' && error.data.code).toBe('unknown_session');
    await client.close();
  });
});

describe('pty multiplex', () => {
  it('sends the snapshot first and streams coalesced frames to viewers only', async () => {
    const session = h.registry.create({ cwd: '/tmp/demo', name: 'demo' });
    h.pty.setSnapshot(session.sid, 'previous output');

    const viewer = await connect(h.port);
    const bystander = await connect(h.port);
    viewer.send('attach', { sid: session.sid, cols: 100, rows: 40 });
    const ok = await viewer.waitForType('attach.ok');
    if (ok.t !== 'attach.ok') throw new Error('unexpected message');
    expect(Buffer.from(ok.data.snapshotB64, 'base64').toString('utf8')).toBe('previous output');
    expect(h.pty.resizes.at(-1)).toEqual({ sid: session.sid, cols: 100, rows: 40 });

    h.pty.emit(session.sid, Buffer.from('hello '));
    h.pty.emit(session.sid, Buffer.from('world'));
    await viewer.waitForFrames(1);
    expect(viewer.frames).toHaveLength(1);
    expect(viewer.frames[0]?.streamId).toBe(ok.data.streamId);
    expect(Buffer.from(viewer.frames[0]?.payload ?? new Uint8Array()).toString()).toBe(
      'hello world',
    );
    expect(bystander.frames).toHaveLength(0);

    viewer.send('pty.input', { sid: session.sid, dataB64: Buffer.from('ls\r').toString('base64') });
    viewer.send('pty.resize', { sid: session.sid, cols: 90, rows: 30 });
    viewer.send('detach', { sid: session.sid });
    await viewer.settle();
    expect(Buffer.from(h.pty.writes.at(-1)?.data ?? '').toString()).toBe('ls\r');
    expect(h.pty.resizes.at(-1)).toEqual({ sid: session.sid, cols: 90, rows: 30 });

    h.pty.emit(session.sid, Buffer.from('after detach'));
    await viewer.settle();
    expect(viewer.frames).toHaveLength(1);

    await viewer.close();
    await bystander.close();
  });

  it('gaps a stalled viewer and re-syncs it with a fresh snapshot', async () => {
    const local = await startBus();
    const session = local.registry.create({ cwd: '/tmp/flood', name: 'flood' });
    local.pty.setSnapshot(session.sid, 'fresh terminal state');

    const viewer = await connect(local.port);
    viewer.send('attach', { sid: session.sid, cols: 80, rows: 24 });
    await viewer.waitForType('attach.ok');

    viewer.socket.pause();
    const block = Buffer.alloc(64 * 1024, 67);
    const blocks = (16 * 1024 * 1024) / block.byteLength;
    for (let i = 0; i < blocks; i += 1) {
      local.pty.emit(session.sid, block);
      if (i % 8 === 0) await new Promise((resolve) => setImmediate(resolve));
    }
    viewer.socket.resume();

    await viewer.waitForType('pty.gap');
    const snapshot = await viewer.waitForType('pty.snapshot');
    if (snapshot.t !== 'pty.snapshot') throw new Error('unexpected message');
    expect(snapshot.data.sid).toBe(session.sid);
    expect(Buffer.from(snapshot.data.snapshotB64, 'base64').toString('utf8')).toBe(
      'fresh terminal state',
    );
    expect(viewer.receivedBytes()).toBeLessThan(16 * 1024 * 1024);

    await viewer.close();
    await local.close();
  });

  it('keeps a viewer across a process exit, so a resumed session streams to it', async () => {
    const local = await startBus();
    const session = local.registry.create({ cwd: '/tmp/resumed', name: 'resumed' });
    const viewer = await connect(local.port);
    viewer.send('attach', { sid: session.sid, cols: 80, rows: 24 });
    const ok = await viewer.waitForType('attach.ok');
    if (ok.t !== 'attach.ok') throw new Error('unexpected message');

    local.pty.exit(session.sid);
    local.pty.emit(session.sid, Buffer.from('resumed output'));
    await viewer.waitForFrames(1);
    expect(viewer.frames[0]?.streamId).toBe(ok.data.streamId);
    expect(Buffer.from(viewer.frames[0]?.payload ?? new Uint8Array()).toString()).toBe(
      'resumed output',
    );

    await viewer.close();
    await local.close();
  });

  it('never streams what a parked session prints while it is killed', async () => {
    const local = await startBus();
    const session = local.registry.create({ cwd: '/tmp/parked', name: 'parked' });
    const viewer = await connect(local.port);
    viewer.send('attach', { sid: session.sid, cols: 80, rows: 24 });
    await viewer.waitForType('attach.ok');
    local.pty.emit(session.sid, Buffer.from('the conversation'));
    await viewer.waitForFrames(1);

    local.registry.patch(session.sid, { state: 'parked' });
    local.pty.emit(session.sid, Buffer.from('\u001b[2J\u001b[3JResume this session with'));
    await viewer.settle();
    local.pty.exit(session.sid);
    await viewer.settle();
    const streamed = viewer.frames.map((frame) => Buffer.from(frame.payload).toString()).join('');
    expect(streamed).toBe('the conversation');

    await viewer.close();
    await local.close();
  });
});
