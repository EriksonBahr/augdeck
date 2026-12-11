import { execFile } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CLAUDE_PID_HEADER,
  augdeckHome,
  SESSION_HEADER,
  type ServerMessageType,
  type Session,
} from '@augdeck/shared';
import { bindingHistory } from '../src/conversations/bindings.js';
import {
  ANSWERING_EVENTS,
  C2_INVALID_BODIES,
  C2_VALID_EVENTS,
  createHookIngest,
  HOOK_EVENTS,
  type HookEvent,
  type HookIngest,
} from '../src/hooks/index.js';
import { log } from '../src/log.js';
import { bindRegistryPty, createSessionRegistry } from '../src/state/index.js';
import { startDaemon, type Daemon } from '../src/server.js';
import type { BusLike, DaemonContext, SessionRegistryLike } from '../src/seams.js';
import { FakePty } from './fakes.js';

const pluginDir = fileURLToPath(new URL('../../../plugin', import.meta.url));

type Published = { t: ServerMessageType; data: unknown };

function fakeBus(published: Published[]): BusLike {
  return {
    publish: (t, data) => {
      published.push({ t, data });
    },
    sendTo: () => {},
    handle: () => {},
    snapshotProvider: () => {},
    broadcastPty: () => {},
    clientCount: () => 0,
    close: async () => {},
  };
}

/** `home` is the throwaway AUGDECK_HOME `setup.ts` gives every test file. */
function harness(home = augdeckHome()): {
  ctx: DaemonContext;
  pty: FakePty;
  registry: SessionRegistryLike;
  ingest: HookIngest;
  seen: HookEvent[];
  published: Published[];
  home: string;
  post: (event: string, sid: string, body: unknown, claudePid?: number) => void;
} {
  const published: Published[] = [];
  const pty = new FakePty();
  const registry = createSessionRegistry();
  bindRegistryPty(registry, pty);
  const ctx: DaemonContext = {
    log,
    bus: fakeBus(published),
    pty,
    registry,
    version: 'test',
  };
  const ingest = createHookIngest(ctx, { home });
  const seen: HookEvent[] = [];
  ingest.onHookEvent((event) => seen.push(event));
  return {
    ctx,
    pty,
    registry,
    ingest,
    seen,
    published,
    home,
    post: (event, sid, body, claudePid) =>
      ingest.enqueue({
        event,
        sid,
        raw: typeof body === 'string' ? body : JSON.stringify(body),
        receivedAt: Date.now(),
        ...(claudePid === undefined ? {} : { claudePid }),
      }),
  };
}

describe('hook ingest queue', () => {
  let h: ReturnType<typeof harness>;
  let session: Session;

  beforeEach(() => {
    h = harness();
    session = h.registry.create({ cwd: '/tmp/demo', name: 'demo' });
  });

  it('queues instead of processing inline', async () => {
    h.post('Stop', session.sid, { hook_event_name: 'Stop' });
    expect(h.seen).toHaveLength(0);
    expect(h.ingest.pending()).toBe(1);
    await h.ingest.drained();
    expect(h.seen).toHaveLength(1);
  });

  it('accepts every C2 fixture and keeps arrival order', async () => {
    for (const { event, body } of C2_VALID_EVENTS) h.post(event, session.sid, body);
    await h.ingest.drained();
    expect(h.seen.map((e) => e.event)).toEqual(C2_VALID_EVENTS.map((f) => f.event));
  });

  it('marks events outside the C2 table as unknown and still delivers them', async () => {
    h.post('FutureEventFromANewerClaude', session.sid, { hook_event_name: 'x' });
    h.post('PostToolUse', session.sid, { hook_event_name: 'PostToolUse', tool_name: 'Bash' });
    await h.ingest.drained();
    expect(h.seen.map((e) => e.known)).toEqual([false, true]);
  });

  it('discards invalid payloads without crashing', async () => {
    for (const raw of C2_INVALID_BODIES) h.post('PostToolUse', session.sid, raw);
    await h.ingest.drained();
    expect(h.seen).toHaveLength(0);
    h.post('PostToolUse', session.sid, { tool_name: 'Bash' });
    await h.ingest.drained();
    expect(h.seen).toHaveLength(1);
  });

  it('discards hooks for an unknown session', async () => {
    h.post('SessionStart', 'not_a_session', { session_id: 'abc' });
    await h.ingest.drained();
    expect(h.seen).toHaveLength(0);
    expect(h.published).toHaveLength(0);
  });

  it('survives a listener that throws', async () => {
    h.ingest.onHookEvent(() => {
      throw new Error('boom');
    });
    h.post('Stop', session.sid, { hook_event_name: 'Stop' });
    h.post('Stop', session.sid, { hook_event_name: 'Stop' });
    await h.ingest.drained();
    expect(h.seen).toHaveLength(2);
  });
});

