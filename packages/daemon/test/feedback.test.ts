import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import pino from 'pino';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  augdeckHome,
  FEEDBACK_HELLO_MAX,
  FEEDBACK_ISSUE_URL_MAX,
  homePaths,
  PROJECT_REPO,
  SESSION_HEADER,
  type ClientData,
  type ClientMessageType,
  type FeedbackItem,
  type ServerData,
  type ServerMessage,
  type ServerMessageType,
} from '@augdeck/shared';
import {
  buildOrigin,
  canonicalJson,
  CONTRACT_VERSIONS,
  cwdHash,
  feedbackId,
  issueLinks,
  MODEL_NOTE,
  normalizeSummary,
  readIssuesTarget,
  redact,
  repoBasename,
  shapeHash,
  shapeOf,
  startFeedback,
  TRUNCATED,
  type FeedbackReport,
  type FeedbackReporter,
} from '../src/feedback/index.js';
import { SessionRegistry } from '../src/state/index.js';
import { startDaemon, type Daemon } from '../src/server.js';
import type {
  BusClient,
  BusLike,
  ClientMessageHandler,
  DaemonContext,
  SnapshotKey,
} from '../src/seams.js';
import { FakePty } from './fakes.js';
import { connect, type Inbox } from './harness.js';

const CONTRACTS_DIR = fileURLToPath(new URL('../../../docs/contracts/', import.meta.url));
const FEEDBACK_SRC = fileURLToPath(new URL('../src/feedback/', import.meta.url));

/** BusLike double: records what the reporter publishes, sends and registers. */
class FakeBus implements BusLike {
  readonly published: Array<{ t: ServerMessageType; data: unknown }> = [];
  readonly sent: Array<{ client: string; t: ServerMessageType; data: unknown }> = [];
  private readonly handlers = new Map<ClientMessageType, ClientMessageHandler[]>();
  private readonly providers = new Map<SnapshotKey, () => unknown[]>();

  publish<T extends ServerMessageType>(t: T, data: ServerData[T]): void {
    this.published.push({ t, data });
  }
  sendTo<T extends ServerMessageType>(client: BusClient, t: T, data: ServerData[T]): void {
    this.sent.push({ client: client.id, t, data });
  }
  handle(t: ClientMessageType, fn: ClientMessageHandler): void {
    this.handlers.set(t, [...(this.handlers.get(t) ?? []), fn]);
  }
  observe(): void {}
  snapshotProvider(key: SnapshotKey, fn: () => unknown[]): void {
    this.providers.set(key, fn);
  }
  keybindingsProvider(): void {}
  groupResolver(): void {}
  broadcastPty(): void {}
  clientCount(): number {
    return 0;
  }
  async close(): Promise<void> {}

  helloFeedback(): FeedbackItem[] {
    return (this.providers.get('feedback')?.() ?? []) as FeedbackItem[];
  }
  upserts(): FeedbackItem[] {
    return this.published
      .filter((m) => m.t === 'feedback.upsert')
      .map((m) => (m.data as ServerData['feedback.upsert']).item);
  }
  async resolve(data: ClientData['feedback.resolve'], client = viewerA): Promise<void> {
    for (const fn of this.handlers.get('feedback.resolve') ?? []) await fn(data, client);
  }
}

const viewerA: BusClient = { id: 'viewer-a', bufferedAmount: 0, send: () => undefined, close: () => undefined };

interface Ctx {
  ctx: DaemonContext;
  bus: FakeBus;
  registry: SessionRegistry;
}

function makeContext(): Ctx {
  const log = pino({ level: 'silent' });
  const bus = new FakeBus();
  const registry = new SessionRegistry();
  return { bus, registry, ctx: { log, bus, pty: new FakePty(), registry, version: '0.0.0-test' } };
}

const dirs: string[] = [];
const reporters: FeedbackReporter[] = [];

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'augdeck-fb-')));
  dirs.push(dir);
  return dir;
}

function writeConfig(home: string, config: unknown): void {
  writeFileSync(homePaths(home).config, JSON.stringify(config), 'utf8');
}

function start(ctx: DaemonContext, home: string, options = {}): FeedbackReporter {
  const reporter = startFeedback(ctx, {
    home,
    host: 'test-host',
    claudeVersion: '9.9.9 (test)',
    ...options,
  });
  reporters.push(reporter);
  return reporter;
}

interface Row {
  id: string;
  status: string;
  syncedAt: number | null;
  reportJson: string;
  report: FeedbackReport;
}

function rows(home: string): Row[] {
  const db = new Database(homePaths(home).db, { readonly: true });
  try {
    return (
      db
        .prepare('SELECT id, status, synced_at, report_json FROM feedback ORDER BY created_at, id')
        .all() as Array<{ id: string; status: string; synced_at: number | null; report_json: string }>
    ).map((row) => ({
      id: row.id,
      status: row.status,
      syncedAt: row.synced_at,
      reportJson: row.report_json,
      report: JSON.parse(row.report_json) as FeedbackReport,
    }));
  } finally {
    db.close();
  }
}

function decoded(issueUrl: string): { title: string; body: string } {
  const params = new URL(issueUrl).searchParams;
  return { title: params.get('title') ?? '', body: params.get('body') ?? '' };
}

function section(body: string, heading: string, next: string): string {
  const from = body.indexOf(heading);
  const to = body.indexOf(next, from + heading.length);
  return body.slice(from, to === -1 ? undefined : to);
}

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
function pieces(text: string): string[] {
  return Array.from(graphemes.segment(text), (piece) => piece.segment);
}

