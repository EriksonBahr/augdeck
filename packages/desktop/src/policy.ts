import { join, posix } from 'node:path';
import type { MenuItemConstructorOptions } from 'electron';

/** The daemon tree in the repo layout it resolves itself against: resources when packaged. */
export function augdeckRoot(packaged: boolean, resourcesPath: string, appPath: string): string {
  return packaged ? join(resourcesPath, 'augdeck') : join(appPath, 'dist', 'stage', 'augdeck');
}

export function daemonEntry(root: string): string {
  return join(root, 'packages', 'daemon', 'dist', 'index.js');
}

/** A packaged app carries its icon in the bundle; an unpackaged run on macOS would show Electron's. */
export function dockIcon(platform: NodeJS.Platform, packaged: boolean, appPath: string): string | null {
  return platform === 'darwin' && !packaged ? join(appPath, 'build', 'icon.png') : null;
}

/**
 * An explicit AUGDECK_HOME also isolates the app's own profile, and with it the single-instance
 * lock: one app per home, never two daemons on one home.
 */
export function userDataDir(env: NodeJS.ProcessEnv): string | null {
  const home = env['AUGDECK_HOME'];
  return home !== undefined && home.length > 0 ? join(home, 'desktop') : null;
}

/**
 * On macOS the page's tab strip is the title bar (F44, C6 5.1.0). The query string is the page's
 * only signal: it gets no Electron API (F34).
 */
export function windowChrome(
  platform: NodeJS.Platform,
  origin: string,
): { options: { titleBarStyle?: 'hiddenInset' }; url: string } {
  return platform === 'darwin'
    ? { options: { titleBarStyle: 'hiddenInset' }, url: `${origin}/?chrome=inset` }
    : { options: {}, url: origin };
}

export function isHealthy(body: unknown): boolean {
  return typeof body === 'object' && body !== null && (body as { ok?: unknown }).ok === true;
}

export type Verdict = 'allow' | 'external' | 'deny';

/** The window never leaves the daemon's origin; http(s) anywhere else goes to the system browser. */
export function navigationVerdict(url: string, origin: string): Verdict {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'deny';
  }
  if (parsed.origin === origin) return 'allow';
  return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? 'external' : 'deny';
}

/**
 * A GUI app inherits launchd's bare PATH, not the login shell's. `~/.local/bin` comes first,
 * because that is where Claude Code installs itself.
 */
export function daemonPath(
  current: string | undefined,
  userHome: string,
  platform: NodeJS.Platform,
): string | undefined {
  if (platform === 'win32') return current;
  const entries = [
    posix.join(userHome, '.local', 'bin'),
    ...(current ?? '').split(':'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
  ];
  return [...new Set(entries.filter((entry) => entry.length > 0))].join(':');
}

export interface LoginItem {
  enabled: boolean;
  /** Returns what the system holds afterwards: it may refuse. */
  set: (enabled: boolean) => boolean;
}

/** A newer release the operator downloads by hand. */
export interface DownloadItem {
  version: string;
  open: () => void;
}

/**
 * Only macOS needs a menu: without an Edit menu its copy/paste keys do nothing. Nothing here may
 * bind cmd/ctrl+T, W, 1..9 or ctrl+space, which belong to the page (C6).
 */
export function menuTemplate(
  platform: NodeJS.Platform,
  appName: string,
  login: LoginItem,
  download: DownloadItem | null = null,
): MenuItemConstructorOptions[] | null {
  if (platform !== 'darwin') return null;
  return [
    {
      label: appName,
      submenu: [
        { role: 'about' },
        ...(download === null
          ? []
          : [{ label: `Download ${appName} ${download.version}…`, click: () => download.open() }]),
        { type: 'separator' },
        {
          label: 'Open at Login',
          type: 'checkbox',
          checked: login.enabled,
          click: (item) => {
            item.checked = login.set(item.checked);
          },
        },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }] },
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }] },
  ];
}

export const SKIP_PERMISSIONS_FLAG = '--skip-permissions';

/** What the app's own arguments add to the daemon's environment. */
export function launchEnv(argv: readonly string[]): NodeJS.ProcessEnv {
  return argv.includes(SKIP_PERMISSIONS_FLAG) ? { AUGDECK_SKIP_PERMISSIONS: '1' } : {};
}

/** Signing is decided by electron-builder's own variables and nothing else. */
export function signingConfigured(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): boolean {
  if (platform === 'darwin') return Boolean(env['CSC_LINK'] || env['CSC_NAME']);
  if (platform === 'win32') return Boolean(env['WIN_CSC_LINK'] || env['CSC_LINK']);
  return false;
}

/** An unsigned macOS or Windows build cannot apply an update; Linux has no signing to require. */
export function updatesSupported(platform: NodeJS.Platform, signed: boolean): boolean {
  return signed || platform === 'linux';
}

export function lastLines(text: string, count: number): string {
  return text
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .slice(-count)
    .join('\n');
}
