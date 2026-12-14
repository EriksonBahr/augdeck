import { describe, expect, it } from 'vitest';
import { CANVAS_BODY_MAX, CANVAS_TRAIL_MAX, canvasCommentSchema } from '@augdeck/shared';
import { addStep, clip, makeComment, STEP_MAX, stepText } from '../../../src/panels/kinds/canvas/comments';

describe('comments · trail', () => {
  it('names each step as C1 reads it', () => {
    expect(stepText({ kind: 'click', text: 'Add to cart' })).toBe('click "Add to cart"');
    expect(stepText({ kind: 'open', board: 'pay' })).toBe('open board "pay"');
    expect(stepText({ kind: 'restart', board: 'cart' })).toBe('board "cart" restarted');
    expect(stepText({ kind: 'knob', name: 'state', value: 'full' })).toBe('set state=full');
  });

  it('keeps the last steps only, each one line of at most 120 characters', () => {
    let trail: string[] = [];
    for (let i = 0; i < CANVAS_TRAIL_MAX + 3; i += 1) trail = addStep(trail, { kind: 'click', text: `b${i}` });
    expect(trail).toHaveLength(CANVAS_TRAIL_MAX);
    expect(trail[0]).toBe('click "b3"');
    expect(trail.at(-1)).toBe(`click "b${CANVAS_TRAIL_MAX + 2}"`);

    const long = addStep([], { kind: 'click', text: `two\nlines ${'x'.repeat(300)}` }).at(-1) ?? '';
    expect(long.length).toBe(STEP_MAX);
    expect(long.startsWith('click "two lines x')).toBe(true);
  });

  it('a step whose text folds to nothing says what was clicked anyway', () => {
    expect(addStep([], { kind: 'click', text: ' \n ' })).toEqual(['click ""']);
  });
});

describe('comments · a comment', () => {
  it('carries board, element, knobs and the last steps, and is a valid CanvasComment', () => {
    const trail = Array.from({ length: 12 }, (_, i) => `click "s${i}"`);
    const comment = makeComment({
      board: 'pay',
      target: { tag: '<button id="pay">', text: 'Pay now' },
      body: '  Make this green.  ',
      knobs: { theme: 'dark', state: 'full' },
      trail,
    });
    expect(comment).toEqual({
      board: 'pay',
      target: { tag: '<button id="pay">', text: 'Pay now' },
      body: 'Make this green.',
      knobs: { theme: 'dark', state: 'full' },
      trail: trail.slice(-CANVAS_TRAIL_MAX),
    });
    expect(canvasCommentSchema.safeParse(comment).success).toBe(true);
  });

  it('the whole board, no knobs and no trail leave those keys out', () => {
    expect(makeComment({ board: 'cart', target: null, body: 'Too busy.', knobs: {}, trail: [] })).toEqual({
      board: 'cart',
      body: 'Too busy.',
    });
    expect(makeComment({ board: 'cart', target: { tag: '<p>', text: '' }, body: 'x', knobs: {}, trail: [] })).toEqual({
      board: 'cart',
      target: { tag: '<p>' },
      body: 'x',
    });
  });

  it('an empty or oversized body, or a board name out of 1..200, is no comment', () => {
    const base = { board: 'cart', target: null, knobs: {}, trail: [] };
    expect(makeComment({ ...base, body: '   ' })).toBeNull();
    expect(makeComment({ ...base, body: 'x'.repeat(CANVAS_BODY_MAX + 1) })).toBeNull();
    expect(makeComment({ ...base, board: '', body: 'x' })).toBeNull();
    expect(makeComment({ ...base, board: 'x'.repeat(201), body: 'x' })).toBeNull();
    expect(makeComment({ ...base, board: 'errors/01-declined.html', body: 'x' })?.board).toBe('errors/01-declined.html');
  });

  it('clip folds whitespace into one line and cuts', () => {
    expect(clip('  a\n\tb   c ', 120)).toBe('a b c');
    expect(clip('abcdef', 3)).toBe('abc');
  });
});