describe('session binding', () => {
  it('binds claude_session_id on SessionStart and rebinds on resume', async () => {
    const h = harness();
    const session = h.registry.create({ cwd: '/tmp/demo' });
    h.post('SessionStart', session.sid, { session_id: 'claude-1', source: 'startup' });
    await h.ingest.drained();
    expect(h.registry.get(session.sid)?.claudeSessionId).toBe('claude-1');

    h.post('SessionStart', session.sid, { session_id: 'claude-2', source: 'resume' });
    await h.ingest.drained();
    expect(h.registry.get(session.sid)?.claudeSessionId).toBe('claude-2');
  });

  it('does not rebind when the id is unchanged', async () => {
    const h = harness();
    const session = h.registry.create({ cwd: '/tmp/demo' });
    let upserts = 0;
    h.registry.onUpsert(() => {
      upserts += 1;
    });
    h.post('SessionStart', session.sid, { session_id: 'claude-1', source: 'startup' });
    h.post('SessionStart', session.sid, { session_id: 'claude-1', source: 'clear' });
    await h.ingest.drained();
    expect(upserts).toBe(1);
  });
});

/**
 * Field report c1933bf8: a claude spawned under a tab inherits `AUGDECK_SESSION`, so its
 * SessionStart arrives with the tab's sid. It used to rebind the tab to an id with no transcript.
 */
