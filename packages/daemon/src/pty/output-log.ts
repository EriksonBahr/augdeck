import { closeSync, existsSync, mkdirSync, openSync, renameSync, statSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { LOG_ROTATE_BYTES, LOG_ROTATE_GENERATIONS } from '@augdeck/shared';
import { log } from '../log.js';

export interface OutputLogOptions {
  maxBytes?: number;
  generations?: number;
}

/**
 * Append-only raw PTY log with size rotation (C5). Writes are synchronous on purpose:
 * a stream would buffer in RAM whenever the disk lags, and the PTY backlog must stay bounded.
 */
export class OutputLog {
  private readonly maxBytes: number;
  private readonly generations: number;
  private fd: number | null = null;
  private bytes = 0;
  private closed = false;

  constructor(
    private readonly path: string,
    options: OutputLogOptions = {},
  ) {
    this.maxBytes = options.maxBytes ?? LOG_ROTATE_BYTES;
    this.generations = options.generations ?? LOG_ROTATE_GENERATIONS;
  }

  write(chunk: Uint8Array): void {
    if (this.closed || chunk.byteLength === 0) return;
    try {
      let fd = this.fd ?? this.open();
      if (this.bytes > 0 && this.bytes + chunk.byteLength > this.maxBytes) fd = this.rotate();
      writeSync(fd, chunk);
      this.bytes += chunk.byteLength;
    } catch (err) {
      this.close();
      log.error({ err, path: this.path }, 'pty output log disabled after write failure');
    }
  }

  /** Final: a closed log never reopens, so late PTY bytes cannot recreate the session dir. */
  close(): void {
    this.closed = true;
    this.release();
  }

  private release(): void {
    if (this.fd === null) return;
    try {
      closeSync(this.fd);
    } catch (err) {
      log.warn({ err, path: this.path }, 'pty output log close failed');
    }
    this.fd = null;
    this.bytes = 0;
  }

  private open(): number {
    mkdirSync(dirname(this.path), { recursive: true });
    const fd = openSync(this.path, 'a');
    this.fd = fd;
    this.bytes = statSync(this.path).size;
    return fd;
  }

  private rotate(): number {
    this.release();
    for (let generation = this.generations; generation >= 1; generation--) {
      const from = generation === 1 ? this.path : `${this.path}.${generation - 1}`;
      if (existsSync(from)) renameSync(from, `${this.path}.${generation}`);
    }
    return this.open();
  }
}
