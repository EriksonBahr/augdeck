import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  encodeClientMessage,
  homePaths,
  parseServerMessage,
  SESSION_HEADER,
  type ServerMessage,
  type ServerMessageType,
} from '@augdeck/shared';
import { MCP_INSTRUCTIONS } from '../src/mcp/instructions.js';
import { startDaemon, type Daemon } from '../src/server.js';

const CONTRACT = fileURLToPath(new URL('../../../docs/contracts/C3-mcp-tools.md', import.meta.url));

let daemon: Daemon;
let base: string;
let sid: string;
const openClients = new Set<Client>();
const openSockets = new Set<WebSocket>();

beforeAll(async () => {
  daemon = await startDaemon({ port: 0 });
  base = `http://127.0.0.1:${daemon.port}`;
  sid = daemon.context.registry.create({ cwd: '/tmp/mcp', name: 'mcp' }).sid;
});

afterEach(async () => {
  for (const client of openClients) await client.close();
  openClients.clear();
  for (const socket of openSockets) socket.close();
  openSockets.clear();
});

afterAll(async () => {
  await daemon.close();
});

async function mcpClient(session: string | null = sid): Promise<Client> {
  const client = new Client({ name: 'augdeck-test', version: '0.0.0' });
  const headers: Record<string, string> = session === null ? {} : { [SESSION_HEADER]: session };
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers } }),
  );
  openClients.add(client);
  return client;
}

/** Buffers every broadcast so a test can await one message without racing the others. */
class Inbox {
  private readonly received: ServerMessage[] = [];

  constructor(private readonly socket: WebSocket) {
    socket.on('message', (raw, isBinary) => {
      if (isBinary) return;
      const parsed = parseServerMessage(String(raw));
      if (!parsed.ok) throw new Error(`broadcast violates C1: ${parsed.error}`);
      this.received.push(parsed.value);
    });
  }

  async next<T extends ServerMessageType>(t: T): Promise<Extract<ServerMessage, { t: T }>> {
    const deadline = Date.now() + 5000;
    for (;;) {
      const index = this.received.findIndex((m) => m.t === t);
      if (index >= 0) {
        const [message] = this.received.splice(index, 1);
        return message as Extract<ServerMessage, { t: T }>;
      }
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${t}`);
      await sleep(10);
    }
  }

  send(raw: string): void {
    this.socket.send(raw);
  }
}

async function inbox(): Promise<Inbox> {
  const socket = new WebSocket(`ws://127.0.0.1:${daemon.port}/ws`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', () => resolve());
    socket.once('error', reject);
  });
  openSockets.add(socket);
  return new Inbox(socket);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function text(result: Record<string, unknown>): string {
  const [first] = (result['content'] ?? []) as Array<{ type: string; text?: string }>;
  return first?.text ?? '';
}

describe('mcp server', () => {
  it('serves the C3 instructions verbatim and under 2KB', async () => {
    const contract = readFileSync(CONTRACT, 'utf8');
    const open = contract.indexOf('```\n', contract.indexOf('## Server `instructions`'));
    const expected = contract.slice(open + 4, contract.indexOf('\n```', open + 4));

    expect(MCP_INSTRUCTIONS).toBe(expected);
    expect(Buffer.byteLength(MCP_INSTRUCTIONS)).toBeLessThanOrEqual(2048);

    const client = await mcpClient();
    expect(client.getInstructions()).toBe(expected);
  });

  it('exposes the C3 tool set with mutating, closed-world annotations', async () => {
    const client = await mcpClient();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'ui_app_state',
      'ui_app_upsert',
      'ui_canvas_open',
      'ui_feedback',
      'ui_glossary',
      'ui_panel_remove',
      'ui_panel_upsert',
      'ui_status',
    ]);
    for (const tool of tools) {
      expect(tool.description?.split('\n')).toHaveLength(1);
      expect(tool.annotations?.readOnlyHint).toBe(false);
      expect(tool.annotations?.openWorldHint).toBe(false);
      expect(tool.annotations?.destructiveHint).toBe(false);
    }
    expect(tools.find((t) => t.name === 'ui_panel_upsert')?.annotations?.idempotentHint).toBe(true);
  });

