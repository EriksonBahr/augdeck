// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { blockAround, createMatcher, type Row } from '../../src/glossary/match';

const WIDE = /[\u3000-\u9fff\uff00-\uff60]|\p{Emoji_Presentation}/u;

/** A row as the buffer gives it: one column a character, two for a wide one. */
function row(text: string, wrapped = false): Row {
  const columns: number[] = [];
  let x = 0;
  for (const char of text) {
    for (let i = 0; i < char.length; i += 1) columns.push(x);
    x += WIDE.test(char) ? 2 : 1;
  }
  return { text, columns: [...columns, x], wrapped };
}

/** `term@row:col+width` for each mark, in reading order. */
function find(terms: string[], ...rows: Array<string | Row>): string[] {
  const match = createMatcher(terms.map((term) => ({ term, meaning: `about ${term}` })));
  return match(rows.map((r) => (typeof r === 'string' ? row(r) : r)))
    .sort((a, b) => a.row - b.row || a.col - b.col)
    .map((m) => `${m.term.term}@${m.row}:${m.col}+${m.width}`);
}

describe('F49 · a label in one row', () => {
  it('marks every occurrence, whatever its case', () => {
    expect(find(['gap 1'], 'Gap 1 first, then GAP 1 and gap 1.')).toEqual([
      'gap 1@0:0+5',
      'gap 1@0:18+5',
      'gap 1@0:28+5',
    ]);
    expect(find(['Opção B'], 'a OPÇÃO B vence')).toEqual(['Opção B@0:2+7']);
  });

  it('marks whole labels only', () => {
    expect(find(['gap 1'], 'gap 12, stopgap 1, gap 1a')).toEqual([]);
    expect(find(['fase'], 'fases, fasé, énfase, fase')).toEqual(['fase@0:21+4']);
    expect(find(['fas'], 'fasé', 'éfas')).toEqual([]);
    expect(find(['cafe'], 'cafe\u0301')).toEqual([]);
    expect(find(['P2'], '٣P2 P2٣ (P2) "P2", P2-P4')).toEqual(['P2@0:9+2', 'P2@0:14+2', 'P2@0:19+2']);
  });

  it('reads a term as text, not as a pattern', () => {
    expect(find(['a.c', '[x] (y)*'], 'abc a.c and [x] (y)* here')).toEqual(['a.c@0:4+3', '[x] (y)*@0:12+8']);
  });

  it('gives an overlap to the longest term, wherever it starts', () => {
    expect(find(['gap', 'gap 1'], 'gap 1 and gap 2')).toEqual(['gap 1@0:0+5', 'gap@0:10+3']);
    expect(find(['gap 1', '1 follow-up'], 'gap 1 follow-up')).toEqual(['1 follow-up@0:4+11']);
    expect(find(['gap', 'gap 1', '1 follow-up'], 'gap 1 follow-up')).toEqual(['gap@0:0+3', '1 follow-up@0:4+11']);
  });

  it('places a mark by the cells before it, not by the characters', () => {
    expect(find(['gap 1'], '日本 gap 1')).toEqual(['gap 1@0:5+5']);
    expect(find(['gap 1'], '🚀 gap 1')).toEqual(['gap 1@0:3+5']);
    expect(find(['第一'], 'a 第一 b')).toEqual(['第一@0:2+4']);
    expect(find(['案 A'], 'x 案 A')).toEqual(['案 A@0:2+4']);
  });

  it('finds nothing without terms', () => {
    expect(find([], 'gap 1')).toEqual([]);
  });
});

describe('F49 · a label over two rows', () => {
  it('continues over a soft wrap, with nothing in between', () => {
    expect(find(['phase 2'], 'the pha', row('se 2 is', true))).toEqual(['phase 2@0:4+3', 'phase 2@1:0+4']);
    expect(find(['phase 2'], 'the phase ', row('2 is', true))).toEqual(['phase 2@0:4+6', 'phase 2@1:0+1']);
    expect(find(['phase'], 'meta', row('phase', true))).toEqual([]);
  });

  it('reads a break the TUI made, and the indent after it, as one space', () => {
    expect(find(['gap 1'], '⏺ closes the gap', '  1 before the rest')).toEqual(['gap 1@0:13+3', 'gap 1@1:2+1']);
    expect(find(['gap 1'], 'closes the gap   ', '1 before')).toEqual(['gap 1@0:11+3', 'gap 1@1:0+1']);
    expect(find(['the first level'], 'on the', '  first', '  level')).toEqual([
      'the first level@0:3+3',
      'the first level@1:2+5',
      'the first level@2:2+5',
    ]);
  });

  it('does not join a word a break splits, nor text over a blank row', () => {
    expect(find(['phase'], 'the pha', '  se')).toEqual([]);
    expect(find(['gap 1'], 'the gap', '   ', '1 is')).toEqual([]);
    expect(find(['gap 1'], 'the gap', row(' ', true), '1 is')).toEqual([]);
  });
});

describe('F49 · the rows a change can reach', () => {
  const rows = ['a', 'b', '', 'c', 'd', '  ', 'e'].map((text) => row(text));

  it('runs to the blank rows around it', () => {
    expect(blockAround(rows, 4, 4)).toEqual({ start: 3, end: 4 });
    expect(blockAround(rows, 0, 0)).toEqual({ start: 0, end: 1 });
    expect(blockAround(rows, 6, 6)).toEqual({ start: 6, end: 6 });
  });

  it('takes both sides of a row that became blank', () => {
    expect(blockAround(rows, 2, 2)).toEqual({ start: 0, end: 4 });
  });
});
