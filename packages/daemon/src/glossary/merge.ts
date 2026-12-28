import {
  GLOSSARY_MEANING_MAX,
  GLOSSARY_TERM_MAX,
  GLOSSARY_TERM_MIN,
  GLOSSARY_TERMS_MAX,
  type GlossaryTerm,
} from '@augdeck/shared';

/** `at`: when the term was last declared; the cap drops the lowest. */
export interface HeldTerm extends GlossaryTerm {
  at: number;
}

export type Normalized = { ok: true; terms: GlossaryTerm[] } | { ok: false; error: string };

function oneLine(text: string): string {
  return text.replace(/[\s\p{Cc}]+/gu, ' ').trim();
}

/** C3 `ui_glossary`: normalized first, then held to the limits. One bad term refuses them all. */
export function normalizeTerms(declared: readonly GlossaryTerm[]): Normalized {
  const terms = declared.map(({ term, meaning }) => ({ term: oneLine(term), meaning: oneLine(meaning) }));
  for (const { term, meaning } of terms) {
    const named = `"${term.slice(0, GLOSSARY_TERM_MAX)}"`;
    if (term.length < GLOSSARY_TERM_MIN) {
      return { ok: false, error: `term ${named} is under ${GLOSSARY_TERM_MIN} characters` };
    }
    if (term.length > GLOSSARY_TERM_MAX) {
      return { ok: false, error: `term ${named}... is over ${GLOSSARY_TERM_MAX} characters` };
    }
    if (meaning.length === 0) return { ok: false, error: `the meaning of ${named} is empty` };
    if (meaning.length > GLOSSARY_MEANING_MAX) {
      return { ok: false, error: `the meaning of ${named} is over ${GLOSSARY_MEANING_MAX} characters` };
    }
  }
  return { ok: true, terms };
}

/** A term declared again takes the new spelling and meaning and keeps its place. */
export function mergeTerms(
  held: readonly HeldTerm[],
  declared: readonly GlossaryTerm[],
  at: number,
): HeldTerm[] {
  const byKey = new Map(held.map((entry) => [entry.term.toLowerCase(), entry]));
  for (const { term, meaning } of declared) byKey.set(term.toLowerCase(), { term, meaning, at });
  const merged = [...byKey.values()];
  const excess = merged.length - GLOSSARY_TERMS_MAX;
  if (excess <= 0) return merged;
  const leaving = new Set([...merged].sort((a, b) => a.at - b.at).slice(0, excess));
  return merged.filter((entry) => !leaving.has(entry));
}

/** As a viewer sees them: `at` does not count. */
export function sameTerms(a: readonly GlossaryTerm[], b: readonly GlossaryTerm[]): boolean {
  return (
    a.length === b.length &&
    a.every((entry, i) => entry.term === b[i]?.term && entry.meaning === b[i]?.meaning)
  );
}
