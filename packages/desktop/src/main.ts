import { createWriteStream, existsSync, mkdirSync, readFileSync, type WriteStream } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BIND_HOST, PROJECT_REPO, augdeckPort, resolveAugdeckHome } from '@augdeck/shared';
import { app, BrowserWindow, dialog, Menu, Notification, shell } from 'electron';
import updater from 'electron-updater';
import { healthy, startDaemon, type OwnedDaemon } from './daemon.js';
import {
  augdeckRoot,
  daemonEntry,
  daemonPath,
  dockIcon,
  lastLines,
  launchEnv,
  menuTemplate,
  navigationVerdict,
  userDataDir,
  windowChrome,
} from './policy.js';
import { newerRelease, type Release } from './releases.js';

const port = augdeckPort(process.env);
// Resolved once here and handed to the daemon, so its log and its state share one home.
const home = resolveAugdeckHome(process.env, existsSync);
const origin = `http://${BIND_HOST}:${port}`;
const logFile = join(home, 'daemon.log');
const RELEASE_CHECK_FIRST_MS = 30_000;
const RELEASE_CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

let log: WriteStream | null = null;
let window: BrowserWindow | null = null;
let daemon: OwnedDaemon | null = null;
let confirming = false;
let quitting = false;
let available: Release | null = null;
// Held so its click handler is not garbage-collected while the notification is on screen.
let notice: Notification | null = null;

function say(text: string): void {
  const line = `${new Date().toISOString()} AugDeck: ${text}\n`;
  if (!app.isPackaged) process.stdout.write(line);
  log?.write(line);
}

function readLog(): string {
  try {
    return readFileSync(logFile, 'utf8');
  } catch {
    return '';
  }
}

/** Never blocks the boot: every failure ends as a log line. */
function checkForUpdates(): void {
  if (!app.isPackaged) {
    say('auto-update off: not a packaged build');
    return;
  }
  try {
    const meta = JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')) as {
      augdeck?: { updates?: unknown };
    };
    if (meta.augdeck?.updates !== true) {
      say('auto-update off: unsigned build; checking for newer releases instead');
      setTimeout(() => void checkReleases(), RELEASE_CHECK_FIRST_MS);
      setInterval(() => void checkReleases(), RELEASE_CHECK_EVERY_MS);
      return;
    }
    const { autoUpdater } = updater;
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    // Every release is published as a pre-release; without this the updater asks GitHub for the
    // latest stable one and finds none.
    autoUpdater.allowPrerelease = true;
    autoUpdater.on('error', (err: Error) => say(`update failed: ${err.message}`));
    autoUpdater.on('update-downloaded', (info: { version: string }) =>
      say(`update ${info.version} downloaded; installs on quit`),
    );
    autoUpdater.checkForUpdates().catch((err: unknown) => say(`update check failed: ${String(err)}`));
  } catch (err) {
    say(`update check failed: ${String(err)}`);
  }
}

