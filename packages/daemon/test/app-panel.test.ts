import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { augdeckHome, homePaths, SESSION_HEADER, type AppOnAction, type Panel } from '@augdeck/shared';
import { createRepos, openDatabase } from '../src/db/index.js';
import { log } from '../src/log.js';
import { mergeAppState } from '../src/mcp/app-state.js';
import { PanelStore } from '../src/mcp/panels.js';
import type { DaemonContext } from '../src/seams.js';
import { startDaemon, type Daemon } from '../src/server.js';
import { connect, startBus, TEST_VERSION, type Harness, type Inbox } from './harness.js';

const VIEW = 'augdeck.view(function (s) { return html`<b>${s.done}</b>`; });';

const daemons: Daemon[] = [];
const clients: Client[] = [];
const inboxes: Inbox[] = [];
const harnesses: Harness[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
  for (const inbox of inboxes.splice(0)) await inbox.close();
  for (const daemon of daemons.splice(0)) await daemon.close();
  for (const harness of harnesses.splice(0)) await harness.close();
});

async function boot(): Promise<Daemon> {
  const daemon = await startDaemon({ port: 0 });
  daemons.push(daemon);
  return daemon;
}

async function toolClient(daemon: Daemon, sid: string): Promise<Client> {
  const client = new Client({ name: 'augdeck-test', version: '0.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${daemon.port}/mcp`), {
      requestInit: { headers: { [SESSION_HEADER]: sid } },
    }),
  );
  clients.push(client);
  return client;
}

function writeLegacyAppPanel(sid: string): void {
  const db = openDatabase(homePaths(augdeckHome()).db);
  createRepos(db).panels.upsert({
    panelId: 'legacy',
    sid,
    title: 'Legacy',
    kind: 'app',
    content: { view: VIEW, state: { done: 7 } },
    placement: 'context',
    pin: false,
    updatedAt: Date.now(),
  });
  db.close();
}

async function panels(daemon: Daemon) {
  const inbox = await connect(daemon.port);
  inboxes.push(inbox);
  inbox.send('hello.client', {});
  const hello = await inbox.waitForType('hello');
  if (hello.t !== 'hello') throw new Error('expected hello');
  return hello.data.panels;
}

describe('C3 2.2.0 shallow merge', () => {
  it('replaces a key, removes on null, leaves an absent key and swaps a list whole', () => {
    const current = { done: 1, tags: ['a', 'b'], note: 'keep', nested: { x: 1 } };
    expect(mergeAppState(current, { done: 2, tags: ['c'], note: null })).toEqual({
      done: 2,
      tags: ['c'],
      nested: { x: 1 },
    });
    // No deep merge: the nested object is replaced, not folded into.
    expect(mergeAppState(current, { nested: { y: 2 } })).toEqual({
      done: 1,
      tags: ['a', 'b'],
      note: 'keep',
      nested: { y: 2 },
    });
    expect(mergeAppState(current, {})).toEqual(current);
  });

  it('treats the reserved `pending` like every other key (C3 3.2.0)', () => {
    const current = { pending: ['stats', 'tree.raw'], stats: null };
    // Convention, not mechanism: the host never reads it, so it merges and clears like any key.
    expect(mergeAppState(current, { stats: { files: 12 } })).toEqual({
      pending: ['stats', 'tree.raw'],
      stats: { files: 12 },
    });
    expect(mergeAppState(current, { pending: ['tree.raw'] }).pending).toEqual(['tree.raw']);
    expect(mergeAppState(current, { pending: [] }).pending).toEqual([]);
    // `null` is why the key exists at all: in a patch it removes rather than says "in flight".
    expect(mergeAppState(current, { pending: null })).not.toHaveProperty('pending');
  });
});

