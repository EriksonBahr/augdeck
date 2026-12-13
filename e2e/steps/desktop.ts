import { expect, type Locator } from '@playwright/test';
import { DesktopApp, desktopBuilt, listenerOf } from '../support/desktop.js';
import { Given, Then, When } from '../support/fixtures.js';
import { alive, listening } from '../support/processes.js';

Given('the desktop app is built', async () => {
  desktopBuilt();
});

When('I start the desktop app', async ({ desktops }) => {
  await desktops.track(await DesktopApp.fresh()).launch();
});

When('I start the desktop app on the same home and port', async ({ desktops, deck }) => {
  await desktops.track(DesktopApp.on(deck.home, deck.port)).launch();
});

Then('its window shows AugDeck connected with {int} session(s)', async ({ desktops }, count: number) => {
  const window = desktops.current.window;
  if (window === null) throw new Error('the desktop app has no window');
  const status = window.getByTestId('status');
  await expect(status).toContainText(`connected · ${count} ${count === 1 ? 'session' : 'sessions'}`, { timeout: 60_000 });
});

/** F44, C6 5.1.0: the page learns it from the query string; elsewhere the system's title bar stays. */
Then("on macOS its tab strip is the window's title bar", async ({ desktops }) => {
  const window = desktops.current.window;
  if (window === null) throw new Error('the desktop app has no window');
  const root = window.locator('html');
  if (process.platform !== 'darwin') {
    await expect(root).not.toHaveAttribute('data-chrome');
    return;
  }
  await expect(root).toHaveAttribute('data-chrome', 'inset');
  const region = (target: Locator): Promise<string> =>
    target.evaluate((el) => getComputedStyle(el).getPropertyValue('-webkit-app-region'));
  expect(await region(window.getByTestId('titlebar'))).toBe('drag');
  const newSession = window.getByRole('button', { name: 'new session', exact: true });
  expect(await region(newSession)).toBe('no-drag');
  expect(await region(window.getByRole('button', { name: 'command palette', exact: true }))).toBe('no-drag');
  // The window's controls sit over the strip's first 78 px.
  expect((await newSession.boundingBox())?.x ?? 0).toBeGreaterThanOrEqual(78);
});

Then('the daemon serving its window is a child of the app', async ({ desktops }) => {
  const desktop = desktops.current;
  await expect.poll(() => listenerOf(desktop.port), { timeout: 30_000 }).not.toBeNull();
  const listener = listenerOf(desktop.port) as number;
  expect(desktop.processes()).toContain(listener);
  desktop.remember();
});

Then('the daemon serving its window is not one of its own', async ({ desktops, deck }) => {
  const desktop = desktops.current;
  const listener = listenerOf(desktop.port);
  expect(listener).toBe(deck.pid);
  expect(desktop.processes()).not.toContain(listener);
});

When('I quit the desktop app', async ({ desktops }) => {
  await desktops.current.quit();
});

Then('nothing the app started is left running and its port is free', async ({ desktops }) => {
  const desktop = desktops.current;
  await expect.poll(() => desktop.leftovers(), { timeout: 15_000 }).toEqual([]);
  expect(desktop.pid === null || !alive(desktop.pid)).toBe(true);
  await expect.poll(() => listening(desktop.port), { timeout: 15_000 }).toBe(false);
});

Then('AugDeck is still running', async ({ deck }) => {
  expect(deck.isRunning()).toBe(true);
  const res = await fetch(`${deck.url}healthz`);
  expect(res.ok).toBe(true);
});