  // C3 3.0.0: the live panel has its own tool, so the schema the model reads must not offer it a
  // second door — while `kind` stays required and the other nine stay where they were.
  it('publishes ui_panel_upsert without the app kind, and ui_app_upsert with view and state', async () => {
    const client = await mcpClient();
    const { tools } = await client.listTools();

    const upsert = tools.find((t) => t.name === 'ui_panel_upsert')?.inputSchema as {
      properties: Record<string, unknown>;
      required: string[];
    };
    expect(JSON.stringify(upsert.properties['kind'])).toContain('tasklist');
    expect(JSON.stringify(upsert.properties['kind'])).not.toContain('app');
    expect(JSON.stringify(upsert.properties['kind'])).not.toContain('canvas');
    expect(upsert.required).toContain('kind');
    expect(JSON.stringify(upsert)).not.toContain('augdeck.view');
    expect(tools.find((t) => t.name === 'ui_panel_upsert')?.description).toContain('ui_app_upsert');

    const app = tools.find((t) => t.name === 'ui_app_upsert')?.inputSchema as {
      properties: Record<string, { description?: string }>;
      required: string[];
    };
    expect(app.required.sort()).toEqual(['panel_id', 'state', 'title', 'view']);
    expect(app.properties['view']?.description).toContain('augdeck.view');
    expect(app.properties['state']?.description).toContain('ui_app_state');
  });
});

