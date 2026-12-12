export const MRU_LIMIT = 32;

/** Most recent first. */
export function pushMru(stack: readonly string[], sid: string): string[] {
  return [sid, ...stack.filter((s) => s !== sid)].slice(0, MRU_LIMIT);
}

export function dropMru(stack: readonly string[], sid: string): string[] {
  return stack.filter((s) => s !== sid);
}

/** `leader+space`: the tab used before the current one. */
export function alternateSid(stack: readonly string[], known: readonly string[]): string | undefined {
  return stack.slice(1).find((sid) => known.includes(sid));
}

/** A group tab's target (C6 4.0.0): its most recently used member, else its first. */
export function lastUsedOf(stack: readonly string[], members: readonly string[]): string | undefined {
  return stack.find((sid) => members.includes(sid)) ?? members[0];
}

/** `ctrl+tab` / `ctrl+shift+tab`: walk the MRU stack, wrapping. */
export function cycleMru(
  stack: readonly string[],
  current: string | null,
  delta: number,
): string | undefined {
  if (stack.length === 0) return undefined;
  const from = current === null ? -1 : stack.indexOf(current);
  return from < 0 ? stack[0] : stack[wrap(from + delta, stack.length)];
}

function wrap(index: number, length: number): number {
  return ((index % length) + length) % length;
}

/** `leader+n` / `leader+p`: the given order, wrapping. */
export function stepOrder(
  order: readonly string[],
  current: string | null,
  delta: number,
): string | undefined {
  if (order.length === 0) return undefined;
  const from = current === null ? -1 : order.indexOf(current);
  return from < 0 ? order[0] : order[wrap(from + delta, order.length)];
}
