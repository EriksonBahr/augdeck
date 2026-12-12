import { expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { START_MS, squash } from '../support/app.js';
import { Given, Then, When } from '../support/fixtures.js';
import { prompts } from '../support/prompts.js';
import { workspace } from '../support/workspaces.js';

/* ------------------------------- folders ------------------------------- */

Given('a project folder {string}', async ({ world }, name: string) => {
  world.folders.set(name, workspace(name, { askBeforeTools: world.askBeforeTools }));
});

/* ------------------------------- opening ------------------------------- */

When('I open a session {string} in {string}', async ({ app, world }, name: string, folder: string) => {
  await app.createSession(name, world.folder(folder));
});

When(
  'I open a session {string} in {string} inside the group {string}',
  async ({ app, world }, name: string, folder: string, group: string) => {
    await app.createSession(name, world.folder(folder), group);
  },
);

Given('a session {string} is ready in {string}', async ({ app, world }, name: string, folder: string) => {
  if (!world.folders.has(folder)) world.folders.set(folder, workspace(folder, { askBeforeTools: world.askBeforeTools }));
  await app.createSession(name, world.folder(folder));
  await app.waitReady(name);
});

When('I try to open a session in the relative folder {string}', async ({ app }, folder: string) => {
  await app.fillNewSession({ cwd: folder, name: 'nowhere' });
  await app.submitNewSession();
});

Then('the new session dialog asks for an absolute path', async ({ app }) => {
  await expect(app.newSessionDialog().getByRole('alert')).toHaveText('cwd must be an absolute path');
  await expect(app.newSessionDialog()).toBeVisible();
});

Then('no session was opened', async ({ app }) => {
  await expect(app.tabs()).toHaveCount(0);
  expect(app.observer.sessions.size).toBe(0);
});

Then('{string} is ready', async ({ app }, name: string) => {
  await app.waitReady(name);
});

Then('{string} has a tab', async ({ app }, name: string) => {
  await expect(app.tab(name)).toBeVisible();
});

Then('the tab of {string} is the active one', async ({ app }, name: string) => {
  await expect(app.tab(name)).toHaveAttribute('data-active', 'true');
});

Then('the tab strip shows {int} session(s)', async ({ app }, count: number) => {
  await expect(app.tabs()).toHaveCount(count);
});

/* ------------------------------- terminal ------------------------------ */

Then('the terminal shows the session {string}', async ({ app }, name: string) => {
  const sid = await app.sidOf(name);
  await expect(app.terminal()).toHaveAttribute('data-sid', sid);
  await expect(app.terminalSurface().locator('.xterm-rows')).not.toBeEmpty();
});

/** The frozen screen arrives whole before Claude Code is asked back, and Claude Code then redraws over it. */
Then(
  'the terminal of {string} was sent its frozen screen showing {string}, then resumed',
  async ({ app }, name: string, text: string) => {
    const sid = await app.sidOf(name);
    await expect(app.terminal()).toHaveAttribute('data-sid', sid);
    await expect
      .poll(() => app.snapshots.filter((s) => s.sid === sid).map((s) => squash(s.text)), { timeout: 30_000 })
      .toContainEqual(expect.stringMatching(new RegExp(`${squash(text)}.*resumingthisconversation`, 's')));
  },
);

Then('the folder {string} holds the file {string}', async ({ world }, folder: string, file: string) => {
  await expect.poll(() => existsSync(join(world.folder(folder), file)), { timeout: 30_000 }).toBe(true);
});

Then('the folder {string} does not hold the file {string}', async ({ world }, folder: string, file: string) => {
  expect(existsSync(join(world.folder(folder), file))).toBe(false);
});

Then('only one terminal is mounted', async ({ app }) => {
  await expect(app.page.locator('.xterm')).toHaveCount(1);
});

/** A match scrolls the terminal to it; selecting the tab instead would resume a parked session. */
Then('searching the scrollback of {string} finds {string}', async ({ app }, name: string, text: string) => {
  await app.expectActive(name);
  await app.runAction('Search scrollback');
  const input = app.page.getByRole('textbox', { name: 'Search scrollback' });
  await input.fill(text);
  await expect
    .poll(async () => squash(await app.terminalText()).includes(squash(text)), {
      timeout: 15_000,
      message: `the scrollback of "${name}" holds "${text}"`,
    })
    .toBe(true);
  await input.press('Escape');
});

Then('the terminal of {string} still shows {string}', async ({ app }, name: string, text: string) => {
  if (!(await app.isActive(name))) await app.switchTo(name);
  await expect
    .poll(async () => squash(await app.terminalText()).includes(squash(text)), { timeout: 30_000 })
    .toBe(true);
});

/* -------------------------------- turns -------------------------------- */

When('I ask {string} to set its goal to {string}', async ({ app, world }, name: string, goal: string) => {
  world.turns.set(name, await app.ask(name, prompts.goal(goal)));
  await app.waitTurnEnd(name, world.turn(name));
});

When('I start asking {string} to set its goal to {string}', async ({ app, world }, name: string, goal: string) => {
  world.turns.set(name, await app.ask(name, prompts.goal(goal)));
});

When('I tell {string} the secret word {string}', async ({ app, world }, name: string, word: string) => {
  world.marks.set(`secret:${name}`, word);
  world.turns.set(name, await app.ask(name, prompts.remember(word)));
  await app.waitTurnEnd(name, world.turn(name));
});

When('I ask {string} to show the secret word as its goal', async ({ app, world }, name: string) => {
  world.turns.set(name, await app.ask(name, prompts.goalFromMemory()));
  await app.waitTurnEnd(name, world.turn(name));
});

When('I ask {string} to run {string} in its shell', async ({ app, world }, name: string, command: string) => {
  world.marks.set('command', command);
  world.turns.set(name, await app.ask(name, prompts.bash(command)));
});

Then('{string} finishes its turn', async ({ app, world }, name: string) => {
  await app.waitTurnEnd(name, world.turn(name));
});

Then('{string} worked and went back to idle', async ({ app, world }, name: string) => {
  const sid = await app.sidOf(name);
  await app.waitTurnEnd(name, world.turn(name));
  const states = app.observer.statesSince(sid, world.turn(name));
  expect(states).toContain('working');
  expect(states.at(-1)).toBe('idle');
  await expect(await app.stateMark(name)).toHaveAttribute('data-state', 'idle');
});

/* ------------------------------- renaming ------------------------------- */

When('I rename {string} to {string}', async ({ app }, name: string, next: string) => {
  await app.tab(name).getByRole('tab').dblclick();
  const input = app.page.getByLabel(`rename ${name}`, { exact: true });
  await expect(input).toBeVisible();
  await input.fill(next);
  await input.press('Enter');
  await expect(app.tab(next)).toBeVisible();
});

When('I switch to {string}', async ({ app }, name: string) => {
  await app.switchTo(name);
});

When('I switch to {string} from the fleet', async ({ app }, name: string) => {
  await app.selectFromFleet(name);
  await app.expectActive(name);
});

/* ------------------------------- closing ------------------------------- */

When('I close {string}', async ({ app, world }, name: string) => {
  world.marks.set(`sid:${name}`, await app.sidOf(name));
  await app.tab(name).getByRole('button', { name: `close ${name}`, exact: true }).click();
  const confirm = app.page.getByTestId('confirm-close');
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText(name);
  await confirm.getByRole('button', { name: 'close', exact: true }).click();
});

Then('{string} is gone from the tab strip and the fleet', async ({ app, world }, name: string) => {
  const sid = world.mark<string>(`sid:${name}`);
  await expect(app.page.getByTestId(`tab-${sid}`)).toHaveCount(0);
  await expect(app.page.getByTestId(`fleet-row-${sid}`)).toHaveCount(0);
  await expect.poll(() => app.observer.sessions.has(sid)).toBe(false);
});

Then('{int} Claude Code process(es) run(s) under AugDeck', async ({ deck }, count: number) => {
  await expect
    .poll(() => deck.agentProcesses().length, { timeout: START_MS, message: 'Claude Code processes under the daemon' })
    .toBe(count);
});
