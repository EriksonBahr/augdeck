import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PtySpec } from '../src/seams.js';
import { SessionRegistry } from '../src/state/registry.js';
import { startDaemon, type Daemon } from '../src/server.js';

class RecordingPty {
  readonly spawned: PtySpec[] = [];
  spawn(spec: PtySpec): void {
    this.spawned.push(spec);
  }
  write(): void {}
  resize(): void {}
  kill(): void {}
  dispose(): void {}
  disposeAll(): void {}
  has(): boolean {
    return true;
  }
  snapshot(): string {
    return '';
  }
  onData(): void {}
  onExit(): void {}
}

describe('importing an existing conversation', () => {
  it('spawns with --resume and knows the conversation before SessionStart', () => {
    const pty = new RecordingPty();
    const registry = new SessionRegistry();
    registry.bindPty(pty);

    const session = registry.create({ cwd: '/tmp/x', resume: 'abc-123' });

    expect(pty.spawned[0]?.resume).toBe('abc-123');
    // Without this a restart before the first hook would lose the conversation.
    expect(session.claudeSessionId).toBe('abc-123');
  });

  it('leaves a plain session untouched', () => {
    const pty = new RecordingPty();
    const registry = new SessionRegistry();
    registry.bindPty(pty);

    const session = registry.create({ cwd: '/tmp/x' });

    expect(pty.spawned[0]?.resume).toBeUndefined();
    expect(session.claudeSessionId).toBeUndefined();
  });
});

describe('session.create over the wire', () => {
  let daemon: Daemon;

  beforeEach(async () => {
    daemon = await startDaemon({ port: 0 });
  });
  afterEach(async () => {
    await daemon.close();
  });

  it('carries resume through the C1 handler', async () => {
    // Captured on the first upsert: whether the spawned process then survives is a different
    // question, and under a fake AUGDECK_CMD it does not.
    const seen: string[] = [];
    daemon.context.registry.onUpsert((s) => {
      if (s.name === 'imported') seen.push(s.claudeSessionId ?? '<none>');
    });

    const { WebSocket } = await import('ws');
    const socket = new WebSocket(`ws://127.0.0.1:${daemon.port}/ws`);
    await new Promise<void>((res, rej) => {
      socket.once('open', () => res());
      socket.once('error', rej);
    });
    socket.send(
      JSON.stringify({
        v: 1,
        seq: 0,
        ts: Date.now(),
        t: 'session.create',
        data: { cwd: tmpdir(), name: 'imported', resume: 'conv-9' },
      }),
    );

    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && seen.length === 0) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(seen[0]).toBe('conv-9');
    socket.close();
  });
});

describe('a start that dies at once', () => {
  it('keeps the conversation id instead of forgetting it', async () => {
    const previous = process.env['AUGDECK_CMD'];
    process.env['AUGDECK_CMD'] = 'false'; // exits immediately, like a resume that cannot work
    const daemon = await startDaemon({ port: 0 });
    try {
      const { registry } = daemon.context;
      const session = registry.create({ cwd: '/tmp', name: 'doomed', resume: 'gone-forever' });

      const deadline = Date.now() + 8000;
      while (Date.now() < deadline && registry.get(session.sid)?.state !== 'dead') {
        await new Promise((r) => setTimeout(r, 100));
      }

      expect(registry.get(session.sid)?.state).toBe('dead');
      // The cause may be transient; the conversation is the one thing that cannot be rebuilt.
      // Auto-retry is what gets suppressed (resumeBlocked), not the id.
      expect(registry.get(session.sid)?.claudeSessionId).toBe('gone-forever');
    } finally {
      await daemon.close();
      if (previous === undefined) delete process.env['AUGDECK_CMD'];
      else process.env['AUGDECK_CMD'] = previous;
    }
  });
});
