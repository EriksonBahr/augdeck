import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { clientMessageSchema, serverMessageSchema } from '../src/protocol.js';

type Fixture = {
  dir: 's2c' | 'c2s';
  t: string;
  valid: unknown[];
  invalid: unknown[];
};

const fixturesDir = fileURLToPath(new URL('../fixtures', import.meta.url));

const fixtures = readdirSync(fixturesDir)
  .filter((f) => f.endsWith('.json'))
  .map((file) => ({
    file,
    fixture: JSON.parse(readFileSync(`${fixturesDir}/${file}`, 'utf8')) as Fixture,
  }));

const REQUIRED = [
  'hello',
  'attach',
  'pty.input',
  'session.create',
  'panel.upsert',
  'session.upsert',
  'group.create',
  'group.rename',
  'group.remove',
  'group.upsert',
  'group.removed',
  'session.group',
  'session.archive',
  'session.restore',
  'session.history',
  'session.history.ok',
  'session.live',
  'session.live.ok',
  'glossary.set',
  'feedback.upsert',
  'feedback.removed',
  'feedback.open',
  'feedback.resolve',
  'git.diff',
  'git.diff.ok',
  'review.save',
  'review.send',
  'review.send.ok',
  'canvas.save',
  'canvas.send',
  'canvas.save.ok',
  'canvas.send.ok',
  'canvas.list',
  'canvas.open',
  'canvas.list.ok',
  'canvas.open.ok',
];

describe('golden fixtures', () => {
  it('covers every message required by F01', () => {
    const covered = fixtures.map(({ fixture }) => fixture.t);
    expect([...covered].sort()).toEqual([...REQUIRED].sort());
  });

  for (const { file, fixture } of fixtures) {
    const schema = fixture.dir === 's2c' ? serverMessageSchema : clientMessageSchema;

    it(`${file}: accepts valid messages`, () => {
      expect(fixture.valid.length).toBeGreaterThan(0);
      for (const message of fixture.valid) {
        const result = schema.safeParse(message);
        expect(result.success, JSON.stringify(result.success ? {} : result.error.issues)).toBe(true);
      }
    });

    it(`${file}: rejects invalid messages`, () => {
      expect(fixture.invalid.length).toBeGreaterThan(0);
      for (const message of fixture.invalid) {
        expect(schema.safeParse(message).success).toBe(false);
      }
    });

    it(`${file}: is rejected by the opposite direction`, () => {
      const opposite = fixture.dir === 's2c' ? clientMessageSchema : serverMessageSchema;
      for (const message of fixture.valid) {
        expect(opposite.safeParse(message).success).toBe(false);
      }
    });
  }
});
