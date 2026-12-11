import { describe, expect, it } from 'vitest';
import {
  MRU_LIMIT,
  alternateSid,
  cycleMru,
  dropMru,
  pushMru,
  stepOrder,
} from '../../src/shell/mru';

describe('mru stack', () => {
  it('keeps the most recent first without duplicates', () => {
    let stack = pushMru([], 'a');
    stack = pushMru(stack, 'b');
    stack = pushMru(stack, 'c');
    expect(stack).toEqual(['c', 'b', 'a']);
    expect(pushMru(stack, 'a')).toEqual(['a', 'c', 'b']);
  });

  it('caps its length', () => {
    const stack = Array.from({ length: MRU_LIMIT + 5 }, (_, i) => `s${i}`).reduce(
      (acc: string[], sid) => pushMru(acc, sid),
      [],
    );
    expect(stack).toHaveLength(MRU_LIMIT);
  });

  it('drops closed sessions', () => {
    expect(dropMru(['c', 'b', 'a'], 'b')).toEqual(['c', 'a']);
  });

  it('alternates with the last used known session', () => {
    expect(alternateSid(['c', 'b', 'a'], ['a', 'b', 'c'])).toBe('b');
    expect(alternateSid(['c', 'b', 'a'], ['a', 'c'])).toBe('a');
    expect(alternateSid(['c'], ['c'])).toBeUndefined();
  });

  it('cycles the stack in both directions, wrapping', () => {
    const stack = ['c', 'b', 'a'];
    expect(cycleMru(stack, 'c', 1)).toBe('b');
    expect(cycleMru(stack, 'a', 1)).toBe('c');
    expect(cycleMru(stack, 'c', -1)).toBe('a');
    expect(cycleMru([], 'c', 1)).toBeUndefined();
  });
});

describe('creation order', () => {
  it('steps next/previous with wrap-around', () => {
    const order = ['a', 'b', 'c'];
    expect(stepOrder(order, 'a', 1)).toBe('b');
    expect(stepOrder(order, 'c', 1)).toBe('a');
    expect(stepOrder(order, 'a', -1)).toBe('c');
    expect(stepOrder(order, null, 1)).toBe('a');
    expect(stepOrder([], null, 1)).toBeUndefined();
  });
});