describe('ui_glossary (C3 4.6.0)', () => {
  it('publishes its limits, and a description that says what to declare', async () => {
    const client = await mcpClient();
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'ui_glossary');
    expect(tool?.inputSchema).toMatchObject({
      required: ['terms'],
      properties: {
        terms: {
          type: 'array',
          minItems: 1,
          maxItems: 12,
          items: {
            required: ['term', 'meaning'],
            properties: {
              term: { type: 'string', minLength: 2, maxLength: 60 },
              meaning: { type: 'string', minLength: 1, maxLength: 240 },
            },
          },
        },
      },
    });
    for (const point of [
      'the id of a task, ticket or pull request',
      'a file, a function, a library',
      'the same sentence already explains',
      '"P2 to P4" is three entries',
      'in the language of the conversation',
      'the items of a numbered list the text cites by number',
      'The list being in the same answer is no reason to skip',
      'cite a label the way it was declared',
      'as the last tool call before the answer that first uses the labels',
      'again only when its meaning changed',
    ]) {
      expect(tool?.description).toContain(point);
    }
  });

  it('declares, broadcasts the whole list and answers how many terms are known', async () => {
    const bus = await inbox();
    const client = await mcpClient();
    const declare = (terms: Array<{ term: string; meaning: string }>) =>
      client.callTool({ name: 'ui_glossary', arguments: { terms } });

    const first = await declare([{ term: 'gap 1', meaning: 'The retry has no limit.' }]);
    expect(first.structuredContent).toEqual({ ok: true, known: 1 });
    await bus.next('glossary.set');

    // Over the limit as sent, within it once normalized.
    const second = await declare([{ term: `phase${' '.repeat(80)}2`, meaning: 'The migration.' }]);
    expect(second.structuredContent).toEqual({ ok: true, known: 2 });
    expect((await bus.next('glossary.set')).data).toEqual({
      sid,
      terms: [
        { term: 'gap 1', meaning: 'The retry has no limit.' },
        { term: 'phase 2', meaning: 'The migration.' },
      ],
    });

    const refused = await declare([{ term: ' g ', meaning: 'One letter.' }]);
    expect(refused.isError).toBe(true);
    expect(text(refused)).toBe('term "g" is under 2 characters');

    const many = Array.from({ length: 13 }, (_, i) => ({ term: `term ${i}`, meaning: 'x' }));
    for (const terms of [[], many]) expect((await declare(terms)).isError).toBe(true);
    expect((await helloSnapshot(bus)).glossaries).toEqual([
      { sid, terms: [expect.objectContaining({ term: 'gap 1' }), expect.objectContaining({ term: 'phase 2' })] },
    ]);
  });

  it('refuses a call without a session header', async () => {
    const client = await mcpClient(null);
    const result = await client.callTool({
      name: 'ui_glossary',
      arguments: { terms: [{ term: 'gap 1', meaning: 'x' }] },
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain(`missing ${SESSION_HEADER} header`);
  });
});

describe('session identity', () => {
  it('fails with one actionable line when the header is missing', async () => {
    const client = await mcpClient(null);
    const result = await client.callTool({ name: 'ui_status', arguments: { goal: 'x' } });
    expect(result.isError).toBe(true);
    expect(text(result)).toBe(
      `missing ${SESSION_HEADER} header: augdeck cannot tell which session called`,
    );
  });

  it('fails when the header points at a session the daemon does not track', async () => {
    const client = await mcpClient('s_ghost');
    const result = await client.callTool({ name: 'ui_status', arguments: { goal: 'x' } });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('unknown augdeck session s_ghost');
  });
});

describe('ui_panel_upsert', () => {
  it('broadcasts a C1-valid panel and updates the same panel_id in place', async () => {
    const bus = await inbox();
    const client = await mcpClient();

    await client.callTool({
      name: 'ui_panel_upsert',
      arguments: {
        panel_id: 'flow',
        title: 'Flow X',
        kind: 'mermaid',
        content: 'graph TD; A-->B;',
      },
    });
    const first = await bus.next('panel.upsert');
    expect(first.data.panel).toMatchObject({
      panelId: 'flow',
      sid,
      kind: 'mermaid',
      content: 'graph TD; A-->B;',
      placement: 'context',
      pin: false,
    });

    const second = await client.callTool({
      name: 'ui_panel_upsert',
      arguments: {
        panel_id: 'flow',
        title: 'Flow X',
        kind: 'mermaid',
        content: 'graph TD; A-->C;',
        placement_hint: 'sidebar',
        pin: true,
      },
    });
    expect(second.structuredContent).toEqual({ ok: true, panel_id: 'flow' });
    const updated = await bus.next('panel.upsert');
    expect(updated.data.panel).toMatchObject({ content: 'graph TD; A-->C;', placement: 'sidebar', pin: true });

    const snapshot = await helloSnapshot(bus);
    expect(snapshot.panels.filter((p) => p.panelId === 'flow')).toHaveLength(1);

    await client.callTool({ name: 'ui_panel_remove', arguments: { panel_id: 'flow' } });
    await bus.next('panel.removed');
  });

  // C3 2.1.0: an older model still asking for the bottom dock must not get a tool error.
  it('falls back to context when the placement hint is unknown', async () => {
    const bus = await inbox();
    const client = await mcpClient();
    const result = await client.callTool({
      name: 'ui_panel_upsert',
      arguments: {
        panel_id: 'legacy',
        title: 'Legacy',
        kind: 'markdown',
        content: '# hi',
        placement_hint: 'bottom',
      },
    });
    expect(result.isError).toBeFalsy();
    const upserted = await bus.next('panel.upsert');
    expect(upserted.data.panel).toMatchObject({ panelId: 'legacy', placement: 'context' });
  });

  it('accepts every enabled kind and rejects wrongly shaped content', async () => {
    const client = await mcpClient();
    const valid: Array<[string, unknown]> = [
      ['markdown', '# hi'],
      ['mermaid', 'graph TD; A-->B;'],
      ['diff', { unified: '--- a\n+++ b\n' }],
      ['table', { columns: ['a'], rows: [['1'], [2]] }],
      ['tasklist', { tasks: [{ id: 't1', title: 'wire it', status: 'doing' }] }],
      ['progress', { label: 'Fixing rows', current: 12, total: 20, unit: 'rows' }],
    ];
    for (const [kind, content] of valid) {
      const result = await client.callTool({
        name: 'ui_panel_upsert',
        arguments: { panel_id: `k-${kind}`, title: kind, kind, content },
      });
      expect(result.isError).toBeFalsy();
    }

    const invalid: Array<[string, unknown]> = [
      ['mermaid', { code: 'graph TD;' }],
      ['tasklist', { tasks: [{ id: 't1', title: 'x', status: 'nope' }] }],
      ['table', { columns: 'a', rows: [] }],
      ['diff', { patch: 'x' }],
    ];
    // A shape matching no kind at all is caught by the schema; both paths end in `isError`.
    for (const [kind, content] of invalid) {
      const result = await client.callTool({
        name: 'ui_panel_upsert',
        arguments: { panel_id: `bad-${kind}`, title: kind, kind, content },
      });
      expect(result.isError).toBe(true);
      expect(text(result)).toMatch(/validation/i);
    }

    // C3 1.3.0: the stack kind is accepted, embedded blocks included.
    const stack = await client.callTool({
      name: 'ui_panel_upsert',
      arguments: {
        panel_id: 'g1',
        title: 'stack',
        kind: 'stack',
        content: {
          items: [
            { type: 'hint', text: 'x' },
            { type: 'progress', current: 1, total: 2 },
          ],
        },
      },
    });
    expect(stack.structuredContent).toEqual({ ok: true, panel_id: 'g1' });

    // A shape that is valid for another kind passes the schema and the handler catches the
    // pairing, which is the message C3 promises the model can act on.
    const mismatched = await client.callTool({
      name: 'ui_panel_upsert',
      arguments: { panel_id: 'mismatch', title: 'tasks', kind: 'tasklist', content: 'graph TD;' },
    });
    expect(mismatched.isError).toBe(true);
    expect(text(mismatched)).toContain('invalid content for kind "tasklist"');

    // C3 1.5.0: the escape hatch is bounded, and oversized data must be rejected, not truncated.
    const huge = { label: 'big', data: { blob: 'x'.repeat(33 * 1024) } };
    const rejected = await client.callTool({
      name: 'ui_panel_upsert',
      arguments: { panel_id: 'big', title: 'other', kind: 'other', content: huge },
    });
    expect(rejected.isError).toBe(true);
    // Caught by the schema, so the model reads the limit itself instead of a generic refusal.
    expect(text(rejected)).toContain('at most 32768 bytes');

    const other = await client.callTool({
      name: 'ui_panel_upsert',
      arguments: {
        panel_id: 'o1',
        title: 'other',
        kind: 'other',
        content: { label: 'Coverage', data: { pct: 91.2, files: ['a.ts'] } },
      },
    });
    expect(other.structuredContent).toEqual({ ok: true, panel_id: 'o1' });

    const corrected = await client.callTool({
      name: 'ui_panel_upsert',
      arguments: { panel_id: 'bad-mermaid', title: 'mermaid', kind: 'mermaid', content: 'graph TD;' },
    });
    expect(corrected.structuredContent).toEqual({ ok: true, panel_id: 'bad-mermaid' });
  });

  it('accepts html up to the size cap and refuses what is over it', async () => {
    const client = await mcpClient();
    const html = await client.callTool({
      name: 'ui_panel_upsert',
      arguments: { panel_id: 'x', title: 'x', kind: 'html', content: { html: '<b>x</b>' } },
    });
    expect(html.structuredContent).toEqual({ ok: true, panel_id: 'x' });

    const huge = await client.callTool({
      name: 'ui_panel_upsert',
      arguments: {
        panel_id: 'big-html',
        title: 'x',
        kind: 'html',
        content: { html: 'x'.repeat(1024 * 1024) },
      },
    });
    expect(huge.isError).toBe(true);
    expect(text(huge)).toBe(`html panel is larger than ${512 * 1024} bytes`);
  });

  // C3 4.1.0: the per-file fields are the agent's to send; `source` and `augdeck-diff` are not.
  it('takes the optional per-file diff fields and refuses what only git.diff writes', async () => {
    const client = await mcpClient();
    const ws = await inbox();
    const files = [
      {
        path: 'src/cart.ts',
        oldPath: 'src/basket.ts',
        unified: '--- a/src/basket.ts\n+++ b/src/cart.ts\n@@ -1 +1 @@\n-a\n+b\n',
        status: 'renamed',
        additions: 1,
        deletions: 1,
      },
      { path: 'pnpm-lock.yaml', unified: '', generated: true, omitted: true, additions: 40, deletions: 2 },
    ];
    const pr = await client.callTool({
      name: 'ui_panel_upsert',
      arguments: { panel_id: 'pr-42', title: 'PR 42', kind: 'diff', content: { files } },
    });
    expect(pr.structuredContent).toEqual({ ok: true, panel_id: 'pr-42' });
    const upsert = await ws.next('panel.upsert');
    expect(upsert.data.panel.content).toEqual({ files });

    const reserved = await client.callTool({
      name: 'ui_panel_upsert',
      arguments: { panel_id: 'augdeck-diff', title: 'Diff', kind: 'diff', content: { files } },
    });
    expect(reserved.isError).toBe(true);
    expect(text(reserved)).toContain('panel_id "augdeck-diff"');
    expect(text(reserved)).toContain('pick another panel_id');

    const reservedApp = await client.callTool({
      name: 'ui_app_upsert',
      arguments: { panel_id: 'augdeck-diff', title: 'Diff', view: 'augdeck.view(() => null);', state: {} },
    });
    expect(reservedApp.isError).toBe(true);
    expect(text(reservedApp)).toContain('panel_id "augdeck-diff"');

    const sourced = await client.callTool({
      name: 'ui_panel_upsert',
      arguments: {
        panel_id: 'pr-43',
        title: 'PR 43',
        kind: 'diff',
        content: { files, source: { kind: 'git', scope: 'uncommitted' } },
      },
    });
    expect(sourced.isError).toBe(true);
    expect(text(sourced)).toContain('content.source is written by AugDeck alone');

    const empty = await client.callTool({
      name: 'ui_panel_upsert',
      arguments: { panel_id: 'pr-44', title: 'PR 44', kind: 'diff', content: { files: [] } },
    });
    expect(empty.isError).toBe(true);

    const ids = (await helloSnapshot(ws)).panels.map((p) => p.panelId);
    expect(ids).toContain('pr-42');
    expect(ids).not.toContain('augdeck-diff');
    expect(ids).not.toContain('pr-43');
  });

  // C3 4.2.0: `comments` are the agent's; `review` is the daemon's, refused, and kept on update.
  it('takes comments on both diff shapes, refuses a review, and keeps the stored review', async () => {
    const client = await mcpClient();
    const ws = await inbox();
    const unified = '--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-a\n+b\n';
    const comments = [
      { id: 'c1', path: 'x.ts', line: 1, body: 'Why b?', severity: 'question' },
      { id: 'c2', path: 'x.ts', line: 1, side: 'old', body: 'a was tested.' },
    ];
    const first = await client.callTool({
      name: 'ui_panel_upsert',
      arguments: { panel_id: 'rv-1', title: 'Review', kind: 'diff', content: { unified, comments } },
    });
    expect(first.isError).toBeFalsy();
    expect((await ws.next('panel.upsert')).data.panel.content).toEqual({ unified, comments });

    const files = await client.callTool({
      name: 'ui_panel_upsert',
      arguments: { panel_id: 'rv-2', title: 'Review', kind: 'diff', content: { files: [{ path: 'x.ts', unified }], comments } },
    });
    expect(files.isError).toBeFalsy();
    expect((await ws.next('panel.upsert')).data.panel.content).toEqual({ files: [{ path: 'x.ts', unified }], comments });

    for (const content of [
      { unified, review: { drafts: [], dismissed: [], sent: [] } },
      { files: [{ path: 'x.ts', unified }], review: { drafts: [], dismissed: [], sent: [] } },
    ]) {
      const refused = await client.callTool({
        name: 'ui_panel_upsert',
        arguments: { panel_id: 'rv-3', title: 'Review', kind: 'diff', content },
      });
      expect(refused.isError).toBe(true);
      expect(text(refused)).toContain('content.review is written by AugDeck alone');
    }

    const invalid: unknown[] = [
      [comments[0], comments[0]],
      Array.from({ length: 201 }, (_, i) => ({ ...comments[0], id: `c${i}` })),
      [{ ...comments[0], body: 'x'.repeat(2001) }],
      [{ ...comments[0], body: '' }],
      [{ ...comments[0], line: 0 }],
      [{ ...comments[0], severity: 'nit' }],
    ];
    for (const bad of invalid) {
      const result = await client.callTool({
        name: 'ui_panel_upsert',
        arguments: { panel_id: 'rv-4', title: 'Review', kind: 'diff', content: { unified, comments: bad } },
      });
      expect(result.isError).toBe(true);
    }
    const ids = (await helloSnapshot(ws)).panels.map((p) => p.panelId);
    expect(ids).not.toContain('rv-3');
    expect(ids).not.toContain('rv-4');

    const save = encodeClientMessage(
      'review.save',
      { sid, panelId: 'rv-1', drafts: [{ id: 'd1', path: 'x.ts', line: 1, side: 'new', body: 'Mine.', createdAt: 1 }], dismissed: ['c2'] },
      Date.now(),
    );
    ws.send(save);
    const saved = await ws.next('panel.upsert');
    const kept = (saved.data.panel.content as { review: unknown }).review;
    expect(kept).toEqual({ drafts: [expect.objectContaining({ id: 'd1' })], dismissed: ['c2'], sent: [] });

    const again = await client.callTool({
      name: 'ui_panel_upsert',
      arguments: { panel_id: 'rv-1', title: 'Review', kind: 'diff', content: { unified, comments: [comments[0]] } },
    });
    expect(again.isError).toBeFalsy();
    expect((await ws.next('panel.upsert')).data.panel.content).toEqual({ unified, comments: [comments[0]], review: kept });
  });
});

describe('ui_app_upsert and ui_app_state (C3 3.0.0)', () => {
  const VIEW = 'augdeck.view(function (s) { return html`<b>${s.done}</b>`; });';

  async function upsertApp(client: Client, panelId: string, state: unknown) {
    return client.callTool({
      name: 'ui_app_upsert',
      arguments: { panel_id: panelId, title: panelId, view: VIEW, state },
    });
  }

  it('creates the app panel on the wire, placement and pin included', async () => {
    const bus = await inbox();
    const client = await mcpClient();
    const created = await client.callTool({
      name: 'ui_app_upsert',
      arguments: {
        panel_id: 'live',
        title: 'Live',
        view: VIEW,
        state: { done: 1 },
        placement_hint: 'sidebar',
        pin: true,
      },
    });
    expect(created.structuredContent).toEqual({ ok: true, panel_id: 'live' });

    const upserted = await bus.next('panel.upsert');
    expect(upserted.data.panel).toMatchObject({
      panelId: 'live',
      sid,
      kind: 'app',
      content: { view: VIEW, state: { done: 1 } },
      placement: 'sidebar',
      pin: true,
    });
  });

  it('sends kind "app" back to the tool that owns it, in one line', async () => {
    const client = await mcpClient();
    const refused = await client.callTool({
      name: 'ui_panel_upsert',
      arguments: {
        panel_id: 'old-door',
        title: 'Old door',
        kind: 'app',
        content: { view: VIEW, state: { done: 0 } },
      },
    });
    expect(refused.isError).toBe(true);
    expect(text(refused).split('\n')).toHaveLength(1);
    expect(text(refused)).toContain('ui_app_upsert');
    // Refused, not created behind the model's back.
    const ghost = await client.callTool({
      name: 'ui_app_state',
      arguments: { panel_id: 'old-door', patch: { done: 1 } },
    });
    expect(ghost.isError).toBe(true);
  });

  it('merges the patch shallowly and broadcasts the merged state, keeping the view', async () => {
    const bus = await inbox();
    const client = await mcpClient();
    expect((await upsertApp(client, 'counter', { done: 0, tags: ['a', 'b'], note: 'keep' }))
      .structuredContent).toEqual({ ok: true, panel_id: 'counter' });
    await bus.next('panel.upsert');

    const patched = await client.callTool({
      name: 'ui_app_state',
      // A key replaced, an array replaced whole, a key removed, and `note` never mentioned.
      arguments: { panel_id: 'counter', patch: { done: 9, tags: ['c'], note: null, added: { x: 1 } } },
    });
    expect(patched.structuredContent).toEqual({ ok: true, panel_id: 'counter' });

    const broadcast = await bus.next('panel.state');
    expect(broadcast.data).toEqual({
      sid,
      panelId: 'counter',
      state: { done: 9, tags: ['c'], added: { x: 1 } },
    });

    // Nothing resent the view, and the snapshot a fresh viewer gets carries the merged state.
    const snapshot = await helloSnapshot(bus);
    expect(snapshot.panels.find((p) => p.panelId === 'counter')?.content).toEqual({
      view: VIEW,
      state: { done: 9, tags: ['c'], added: { x: 1 } },
    });
  });

  it('tells a panel that does not exist apart from one of another kind', async () => {
    const client = await mcpClient();
    const missing = await client.callTool({
      name: 'ui_app_state',
      arguments: { panel_id: 'ghost', patch: { done: 1 } },
    });
    expect(missing.isError).toBe(true);
    expect(text(missing)).toContain('no panel "ghost" in this session');
    expect(text(missing)).toContain('ui_app_upsert');

    await client.callTool({
      name: 'ui_panel_upsert',
      arguments: { panel_id: 'prose', title: 'Prose', kind: 'markdown', content: '# hi' },
    });
    const wrongKind = await client.callTool({
      name: 'ui_app_state',
      arguments: { panel_id: 'prose', patch: { done: 1 } },
    });
    expect(wrongKind.isError).toBe(true);
    expect(text(wrongKind)).toContain('is kind "markdown", not "app"');
    expect(text(wrongKind)).toContain('ui_app_upsert');
  });

  it('refuses a view over 64KB and a state over 32KB, naming the limit', async () => {
    const client = await mcpClient();
    const bigView = await client.callTool({
      name: 'ui_app_upsert',
      arguments: { panel_id: 'big-view', title: 'x', view: 'x'.repeat(64 * 1024 + 1), state: {} },
    });
    expect(bigView.isError).toBe(true);
    expect(text(bigView)).toBe(`app view is larger than ${64 * 1024} bytes`);

    const bigState = await upsertApp(client, 'big-state', { blob: 'x'.repeat(33 * 1024) });
    expect(bigState.isError).toBe(true);
    expect(text(bigState)).toBe(`app state is larger than ${32 * 1024} bytes`);

    await upsertApp(client, 'growing', { done: 0 });
    const bigPatch = await client.callTool({
      name: 'ui_app_state',
      arguments: { panel_id: 'growing', patch: { blob: 'x'.repeat(33 * 1024) } },
    });
    expect(bigPatch.isError).toBe(true);
    expect(text(bigPatch)).toBe(`merged app state is larger than ${32 * 1024} bytes`);
  });

  // F17's gate covers both rungs of the same cage: revoking `html` revokes the live panel too.
  it('answers the same refusal as html when the operator revokes panels.html', async () => {
    const config = homePaths(process.env['AUGDECK_HOME'] as string).config;
    const client = await mcpClient();
    writeFileSync(config, JSON.stringify({ panels: { html: false } }));
    try {
      const refused = await upsertApp(client, 'gated', { done: 0 });
      expect(refused.isError).toBe(true);
      expect(text(refused)).toBe('panel kind "app" is not yet enabled');

      const html = await client.callTool({
        name: 'ui_panel_upsert',
        arguments: { panel_id: 'gated-html', title: 'x', kind: 'html', content: { html: '<b>x</b>' } },
      });
      expect(text(html)).toBe('panel kind "html" is not yet enabled');
    } finally {
      rmSync(config, { force: true });
    }
    expect((await upsertApp(client, 'gated', { done: 0 })).isError).toBeFalsy();
  });
});

describe('ui_panel_remove and ui_status', () => {
  it('removes idempotently and drops the panel from the snapshot', async () => {
    const bus = await inbox();
    const client = await mcpClient();
    await client.callTool({
      name: 'ui_panel_upsert',
      arguments: { panel_id: 'tasks', title: 'Tasks', kind: 'tasklist', content: { tasks: [] } },
    });
    await bus.next('panel.upsert');

    for (const _ of [0, 1]) {
      const result = await client.callTool({ name: 'ui_panel_remove', arguments: { panel_id: 'tasks' } });
      expect(result.structuredContent).toEqual({ ok: true });
      expect((await bus.next('panel.removed')).data).toEqual({ panelId: 'tasks', sid });
    }

    const snapshot = await helloSnapshot(bus);
    expect(snapshot.panels.some((p) => p.panelId === 'tasks')).toBe(false);
  });

  it('writes the goal onto the session and broadcasts it', async () => {
    const bus = await inbox();
    const client = await mcpClient();
    const result = await client.callTool({ name: 'ui_status', arguments: { goal: 'ship F08' } });
    expect(result.structuredContent).toEqual({ ok: true });
    expect((await bus.next('session.upsert')).data.session.goal).toBe('ship F08');
    expect(daemon.context.registry.get(sid)?.goal).toBe('ship F08');

    const tooLong = await client.callTool({
      name: 'ui_status',
      arguments: { goal: 'x'.repeat(121) },
    });
    expect(tooLong.isError).toBe(true);
  });
});

async function helloSnapshot(bus: Inbox) {
  bus.send(encodeClientMessage('hello.client', {}, Date.now()));
  return (await bus.next('hello')).data;
}
