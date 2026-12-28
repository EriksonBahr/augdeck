import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { augdeckHome, GLOSSARY_TERMS_MAX, glossaryTermSchema, homePaths } from '@augdeck/shared';
import { log } from '../log.js';
import type { HeldTerm } from './merge.js';

/** C5 `sessions/<sid>/glossary.json`. */
const fileSchema = z.object({
  v: z.literal(1),
  terms: z
    .array(glossaryTermSchema.extend({ at: z.number().int().nonnegative() }))
    .max(GLOSSARY_TERMS_MAX),
});

export function readTerms(sid: string): HeldTerm[] {
  let raw: string;
  try {
    raw = readFileSync(homePaths(augdeckHome()).glossaryJson(sid), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log.warn({ err, sid }, 'glossary read failed');
    return [];
  }
  try {
    return fileSchema.parse(JSON.parse(raw)).terms;
  } catch (err) {
    log.warn({ err, sid }, 'glossary file does not parse; starting an empty one');
    return [];
  }
}

export function writeTerms(sid: string, terms: readonly HeldTerm[]): void {
  const path = homePaths(augdeckHome()).glossaryJson(sid);
  const tmp = `${path}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(tmp, JSON.stringify({ v: 1, terms }), 'utf8');
    renameSync(tmp, path);
  } catch (err) {
    log.warn({ err, sid }, 'glossary write failed');
  }
}