/** One anonymous GET of the public release list; the operator downloads by hand. */
async function checkReleases(): Promise<void> {
  try {
    const response = await fetch(`https://api.github.com/repos/${PROJECT_REPO}/releases?per_page=10`, {
      headers: { 'User-Agent': 'AugDeck', Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      say(`release check failed: HTTP ${response.status}`);
      return;
    }
    const found = newerRelease(await response.json(), app.getVersion(), PROJECT_REPO);
    if (found === null || found.version === available?.version) return;
    available = found;
    say(`AugDeck ${found.version} is available: ${found.url}`);
    applyMenu();
    announce(found);
  } catch (err) {
    say(`release check failed: ${String(err)}`);
  }
}

function announce(release: Release): void {
  if (!Notification.isSupported()) return;
  notice = new Notification({
    title: `${app.name} ${release.version} is available`,
    body: 'Click to open the release page and download it.',
  });
  notice.on('click', () => openRelease(release.url));
  notice.on('failed', (_event, error) => say(`the release notification failed: ${error}`));
  notice.show();
}

function openRelease(url: string): void {
  if (navigationVerdict(url, origin) !== 'external') return;
  shell.openExternal(url).catch((err: unknown) => say(`could not open ${url}: ${String(err)}`));
}

function applyMenu(): void {
  const release = available;
  const template = menuTemplate(
    process.platform,
    app.name,
    {
      enabled: app.getLoginItemSettings().openAtLogin,
      set(enabled) {
        app.setLoginItemSettings({ openAtLogin: enabled });
        const held = app.getLoginItemSettings().openAtLogin;
        if (held !== enabled) say(`the system refused to turn open-at-login ${enabled ? 'on' : 'off'}`);
        return held;
      },
    },
    release === null ? null : { version: release.version, open: () => openRelease(release.url) },
  );
  Menu.setApplicationMenu(template === null ? null : Menu.buildFromTemplate(template));
}

/** cmd+Q, the window's close button and a SIGTERM to the app all arrive here. */
async function requestQuit(): Promise<void> {
  if (confirming || quitting) return;
  if (daemon?.alive()) {
    confirming = true;
    const options = {
      type: 'question' as const,
      buttons: ['Quit', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      message: 'Quit AugDeck?',
      detail: 'Every session running here closes with it. Tabs and conversations come back next time.',
    };
    const { response } = await (window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options));
    confirming = false;
    if (response !== 0) return;
  }
  quitting = true;
  if (daemon?.alive()) {
    say('stopping the daemon');
    say(`daemon stopped (${await daemon.stop()})`);
  }
  app.quit();
}

function openWindow(): void {
  const chrome = windowChrome(process.platform, origin);
  window = new BrowserWindow({
    width: 1440,
    height: 900,
    title: 'AugDeck',
    ...chrome.options,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  const contents = window.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    if (navigationVerdict(url, origin) !== 'deny') void shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event) => {
    const verdict = navigationVerdict(event.url, origin);
    if (verdict === 'allow') return;
    event.preventDefault();
    if (verdict === 'external') void shell.openExternal(event.url);
  });
  window.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    void requestQuit();
  });
  window.on('closed', () => {
    window = null;
  });
  window.loadURL(chrome.url).catch((err: unknown) => say(`the window could not load ${chrome.url}: ${String(err)}`));
}

async function boot(): Promise<void> {
  const icon = dockIcon(process.platform, app.isPackaged, app.getAppPath());
  if (icon !== null) app.dock?.setIcon(icon);
  applyMenu();
  mkdirSync(home, { recursive: true });
  const out = createWriteStream(logFile, { flags: 'a' });
  log = out;

  if (await healthy(origin)) {
    say(`reusing the daemon already answering on ${origin}; it stays up when the app quits`);
  } else {
    const root = augdeckRoot(app.isPackaged, process.resourcesPath, app.getAppPath());
    const entry = daemonEntry(root);
    say(`starting the daemon from ${entry} on ${origin}`);
    try {
      daemon = await startDaemon({
        host: fileURLToPath(new URL('./host.js', import.meta.url)),
        entry,
        cwd: root,
        env: {
          ...process.env,
          ...launchEnv(process.argv),
          AUGDECK_PORT: String(port),
          AUGDECK_HOME: home,
          PATH: daemonPath(process.env['PATH'], homedir(), process.platform),
        },
        origin,
        log: out,
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      say(`the daemon did not start: ${reason}`);
      await new Promise((resolve) => out.write('', resolve));
      dialog.showErrorBox(
        'AugDeck could not start its daemon',
        `${reason}\n\nLog: ${logFile}\n\n${lastLines(readLog(), 15)}`,
      );
      quitting = true;
      app.quit();
      return;
    }
    say(`daemon pid ${String(daemon.pid)} is up`);
    daemon.onExit((code) => {
      if (quitting) return;
      say(`the daemon exited with code ${code}`);
      dialog.showErrorBox('AugDeck: the daemon stopped', `Exit code ${code}.\n\nLog: ${logFile}`);
      quitting = true;
      app.quit();
    });
  }
  openWindow();
  checkForUpdates();
}

const profile = userDataDir(process.env);
if (profile !== null) app.setPath('userData', profile);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window === null) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.on('before-quit', (event) => {
    if (quitting) return;
    event.preventDefault();
    void requestQuit();
  });
  void app.whenReady().then(boot);
}
