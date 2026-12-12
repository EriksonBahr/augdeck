import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const E2E_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = resolve(E2E_DIR, '..');
const FEATURES = join(E2E_DIR, 'features');
const LOCAL_RULES = join(E2E_DIR, 'CLAUDE.md');
const TESTING_DOC = join(REPO_ROOT, 'docs', '03-TESTING.md');

/** Rows of the first markdown table under `heading`, as arrays of trimmed cells. */
function table(markdown, heading) {
  const lines = markdown.split('\n');
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start < 0) throw new Error(`no "${heading}" section`);
  const rows = [];
  let inTable = false;
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6} /.test(line)) break;
    if (!line.trim().startsWith('|')) {
      if (inTable) break;
      continue;
    }
    inTable = true;
    const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
    if (cells.every((cell) => /^:?-+:?$/.test(cell))) continue;
    rows.push(cells);
  }
  return rows.slice(1);
}

const tagsIn = (text) => text.match(/@[a-z][a-z0-9-]*/g) ?? [];

/** The tag vocabulary: `## Tags` in e2e/CLAUDE.md, with each tag's kind. */
export function vocabulary() {
  const rows = table(readFileSync(LOCAL_RULES, 'utf8'), '## Tags');
  const kinds = new Map();
  for (const [tagCell, kind] of rows) {
    for (const tag of tagsIn(tagCell)) kinds.set(tag, kind);
  }
  return kinds;
}

/** `## Impact` rows from a file: what changed -> the tags to run. */
export function impact(file) {
  return table(readFileSync(file, 'utf8'), '## Impact').map(([changed, run]) => ({ changed, tags: tagsIn(run) }));
}

function featureFiles(dir = FEATURES) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...featureFiles(path));
    else if (entry.name.endsWith('.feature')) out.push(path);
  }
  return out.sort();
}

/**
 * Every scenario with the tags it inherits. Gherkin tag lines attach to the next Feature, Rule,
 * Scenario, Scenario Outline or Examples keyword.
 */
export function scenarios() {
  const out = [];
  for (const file of featureFiles()) {
    const lines = readFileSync(file, 'utf8').split('\n');
    let pending = [];
    let feature = [];
    let rule = [];
    let current = null;
    lines.forEach((raw, index) => {
      const line = raw.trim();
      if (line.startsWith('@')) {
        pending.push(...line.split(/\s+/).filter((t) => t.startsWith('@')));
        return;
      }
      const keyword = /^(Feature|Rule|Scenario Outline|Scenario Template|Scenario|Example|Examples|Scenarios):/.exec(line);
      if (keyword === null) {
        if (current === null || current.stepped || line === '' || line.startsWith('#')) return;
        if (/^(Given|When|Then|And|But|\*)\s/.test(line)) current.stepped = true;
        else current.description.push(line);
        return;
      }
      const tags = pending;
      pending = [];
      switch (keyword[1]) {
        case 'Feature':
          feature = tags;
          rule = [];
          current = null;
          return;
        case 'Rule':
          rule = tags;
          current = null;
          return;
        case 'Examples':
        case 'Scenarios':
          if (current !== null) current.tags.push(...tags);
          return;
        default:
          current = {
            file: relative(E2E_DIR, file),
            line: index + 1,
            name: line.slice(line.indexOf(':') + 1).trim(),
            tags: [...feature, ...rule, ...tags],
            description: [],
            stepped: false,
          };
          out.push(current);
      }
    });
  }
  return out;
}

/** Problems with the tags; empty when every scenario is tagged by the rules in e2e/CLAUDE.md. */
export function problems() {
  const found = [];
  const kinds = vocabulary();
  const areas = [...kinds].filter(([, kind]) => kind === 'area').map(([tag]) => tag);
  if (areas.length === 0) found.push('e2e/CLAUDE.md: the Tags table names no area tag');

  const localImpact = impact(LOCAL_RULES);
  const docImpact = impact(TESTING_DOC);
  const flat = (rows) => JSON.stringify(rows);
  if (flat(localImpact) !== flat(docImpact)) {
    found.push('the Impact tables of e2e/CLAUDE.md and docs/03-TESTING.md differ');
  }
  const reached = new Set();
  for (const row of localImpact) {
    for (const tag of row.tags) {
      reached.add(tag);
      if (!kinds.has(tag)) found.push(`Impact row "${row.changed}" names ${tag}, missing from the Tags table`);
    }
  }
  for (const area of areas) {
    if (!reached.has(area)) found.push(`${area} is an area no Impact row runs`);
  }

  for (const scenario of scenarios()) {
    const where = `${scenario.file}:${scenario.line} "${scenario.name}"`;
    const unknown = scenario.tags.filter((tag) => !kinds.has(tag));
    if (unknown.length > 0) found.push(`${where} uses ${unknown.join(' ')}, missing from the Tags table`);
    if (!scenario.tags.some((tag) => kinds.get(tag) === 'area')) found.push(`${where} has no area tag`);
    if (scenario.tags.includes('@fixme') && !scenario.description.some((text) => text.startsWith('Known bug:'))) {
      found.push(`${where} is @fixme without a "Known bug:" line naming what it waits for`);
    }
  }
  return found;
}

/** Scenarios skipped until a product fix lands, with the bug each one names. */
export function knownBugs() {
  return scenarios()
    .filter((scenario) => scenario.tags.includes('@fixme'))
    .map((scenario) => ({
      where: `${scenario.file}:${scenario.line}`,
      name: scenario.name,
      bug: scenario.description.find((text) => text.startsWith('Known bug:')),
    }));
}
