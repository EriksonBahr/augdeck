import type { SearchAddon } from '@xterm/addon-search';
import type { Terminal } from '@xterm/xterm';
import { attachGlossary } from '../glossary';
import { actions, decodeBase64, ptyStreams, type PtyEvent, type TerminalDims } from '../state';
import { mountXterm, type RendererKind, type XtermMount } from './xterm';

export interface TerminalSessionOptions {
  host: HTMLElement;
  sid: string;
  /** C1 follow-focused: only the focused view owns the pty geometry. */
  isFocusedView?: () => boolean;
}

const documentHasFocus = (): boolean =>
  typeof document === 'undefined' ? true : document.hasFocus();

/** One live xterm bound to one sid: C1 attach/replay in, keystrokes and geometry out. */
export class TerminalSession {
  readonly sid: string;
  private readonly mount: XtermMount;
  private readonly cleanups: Array<() => void> = [];
  private readonly isFocusedView: () => boolean;
  private lastSent: TerminalDims | null = null;
  private requested = false;
  private attached = false;
  /** Guards the resize echo while adopting the daemon's geometry. */
  private adopting = false;
  private disposed = false;

  constructor(options: TerminalSessionOptions) {
    this.sid = options.sid;
    this.isFocusedView = options.isFocusedView ?? documentHasFocus;
    this.mount = mountXterm(options.host);

    const { term } = this.mount;
    const onData = term.onData((data) => actions.input(this.sid, data));
    const onBinary = term.onBinary((data) =>
      actions.input(this.sid, Uint8Array.from(data, (ch) => ch.charCodeAt(0) & 0xff)),
    );
    const onResize = term.onResize(({ cols, rows }) => {
      if (this.adopting) return;
      this.sendResize({ cols, rows }, false);
    });
    this.cleanups.push(
      () => onData.dispose(),
      () => onBinary.dispose(),
      () => onResize.dispose(),
      ptyStreams.subscribe(this.sid, (event) => this.onPty(event)),
      attachGlossary(term, this.sid),
    );

    const Observer = globalThis.ResizeObserver;
    if (Observer !== undefined) {
      const observer = new Observer(() => this.refit());
      observer.observe(options.host);
      this.cleanups.push(() => observer.disconnect());
    }

    const onWindowFocus = (): void => this.sendResize(this.dims(), true);
    window.addEventListener('focus', onWindowFocus);
    this.cleanups.push(() => window.removeEventListener('focus', onWindowFocus));
  }

  get term(): Terminal {
    return this.mount.term;
  }

  get search(): SearchAddon {
    return this.mount.search;
  }

  get renderer(): RendererKind {
    return this.mount.renderer;
  }

  /** Idempotent by design: re-runs after a reconnect to replay the session. */
  attach(): void {
    if (this.disposed) return;
    this.refit();
    const dims = this.dims();
    this.requested = true;
    this.lastSent = dims;
    actions.attach(this.sid, dims);
  }

  focus(): void {
    this.mount.term.focus();
  }

  refit(): void {
    this.mount.fit.fit();
  }

  findNext(query: string): boolean {
    return this.mount.search.findNext(query);
  }

  findPrevious(query: string): boolean {
    return this.mount.search.findPrevious(query);
  }

  clearSearch(): void {
    this.mount.search.clearDecorations();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    if (this.requested) actions.detach(this.sid);
    this.mount.dispose();
  }

  private dims(): TerminalDims {
    return { cols: this.mount.term.cols, rows: this.mount.term.rows };
  }

  private onPty(event: PtyEvent): void {
    if (this.disposed) return;
    switch (event.kind) {
      case 'attached':
        this.attached = true;
        this.adoptDims(event.cols, event.rows);
        this.replace(event.snapshotB64);
        // A resize of the host while the attach was in flight could not be sent.
        if (this.isFocusedView()) this.refit();
        return;
      case 'data':
        this.mount.term.write(event.payload);
        return;
      case 'gap':
        this.mount.term.reset();
        return;
      case 'snapshot':
        this.replace(event.snapshotB64);
        return;
    }
  }

  private replace(snapshotB64: string): void {
    this.mount.term.reset();
    const bytes = decodeBase64(snapshotB64);
    if (bytes.length > 0) this.mount.term.write(bytes);
  }

  private adoptDims(cols: number, rows: number): void {
    if (cols <= 0 || rows <= 0) return;
    this.lastSent = { cols, rows };
    if (this.mount.term.cols === cols && this.mount.term.rows === rows) return;
    this.adopting = true;
    try {
      this.mount.term.resize(cols, rows);
    } finally {
      this.adopting = false;
    }
  }

  /** `force` = this view just took the focus and reclaims the geometry (last-focus-wins). */
  private sendResize(dims: TerminalDims, force: boolean): void {
    if (this.disposed || !this.attached) return;
    if (!force) {
      if (!this.isFocusedView()) return;
      if (this.lastSent?.cols === dims.cols && this.lastSent.rows === dims.rows) return;
    }
    this.lastSent = dims;
    actions.resize(this.sid, dims);
  }
}

/** A terminal that cannot mount must not take the app down with it. */
export function createTerminalSession(options: TerminalSessionOptions): TerminalSession | null {
  try {
    return new TerminalSession(options);
  } catch (error) {
    console.error('terminal: mount failed', error);
    return null;
  }
}
