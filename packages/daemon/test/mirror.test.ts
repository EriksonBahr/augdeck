import headless from '@xterm/headless';
import serializeAddon from '@xterm/addon-serialize';
import type { IBuffer, Terminal } from '@xterm/headless';
import type { SerializeAddon } from '@xterm/addon-serialize';
import { describe, expect, it } from 'vitest';
import { HEADLESS_SCROLLBACK } from '@augdeck/shared';
import { Mirror } from '../src/pty/mirror.js';

const { Terminal: HeadlessTerminal } = headless;
const { SerializeAddon: Serializer } = serializeAddon;

const COLS = 40;
const ROWS = 10;
const E = '\x1b';

/** Same options as `Mirror`, but with the buffer reachable for a cell-by-cell comparison. */
function terminal(): { term: Terminal; serializer: SerializeAddon } {
  const term = new HeadlessTerminal({
    cols: COLS,
    rows: ROWS,
    scrollback: HEADLESS_SCROLLBACK,
    allowProposedApi: true,
  });
  const serializer = new Serializer();
  term.loadAddon(serializer);
  return { term, serializer };
}

function write(term: Terminal, data: string): Promise<void> {
  return new Promise((resolve) => term.write(data, resolve));
}

function rows(buffer: IBuffer): string[] {
  const cell = buffer.getNullCell();
  const out: string[] = [];
  for (let y = 0; y < buffer.length; y += 1) {
    const line = buffer.getLine(y);
    if (line === undefined) continue;
    const row: string[] = [line.isWrapped ? 'wrapped' : 'line'];
    for (let x = 0; x < COLS; x += 1) {
      line.getCell(x, cell);
      const fg = cell.isFgDefault() ? 'd' : `${cell.isFgRGB() ? 'rgb' : 'p'}${cell.getFgColor()}`;
      const bg = cell.isBgDefault() ? 'd' : `${cell.isBgRGB() ? 'rgb' : 'p'}${cell.getBgColor()}`;
      const flags = [
        cell.isBold(),
        cell.isItalic(),
        cell.isDim(),
        cell.isUnderline(),
        cell.isBlink(),
        cell.isInverse(),
        cell.isInvisible(),
        cell.isStrikethrough(),
        cell.isOverline(),
      ]
        .map(Number)
        .join('');
      row.push(`${JSON.stringify(cell.getChars())}/${cell.getWidth()}/${fg}/${bg}/${flags}`);
    }
    out.push(row.join(' '));
  }
  return out;
}

function state(term: Terminal) {
  const active = term.buffer.active;
  return {
    active: active.type,
    cursor: { x: active.cursorX, y: active.cursorY },
    baseY: active.baseY,
    length: active.length,
    modes: term.modes,
    normal: rows(term.buffer.normal),
    alternate: rows(term.buffer.alternate),
  };
}

const numbered = (count: number): string =>
  Array.from({ length: count }, (_, i) => `row ${i}`).join('\r\n');

const STREAMS: Record<string, string> = {
  'SGR colours and attributes':
    `${E}[1mbold${E}[0m ${E}[2mdim${E}[0m ${E}[3mitalic${E}[0m ${E}[4munder${E}[0m\r\n` +
    `${E}[5mblink${E}[0m ${E}[7minverse${E}[0m ${E}[8mhidden${E}[0m ${E}[9mstrike${E}[0m ${E}[53mover${E}[0m\r\n` +
    `${E}[31mred${E}[42mgreen-bg${E}[0m ${E}[91mbright${E}[0m ${E}[38;5;208m256${E}[48;5;17mbg${E}[0m\r\n` +
    `${E}[38;2;255;128;0mtruecolor${E}[48;2;10;20;30mbg${E}[0m ${E}[1;3;4;38;5;99mcombo${E}[0m\r\n` +
    `${E}[44m${E}[Kerased with a background${E}[0m\r\n`,
  'wide, CJK and emoji':
    `中文字符 🙂 ✅ é combining\r\n` +
    `${'x'.repeat(COLS - 1)}中 wide char wrapped at the edge\r\n` +
    `日本語${E}[31m한국어${E}[0m\r\n`,
  'alternate screen entered and still active':
    `normal 1\r\nnormal 2\r\n${E}[?1049h${E}[H${E}[2J${E}[33malt content${E}[0m${E}[5;10Hplaced`,
  'alternate screen entered and left':
    `before\r\n${E}[?1049h${E}[H${E}[2Jalt only${E}[?1049lafter\r\n`,
  'cursor position': `line a\r\nline b\r\nline c${E}[2;4H`,
  'scroll region': `${numbered(9)}${E}[3;7r${E}[7;1H\n\n\nscrolled inside${E}[r${E}[9;1Hdone`,
  'long scrollback': Array.from(
    { length: HEADLESS_SCROLLBACK * 2 },
    (_, i) => `${E}[38;5;${i % 256}m${i % 3 === 0 ? `${E}[1m` : ''}line ${i} ${'中🙂'.repeat(i % 4)}${E}[0m`,
  ).join('\r\n'),
  'terminal modes': `${E}[?1h${E}[?2004h${E}[?1000h${E}[?1006h${E}[4hmodes on`,
};

/** The attach replay is the snapshot written into a fresh terminal: it must rebuild every cell. */
describe('mirror snapshot replay', () => {
  for (const [name, stream] of Object.entries(STREAMS)) {
    it(`rebuilds ${name} cell by cell`, async () => {
      const source = terminal();
      await write(source.term, stream);
      const snapshot = source.serializer.serialize();

      const mirror = new Mirror(COLS, ROWS);
      await new Promise<void>((resolve) => mirror.write(new TextEncoder().encode(stream), resolve));
      expect(mirror.snapshot()).toBe(snapshot);
      mirror.dispose();

      const replay = terminal();
      await write(replay.term, snapshot);
      expect(state(replay.term)).toEqual(state(source.term));

      source.term.dispose();
      replay.term.dispose();
    });
  }

  it('fills the scrollback before the comparison means anything', async () => {
    const source = terminal();
    await write(source.term, STREAMS['long scrollback'] ?? '');
    expect(source.term.buffer.normal.length).toBe(HEADLESS_SCROLLBACK + ROWS);
    source.term.dispose();
  });
});