describe('session binding: only the tab’s own claude moves it', () => {
  const TAB_PID = 4100;
  const NESTED_PID = 4200;

  function boundTab(): { h: ReturnType<typeof harness>; sid: string } {
    const h = harness();
    const sid = h.registry.create({ cwd: '/tmp/demo' }).sid;
    h.pty.setPid(sid, TAB_PID);
    h.post('SessionStart', sid, { session_id: 'real', source: 'startup' }, TAB_PID);
    return { h, sid };
  }

  const bound = (h: ReturnType<typeof harness>, sid: string) => h.registry.get(sid)?.claudeSessionId;
  const starts = (h: ReturnType<typeof harness>) =>
    h.seen.filter((e) => e.event === 'SessionStart').map((e) => e.body.session_id);

  it('ignores a startup from a nested claude, with or without its pid', async () => {
    const { h, sid } = boundTab();
    h.post('SessionStart', sid, { session_id: 'nested-1', source: 'startup' }, NESTED_PID);
    h.post('SessionStart', sid, { session_id: 'nested-2', source: 'startup' });
    await h.ingest.drained();
    expect(bound(h, sid)).toBe('real');
    // Dropped whole: a foreign SessionStart must not reach the C4 reducer either.
    expect(starts(h)).toEqual(['real']);
  });

  it('ignores any other source when the sender is not the tab’s process', async () => {
    const { h, sid } = boundTab();
    for (const source of ['resume', 'clear', 'fork'])
      h.post('SessionStart', sid, { session_id: `nested-${source}`, source }, NESTED_PID);
    await h.ingest.drained();
    expect(bound(h, sid)).toBe('real');
  });

  it('still rebinds on the tab’s own /clear and /resume', async () => {
    const { h, sid } = boundTab();
    h.post('SessionStart', sid, { session_id: 'cleared', source: 'clear' }, TAB_PID);
    await h.ingest.drained();
    expect(bound(h, sid)).toBe('cleared');
    h.post('SessionStart', sid, { session_id: 'picked', source: 'resume' }, TAB_PID);
    await h.ingest.drained();
    expect(bound(h, sid)).toBe('picked');
  });

  it('lets the first claude under a wrapper claim the tab, and only that one', async () => {
    const h = harness();
    const sid = h.registry.create({ cwd: '/tmp/demo' }).sid;
    h.pty.setPid(sid, 4000); // claude.cmd -> node, or a shell: the PTY pid is not claude's
    h.post('SessionStart', sid, { session_id: 'real', source: 'startup' }, TAB_PID);
    h.post('SessionStart', sid, { session_id: 'nested', source: 'clear' }, NESTED_PID);
    h.post('SessionStart', sid, { session_id: 'cleared', source: 'clear' }, TAB_PID);
    await h.ingest.drained();
    expect(bound(h, sid)).toBe('cleared');
    expect(starts(h)).toEqual(['real', 'cleared']);
  });

  it('hands the tab to the new process after a respawn', async () => {
    const h = harness();
    const sid = h.registry.create({ cwd: '/tmp/demo' }).sid;
    h.pty.setPid(sid, 4000);
    h.post('SessionStart', sid, { session_id: 'real', source: 'startup' }, TAB_PID);
    await h.ingest.drained();

    h.pty.setPid(sid, 5000);
    h.post('SessionStart', sid, { session_id: 'real', source: 'resume' }, 5001);
    h.post('SessionStart', sid, { session_id: 'stale', source: 'clear' }, TAB_PID);
    h.post('SessionStart', sid, { session_id: 'cleared', source: 'clear' }, 5001);
    await h.ingest.drained();
    expect(bound(h, sid)).toBe('cleared');
  });

  it('does not let a stray SessionStart revive a tab with no process', async () => {
    const { h, sid } = boundTab();
    await h.ingest.drained();
    h.pty.dispose(sid);
    h.post('SessionStart', sid, { session_id: 'orphan', source: 'resume' }, NESTED_PID);
    await h.ingest.drained();
    expect(bound(h, sid)).toBe('real');
    expect(starts(h)).toEqual(['real']);
  });

  it('keeps every other hook of a nested claude away from the tab', async () => {
    const { h, sid } = boundTab();
    h.post('Stop', sid, { session_id: 'nested' }, NESTED_PID);
    h.post('SessionEnd', sid, { session_id: 'nested', reason: 'other' }, NESTED_PID);
    h.post('Stop', sid, { session_id: 'real' }, TAB_PID);
    h.post('Stop', sid, { session_id: 'real' });
    await h.ingest.drained();
    expect(h.seen.map((e) => `${e.event}:${e.claudePid ?? '-'}`)).toEqual([
      `SessionStart:${TAB_PID}`,
      `Stop:${TAB_PID}`,
      'Stop:-',
    ]);
  });

  it('hears a respawned tab before its SessionStart claims it', async () => {
    const { h, sid } = boundTab();
    await h.ingest.drained();
    h.pty.setPid(sid, 5000);
    h.post('Stop', sid, { session_id: 'real' }, 5000);
    await h.ingest.drained();
    expect(h.seen.map((e) => e.event)).toEqual(['SessionStart', 'Stop']);
  });

  it('records each accepted binding, never a foreign one', async () => {
    const { h, sid } = boundTab();
    h.post('SessionStart', sid, { session_id: 'nested', source: 'startup' }, NESTED_PID);
    h.post('SessionStart', sid, { session_id: 'cleared', source: 'clear' }, TAB_PID);
    await h.ingest.drained();
    expect(bindingHistory(sid, { home: h.home }).map((e) => e.id)).toEqual(['real', 'cleared']);
  });
});

