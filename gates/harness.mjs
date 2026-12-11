// Shared rig for the milestone gates. Unlike `pnpm -w test`, a gate drives the real product:
// a real daemon, the real Vite app in real Chrome, and (where the gate says so) a real `claude`.
// That is the point -- every gate bug this project has hit lived in the seams a unit test fakes.
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export const UI_PORT = 5173;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(label, probe, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await probe()) return true;
    await sleep(250);
  }
  throw new Error(`timed out waiting for ${label}`);
}

/** Fresh AUGDECK_HOME per gate: a gate that inherits state is not reproducible. */
export function freshHome(name) {
  const home = `${process.env.HOME}/.augdeck-${name}`;
  rmSync(home, { recursive: true, force: true });
  mkdirSync(home, { recursive: true });
  return home;
}

export async function startDaemon({ home, port = 7777, env = {} }) {
  const child = spawn(process.execPath, [`${ROOT}/packages/daemon/dist/index.js`], {
    env: { ...process.env, AUGDECK_HOME: home, AUGDECK_PORT: String(port), LOG_LEVEL: 'warn', ...env },
    stdio: 'ignore',
  });
  await waitFor(`daemon on :${port}`, async () => {
    try {
      return (await fetch(`http://127.0.0.1:${port}/healthz`)).ok;
    } catch {
      return false;
    }
  }, 20_000);
  return child;
}

export async function startUi(port = UI_PORT) {
  const child = spawn('npx', ['vite', '--port', String(port), '--strictPort'], {
    cwd: `${ROOT}/packages/ui`,
    env: process.env,
    stdio: 'ignore',
  });
  await waitFor(`vite on :${port}`, async () => {
    try {
      return (await fetch(`http://127.0.0.1:${port}`)).ok;
    } catch {
      return false;
    }
  }, 60_000);
  return child;
}

/**
 * 3D off on purpose: with WebGL the terminal renders to a canvas and nothing can be read back,
 * which is how an early gate ended up comparing screenshot hashes of a blinking cursor.
 */
export async function openApp({ shots }) {
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--disable-gpu', '--disable-3d-apis', '--disable-webgl'],
  });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${UI_PORT}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.querySelector('[data-testid="status"]')?.textContent?.startsWith('connected'),
    null,
    { timeout: 20_000 },
  );
  return { browser, page, ...pageHelpers(page, shots) };
}

function pageHelpers(page, shots) {
  const screen = () => page.evaluate(() => document.querySelector('.xterm-rows')?.innerText ?? '');

  /** Screenshots the failure: a gate that times out with no picture teaches nothing. */
  const until = async (label, probe, timeoutMs) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const value = await probe();
      if (value) return value;
      await sleep(1000);
    }
    if (shots !== undefined) await page.screenshot({ path: `${shots}/fail-${label}.png` });
    throw new Error(`timed out: ${label}`);
  };

  const newSession = async (cwd, name) => {
    await page.click('button[aria-label="new session"]');
    await page.waitForSelector('[data-testid="new-session-modal"]');
    await page.fill('input[aria-label="cwd"]', cwd);
    await page.fill('input[aria-label="name"]', name);
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-testid="new-session-modal"]', { state: 'detached' });
    await until('tui', async () => (await screen()).length > 40, 90_000);
  };

  const ask = async (text) => {
    await page.click('.xterm-screen');
    await page.keyboard.type(text);
    await sleep(900);
    await page.keyboard.press('Enter');
  };

  /** A collapsed dock mounts nothing (C6), so panel assertions must expand it first. */
  const expandContext = async () => {
    if ((await page.getAttribute('[data-testid="rail-context"]', 'aria-expanded')) !== 'true') {
      await page.click('[data-testid="rail-context"]');
      await sleep(700);
    }
  };

  /** Clicks the title, never the tab span: its centre can land on the close button. */
  const openTab = async (panelId) => {
    const tab = await page.$(`[data-panel-id="${panelId}"] .panel-tab-main`);
    if (tab === null) return false;
    await tab.click();
    await sleep(400);
    return true;
  };

  return { screen, until, newSession, ask, expandContext, openTab };
}

export function kill(...children) {
  for (const child of children) child?.kill('SIGTERM');
}
