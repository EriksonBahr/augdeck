import headless from '@xterm/headless';
import serializeAddon from '@xterm/addon-serialize';
import { HEADLESS_SCROLLBACK } from '@augdeck/shared';
import type { Terminal } from '@xterm/headless';
import type { SerializeAddon } from '@xterm/addon-serialize';

const { Terminal: HeadlessTerminal } = headless;
const { SerializeAddon: Serializer } = serializeAddon;

/**
 * Headless xterm fed with every PTY byte. `snapshot()` is the attach replay source (C1),
 * so the raw log is never resent. Scrollback caps the memory a session can hold.
 */
export class Mirror {
  private readonly term: Terminal;
  private readonly serializer: SerializeAddon;

  constructor(cols: number, rows: number) {
    this.term = new HeadlessTerminal({
      cols,
      rows,
      scrollback: HEADLESS_SCROLLBACK,
      allowProposedApi: true,
    });
    this.serializer = new Serializer();
    this.term.loadAddon(this.serializer);
  }

  /** `parsed` runs once the chunk is in the buffer; xterm keeps callbacks in write order. */
  write(chunk: Uint8Array, parsed: () => void): void {
    this.term.write(chunk, parsed);
  }

  resize(cols: number, rows: number): void {
    this.term.resize(cols, rows);
  }

  snapshot(): string {
    return this.serializer.serialize();
  }

  dispose(): void {
    this.serializer.dispose();
    this.term.dispose();
  }
}