afterEach(() => {
  for (const reporter of reporters.splice(0)) reporter.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/* ---------------------------------- id and shape ---------------------------------- */

describe('feedback id', () => {
  it('normalizes case, spacing and edge punctuation into one id', () => {
    expect(normalizeSummary('  A  circular   GAUGE  component!!  ')).toBe('a circular gauge component');

    const id = feedbackId('missing_component', 'no circular gauge component');
    expect(id).toBe(feedbackId('missing_component', '  No circular   gauge component.  '));
    expect(id).toHaveLength(16);
    expect(id).toMatch(/^[0-9a-f]{16}$/);
    expect(feedbackId('bug', 'no circular gauge component')).not.toBe(id);
  });
});

describe('shape extraction', () => {
  it('keeps keys and types and drops every value', () => {
    const shape = shapeOf({
      title: 'deploy prod token ghp_aaaaaaaaaaaaaaaaaaaa',
      pct: 42,
      done: false,
      nested: { rows: [{ path: '/Users/ada/secret.ts', add: 3 }] },
      empty: [],
      nothing: null,
    });

    expect(shape).toEqual({
      title: 'string',
      pct: 'number',
      done: 'boolean',
      nested: { rows: [{ path: 'string', add: 'number' }] },
      empty: [],
      nothing: 'null',
    });
    const serialized = JSON.stringify(shape);
    expect(serialized).not.toContain('/Users/');
    expect(serialized).not.toContain('42');
    expect(serialized).not.toContain('ghp_');
  });

  it('hashes a shape independently of key order', () => {
    expect(canonicalJson({ b: 'number', a: 'string' })).toBe(canonicalJson({ a: 'string', b: 'number' }));
  });
});

/* ------------------------------------- origin ------------------------------------- */

describe('origin', () => {
  const origin = buildOrigin({
    sid: 's_42',
    cwd: '/Users/ada/dev/secret-project',
    claudeSessionId: 'cs_9',
    augdeckVersion: '0.1.0',
    claudeVersion: '2.1.220 (Claude Code)',
    ts: 1_700_000_000_000,
    host: 'test-host',
  });

  it('keeps every field it carries, without a single path', () => {
    const serialized = JSON.stringify(origin);
    expect(serialized).not.toContain('/Users/');
    expect(serialized).not.toContain('ada');
    expect(serialized.split('"').every((chunk) => !chunk.includes('/'))).toBe(true);

    expect(origin.repoBasename).toBe('secret-project');
    expect(origin.cwdHash).toBe(
      createHash('sha256').update('/Users/ada/dev/secret-project').digest('hex'),
    );
    expect(origin).toMatchObject({ sid: 's_42', claudeSessionId: 'cs_9', augdeckVersion: '0.1.0' });
    expect(origin.host).toBe('test-host');
    expect(origin.os.length).toBeGreaterThan(0);
    expect(origin.arch.length).toBeGreaterThan(0);
  });

  it('names an unknown cwd instead of guessing one', () => {
    expect(repoBasename('')).toBe('unknown');
    expect(cwdHash('')).toBe('unknown');
  });

  it('reports the contract versions the daemon was built against', () => {
    const onDisk: Record<string, string> = {};
    for (const file of readdirSync(CONTRACTS_DIR)) {
      const contract = /^(C\d)-/.exec(file);
      if (contract === null) continue;
      const version = /^Version:\s*([\d.]+)/m.exec(readFileSync(join(CONTRACTS_DIR, file), 'utf8'));
      if (version !== null) onDisk[contract[1] as string] = version[1] as string;
    }
    expect(origin.contracts).toEqual(onDisk);
    expect(origin.contracts).toEqual({ ...CONTRACT_VERSIONS });
  });
});

/* ----------------------------------- redaction ----------------------------------- */

describe('redaction', () => {
  it('replaces the obvious secret shapes', () => {
    const cases = [
      'token ghp_0123456789abcdefghij',
      'aws AKIAIOSFODNN7EXAMPLE here',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.4f3b2c1d',
      'postgres://augdeck:hunter2@db.internal:5432/app',
      'DB_PASSWORD="hunter2"',
      'api_key = sk-ant-api03-AAAAAAAAAAAAAAAAAAAA',
      'slack xoxb-1234567890-abcdef',
    ];
    for (const raw of cases) {
      const clean = redact(raw);
      expect(clean).toContain('[redacted]');
      for (const secret of ['ghp_0123', 'AKIAIOSFODNN7EXAMPLE', 'hunter2', 'sk-ant-api03', 'xoxb-1234']) {
        expect(clean).not.toContain(secret);
      }
    }
    expect(redact('the gauge component is missing')).toBe('the gauge component is missing');
  });

  it('redacts details before the outbox and before the issue link', async () => {
    const home = tempDir();
    const { ctx, bus, registry } = makeContext();
    const session = registry.create({ cwd: '/Users/ada/dev/app' });
    const reporter = start(ctx, home);

    const filed = await reporter.file(session.sid, {
      kind: 'bug',
      summary: 'panel export loses the token',
      detailsMd: 'used ghp_0123456789abcdefghij against postgres://u:hunter2@db/app',
    });
    expect(filed).toMatchObject({ ok: true });

    const stored = rows(home)[0]?.report as FeedbackReport;
    expect(stored.detailsMd).toBe('used [redacted] against postgres://u:[redacted]@db/app');

    const [item] = bus.upserts();
    const { body } = decoded(item?.issueUrl ?? '');
    expect(body).toContain('used [redacted] against postgres://u:[redacted]@db/app');
    expect(body).not.toContain('ghp_0123');
    expect(body).not.toContain('hunter2');
  });
});

/* ------------------------ acceptance 1: the issue builder ------------------------ */

/** Each value is unmistakable, so finding it anywhere in the public text is a leak. */
const PRIVATE = {
  host: 'host-zephyr-4471',
  repoBasename: 'acme-payroll-internal',
  cwdHash: `${'c0ffee'.repeat(10)}beef`,
  sid: 's_quokka_8812',
  claudeSessionId: 'cs-narwhal-5519',
};

function fixtureReport(overrides: Partial<FeedbackReport> = {}): FeedbackReport {
  return {
    version: 1,
    id: '0f3a9c1d2b4e5f60',
    kind: 'component_limitation',
    summary: 'tasklist note cannot carry a link',
    detailsMd: 'A deploy step had a CI run behind it; the operator dug the URL out of prose.',
    wantedShape: { tasklist: { tasks: [{ id: 'string', link: { href: 'string', label: 'string' } }] } },
    origin: {
      ...PRIVATE,
      os: 'plan9 4.0.7',
      arch: 'mips64',
      augdeckVersion: '9.8.7',
      claudeVersion: '6.5.4 (Claude Code)',
      contracts: { ...CONTRACT_VERSIONS },
      ts: 1_700_000_000_000,
    },
    ...overrides,
  };
}

describe('acceptance 1: the issue link', () => {
  it('carries title, details, shape, versions and the id, in that order', () => {
    const report = fixtureReport();
    const { issueUrl, searchUrl } = issueLinks(report, PROJECT_REPO);

    expect(issueUrl.startsWith(`https://github.com/${PROJECT_REPO}/issues/new?`)).toBe(true);
    const { title, body } = decoded(issueUrl);
    expect(title).toBe('[component_limitation] tasklist note cannot carry a link');

    const shapeJson = JSON.stringify(report.wantedShape, null, 2);
    const order = [
      report.detailsMd as string,
      '### Wanted shape',
      `\`\`\`json\n${shapeJson}\n\`\`\``,
      '### Environment',
      '- Kind: component_limitation',
      '- AugDeck: 9.8.7',
      '- Claude Code: 6.5.4 (Claude Code)',
      '- OS: plan9 4.0.7',
      '- Arch: mips64',
      `- Contracts: ${Object.entries(CONTRACT_VERSIONS)
        .map(([name, version]) => `${name} ${version}`)
        .join(', ')}`,
      MODEL_NOTE,
      `Report id: ${report.id}`,
    ];
    let cursor = -1;
    for (const part of order) {
      const at = body.indexOf(part, cursor + 1);
      expect(at, part).toBeGreaterThan(cursor);
      cursor = at;
    }
    expect(body.split('\n').at(-1)).toBe(`Report id: ${report.id}`);
    expect(body).not.toContain(TRUNCATED);

    expect(searchUrl).toBe(`https://github.com/${PROJECT_REPO}/issues?q=is%3Aissue%20${report.id}`);
  });

  it('carries none of host, repository name, cwd hash, session id or Claude session id', () => {
    const report = fixtureReport();
    // The fixture really holds them, so their absence below is the builder's doing.
    const stored = JSON.stringify(report);
    for (const value of Object.values(PRIVATE)) expect(stored).toContain(value);

    const { issueUrl, searchUrl } = issueLinks(report, PROJECT_REPO);
    const publicText = [issueUrl, decodeURIComponent(issueUrl), searchUrl, decodeURIComponent(searchUrl)].join('\n');
    for (const value of Object.values(PRIVATE)) expect(publicText).not.toContain(value);
  });

  it('keeps a backtick run inside the shape from closing its fence', () => {
    const { body } = decoded(issueLinks(fixtureReport({ wantedShape: { note: 'a ``` b' } }), PROJECT_REPO).issueUrl);
    expect(body).toContain('````json\n');
    expect(body).toContain('\n````');
  });

  it('leaves the shape block out when there is none', () => {
    const { wantedShape: _omit, ...withoutShape } = fixtureReport();
    const { body } = decoded(issueLinks(withoutShape, PROJECT_REPO).issueUrl);
    expect(body).not.toContain('Wanted shape');
    expect(body.startsWith(fixtureReport().detailsMd as string)).toBe(true);
  });
});

/* ----------------------------- acceptance 2: length ----------------------------- */

function bigShape(key: (i: number) => string): Record<string, unknown> {
  const rows = Array.from({ length: 700 }, (_, i) => ({ [key(i)]: 'string', [`${key(i)}_on`]: 'boolean' }));
  return { table: { rows } };
}

describe('acceptance 2: the link fits in the limit', () => {
  it('cuts the wanted shape first, visibly, and keeps 2000 characters of details whole', () => {
    const details = `${'The operator had to leave the panel to read the run. '.repeat(40).slice(0, 1999)}!`;
    const wantedShape = bigShape((i) => `column_${i}`);
    expect(details).toHaveLength(2000);
    expect(JSON.stringify(wantedShape).length).toBeGreaterThanOrEqual(20_000);

    const report = fixtureReport({ detailsMd: details, wantedShape });
    const { issueUrl } = issueLinks(report, PROJECT_REPO);
    console.log(`ascii issueUrl length: ${issueUrl.length}`);

    expect(issueUrl.length).toBeLessThanOrEqual(FEEDBACK_ISSUE_URL_MAX);
    // Cut to fit, not emptied.
    expect(issueUrl.length).toBeGreaterThan(FEEDBACK_ISSUE_URL_MAX - 100);
    const { title, body } = decoded(issueUrl);
    expect(title).toBe(`[${report.kind}] ${report.summary}`);
    expect(body).toContain(details);
    const shape = section(body, '### Wanted shape', '### Environment');
    expect(shape).toContain(`\n${TRUNCATED}\n`);
    expect(shape).toContain('"column_0": "string"');
    expect(body).toContain('- Contracts: C1');
    expect(body.split('\n').at(-1)).toBe(`Report id: ${report.id}`);
  });

  it('holds with multi-byte text, cutting the details after the shape and never inside a character', () => {
    const pool = ['漢', '字', '😀', '👨‍👩‍👧', '🇯🇵', 'é', ' ', 'ü'];
    let details = '';
    for (let i = 0; details.length + (pool[i % pool.length] as string).length <= 2000; i += 1) {
      details += pool[i % pool.length];
    }
    const summary = '😀'.repeat(100);
    const report = fixtureReport({
      summary,
      detailsMd: details,
      wantedShape: bigShape((i) => `列_${i}_🙂`),
    });

    const { issueUrl } = issueLinks(report, PROJECT_REPO);
    console.log(`multi-byte issueUrl length: ${issueUrl.length}`);

    expect(issueUrl.length).toBeLessThanOrEqual(FEEDBACK_ISSUE_URL_MAX);
    expect(() => decodeURIComponent(issueUrl)).not.toThrow();
    const { title, body } = decoded(issueUrl);
    expect(body).not.toContain('�');
    expect(title).toBe(`[${report.kind}] ${summary}`);

    const shape = section(body, '### Wanted shape', '### Environment');
    expect(shape).toContain(TRUNCATED);
    const cut = body.slice(0, body.indexOf(`\n${TRUNCATED}`));
    expect(cut.length).toBeGreaterThan(0);
    expect(cut.length).toBeLessThan(details.length);
    // A whole-grapheme prefix: no surrogate half, no flag or family split apart.
    const kept = pieces(cut);
    expect(pieces(details).slice(0, kept.length).join('')).toBe(cut);
    expect(body).toContain('- Kind: component_limitation');
    expect(body.split('\n').at(-1)).toBe(`Report id: ${report.id}`);
  });

  it('turns a lone surrogate into a replacement character instead of throwing', () => {
    const report = fixtureReport({ detailsMd: 'half a pair \uD83D here' });
    const { body } = decoded(issueLinks(report, PROJECT_REPO).issueUrl);
    expect(body).toContain('half a pair � here');
  });
});

/* ----------------------------- acceptance 3: config ----------------------------- */

describe('acceptance 3: feedback.issues', () => {
  function read(config: unknown): { target: string | null; warnings: number } {
    const home = tempDir();
    if (config !== undefined) writeConfig(home, config);
    let warnings = 0;
    const log = { warn: () => (warnings += 1) } as unknown as Parameters<typeof readIssuesTarget>[1];
    return { target: readIssuesTarget(home, log), warnings };
  }

  it('absent: the project repository', () => {
    expect(read(undefined)).toEqual({ target: PROJECT_REPO, warnings: 0 });
    expect(read({})).toEqual({ target: PROJECT_REPO, warnings: 0 });
    expect(read({ feedback: {} })).toEqual({ target: PROJECT_REPO, warnings: 0 });
    // `repo` and `branch` mean nothing here.
    expect(read({ feedback: { repo: 'git@github.com:acme/sink.git', branch: 'main' } })).toEqual({
      target: PROJECT_REPO,
      warnings: 0,
    });
  });

  it('"owner/name": that repository, for the issue and for the search', () => {
    expect(read({ feedback: { issues: 'acme/widgets.js' } })).toEqual({ target: 'acme/widgets.js', warnings: 0 });
    const links = issueLinks(fixtureReport(), 'acme/widgets.js');
    expect(links.issueUrl.startsWith('https://github.com/acme/widgets.js/issues/new?')).toBe(true);
    expect(links.searchUrl.startsWith('https://github.com/acme/widgets.js/issues?q=')).toBe(true);
  });

  it('false: never offered', () => {
    expect(read({ feedback: { issues: false } })).toEqual({ target: null, warnings: 0 });
  });

  it('anything else: treated as absent, with a warning', () => {
    for (const issues of [true, 42, null, {}, ['acme/widgets'], 'acme', 'acme/', 'https://github.com/acme/widgets', 'acme/widgets/extra', 'acme/..']) {
      expect(read({ feedback: { issues } }), JSON.stringify(issues)).toEqual({ target: PROJECT_REPO, warnings: 1 });
    }
  });
});

/* -------------------------------- reporter and bus -------------------------------- */

describe('outbox', () => {
  it('files the same report twice as one row with one id, and offers it once', async () => {
    const home = tempDir();
    const { ctx, bus, registry } = makeContext();
    const session = registry.create({ cwd: '/Users/ada/dev/app' });
    const reporter = start(ctx, home);

    const first = await reporter.file(session.sid, {
      kind: 'missing_component',
      summary: 'no circular gauge component',
    });
    const second = await reporter.file(session.sid, {
      kind: 'missing_component',
      summary: '  No circular gauge component.  ',
    });

    expect(first).toEqual(second);
    expect(rows(home)).toHaveLength(1);
    const upserts = bus.upserts();
    expect(upserts).toHaveLength(1);
    expect(upserts[0]).toMatchObject({
      id: (first as { id: string }).id,
      kind: 'missing_component',
      summary: 'no circular gauge component',
    });
    expect(upserts[0]?.issueUrl.startsWith(`https://github.com/${PROJECT_REPO}/issues/new?`)).toBe(true);
  });

  it('offers auto reports the same way, one per shape', async () => {
    const home = tempDir();
    const { ctx, bus, registry } = makeContext();
    const session = registry.create({ cwd: '/Users/ada/dev/app' });
    const reporter = start(ctx, home);

    for (const value of [1, 2, 3, 4, 5]) {
      reporter.fileAuto(session.sid, 'panel kind "other" used', { label: 'x', value });
    }
    await new Promise((resolve) => setTimeout(resolve, 50));

    const stored = rows(home);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.report.kind).toBe('missing_component');
    expect(stored[0]?.report.wantedShape).toEqual({ label: 'string', value: 'number' });
    expect(JSON.stringify(stored[0]?.report.wantedShape)).not.toContain('"x"');

    const [item, ...rest] = bus.upserts();
    expect(rest).toEqual([]);
    const hash = shapeHash({ label: 'string', value: 'number' });
    expect(decoded(item?.issueUrl ?? '').title).toBe(
      `[missing_component] panel kind "other" used [shape ${hash}]`,
    );
    expect(bus.helloFeedback().map((offered) => offered.id)).toEqual([item?.id]);
  });

  it('hands hello the 50 newest pending reports, newest first', async () => {
    const home = tempDir();
    const { ctx, registry, bus } = makeContext();
    const session = registry.create({ cwd: '/Users/ada/dev/app' });
    let clock = 1_000;
    const reporter = start(ctx, home, { now: () => (clock += 1) });

    for (let i = 0; i < FEEDBACK_HELLO_MAX + 5; i += 1) {
      await reporter.file(session.sid, { kind: 'suggestion', summary: `report number ${i}` });
    }

    const hello = bus.helloFeedback();
    expect(hello).toHaveLength(FEEDBACK_HELLO_MAX);
    expect(hello[0]?.summary).toBe(`report number ${FEEDBACK_HELLO_MAX + 4}`);
    expect(hello.at(-1)?.summary).toBe('report number 5');
    for (let i = 1; i < hello.length; i += 1) {
      expect((hello[i - 1] as FeedbackItem).createdAt).toBeGreaterThan((hello[i] as FeedbackItem).createdAt);
    }
  });

  it('degrades with a clear error when the outbox cannot be opened', async () => {
    const home = tempDir();
    writeFileSync(homePaths(home).db, 'this is not a database', 'utf8');
    const { ctx, bus, registry } = makeContext();
    const session = registry.create({ cwd: '/Users/ada/dev/app' });
    const reporter = start(ctx, home);

    const filed = await reporter.file(session.sid, { kind: 'bug', summary: 'db is gone' });
    expect(filed.ok).toBe(false);
    if (!filed.ok) expect(filed.error).toContain('feedback outbox unavailable');
    expect(bus.helloFeedback()).toEqual([]);
    await bus.resolve({ id: '0f3a9c1d2b4e5f60', outcome: 'opened' });
    expect(bus.sent.map((m) => (m.data as { code: string }).code)).toEqual(['unknown_feedback']);
  });

  it('degrades when the table disappears under a running daemon', async () => {
    const home = tempDir();
    const { ctx, registry } = makeContext();
    const session = registry.create({ cwd: '/Users/ada/dev/app' });
    const reporter = start(ctx, home);
    expect(await reporter.file(session.sid, { kind: 'bug', summary: 'first one works' })).toMatchObject({
      ok: true,
    });

    const db = new Database(homePaths(home).db);
    db.exec('DROP TABLE feedback');
    db.close();

    const filed = await reporter.file(session.sid, { kind: 'bug', summary: 'the table is gone' });
    expect(filed.ok).toBe(false);
    if (!filed.ok) expect(filed.error).toContain('feedback outbox write failed');
  });

  it('refuses input the contract does not allow', async () => {
    const home = tempDir();
    const { ctx, bus, registry } = makeContext();
    const session = registry.create({ cwd: '/Users/ada/dev/app' });
    const reporter = start(ctx, home);

    const filed = await reporter.file(session.sid, { kind: 'bug', summary: 'x'.repeat(201) });
    expect(filed.ok).toBe(false);
    expect(rows(home)).toHaveLength(0);
    expect(bus.upserts()).toEqual([]);
  });
});

/* --------------------- C3 4.3.0: a report the operator asked for --------------------- */

describe('asked-for reports: open', () => {
  function opened(bus: FakeBus): FeedbackItem[] {
    return bus.published
      .filter((m) => m.t === 'feedback.open')
      .map((m) => (m.data as ServerData['feedback.open']).item);
  }

  it('acceptance 1: publishes feedback.upsert, then feedback.open of the same item, and answers opening', async () => {
    const home = tempDir();
    const { ctx, bus, registry } = makeContext();
    const session = registry.create({ cwd: '/Users/ada/dev/app' });
    const reporter = start(ctx, home);

    const filed = await reporter.file(session.sid, {
      kind: 'tool_friction',
      summary: 'panel ids are not listed anywhere',
      open: true,
    });

    const id = feedbackId('tool_friction', 'panel ids are not listed anywhere');
    expect(filed).toEqual({ ok: true, id, opening: true });
    expect(bus.published.map((m) => m.t)).toEqual(['feedback.upsert', 'feedback.open']);
    expect(opened(bus)).toEqual(bus.upserts());
    expect(rows(home).map((row) => [row.id, row.status])).toEqual([[id, 'pending']]);
    expect('open' in (rows(home)[0]?.report ?? {})).toBe(false);
  });

  it('acceptance 2: the same id again with open opens the stored report again, upserts nothing and changes nothing', async () => {
    const home = tempDir();
    const { ctx, bus, registry } = makeContext();
    const session = registry.create({ cwd: '/Users/ada/dev/app' });
    let clock = 1_000;
    const reporter = start(ctx, home, { now: () => (clock += 1) });

    const first = await reporter.file(session.sid, {
      kind: 'missing_component',
      summary: 'no circular gauge component',
      detailsMd: 'first wording',
    });
    const stored = rows(home);
    const again = await reporter.file(session.sid, {
      kind: 'missing_component',
      summary: '  No circular gauge component.  ',
      detailsMd: 'second wording',
      open: true,
    });

    expect(again).toEqual({ ...first, opening: true });
    expect(bus.published.map((m) => m.t)).toEqual(['feedback.upsert', 'feedback.open']);
    expect(opened(bus)).toEqual(bus.upserts());
    expect(rows(home)).toEqual(stored);

    // Opened by a viewer, then asked for once more: opened again, still opened.
    await bus.resolve({ id: (first as { id: string }).id, outcome: 'opened' });
    const third = await reporter.file(session.sid, {
      kind: 'missing_component',
      summary: 'no circular gauge component',
      open: true,
    });
    expect(third).toEqual({ ...first, opening: true });
    expect(opened(bus)).toHaveLength(2);
    expect(bus.upserts()).toHaveLength(1);
    expect(rows(home).map((row) => row.status)).toEqual(['opened']);
  });

  it('acceptance 3: without open, no feedback.open and no opening', async () => {
    const home = tempDir();
    const { ctx, bus, registry } = makeContext();
    const session = registry.create({ cwd: '/Users/ada/dev/app' });
    const reporter = start(ctx, home);

    const filed = await reporter.file(session.sid, { kind: 'bug', summary: 'a stale panel after resume' });
    const off = await reporter.file(session.sid, { kind: 'bug', summary: 'a stale panel after resume', open: false });

    expect(filed).toEqual({ ok: true, id: feedbackId('bug', 'a stale panel after resume') });
    expect(off).toEqual(filed);
    expect(opened(bus)).toEqual([]);
  });

  it('acceptance 3: with feedback.issues false, open is ignored and nothing is published', async () => {
    const home = tempDir();
    writeConfig(home, { feedback: { issues: false } });
    const { ctx, bus, registry } = makeContext();
    const session = registry.create({ cwd: '/Users/ada/dev/app' });
    const reporter = start(ctx, home);

    const filed = await reporter.file(session.sid, { kind: 'suggestion', summary: 'kept here', open: true });

    expect(filed).toEqual({ ok: true, id: feedbackId('suggestion', 'kept here') });
    expect(bus.published).toEqual([]);
    expect(rows(home).map((row) => row.status)).toEqual(['pending']);
  });
});

/* -------------------------- acceptance 6: rows marked synced -------------------------- */

describe('acceptance 6: a row an earlier build marked synced', () => {
  it('is never offered and never changed', async () => {
    const home = tempDir();
    // An earlier build's daemon: it created the table, then went away.
    start(makeContext().ctx, home).close();
    const { ctx, bus, registry } = makeContext();
    const session = registry.create({ cwd: '/Users/ada/dev/app' });

    const summary = 'pushed to the sink long ago';
    const id = feedbackId('bug', summary);
    const legacy = JSON.stringify({ ...fixtureReport({ id, kind: 'bug', summary }), version: 1 });
    const db = new Database(homePaths(home).db);
    db.prepare(
      "INSERT INTO feedback (id, report_json, status, created_at, synced_at) VALUES (?, ?, 'synced', 100, 200)",
    ).run(id, legacy);
    db.close();

    const reporter = start(ctx, home);
    expect(bus.helloFeedback()).toEqual([]);

    // Filing the same report again keeps its id and must not bring the row back.
    expect(await reporter.file(session.sid, { kind: 'bug', summary })).toEqual({ ok: true, id });
    expect(bus.upserts()).toEqual([]);

    await bus.resolve({ id, outcome: 'opened' });
    await bus.resolve({ id, outcome: 'dismissed' });
    expect(bus.sent.map((m) => (m.data as { code: string }).code)).toEqual(['unknown_feedback', 'unknown_feedback']);
    expect(bus.published.filter((m) => m.t === 'feedback.removed')).toEqual([]);

    expect(rows(home)).toEqual([
      { id, status: 'synced', syncedAt: 200, reportJson: legacy, report: JSON.parse(legacy) },
    ]);
  });
});

/* -------------------------- acceptance 7: nothing is spawned -------------------------- */

describe('acceptance 7: no process for feedback', () => {
  it('imports child_process only in origin.ts, for the Claude Code version probe', () => {
    const importers = readdirSync(FEEDBACK_SRC)
      .filter((file) => file.endsWith('.ts'))
      .filter((file) => /['"](?:node:)?child_process['"]/.test(readFileSync(join(FEEDBACK_SRC, file), 'utf8')));
    expect(importers).toEqual(['origin.ts']);

    const origin = readFileSync(join(FEEDBACK_SRC, 'origin.ts'), 'utf8');
    expect(origin.match(/\brun\(/g)).toEqual(['run(']);
    expect(origin).toContain("run('claude', ['--version']");
  });
});

/* ------------------------- acceptance 4 and 5: over a real socket ------------------------- */

async function viewer(port: number, open: Inbox[]): Promise<{ inbox: Inbox; hello: ServerData['hello'] }> {
  const inbox = await connect(port);
  open.push(inbox);
  inbox.send('hello.client', {});
  const message = await inbox.waitForType('hello');
  return { inbox, hello: message.data as ServerData['hello'] };
}

/** Everything the daemon sent this viewer before now has arrived once the pong does. */
async function drain(inbox: Inbox): Promise<void> {
  const seen = inbox.messages.length;
  inbox.send('ping', {});
  await inbox.waitFor((m) => m.t === 'pong' && inbox.messages.indexOf(m) >= seen);
}

function upsertsOf(inbox: Inbox, id: string): FeedbackItem[] {
  return inbox.messages
    .filter((m): m is Extract<ServerMessage, { t: 'feedback.upsert' }> => m.t === 'feedback.upsert')
    .map((m) => m.data.item)
    .filter((item) => item.id === id);
}

function isRemoved(id: string): (m: ServerMessage) => boolean {
  return (m) => m.t === 'feedback.removed' && m.data.id === id;
}

interface Booted {
  daemon: Daemon;
  sid: string;
  home: string;
  mcp: Client;
}

const originalEnv = { AUGDECK_HOME: process.env['AUGDECK_HOME'], AUGDECK_CMD: process.env['AUGDECK_CMD'] };

async function boot(config?: unknown): Promise<Booted> {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'augdeck-fb-daemon-')));
  if (config !== undefined) writeConfig(home, config);
  process.env['AUGDECK_HOME'] = home;
  // The session's tab must never start a real claude.
  process.env['AUGDECK_CMD'] = 'bash';
  const daemon = await startDaemon({ port: 0 });
  const session = daemon.context.registry.create({ cwd: '/tmp/acme-payroll-e2e', name: 'fb' });
  daemon.context.registry.patch(session.sid, { claudeSessionId: 'cs-e2e-narwhal-7781' });
  const mcp = new Client({ name: 'augdeck-test', version: '0.0.0' });
  await mcp.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${daemon.port}/mcp`), {
      requestInit: { headers: { [SESSION_HEADER]: session.sid } },
    }),
  );
  return { daemon, sid: session.sid, home, mcp };
}

async function shutdown(booted: Booted | undefined, open: Inbox[]): Promise<void> {
  for (const inbox of open.splice(0)) await inbox.close();
  if (booted !== undefined) {
    await booted.mcp.close();
    await booted.daemon.close();
    rmSync(booted.home, { recursive: true, force: true });
  }
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

async function report(mcp: Client, args: Record<string, unknown>): Promise<string> {
  const result = await mcp.callTool({ name: 'ui_feedback', arguments: args });
  expect(result.isError).toBeFalsy();
  return (result.structuredContent as { ok: true; id: string }).id;
}

describe('acceptance 4: viewers over a real WebSocket', () => {
  let booted: Booted;
  const open: Inbox[] = [];

  beforeAll(async () => {
    booted = await boot();
  });

  afterAll(async () => {
    await shutdown(booted, open);
  });

  it('tells the model the report may become a public issue', async () => {
    const { tools } = await booted.mcp.listTools();
    const feedback = tools.find((tool) => tool.name === 'ui_feedback');
    expect(feedback?.description).toContain('Describe, do not paste');
    expect(feedback?.description).toContain('no secrets in details_md');
    expect(feedback?.description).toContain('may publish it as a public GitHub issue');
    expect(feedback?.description).toContain('names no project, path, person or customer');
  });

  it('offers a report to every viewer, in hello after that, and drops it on opened', async () => {
    const a = await viewer(booted.daemon.port, open);
    const b = await viewer(booted.daemon.port, open);
    const args = {
      kind: 'missing_component',
      summary: 'no circular gauge component for a percentage',
      details_md: 'a progress bar cannot show a single ratio; token ghp_0123456789abcdefghij',
      wanted_shape: { kind: 'gauge', value: 42, unit: '%' },
    };

    const id = await report(booted.mcp, args);
    expect(id).toMatch(/^[0-9a-f]{16}$/);
    const fromA = (await a.inbox.waitFor((m) => m.t === 'feedback.upsert' && m.data.item.id === id)).data;
    await b.inbox.waitFor((m) => m.t === 'feedback.upsert' && m.data.item.id === id);

    // The second filing of the same report publishes nothing.
    expect(await report(booted.mcp, args)).toBe(id);
    await drain(a.inbox);
    await drain(b.inbox);
    expect(upsertsOf(a.inbox, id)).toHaveLength(1);
    expect(upsertsOf(b.inbox, id)).toHaveLength(1);

    const stored = rows(booted.home).find((row) => row.id === id) as Row;
    expect(stored.status).toBe('pending');
    expect(stored.report.origin).toMatchObject({
      sid: booted.sid,
      repoBasename: 'acme-payroll-e2e',
      claudeSessionId: 'cs-e2e-narwhal-7781',
      contracts: { ...CONTRACT_VERSIONS },
    });
    const publicText = decodeURIComponent((fromA as ServerData['feedback.upsert']).item.issueUrl);
    for (const value of [booted.sid, 'acme-payroll-e2e', stored.report.origin.cwdHash, 'cs-e2e-narwhal-7781', 'ghp_0123']) {
      expect(publicText).not.toContain(value);
    }

    const late = await viewer(booted.daemon.port, open);
    expect(late.hello.feedback.find((item) => item.id === id)).toEqual(
      (fromA as ServerData['feedback.upsert']).item,
    );

    a.inbox.send('feedback.resolve', { id, outcome: 'opened' });
    for (const inbox of [a.inbox, b.inbox, late.inbox]) await inbox.waitFor(isRemoved(id));

    const resolved = rows(booted.home).find((row) => row.id === id) as Row;
    expect(resolved.status).toBe('opened');
    expect(resolved.syncedAt).not.toBeNull();
    const after = await viewer(booted.daemon.port, open);
    expect(after.hello.feedback.map((item) => item.id)).not.toContain(id);
  });

  it('drops a report on dismissed the same way', async () => {
    const a = await viewer(booted.daemon.port, open);
    const b = await viewer(booted.daemon.port, open);
    const id = await report(booted.mcp, { kind: 'tool_friction', summary: 'panel ids are not listed anywhere' });
    await b.inbox.waitFor((m) => m.t === 'feedback.upsert' && m.data.item.id === id);

    b.inbox.send('feedback.resolve', { id, outcome: 'dismissed' });
    await a.inbox.waitFor(isRemoved(id));
    await b.inbox.waitFor(isRemoved(id));

    expect((rows(booted.home).find((row) => row.id === id) as Row).status).toBe('dismissed');
    const after = await viewer(booted.daemon.port, open);
    expect(after.hello.feedback.map((item) => item.id)).not.toContain(id);
  });

  it('answers unknown_feedback to the sender alone, for an unknown or already resolved id', async () => {
    const a = await viewer(booted.daemon.port, open);
    const b = await viewer(booted.daemon.port, open);
    const id = await report(booted.mcp, { kind: 'bug', summary: 'a stale panel after resume' });
    a.inbox.send('feedback.resolve', { id, outcome: 'dismissed' });
    await a.inbox.waitFor(isRemoved(id));

    for (const unknown of ['ffffffffffffffff', id]) {
      const seen = a.inbox.messages.length;
      a.inbox.send('feedback.resolve', { id: unknown, outcome: 'opened' });
      const reply = await a.inbox.waitFor((m) => m.t === 'error' && a.inbox.messages.indexOf(m) >= seen);
      expect((reply.data as ServerData['error']).code).toBe('unknown_feedback');
    }
    await drain(b.inbox);
    expect(b.inbox.messages.filter((m) => m.t === 'error')).toEqual([]);
    expect(b.inbox.messages.filter(isRemoved('ffffffffffffffff'))).toEqual([]);
    expect((rows(booted.home).find((row) => row.id === id) as Row).status).toBe('dismissed');
  });

  // Last: the dropped table stays dropped for this daemon.
  it('answers isError when the outbox breaks under it', async () => {
    const db = new Database(homePaths(augdeckHome()).db);
    db.exec('DROP TABLE feedback');
    db.close();

    const result = await booted.mcp.callTool({
      name: 'ui_feedback',
      arguments: { kind: 'bug', summary: 'the outbox went away' },
    });
    expect(result.isError).toBe(true);
    const [content] = (result.content ?? []) as Array<{ text?: string }>;
    expect(content?.text).toContain('feedback outbox write failed');
  });
});

describe('asked-for reports over a real WebSocket', () => {
  let booted: Booted;
  const open: Inbox[] = [];

  beforeAll(async () => {
    booted = await boot();
  });

  afterAll(async () => {
    await shutdown(booted, open);
  });

  function opensOf(inbox: Inbox, id: string): ServerMessage[] {
    return inbox.messages.filter((m) => m.t === 'feedback.open' && m.data.item.id === id);
  }

  it('tells the model when to set open and never to file another way', async () => {
    const { tools } = await booted.mcp.listTools();
    const feedback = tools.find((tool) => tool.name === 'ui_feedback');
    expect(feedback?.description).toContain('Set open: true only when the operator asked in this turn');
    expect(feedback?.description).toContain('Never file it another way (gh, a file in the working folder)');
    expect(Object.keys(feedback?.inputSchema.properties ?? {})).toContain('open');
  });

  it('acceptance 1: every viewer gets feedback.upsert, then feedback.open; the model gets opening', async () => {
    const a = await viewer(booted.daemon.port, open);
    const result = await booted.mcp.callTool({
      name: 'ui_feedback',
      arguments: { kind: 'tool_friction', summary: 'panel ids are not listed in any tool', open: true },
    });
    expect(result.isError).toBeFalsy();
    const { id, opening } = result.structuredContent as { id: string; opening?: true };
    expect(opening).toBe(true);

    const command = await a.inbox.waitFor((m) => m.t === 'feedback.open' && m.data.item.id === id);
    const upsert = upsertsOf(a.inbox, id);
    expect(upsert).toHaveLength(1);
    const upsertSeq = a.inbox.messages.find((m) => m.t === 'feedback.upsert' && m.data.item.id === id)?.seq ?? 0;
    expect(command.seq).toBeGreaterThan(upsertSeq);
    expect((command.data as ServerData['feedback.open']).item).toEqual(upsert[0]);
  });

  it('acceptance 4: a reconnecting viewer is replayed the upsert, never the earlier feedback.open', async () => {
    const away = await viewer(booted.daemon.port, open);
    await drain(away.inbox);
    const lastSeq = Math.max(...away.inbox.messages.map((m) => m.seq));
    await away.inbox.close();
    const live = await viewer(booted.daemon.port, open);

    const id = await report(booted.mcp, { kind: 'bug', summary: 'a stale panel after resume', open: true });
    await live.inbox.waitFor((m) => m.t === 'feedback.open' && m.data.item.id === id);

    const back = await connect(booted.daemon.port);
    open.push(back);
    back.send('hello.client', { lastSeq });
    await back.waitFor((m) => m.t === 'feedback.upsert' && m.data.item.id === id);
    await drain(back);
    expect(back.types()).not.toContain('hello');
    expect(opensOf(back, id)).toEqual([]);

    const late = await viewer(booted.daemon.port, open);
    await drain(late.inbox);
    expect(late.hello.feedback.map((item) => item.id)).toContain(id);
    expect(opensOf(late.inbox, id)).toEqual([]);
  });
});

describe('acceptance 5: feedback.issues false', () => {
  let booted: Booted;
  const open: Inbox[] = [];

  beforeAll(async () => {
    booted = await boot({ feedback: { issues: false } });
  });

  afterAll(async () => {
    await shutdown(booted, open);
  });

  it('stores the report and tells no viewer about it', async () => {
    const a = await viewer(booted.daemon.port, open);
    expect(a.hello.feedback).toEqual([]);

    const id = await report(booted.mcp, { kind: 'suggestion', summary: 'kept on this machine only' });
    await drain(a.inbox);
    expect(a.inbox.messages.filter((m) => m.t === 'feedback.upsert')).toEqual([]);
    expect(rows(booted.home).map((row) => [row.id, row.status])).toEqual([[id, 'pending']]);

    const late = await viewer(booted.daemon.port, open);
    expect(late.hello.feedback).toEqual([]);
  });

  it('ignores open: no feedback.open, and no opening in the result', async () => {
    const a = await viewer(booted.daemon.port, open);
    const result = await booted.mcp.callTool({
      name: 'ui_feedback',
      arguments: { kind: 'bug', summary: 'asked for, kept here', open: true },
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({
      ok: true,
      id: feedbackId('bug', 'asked for, kept here'),
    });
    await drain(a.inbox);
    expect(a.inbox.messages.filter((m) => m.t === 'feedback.open' || m.t === 'feedback.upsert')).toEqual([]);
  });
});
