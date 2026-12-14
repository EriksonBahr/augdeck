import { join } from 'node:path';
import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, it } from 'vitest';
import {
  augdeckRoot,
  daemonEntry,
  daemonPath,
  isHealthy,
  lastLines,
  launchEnv,
  menuTemplate,
  navigationVerdict,
  signingConfigured,
  updatesSupported,
  userDataDir,
  windowChrome,
} from '../src/policy.js';

const ORIGIN = 'http://127.0.0.1:47123';

function items(template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return template.flatMap((item) => [
    item,
    ...(Array.isArray(item.submenu) ? items(item.submenu as MenuItemConstructorOptions[]) : []),
  ]);
}

describe('daemon location', () => {
  it('ships the daemon in the resources when packaged, and runs the stage in dev', () => {
    expect(augdeckRoot(true, '/App/Contents/Resources', '/ignored')).toBe(join('/App/Contents/Resources', 'augdeck'));
    expect(augdeckRoot(false, '/ignored', '/repo/packages/desktop')).toBe(
      join('/repo/packages/desktop', 'dist', 'stage', 'augdeck'),
    );
  });

  it('starts the daemon from its built entry in the repo layout', () => {
    expect(daemonEntry('/r')).toBe(join('/r', 'packages', 'daemon', 'dist', 'index.js'));
  });
});

describe('userDataDir', () => {
  it('isolates the app profile under an explicit AUGDECK_HOME', () => {
    expect(userDataDir({ AUGDECK_HOME: '/tmp/h' })).toBe(join('/tmp/h', 'desktop'));
  });

  it('keeps the platform default otherwise', () => {
    expect(userDataDir({})).toBeNull();
    expect(userDataDir({ AUGDECK_HOME: '' })).toBeNull();
  });
});

describe('launchEnv', () => {
  it('turns --skip-permissions into the daemon variable and adds nothing otherwise', () => {
    expect(launchEnv(['/App/AugDeck', '--skip-permissions'])).toEqual({ AUGDECK_SKIP_PERMISSIONS: '1' });
    expect(launchEnv(['/App/AugDeck'])).toEqual({});
  });
});

describe('isHealthy', () => {
  it('accepts only the daemon /healthz shape', () => {
    expect(isHealthy({ ok: true, version: '0.6.1' })).toBe(true);
    for (const body of [{ ok: false }, { ok: 'true' }, {}, null, 'ok', 1]) expect(isHealthy(body)).toBe(false);
  });
});

describe('navigationVerdict', () => {
  it('keeps the window on the daemon origin', () => {
    expect(navigationVerdict(`${ORIGIN}/`, ORIGIN)).toBe('allow');
    expect(navigationVerdict(`${ORIGIN}/some/path?q=1#x`, ORIGIN)).toBe('allow');
  });

  it('sends http(s) elsewhere to the system browser, the same host on another port included', () => {
    expect(navigationVerdict('https://github.com/x', ORIGIN)).toBe('external');
    expect(navigationVerdict('http://example.com', ORIGIN)).toBe('external');
    expect(navigationVerdict('http://127.0.0.1:7777/', ORIGIN)).toBe('external');
    expect(navigationVerdict('http://localhost:47123/', ORIGIN)).toBe('external');
  });

  it('denies every other scheme and anything unparseable', () => {
    for (const url of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html,hi',
      'vscode://file/x',
      'mailto:a@b.c',
      'not a url',
    ]) {
      expect(navigationVerdict(url, ORIGIN)).toBe('deny');
    }
  });
});

describe('windowChrome', () => {
  it('on macOS hides the title bar and tells the page its strip is the title bar', () => {
    const chrome = windowChrome('darwin', ORIGIN);
    expect(chrome.options).toEqual({ titleBarStyle: 'hiddenInset' });
    expect(chrome.url).toBe(`${ORIGIN}/?chrome=inset`);
    expect(navigationVerdict(chrome.url, ORIGIN)).toBe('allow');
  });

  it('keeps the system title bar and the bare origin on Windows and Linux', () => {
    for (const platform of ['win32', 'linux'] as const) {
      expect(windowChrome(platform, ORIGIN)).toEqual({ options: {}, url: ORIGIN });
    }
  });
});

describe('daemonPath', () => {
  it('puts ~/.local/bin first, keeps the inherited order, and appends the usual prefixes once', () => {
    expect(daemonPath('/usr/bin:/custom/bin:/bin', '/Users/me', 'darwin')).toBe(
      '/Users/me/.local/bin:/usr/bin:/custom/bin:/bin:/opt/homebrew/bin:/usr/local/bin:/usr/sbin:/sbin',
    );
  });

  it('still yields a usable PATH when none is inherited', () => {
    expect(daemonPath(undefined, '/home/me', 'linux')).toBe(
      '/home/me/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
    );
  });

  it('leaves Windows alone', () => {
    expect(daemonPath('C:\\Windows', 'C:\\Users\\me', 'win32')).toBe('C:\\Windows');
  });
});

