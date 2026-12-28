import type { GlossaryTerm } from '@augdeck/shared';
import type { DaemonContext, Disposable } from '../seams.js';
import { readTerms, writeTerms } from './file.js';
import { mergeTerms, normalizeTerms, sameTerms, type HeldTerm } from './merge.js';

export type DeclareResult = { ok: true; known: number } | { ok: false; error: string };

export interface Glossary {
  /** `sid` is a session the registry holds; `known` counts its terms after the merge. */
  declare(sid: string, terms: readonly GlossaryTerm[]): DeclareResult;
}

let current: Glossary | null = null;

/** Seam: `server.ts` starts it after persistence, `mcp/tools.ts` reaches it by `currentGlossary()`. */
export function attachGlossary(ctx: DaemonContext): Disposable {
  const held = new Map<string, HeldTerm[]>();
  for (const { sid } of ctx.registry.list()) {
    const terms = readTerms(sid);
    if (terms.length > 0) held.set(sid, terms);
  }

  ctx.bus.snapshotProvider('glossaries', () =>
    ctx.registry.list().flatMap(({ sid, archivedAt }) => {
      const terms = held.get(sid);
      return terms === undefined || archivedAt !== undefined ? [] : [{ sid, terms: onWire(terms) }];
    }),
  );
  ctx.registry.onRemoved((sid) => held.delete(sid));

  const glossary: Glossary = {
    declare(sid, declared) {
      const normalized = normalizeTerms(declared);
      if (!normalized.ok) return normalized;
      const before = held.get(sid) ?? [];
      const terms = mergeTerms(before, normalized.terms, Date.now());
      held.set(sid, terms);
      writeTerms(sid, terms);
      if (!sameTerms(before, terms)) ctx.bus.publish('glossary.set', { sid, terms: onWire(terms) });
      return { ok: true, known: terms.length };
    },
  };
  current = glossary;
  return {
    close: () => {
      if (current === glossary) current = null;
    },
  };
}

export function currentGlossary(): Glossary | null {
  return current;
}

function onWire(terms: readonly HeldTerm[]): GlossaryTerm[] {
  return terms.map(({ term, meaning }) => ({ term, meaning }));
}
