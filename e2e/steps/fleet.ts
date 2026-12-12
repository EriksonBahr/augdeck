import { expect } from '@playwright/test';
import { START_MS, TURN_MS, squash } from '../support/app.js';
import { Then, When } from '../support/fixtures.js';

/** The words the fleet row prints, C4 state on the right. */
const LABEL: Record<string, string> = {
  starting: 'starting',
  working: 'working',
  'needs you': 'needs_you',
  idle: 'idle',
  parked: 'parked',
  dead: 'dead',
};

function stateOf(label: string): string {
  const state = LABEL[label];
  if (state === undefined) throw new Error(`unknown state "${label}"; the fleet prints ${Object.keys(LABEL).join(', ')}`);
  return state;
}

Then('the fleet lists {string} as {string}', async ({ app }, name: string, label: string) => {
  await app.setDock('sidebar', true);
  const row = await app.fleetRow(name);
  await expect(row).toBeVisible();
  await expect(row).toHaveAttribute('data-state', stateOf(label), { timeout: TURN_MS });
  await expect(row.locator('.fleet-state')).toHaveText(label);
});

Then('the tab of {string} shows it as {string}', async ({ app }, name: string, label: string) => {
  await expect(app.tab(name)).toHaveAttribute('data-state', stateOf(label), { timeout: TURN_MS });
});

Then('the fleet shows the goal {string} for {string}', async ({ app }, goal: string, name: string) => {
  await app.setDock('sidebar', true);
  const row = await app.fleetRow(name);
  await expect(row.locator('.fleet-goal')).toHaveText(goal, { timeout: TURN_MS });
});

Then('the fleet counts {int} working, {int} needing me and {int} unread', async ({ app }, working: number, needs: number, unread: number) => {
  await app.setDock('sidebar', true);
  const counts = new RegExp(`^${working} working\\s*·\\s*${needs} needs you\\s*·\\s*${unread} unread$`);
  await expect(app.fleetCounts()).toHaveText(counts, { timeout: TURN_MS });
});

Then('the fleet lists only {string}', async ({ app }, name: string) => {
  await app.setDock('sidebar', true);
  await expect(app.fleet().locator('.fleet-name')).toHaveText([name], { timeout: 15_000 });
});

Then('the fleet lists only {string} and {string}', async ({ app }, first: string, second: string) => {
  await app.setDock('sidebar', true);
  await expect
    .poll(async () => (await app.fleet().locator('.fleet-name').allInnerTexts()).map((n) => n.trim()).sort(), {
      timeout: 15_000,
    })
    .toEqual([first, second].sort());
});

/* ------------------------------- unread ------------------------------- */

Then('{string} is marked unread', async ({ app }, name: string) => {
  await expect(app.tab(name).getByLabel('unread', { exact: true })).toBeVisible({ timeout: TURN_MS });
});

Then('{string} is not marked unread', async ({ app }, name: string) => {
  await expect(app.tab(name).getByLabel('unread', { exact: true })).toHaveCount(0, { timeout: 15_000 });
});

/* ------------------------------ decisions ----------------------------- */

Then('{string} needs me with a decision in the taskbar', async ({ app }, name: string) => {
  await expect(await app.stateMark(name)).toHaveAttribute('data-state', 'needs_you', { timeout: TURN_MS });
  const chip = await app.chip(name);
  await expect(chip).toBeVisible();
  await expect(chip).toHaveAttribute('aria-label', `decision · ${name}`);
});

Then('the taskbar holds {int} decision(s)', async ({ app }, count: number) => {
  await expect(app.taskbarChips()).toHaveCount(count, { timeout: TURN_MS });
});

When('I follow the decision of {string}', async ({ app }, name: string) => {
  const chip = await app.chip(name);
  await chip.getByRole('button', { name: 'go to session' }).click();
  await app.expectActive(name);
});

/**
 * "Yes", once per ask. The model sometimes runs an approved command a second time; a repeat of the
 * same command is allowed too, anything else is left for the scenario to see.
 */
When('I allow it in the terminal', async ({ app, world }) => {
  const command = squash(world.mark<string>('command'));
  /** The open permission dialog, from its tool header to its question; null when none is open. */
  const dialog = async (): Promise<string | null> => {
    const text = squash(await app.terminalText());
    const end = text.lastIndexOf('Doyouwanttoproceed?');
    if (end < 0) return null;
    return text.slice(Math.max(0, text.lastIndexOf('Bashcommand', end)), end);
  };
  const asksFor = async (): Promise<boolean> => (await dialog())?.includes(command) === true;
  await expect.poll(asksFor, { timeout: START_MS, message: `Claude Code asks to run ${command}` }).toBe(true);
  for (let asked = 0; asked < 3; asked += 1) {
    await app.focusTerminal();
    await app.press('Enter');
    await expect.poll(dialog, { timeout: 15_000, message: 'the dialog closes once answered' }).toBeNull();
    const again = await expect
      .poll(asksFor, { timeout: 10_000 })
      .toBe(true)
      .then(() => true)
      .catch(() => false);
    if (!again) return;
  }
});

/* ------------------------------- parking ------------------------------ */

When('I park {string} from the fleet', async ({ app }, name: string) => {
  await app.setDock('sidebar', true);
  await app.page.getByTestId(`fleet-park-${await app.sidOf(name)}`).click();
});

When('I resume {string} from the fleet', async ({ app }, name: string) => {
  await app.setDock('sidebar', true);
  await app.page.getByTestId(`fleet-resume-${await app.sidOf(name)}`).click();
});

When('I keep {string} hot', async ({ app }, name: string) => {
  await app.setDock('sidebar', true);
  const pin = app.page.getByTestId(`fleet-keephot-${await app.sidOf(name)}`);
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
});


Then('{string} is parked', async ({ app }, name: string) => {
  await expect(await app.stateMark(name)).toHaveAttribute('data-state', 'parked', { timeout: 4 * 60_000 });
});

/* ------------------------------ row menu ------------------------------ */

/** C6 4.0.0: the fleet row carries the session menu; rename edits the row in place. */
When('I rename {string} to {string} from its fleet row menu', async ({ app }, name: string, next: string) => {
  await app.setDock('sidebar', true);
  const row = await app.fleetRow(name);
  await row.click({ button: 'right' });
  await app.pick(`Rename ${name}`);
  const input = row.getByLabel(`rename ${name}`, { exact: true });
  await expect(input).toBeVisible();
  await input.fill(next);
  await input.press('Enter');
  await expect(row.locator('.fleet-name')).toHaveText(next);
});