describe('menuTemplate', () => {
  const PAGE_KEYS = /^(CmdOrCtrl|CommandOrControl|Cmd|Command|Ctrl|Control)\+([TW1-9]|Space)$/i;
  /** Roles whose built-in accelerators are cmd/ctrl+W or cmd/ctrl+T. */
  const CAPTURING_ROLES = ['close', 'fileMenu', 'windowMenu', 'newWindowForTab'];

  const NO_LOGIN = { enabled: false, set: (enabled: boolean) => enabled };

  it('offers open-at-login, and shows what the system held rather than what was clicked', () => {
    const asked: boolean[] = [];
    const template = menuTemplate('darwin', 'AugDeck', {
      enabled: true,
      set: (enabled) => {
        asked.push(enabled);
        return true;
      },
    });
    const toggle = items(template ?? []).find((item) => item.label === 'Open at Login');
    expect(toggle?.type).toBe('checkbox');
    expect(toggle?.checked).toBe(true);

    const clicked = { checked: false };
    (toggle?.click as unknown as (item: { checked: boolean }) => void)(clicked);

    expect(asked).toEqual([false]);
    expect(clicked.checked).toBe(true);
  });

  it('has no menu outside macOS', () => {
    expect(menuTemplate('win32', 'AugDeck', NO_LOGIN)).toBeNull();
    expect(menuTemplate('linux', 'AugDeck', NO_LOGIN)).toBeNull();
    expect(menuTemplate('win32', 'AugDeck', NO_LOGIN, { version: '1.0.0', open: () => undefined })).toBeNull();
  });

  it('offers the download of a newer release in the app menu only while one is known', () => {
    const DOWNLOAD = /^Download /;
    expect(items(menuTemplate('darwin', 'AugDeck', NO_LOGIN) ?? []).some((item) => DOWNLOAD.test(item.label ?? ''))).toBe(
      false,
    );

    let opened = 0;
    const template = menuTemplate('darwin', 'AugDeck', NO_LOGIN, { version: '1.2.0', open: () => opened++ });
    const appMenu = template?.[0]?.submenu as MenuItemConstructorOptions[];
    const download = appMenu.find((item) => DOWNLOAD.test(item.label ?? ''));
    expect(download?.label).toBe('Download AugDeck 1.2.0…');
    expect(download?.accelerator).toBeUndefined();
    (download?.click as unknown as () => void)();
    expect(opened).toBe(1);
  });

  it('keeps copy, paste, select all and quit working on macOS', () => {
    const roles = items(menuTemplate('darwin', 'AugDeck', NO_LOGIN) ?? []).map((item) => item.role);
    expect(roles).toEqual(expect.arrayContaining(['copy', 'paste', 'cut', 'selectAll', 'undo', 'redo', 'quit']));
  });

  it('binds none of the keys the page owns (C6)', () => {
    const download = { version: '1.2.0', open: () => undefined };
    const all = items(menuTemplate('darwin', 'AugDeck', NO_LOGIN, download) ?? []);
    for (const item of all) {
      if (item.accelerator !== undefined) expect(String(item.accelerator)).not.toMatch(PAGE_KEYS);
      expect(CAPTURING_ROLES).not.toContain(item.role);
    }
  });
});

describe('signing and updates', () => {
  it('reads only electron-builder signing variables', () => {
    expect(signingConfigured('darwin', {})).toBe(false);
    expect(signingConfigured('darwin', { CSC_LINK: 'cert.p12' })).toBe(true);
    expect(signingConfigured('darwin', { CSC_NAME: 'Developer ID Application: X' })).toBe(true);
    expect(signingConfigured('darwin', { WIN_CSC_LINK: 'cert.pfx' })).toBe(false);
    expect(signingConfigured('win32', { WIN_CSC_LINK: 'cert.pfx' })).toBe(true);
    expect(signingConfigured('win32', { CSC_LINK: 'cert.pfx' })).toBe(true);
    expect(signingConfigured('linux', { CSC_LINK: 'x' })).toBe(false);
  });

  it('turns updates off for unsigned macOS and Windows builds only', () => {
    expect(updatesSupported('darwin', false)).toBe(false);
    expect(updatesSupported('win32', false)).toBe(false);
    expect(updatesSupported('darwin', true)).toBe(true);
    expect(updatesSupported('linux', false)).toBe(true);
  });
});

describe('lastLines', () => {
  it('keeps the tail of the log, without blank lines', () => {
    expect(lastLines('a\nb\r\n\nc\nd\n', 2)).toBe('c\nd');
    expect(lastLines('', 5)).toBe('');
  });
});