describe('POST /hooks/:event', () => {
  let daemon: Daemon;
  let base: string;
  let sid: string;

  beforeAll(async () => {
    daemon = await startDaemon({ port: 0 });
    base = `http://127.0.0.1:${daemon.port}`;
    sid = daemon.context.registry.create({ cwd: '/tmp/demo', name: 'demo' }).sid;
  });

  afterAll(async () => {
    await daemon.close();
  });

  async function post(event: string, body: unknown, session = sid): Promise<Response> {
    return fetch(`${base}/hooks/${event}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [SESSION_HEADER]: session },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  }

  // C2's requirement is that the response never waits for processing. A hard bound on every
  // single event measures the machine's load rather than the daemon, so the median carries the
  // budget; that processing is deferred is what the `drained()` tests above already prove.
  it('answers 200 {} well inside the C2 budget for every event', async () => {
    const took: number[] = [];
    for (const { event, body } of C2_VALID_EVENTS) {
      const started = Date.now();
      const res = await post(event, body);
      expect(res.status).toBe(200);
      // C2 1.1.0: the two events claude reads a reply from may carry additionalContext;
      // every other event stays an empty object.
      const reply = await res.json();
      if (!ANSWERING_EVENTS.has(event)) expect(reply).toEqual({});
      took.push(Date.now() - started);
    }
    const sorted = [...took].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    // Ten times the budget the operator measured (~10ms): this catches an ingest that turned
    // synchronous, without asserting how fast the machine running the suite is.
    expect(median).toBeLessThan(500);
  });


  it('accepts a bodyless post and an unknown event', async () => {
    const res = await fetch(`${base}/hooks/SomethingNew`, {
      method: 'POST',
      headers: { [SESSION_HEADER]: sid },
    });
    expect(res.status).toBe(200);
  });

  it('accepts a post with no session header', async () => {
    const res = await fetch(`${base}/hooks/Stop`, { method: 'POST', body: '{}' });
    expect(res.status).toBe(200);
  });

  it('binds the claude session id end to end', async () => {
    // The fixtures above already bound this tab with a startup; a second one would be foreign.
    await post('SessionStart', { session_id: 'claude-http', source: 'clear' });
    await waitFor(() => daemon.context.registry.get(sid)?.claudeSessionId === 'claude-http');
    expect(daemon.context.registry.get(sid)?.claudeSessionId).toBe('claude-http');
  });
});

describe('plugin shim', () => {
  let daemon: Daemon;
  let sid: string;

  beforeAll(async () => {
    daemon = await startDaemon({ port: 0 });
    sid = daemon.context.registry.create({ cwd: '/tmp/demo', name: 'demo' }).sid;
  });

  afterAll(async () => {
    await daemon.close();
  });

  it('is executable', () => {
    expect(statSync(`${pluginDir}/hooks/shim`).mode & 0o111).toBeGreaterThan(0);
  });

  it('delivers the hook body to a live daemon', async () => {
    const { code } = await runShim(
      'SessionStart',
      { AUGDECK_PORT: String(daemon.port), AUGDECK_SESSION: sid },
      JSON.stringify({ session_id: 'claude-shim', source: 'startup' }),
    );
    expect(code).toBe(0);
    await waitFor(() => daemon.context.registry.get(sid)?.claudeSessionId === 'claude-shim');
  });

  it('exits 0 quickly when the daemon is down', async () => {
    const { code, ms } = await runShim(
      'Stop',
      { AUGDECK_PORT: '1', AUGDECK_SESSION: sid },
      JSON.stringify({ hook_event_name: 'Stop' }),
    );
    expect(code).toBe(0);
    expect(ms).toBeLessThan(2500);
  });
});

describe('plugin shim: telling the tab’s claude from a nested one', () => {
  let daemon: Daemon;
  let sid: string;
  const previousCmd = process.env['AUGDECK_CMD'];

  beforeAll(async () => {
    // The tab runs `cat`, so nothing inside it fires hooks of its own while the test speaks.
    process.env['AUGDECK_CMD'] = 'cat';
    daemon = await startDaemon({ port: 0 });
    sid = daemon.context.registry.create({ cwd: augdeckHome(), name: 'demo' }).sid;
  });

  afterAll(async () => {
    await daemon.close();
    if (previousCmd === undefined) delete process.env['AUGDECK_CMD'];
    else process.env['AUGDECK_CMD'] = previousCmd;
  });

  const start = (id: string, source: string) => JSON.stringify({ session_id: id, source });

  it('forwards CLAUDE_PID, so a nested claude cannot rebind the tab', async () => {
    const env = (claudePid: string) => ({
      AUGDECK_PORT: String(daemon.port),
      AUGDECK_SESSION: sid,
      CLAUDE_PID: claudePid,
    });
    const bound = () => daemon.context.registry.get(sid)?.claudeSessionId;

    await runShim('SessionStart', env('4100'), start('tab', 'startup'));
    await waitFor(() => bound() === 'tab');
    // `resume` passes the source rule on purpose: only the pid can reject it.
    await runShim('SessionStart', env('4200'), start('nested', 'resume'));
    await runShim('SessionStart', env('4100'), start('cleared', 'clear'));
    await waitFor(() => bound() === 'cleared');
    expect(bindingHistory(sid).map((entry) => entry.id)).toEqual(['tab', 'cleared']);
  });

  it('reads a malformed pid as unknown instead of refusing the hook', async () => {
    const other = daemon.context.registry.create({ cwd: augdeckHome(), name: 'other' }).sid;
    const res = await fetch(`http://127.0.0.1:${daemon.port}/hooks/SessionStart`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [SESSION_HEADER]: other,
        [CLAUDE_PID_HEADER]: '12; rm -rf',
      },
      body: start('fresh', 'startup'),
    });
    expect(res.status).toBe(200);
    await waitFor(() => daemon.context.registry.get(other)?.claudeSessionId === 'fresh');
  });
});

