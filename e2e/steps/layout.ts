import { expect } from '@playwright/test';
import { Then, When } from '../support/fixtures.js';

const DOCKS: Record<string, 'sidebar' | 'context'> = { fleet: 'sidebar', 'context dock': 'context' };
const KEYS: Record<string, string> = { fleet: 'f', 'context dock': 'i' };

function dockOf(name: string): 'sidebar' | 'context' {
  const dock = DOCKS[name];
  if (dock === undefined) throw new Error(`no dock "${name}"`);
  return dock;
}

When('I remember the terminal', async ({ app, world }) => {
  const token = `terminal-${Date.now()}`;
  await app.terminalSurface().evaluate((el, value) => {
    (el as HTMLElement & { e2eMark?: string }).e2eMark = value;
  }, token);
  world.marks.set('terminal', token);
});

Then('the terminal is the same one', async ({ app, world }) => {
  const mark = await app.terminalSurface().evaluate((el) => (el as HTMLElement & { e2eMark?: string }).e2eMark ?? null);
  expect(mark).toBe(world.mark<string>('terminal'));
});

When('I toggle the {string} with the leader key', async ({ app }, dock: string) => {
  const rail = app.rail(dockOf(dock));
  const before = await rail.getAttribute('aria-expanded');
  const key = KEYS[dock] as string;
  await app.leader(key);
  await expect(rail).not.toHaveAttribute('aria-expanded', before ?? '');
});

When('I turn zen mode on', async ({ app }) => {
  await app.leader('z');
  await expect(app.page.getByTestId('shell')).toHaveAttribute('data-zen', 'true');
});

When('I turn zen mode off', async ({ app }) => {
  await app.leader('z');
  await expect(app.page.getByTestId('shell')).toHaveAttribute('data-zen', 'false');
});

Then('zen mode shows only the terminal', async ({ app }) => {
  await expect(app.rail('sidebar')).toHaveCount(0);
  await expect(app.rail('context')).toHaveCount(0);
  await expect(app.page.getByTestId('tabstrip')).toBeHidden();
  await expect(app.page.getByTestId('fleet')).toBeHidden();
  await expect(app.terminalSurface()).toBeVisible();
});

When('I open the {string}', async ({ app }, dock: string) => {
  await app.setDock(dockOf(dock), true);
});

When('I close the {string}', async ({ app }, dock: string) => {
  await app.setDock(dockOf(dock), false);
});

Then('the {string} is open', async ({ app }, dock: string) => {
  await expect(app.rail(dockOf(dock))).toHaveAttribute('aria-expanded', 'true');
});

Then('the {string} is closed', async ({ app }, dock: string) => {
  await expect(app.rail(dockOf(dock))).toHaveAttribute('aria-expanded', 'false');
});

Then('the collapsed {string} counts {int}', async ({ app }, dock: string, count: number) => {
  const rail = app.rail(dockOf(dock));
  await expect(rail).toHaveAttribute('aria-expanded', 'false');
  await expect(rail.getByTestId(`rail-count-${dockOf(dock)}`)).toHaveText(String(count));
});

Then('the {string} rail shows no count', async ({ app }, dock: string) => {
  await expect(app.rail(dockOf(dock)).getByTestId(`rail-count-${dockOf(dock)}`)).toHaveCount(0);
});

When('AugDeck has saved the layout with the {string} open', async ({ app }, dock: string) => {
  const flag = dockOf(dock);
  await expect
    .poll(async () => {
      const hello = await app.deck.helloNow();
      const workspace = hello.layouts.find((layout) => layout.id === 'workspace');
      const ui = (workspace?.json as { ui?: Record<string, unknown> } | undefined)?.ui;
      return ui?.[flag] === true;
    }, { message: 'the layout saved by the daemon' })
    .toBe(true);
});
