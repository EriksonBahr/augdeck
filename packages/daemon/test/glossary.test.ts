import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { augdeckHome, homePaths, type GlossaryTerm, type SessionGlossary } from '@augdeck/shared';
import { attachGlossary, currentGlossary } from '../src/glossary/index.js';
import { mergeTerms, normalizeTerms, sameTerms } from '../src/glossary/merge.js';
import { log } from '../src/log.js';
import { startDaemon, type Daemon } from '../src/server.js';
import { connect, startBus, TEST_VERSION, type Harness, type Inbox } from './harness.js';

const closers: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
  vi.restoreAllMocks();
});

const term = (name: string, meaning = `what ${name} is`): GlossaryTerm => ({ term: name, meaning });
const numbered = (from: number, to: number): GlossaryTerm[] =>
  Array.from({ length: to - from + 1 }, (_, i) => term(`gap ${from + i}`));

const glossaryFile = (sid: string): string => homePaths(augdeckHome()).glossaryJson(sid);

function declare(sid: string, ...terms: GlossaryTerm[]) {
  const glossary = currentGlossary();
  if (glossary === null) throw new Error('no glossary attached');
  return glossary.declare(sid, terms);
}

async function client(port: number): Promise<Inbox> {
  const inbox = await connect(port);
  closers.push(() => inbox.close());
  return inbox;
}

async function helloGlossaries(port: number): Promise<SessionGlossary[]> {
  const inbox = await client(port);
  inbox.send('hello.client', {});
  const hello = await inbox.waitForType('hello');
  if (hello.t !== 'hello') throw new Error('not a hello');
  return hello.data.glossaries;
}

describe('normalizeTerms', () => {
  it('trims and turns every run of whitespace or control characters into one space', () => {
    expect(
      normalizeTerms([{ term: '\u0007 gap\n\t 1 ', meaning: ' The retry\r\nhas\u0000\u001b\u0085no limit. ' }]),
    ).toEqual({ ok: true, terms: [{ term: 'gap 1', meaning: 'The retry has no limit.' }] });
  });

  it('holds the normalized string to the limits, not the one sent', () => {
    expect(normalizeTerms([term(`gap${' '.repeat(90)}1`, `a${'\n'.repeat(400)}b`)])).toEqual({
      ok: true,
      terms: [{ term: 'gap 1', meaning: 'a b' }],
    });
    expect(normalizeTerms([term('x'.repeat(60), 'y'.repeat(240))]).ok).toBe(true);
  });

  it('refuses the whole call for one bad term, naming the term or the limit', () => {
    const error = (bad: GlossaryTerm): string => {
      const result = normalizeTerms([term('gap 1'), bad]);
      return result.ok ? 'accepted' : result.error;
    };
    expect(error(term('  P\n'))).toBe('term "P" is under 2 characters');
    expect(error(term(' '))).toBe('term "" is under 2 characters');
    expect(error(term('x'.repeat(61)))).toBe(`term "${'x'.repeat(60)}"... is over 60 characters`);
    expect(error(term('gap 2', '\n'))).toBe('the meaning of "gap 2" is empty');
    expect(error(term('gap 2', 'y'.repeat(241)))).toBe('the meaning of "gap 2" is over 240 characters');
  });
});

describe('mergeTerms', () => {
  it('merges without case: the new spelling and meaning, the old place', () => {
    const held = mergeTerms([], [term('Fase Única', 'old'), term('gap 1')], 1);
    expect(mergeTerms(held, [term('gap 2'), term('FASE ÚNICA', 'new')], 2)).toEqual([
      { term: 'FASE ÚNICA', meaning: 'new', at: 2 },
      { ...term('gap 1'), at: 1 },
      { ...term('gap 2'), at: 2 },
    ]);
  });

  it('keeps the last of two spellings sent in one call', () => {
    expect(mergeTerms([], [term('gap 1', 'first'), term('Gap 1', 'second')], 1)).toEqual([
      { term: 'Gap 1', meaning: 'second', at: 1 },
    ]);
  });

  it('keeps 100, dropping the ones declared or redeclared longest ago', () => {
    let held = mergeTerms([], numbered(1, 1), 1);
    held = mergeTerms(held, numbered(2, 100), 2);
    expect(held).toHaveLength(100);
    // Said again with nothing new, which still makes it recent.
    held = mergeTerms(held, numbered(1, 1), 3);
    held = mergeTerms(held, numbered(101, 102), 4);
    expect(held.map((entry) => entry.term)).toEqual(
      ['gap 1', ...numbered(4, 102).map((entry) => entry.term)],
    );
  });

  it('tells a list a viewer would see as new from one it already has', () => {
    const held = mergeTerms([], [term('gap 1')], 1);
    expect(sameTerms(held, mergeTerms(held, [term('gap 1')], 2))).toBe(true);
    expect(sameTerms(held, mergeTerms(held, [term('Gap 1', 'what gap 1 is')], 2))).toBe(false);
    expect(sameTerms(held, mergeTerms(held, [term('gap 1', 'other')], 2))).toBe(false);
    expect(sameTerms(held, mergeTerms(held, [term('gap 2')], 2))).toBe(false);
  });
});