function runShim(event: string, env: NodeJS.ProcessEnv, body: string): Promise<{ code: number; ms: number }> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const child = execFile(
      `${pluginDir}/hooks/shim`,
      [event],
      { env: { ...process.env, ...env } },
      (err) => {
        const code = err && typeof err.code === 'number' ? err.code : 0;
        if (err && typeof err.code !== 'number') reject(err);
        else resolve({ code, ms: Date.now() - started });
      },
    );
    child.stdin?.end(body);
  });
}

describe('plugin layout', () => {
  const manifest = readJson('.claude-plugin/plugin.json');
  const hooks = readJson('hooks/hooks.json') as { hooks: Record<string, HookEntry[]> };
  const mcp = readJson('.mcp.json') as { mcpServers: Record<string, McpServer> };

  it('declares the augdeck plugin', () => {
    expect(manifest).toMatchObject({ name: 'augdeck', version: '0.1.0' });
  });

  it('registers exactly the C2 event table', () => {
    expect(Object.keys(hooks.hooks).sort()).toEqual([...HOOK_EVENTS].sort());
  });

  it('routes every event through the shim with a 5s timeout', () => {
    for (const [event, groups] of Object.entries(hooks.hooks)) {
      expect(groups).toHaveLength(1);
      const entries = groups[0]?.hooks ?? [];
      expect(entries).toHaveLength(1);
      expect(entries[0]).toEqual({
        type: 'command',
        command: `"\${CLAUDE_PLUGIN_ROOT}/hooks/shim" ${event}`,
        timeout: 5,
      });
    }
  });

  it('declares the augdeck mcp server with the session header', () => {
    expect(mcp.mcpServers['augdeck']).toEqual({
      type: 'http',
      url: 'http://127.0.0.1:${AUGDECK_PORT:-7777}/mcp',
      headers: { 'x-augdeck-session': '${AUGDECK_SESSION}' },
    });
  });
});

interface HookEntry {
  hooks: Array<{ type: string; command: string; timeout: number }>;
}

interface McpServer {
  type: string;
  url: string;
  headers: Record<string, string>;
}

function readJson(relative: string): unknown {
  return JSON.parse(readFileSync(`${pluginDir}/${relative}`, 'utf8'));
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
