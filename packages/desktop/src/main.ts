import { createWriteStream, existsSync, mkdirSync, readFileSync, type WriteStream } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BIND_HOST, augdeckPort, resolveAugdeckHome } from '@augdeck/shared';
import { app, BrowserWindow, dialog, Menu, shell } from 'electron';
import updater from 'electron-updater';
import { healthy, startDaemon, type OwnedDaemon } from './daemon.js';
import {
  augdeckRoot,
  daemonEntry,
  daemonPath,
  dockIcon,
  lastLines,
  menuTemplate,
  navigationVerdict,
  userDataDir,
  windowChrome,
} from './policy.js';

const port = augdeckPort(process.env);
// Resolved once here and handed to the daemon, so its log and its state share one home.
const home = resolveAugdeckHome(process.env, existsSync);
const origin = `http://${BIND_HOST}:${port}`;
const logFile = join(home, 'daemon.log');

let log: WriteStream | null = null;
let window: BrowserWindow | null = null;
let daemon: OwnedDaemon | null = null;
let confirming = false;
let quitting = false;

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
      say('auto-update off: unsigned build');
      return;
    }
    const { autoUpdater } = updater;
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('error', (err: Error) => say(`update failed: ${err.message}`));
    autoUpdater.on('update-downloaded', (info: { version: string }) =>
      say(`update ${info.version} downloaded; installs on quit`),
    );
    autoUpdater.checkForUpdates().catch((err: unknown) => say(`update check failed: ${String(err)}`));
  } catch (err) {
    say(`update check failed: ${String(err)}`);
  }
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
  const template = menuTemplate(process.platform, app.name, {
    enabled: app.getLoginItemSettings().openAtLogin,
    set(enabled) {
      app.setLoginItemSettings({ openAtLogin: enabled });
      const held = app.getLoginItemSettings().openAtLogin;
      if (held !== enabled) say(`the system refused to turn open-at-login ${enabled ? 'on' : 'off'}`);
      return held;
    },
  });
  Menu.setApplicationMenu(template === null ? null : Menu.buildFromTemplate(template));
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
