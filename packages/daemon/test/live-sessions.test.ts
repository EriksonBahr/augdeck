import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LIVE_SESSIONS_MAX, parseServerMessage, type LiveSession } from '@augdeck/shared';
import { importable } from '../src/conversations/live.js';
import { startDaemon, type Daemon } from '../src/server.js';

let root: string;
let projectsDir: string;
let cwd: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'live-'));
  projectsDir = join(root, 'claude', 'projects');
  cwd = join(root, 'work');
  mkdirSync(join(projectsDir, 'slug'), { recursive: true });
  mkdirSync(cwd);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function transcript(id: string, where = cwd): void {
  writeFileSync(join(projectsDir, 'slug', `${id}.jsonl`), `${JSON.stringify({ type: 'user', cwd: where })}\n`);
}

function agent(id: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return { pid: 10, cwd, kind: 'interactive', startedAt: 1, sessionId: id, name: `name ${id}`, status: 'idle', ...over };
}

const list = (agents: unknown, held: string[] = []): LiveSession[] =>
  importable(JSON.stringify(agents), new Set(held), { projectsDir });

describe('what can be imported', () => {
  it('lists interactive sessions, newest first, without the ones this daemon holds', () => {
    for (const id of ['old', 'new', 'held', 'bg']) transcript(id);
    const items = list(
      [
        agent('old', { startedAt: 1 }),
        agent('new', { startedAt: 9, status: 'busy' }),
        agent('held'),
        agent('bg', { kind: 'background', pid: undefined }),
      ],
      ['held'],
    );
    expect(items).toEqual([
      { id: 'new', name: 'name new', cwd, startedAt: 9, status: 'busy' },
      { id: 'old', name: 'name old', cwd, startedAt: 1, status: 'idle' },
    ]);
  });

  it('leaves out a conversation with no transcript: --resume would refuse it', () => {
    expect(list([agent('never-took-a-turn')])).toEqual([]);
  });

  it('gives the directory the conversation began in, and drops one that is gone', () => {
    const began = join(root, 'began');
    mkdirSync(began);
    transcript('moved', began);
    transcript('gone', join(root, 'gone'));
    const items = list([agent('moved'), agent('gone', { cwd: join(root, 'gone') })]);
    expect(items.map((i) => [i.id, i.cwd])).toEqual([['moved', began]]);
  });

  it('lists a conversation open in two terminals once', () => {
    transcript('twice');
    const items = list([agent('twice', { startedAt: 5 }), agent('twice', { startedAt: 7, pid: 11 })]);
    expect(items.map((i) => i.startedAt)).toEqual([7]);
  });

  it('survives entries and answers it does not know', () => {
    transcript('ok');
    expect(list([null, {}, agent('../escape'), agent('ok', { name: '', status: 'dreaming' })])).toEqual([
      { id: 'ok', cwd, startedAt: 1, status: 'idle' },
    ]);
    expect(list({ agents: [] })).toEqual([]);
    expect(importable('error: unknown option --json', new Set(), { projectsDir })).toEqual([]);
  });

  it('caps the list at what the wire takes', () => {
    const ids = Array.from({ length: LIVE_SESSIONS_MAX + 5 }, (_, i) => `s${i}`);
    ids.forEach((id) => transcript(id));
    expect(list(ids.map((id) => agent(id)))).toHaveLength(LIVE_SESSIONS_MAX);
  });
});

describe.skipIf(process.platform === 'win32')('session.live over the wire', () => {
  const saved = { cmd: process.env['AUGDECK_CMD'], config: process.env['CLAUDE_CONFIG_DIR'] };
  let daemon: Daemon | null = null;

  afterEach(async () => {
    await daemon?.close();
    daemon = null;
    for (const [key, value] of [['AUGDECK_CMD', saved.cmd], ['CLAUDE_CONFIG_DIR', saved.config]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  async function ask(command: string): Promise<LiveSession[]> {
    process.env['AUGDECK_CMD'] = command;
    process.env['CLAUDE_CONFIG_DIR'] = join(root, 'claude');
    daemon = await startDaemon({ port: 0 });
    const { WebSocket } = await import('ws');
    const socket = new WebSocket(`ws://127.0.0.1:${daemon.port}/ws`);
    const answer = new Promise<LiveSession[]>((resolve, reject) => {
      socket.once('error', reject);
      socket.on('message', (raw, binary) => {
        if (binary) return;
        const message = parseServerMessage(raw.toString());
        if (message.ok && message.value.t === 'session.live.ok') {
          expect(message.value.data.reqId).toBe('live-1');
          resolve(message.value.data.items);
        }
      });
    });
    await new Promise<void>((resolve) => socket.once('open', () => resolve()));
    socket.send(JSON.stringify({ v: 1, seq: 0, ts: 1, t: 'session.live', data: { reqId: 'live-1' } }));
    const items = await answer;
    socket.close();
    return items;
  }

  function fakeClaude(script: string): string {
    const path = join(root, 'claude-bin', 'claude');
    mkdirSync(join(root, 'claude-bin'));
    writeFileSync(path, `#!/bin/sh\n${script}\n`);
    chmodSync(path, 0o755);
    return path;
  }

  it('asks the claude that sessions run', async () => {
    transcript('abc');
    const json = JSON.stringify([agent('abc')]);
    const items = await ask(fakeClaude(`[ "$*" = "agents --json" ] && echo '${json}'`));
    expect(items).toEqual([{ id: 'abc', name: 'name abc', cwd, startedAt: 1, status: 'idle' }]);
  });

  it('answers an empty list when that claude cannot say, or is not claude', async () => {
    expect(await ask(fakeClaude('echo "unknown option" >&2; exit 1'))).toEqual([]);
    await daemon?.close();
    expect(await ask('bash')).toEqual([]);
  });
});