describe('the operator click reaching the model (C3 3.2.0)', () => {
  interface ActionRig {
    harness: Harness;
    panels: PanelStore;
    sid: string;
    inbox: Inbox;
  }

  async function actionRig(): Promise<ActionRig> {
    const harness = await startBus();
    harnesses.push(harness);
    const ctx: DaemonContext = {
      log,
      bus: harness.bus,
      pty: harness.pty,
      registry: harness.registry,
      version: TEST_VERSION,
    };
    const panels = new PanelStore(ctx);
    const sid = harness.registry.create({ cwd: '/tmp/app', name: 'app' }).sid;
    const inbox = await connect(harness.port);
    inboxes.push(inbox);
    return { harness, panels, sid, inbox };
  }

  function livePanel(sid: string, panelId: string, onAction?: AppOnAction): Panel {
    return {
      panelId,
      sid,
      title: 'Live',
      kind: 'app',
      content: { view: VIEW, state: { done: 0 }, ...(onAction === undefined ? {} : { onAction }) },
      placement: 'context',
      pin: false,
      updatedAt: Date.now(),
    };
  }

  /** The echo is published before the PTY is written, so hearing it means the write is done. */
  async function click(rig: ActionRig, panelId: string, action: string, payload: unknown) {
    const echoes = (): number => rig.inbox.messages.filter((m) => m.t === 'panel.action').length;
    const before = echoes();
    rig.inbox.send('panel.action', { sid: rig.sid, panelId, action, payload });
    await rig.inbox.waitFor(() => echoes() > before);
    return rig.harness.pty.writes
      .filter((write) => write.sid === rig.sid)
      .map((write) => String(write.data));
  }

  it('writes nothing for a panel that did not ask for it', async () => {
    const rig = await actionRig();
    rig.panels.upsert(livePanel(rig.sid, 'silent'));
    rig.panels.upsert(livePanel(rig.sid, 'declared-off', 'off'));

    expect(await click(rig, 'silent', 'open', { path: 'a.ts' })).toEqual([]);
    expect(await click(rig, 'declared-off', 'open', { path: 'a.ts' })).toEqual([]);
    await rig.inbox.settle();
    expect(rig.harness.pty.writes).toEqual([]);
  });

  it('prefills one line without starting the turn, and submits only for ask', async () => {
    const rig = await actionRig();
    rig.panels.upsert(livePanel(rig.sid, 'draft', 'prefill'));
    rig.panels.upsert(livePanel(rig.sid, 'send', 'ask'));

    const [prefill] = await click(rig, 'draft', 'sample', { file: 'auth.ts' });
    expect(prefill).toBe('[panel draft] sample {"file":"auth.ts"}');
    // A carriage return is what starts a turn, and a prefill is the operator's to send.
    expect(prefill).not.toContain('\r');
    expect(prefill).not.toContain('\n');

    const writes = await click(rig, 'send', 'sample', { file: 'auth.ts' });
    expect(writes[1]).toBe('[panel send] sample {"file":"auth.ts"}\r');
  });

  it('names the panel and the action, and leaves the payload behind', async () => {
    const rig = await actionRig();
    rig.panels.upsert(livePanel(rig.sid, 'rows', 'prefill'));
    const payload = { rows: Array.from({ length: 400 }, (_, i) => `row-${i}-value`) };

    const [line] = await click(rig, 'rows', 'inspect', payload);
    expect(line).toContain('[panel rows]');
    expect(line).toContain('inspect');
    expect(line).not.toContain('row-399-value');
    expect(JSON.stringify(payload).length).toBeGreaterThan(4000);
    expect((line as string).length).toBeLessThan(200);
  });

  it('stays quiet for a panel of another kind and for a session with no process', async () => {
    const rig = await actionRig();
    rig.panels.upsert({
      ...livePanel(rig.sid, 'prose', 'ask'),
      kind: 'markdown',
      content: '# hi',
    });
    expect(await click(rig, 'prose', 'open', {})).toEqual([]);

    rig.panels.upsert(livePanel(rig.sid, 'live', 'ask'));
    rig.harness.pty.dispose(rig.sid);
    expect(await click(rig, 'live', 'open', {})).toEqual([]);
  });
});

describe('an app panel outlives the daemon (C5 2.1.0)', () => {
  it('comes back in the state it was patched to, and still takes a patch', async () => {
    const first = await boot();
    const sid = first.context.registry.create({ cwd: '/tmp/app', name: 'app' }).sid;
    const before = await toolClient(first, sid);
    await before.callTool({
      name: 'ui_app_upsert',
      arguments: {
        panel_id: 'counter',
        title: 'Counter',
        view: VIEW,
        state: { done: 0, total: 3 },
        on_action: 'ask',
      },
    });
    await before.callTool({ name: 'ui_app_state', arguments: { panel_id: 'counter', patch: { done: 2 } } });
    await before.close();
    clients.length = 0;
    await first.close();
    daemons.length = 0;

    // A row of the shape the tool wrote before C3 3.0.0 -- kind "app" straight in the db, no tool
    // of this version involved. It is the wire boundary the new tools must not have moved.
    writeLegacyAppPanel(sid);

    const second = await boot();
    const restored = await panels(second);
    // `on_action` rode inside `content_json`, so declaring it never asked for a migration.
    expect(restored.find((p) => p.panelId === 'counter')?.content).toEqual({
      view: VIEW,
      state: { done: 0 + 2, total: 3 },
      onAction: 'ask',
    });
    expect(restored.find((p) => p.panelId === 'legacy')).toMatchObject({
      kind: 'app',
      content: { view: VIEW, state: { done: 7 } },
    });

    // The restored panels are known to the tools too, not only to the viewers.
    const after = await toolClient(second, sid);
    for (const [panelId, patch] of [
      ['counter', { done: 3 }],
      ['legacy', { done: 8 }],
    ] as const) {
      const patched = await after.callTool({ name: 'ui_app_state', arguments: { panel_id: panelId, patch } });
      expect(patched.isError).toBeFalsy();
    }
    const patchedPanels = await panels(second);
    expect(patchedPanels.find((p) => p.panelId === 'counter')?.content).toEqual({
      view: VIEW,
      state: { done: 3, total: 3 },
      onAction: 'ask',
    });
    expect(patchedPanels.find((p) => p.panelId === 'legacy')?.content).toEqual({
      view: VIEW,
      state: { done: 8 },
    });
  });
});
