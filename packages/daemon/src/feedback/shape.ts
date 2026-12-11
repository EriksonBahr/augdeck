import { createHash } from 'node:crypto';

const MAX_DEPTH = 4;
const MAX_KEYS = 40;

/**
 * Keys and types, never values: a shape is the evidence the aggregator needs, and the values
 * belong to the operator's project.
 */
export function shapeOf(value: unknown, depth = 0): unknown {
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    if (depth >= MAX_DEPTH) return 'array';
    return value.length === 0 ? [] : [shapeOf(value[0], depth + 1)];
  }
  if (typeof value === 'object') {
    if (depth >= MAX_DEPTH) return 'object';
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value).slice(0, MAX_KEYS)) {
      out[key] = shapeOf(item, depth + 1);
    }
    return out;
  }
  return typeof value;
}

/** Stable across machines: key order must not change the hash. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`);
  return `{${entries.join(',')}}`;
}

export function shapeHash(shape: unknown): string {
  return createHash('sha256').update(canonicalJson(shape)).digest('hex').slice(0, 8);
}
