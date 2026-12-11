import { readFileSync, watch, type FSWatcher } from 'node:fs';
import { basename } from 'node:path';
import type { Logger } from 'pino';
import { homePaths } from '@augdeck/shared';
import {
  archiveConfigSchema,
  DEFAULT_ARCHIVE_POLICY,
  resolveArchivePolicy,
  type ArchivePolicy,
} from './archive-policy.js';
import {
  DEFAULT_POLICY,
  parkingConfigSchema,
  resolvePolicy,
  type ParkingPolicy,
} from './policy.js';

/** An editor writing config.json fires several events; one reload per burst is enough. */
export const RELOAD_DEBOUNCE_MS = 200;

/**
 * `${AUGDECK_HOME}/config.json` -> parking and archive policies, re-read while the daemon runs. A
 * missing, unreadable or invalid file yields the default: config is a preference, not a dependency.
 */
export class ParkingConfig {
  private policy: ParkingPolicy = DEFAULT_POLICY;
  private archivePolicy: ArchivePolicy = DEFAULT_ARCHIVE_POLICY;
  private watcher: FSWatcher | null = null;
  private timer: NodeJS.Timeout | null = null;
  private closed = false;
  private readonly path: string;
  private readonly file: string;

  constructor(
    private readonly log: Logger,
    private readonly home: string,
    private readonly debounceMs: number = RELOAD_DEBOUNCE_MS,
  ) {
    this.path = homePaths(home).config;
    this.file = basename(this.path);
  }

  start(): void {
    this.reload();
    this.watch();
  }

  current(): ParkingPolicy {
    return this.policy;
  }

  archive(): ArchivePolicy {
    return this.archivePolicy;
  }

  close(): void {
    this.closed = true;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.watcher?.close();
    this.watcher = null;
  }

  reload(): ParkingPolicy {
    const json = this.readJson();
    this.policy = this.parking(json);
    this.archivePolicy = this.archiving(json);
    return this.policy;
  }

  private readJson(): unknown {
    let raw: string;
    try {
      raw = readFileSync(this.path, 'utf8');
    } catch {
      return undefined;
    }
    try {
      return JSON.parse(raw);
    } catch (err) {
      this.log.warn({ err, path: this.path }, 'config.json is not valid JSON; using defaults');
      return undefined;
    }
  }

  private parking(json: unknown): ParkingPolicy {
    if (json === undefined) return DEFAULT_POLICY;
    const parsed = parkingConfigSchema.safeParse(json);
    if (!parsed.success) {
      this.log.warn({ issues: parsed.error.issues, path: this.path }, 'invalid parking config; using defaults');
      return DEFAULT_POLICY;
    }
    return resolvePolicy(parsed.data.parking);
  }

  private archiving(json: unknown): ArchivePolicy {
    if (json === undefined) return DEFAULT_ARCHIVE_POLICY;
    const parsed = archiveConfigSchema.safeParse(json);
    if (!parsed.success) {
      this.log.warn({ issues: parsed.error.issues, path: this.path }, 'invalid archive config; using defaults');
      return DEFAULT_ARCHIVE_POLICY;
    }
    return resolveArchivePolicy(parsed.data.archive);
  }

  /**
   * Fires the reload path as a real filesystem event would. Exists so a test can prove the wiring
   * without waiting on `fs.watch` delivery, which is unbounded under load and measured the
   * machine rather than this class.
   */
  notifyChanged(filename: string): void {
    if (basename(filename) !== this.file) return;
    this.schedule();
  }

  /** The directory, not the file: an atomic write replaces the inode a file watch is holding. */
  private watch(): void {
    if (this.closed || this.watcher !== null) return;
    try {
      const watcher = watch(this.home, { persistent: false }, (_event, filename) => {
        if (filename === null) this.schedule();
        else this.notifyChanged(String(filename));
      });
      watcher.on('error', (err) => {
        this.log.warn({ err, home: this.home }, 'config watch failed; parking policy is now static');
        watcher.close();
        if (this.watcher === watcher) this.watcher = null;
      });
      this.watcher = watcher;
    } catch (err) {
      this.log.warn({ err, home: this.home }, 'config watch could not start');
    }
  }

  private schedule(): void {
    if (this.closed || this.timer !== null) return;
    const timer = setTimeout(() => {
      this.timer = null;
      const before = this.policy;
      const beforeArchive = this.archivePolicy;
      const after = this.reload();
      if (before.enabled !== after.enabled || before.idleMinutes !== after.idleMinutes) {
        this.log.info({ ...after }, 'parking policy reloaded');
      }
      const archive = this.archivePolicy;
      if (beforeArchive.enabled !== archive.enabled || beforeArchive.afterDays !== archive.afterDays) {
        this.log.info({ ...archive }, 'archive policy reloaded');
      }
    }, this.debounceMs);
    timer.unref();
    this.timer = timer;
  }
}