describe('on the wire', () => {
  async function attached(): Promise<Harness> {
    const harness = await startBus();
    closers.push(() => harness.close());
    const { bus, pty, registry } = harness;
    const glossary = attachGlossary({ log, bus, pty, registry, version: TEST_VERSION });
    closers.push(() => glossary.close());
    return harness;
  }

  it('sends the whole list after each merge, and nothing when nothing changed', async () => {
    const { registry, bus, port } = await attached();
    const { sid } = registry.create({ cwd: tmpdir() });
    const inbox = await client(port);

    expect(declare(sid, term('gap 1'))).toEqual({ ok: true, known: 1 });
    expect(declare(sid, term('gap 1'))).toEqual({ ok: true, known: 1 });
    expect(declare(sid, term('g')).ok).toBe(false);
    expect(declare(sid, term('gap 2'))).toEqual({ ok: true, known: 2 });
    bus.publish('session.removed', { sid: 's_last' });
    await inbox.waitForType('session.removed');

    expect(inbox.invalid).toEqual([]);
    expect(inbox.messages.filter((m) => m.t === 'glossary.set').map((m) => m.data)).toEqual([
      { sid, terms: [term('gap 1')] },
      { sid, terms: [term('gap 1'), term('gap 2')] },
    ]);
  });

  it('puts in hello every session that holds a term, archived ones included, and no other', async () => {
    const { registry, port } = await attached();
    const { sid } = registry.create({ cwd: tmpdir() });
    const archived = registry.create({ cwd: tmpdir() }).sid;
    registry.create({ cwd: tmpdir() });
    declare(sid, term('gap 1'));
    declare(archived, term('gap 2'));
    registry.patch(archived, { archivedAt: 1 });
    expect(await helloGlossaries(port)).toEqual([
      { sid, terms: [term('gap 1')] },
      { sid: archived, terms: [term('gap 2')] },
    ]);
  });

  it('answers no glossary once closed', async () => {
    const { bus, pty, registry } = await attached();
    attachGlossary({ log, bus, pty, registry, version: TEST_VERSION }).close();
    expect(currentGlossary()).toBeNull();
  });
});

describe('across daemons on one home', () => {
  async function daemon(): Promise<Daemon> {
    const started = await startDaemon({ port: 0 });
    closers.push(() => started.close());
    return started;
  }
  const newSession = ({ context }: Daemon): string =>
    context.registry.create({ cwd: tmpdir(), asleep: true }).sid;

  it('reads back what the last one wrote, and merges into it', async () => {
    const first = await daemon();
    const sid = newSession(first);
    declare(sid, term('gap 1'), term('gap 2'));
    expect(JSON.parse(readFileSync(glossaryFile(sid), 'utf8'))).toEqual({
      v: 1,
      terms: [
        { ...term('gap 1'), at: expect.any(Number) },
        { ...term('gap 2'), at: expect.any(Number) },
      ],
    });
    expect(existsSync(`${glossaryFile(sid)}.tmp`)).toBe(false);
    await first.close();

    const second = await daemon();
    expect(await helloGlossaries(second.port)).toEqual([{ sid, terms: [term('gap 1'), term('gap 2')] }]);
    expect(declare(sid, term('gap 3'))).toEqual({ ok: true, known: 3 });
  });

  it.each([
    ['is not JSON', '{ "v": 1, "terms": ['],
    ['holds a term past the limits', JSON.stringify({ v: 1, terms: [{ term: 'g', meaning: '', at: 1 }] })],
    ['has another version', JSON.stringify({ v: 2, terms: [] })],
  ])('reads a file that %s as an empty glossary, and logs it', async (_, content) => {
    const first = await daemon();
    const sid = newSession(first);
    await first.close();
    mkdirSync(dirname(glossaryFile(sid)), { recursive: true });
    writeFileSync(glossaryFile(sid), content);

    const warn = vi.spyOn(log, 'warn');
    const second = await daemon();
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ sid }), expect.stringContaining('glossary'));
    const listed = await helloGlossaries(second.port);
    expect(listed.map((entry) => entry.sid)).not.toContain(sid);
    expect(declare(sid, term('gap 1'))).toEqual({ ok: true, known: 1 });
    expect(JSON.parse(readFileSync(glossaryFile(sid), 'utf8')).terms).toHaveLength(1);
  });

  it('gives a viewer the terms of an archived session before its restore', async () => {
    const first = await daemon();
    const sid = newSession(first);
    declare(sid, term('gap 1'));
    first.context.registry.patch(sid, { archivedAt: 1 });
    await first.close();

    const inbox = await client((await daemon()).port);
    inbox.send('hello.client', {});
    const hello = await inbox.waitForType('hello');
    if (hello.t !== 'hello') throw new Error('not a hello');
    expect(hello.data.sessions.map((session) => session.sid)).not.toContain(sid);
    expect(hello.data.glossaries).toContainEqual({ sid, terms: [term('gap 1')] });

    inbox.send('session.restore', { sid });
    const restored = await inbox.waitFor((m) => m.t === 'session.upsert' && m.data.session.sid === sid);
    expect(restored.t === 'session.upsert' && restored.data.session.archivedAt).toBeUndefined();
    expect(inbox.types()).not.toContain('glossary.set');
  });

  it('forgets a removed session, whose file leaves with its directory', async () => {
    const { context, port } = await daemon();
    const sid = context.registry.create({ cwd: tmpdir(), asleep: true }).sid;
    declare(sid, term('gap 1'));
    expect(existsSync(glossaryFile(sid))).toBe(true);
    context.registry.remove(sid);
    expect(existsSync(glossaryFile(sid))).toBe(false);
    expect((await helloGlossaries(port)).map((entry) => entry.sid)).not.toContain(sid);
  });
});
