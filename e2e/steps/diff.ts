import { expect, type Locator } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { LOOK_WINDOW_MS, TURN_MS, type App } from '../support/app.js';
import { Given, Then, When } from '../support/fixtures.js';
import { prompts } from '../support/prompts.js';
import { workspace } from '../support/workspaces.js';

/* ------------------------------ git folders ------------------------------ */

/** The operator's global settings stay out: no signing, no hooks, no identity of theirs. */
function git(dir: string, ...args: string[]): void {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  execFileSync(
    'git',
    [
      '-c', 'user.name=Test',
      '-c', 'user.email=test@example.invalid',
      '-c', 'commit.gpgsign=false',
      '-c', 'core.hooksPath=/dev/null',
      ...args,
    ],
    { cwd: dir, env, stdio: 'pipe' },
  );
}

function write(dir: string, path: string, text: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

Given('a git project folder {string} with a commit', async ({ world }, name: string) => {
  const dir = workspace(name, { askBeforeTools: world.askBeforeTools });
  git(dir, 'init', '-q', '-b', 'main');
  write(dir, 'src/app.ts', 'export const answer = 1;\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'first');
  world.folders.set(name, dir);
});

When('I change the file {string} in {string}', async ({ world }, path: string, folder: string) => {
  const dir = world.folder(folder);
  write(dir, path, `${readFileSync(join(dir, path), 'utf8')}export const changed = true;\n`);
});

When('I add the file {string} in {string}', async ({ world }, path: string, folder: string) => {
  write(world.folder(folder), path, '# added\n');
});

When('I start a branch {string} in {string}', async ({ world }, branch: string, folder: string) => {
  git(world.folder(folder), 'checkout', '-q', '-b', branch);
});

When('I commit everything in {string}', async ({ world }, folder: string) => {
  const dir = world.folder(folder);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'work');
});

/* --------------------------------- the diff -------------------------------- */

function diff(app: App): Locator {
  return app.panelHost().getByTestId('panel-diff');
}

function fileRow(app: App, path: string): Locator {
  return diff(app).locator(`.diff-file[data-path="${path}"]`);
}

When('I ask for the diff with the leader key', async ({ app }) => {
  await app.leader('g');
});

When('I ask for the diff from the palette with {string}', async ({ app }, action: string) => {
  await app.runAction(action);
});

When(
  'I ask {string} to show the diff {string} titled {string} changing {string}',
  async ({ app, world }, name: string, panelId: string, title: string, path: string) => {
    const unified = [
      `--- a/${path}`,
      `+++ b/${path}`,
      '@@ -1 +1 @@',
      '-export const answer = 1;',
      '+export const answer = 2;',
      '',
    ].join('\n');
    world.turns.set(name, await app.ask(name, prompts.diff(panelId, title, [{ path, unified }])));
    await app.waitTurnEnd(name, world.turn(name));
  },
);

Then('the diff lists {string} as {string}', async ({ app }, path: string, status: string) => {
  await expect(fileRow(app, path)).toHaveAttribute('data-status', status, { timeout: TURN_MS });
});

Then('the diff does not list {string}', async ({ app }, path: string) => {
  await expect(fileRow(app, path)).toHaveCount(0);
});

Then('the diff summary reads {string}', async ({ app }, text: string) => {
  await expect(diff(app).getByTestId('diff-summary')).toHaveText(text);
});

When('I open {string} in the diff', async ({ app }, path: string) => {
  const row = diff(app).getByRole('button', { name: path, exact: true });
  await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
});

Then('the diff shows {string}', async ({ app }, text: string) => {
  await expect(diff(app).getByTestId('diff-body').first()).toContainText(text);
});

When('I mark {string} as viewed', async ({ app }, path: string) => {
  await diff(app).getByRole('checkbox', { name: `Viewed ${path}` }).check();
});

Then('the diff reads {string}', async ({ app }, text: string) => {
  await expect(diff(app).getByTestId('diff-viewed-count')).toHaveText(text);
});

When('I refresh the diff', async ({ app }) => {
  const refresh = diff(app).getByRole('button', { name: 'Refresh diff' });
  await expect(refresh).toBeEnabled();
  await refresh.click();
});

When('I pick the {string} scope of the diff', async ({ app }, scope: string) => {
  await diff(app).getByRole('group', { name: 'Diff scope' }).getByRole('button', { name: scope, exact: true }).click();
});

Then('the diff scope is {string}', async ({ app }, scope: string) => {
  const button = diff(app).getByRole('group', { name: 'Diff scope' }).getByRole('button', { name: scope, exact: true });
  await expect(button).toHaveAttribute('aria-pressed', 'true');
});

Then('the diff has no scope or refresh', async ({ app }) => {
  await expect(diff(app).getByRole('group', { name: 'Diff scope' })).toHaveCount(0);
  await expect(diff(app).getByRole('button', { name: 'Refresh diff' })).toHaveCount(0);
});

Then('the diff puts the files beside the chosen one', async ({ app }) => {
  await expect(diff(app)).toHaveAttribute('data-layout', 'columns');
  await expect(diff(app).locator('.diff-chosen .d2h-files-diff').first()).toBeVisible();
});

Then('the dock says there is no diff because {string}', async ({ app }, reason: string) => {
  await expect(app.panelHost().getByRole('alert')).toContainText(`No diff: ${reason}.`);
});

/* ------------------------------ review comments ----------------------------- */

const REVIEWED = 'src/app.ts';

/** Relative: usable as a `has` filter, which is evaluated inside the outer element. */
function card(app: App, body: string): Locator {
  return app.page.getByTestId('diff-note').filter({ has: app.page.getByText(body, { exact: true }) });
}

function note(app: App, body: string): Locator {
  return diff(app).locator(card(app, body));
}

function underItsLine(app: App, body: string): Locator {
  return diff(app).locator('.diff-note-row').filter({ has: card(app, body) });
}

async function openFile(app: App, path: string): Promise<void> {
  const row = diff(app).getByRole('button', { name: path, exact: true });
  await expect(row).toBeVisible({ timeout: TURN_MS });
  if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
}

When(
  'I ask {string} to review the change {string} titled {string} with the findings {string} and {string}',
  async ({ app, world }, name: string, panelId: string, title: string, first: string, second: string) => {
    const unified = [
      `--- a/${REVIEWED}`,
      `+++ b/${REVIEWED}`,
      '@@ -1 +1 @@',
      '-export const answer = 1;',
      '+export const answer = 2;',
      '',
    ].join('\n');
    const comments = [
      { id: 'f1', path: REVIEWED, line: 1, body: first, severity: 'bug' },
      { id: 'f2', path: REVIEWED, line: 1, side: 'old', body: second },
    ];
    world.turns.set(name, await app.ask(name, prompts.review(panelId, title, [{ path: REVIEWED, unified }], comments)));
    await app.waitTurnEnd(name, world.turn(name));
  },
);

When('I tell {string} to answer my review with its capital words as its goal', async ({ app, world }, name: string) => {
  world.turns.set(name, await app.ask(name, prompts.answerReview()));
  await app.waitTurnEnd(name, world.turn(name));
});

When('I show the panel {string}', async ({ app }, panelId: string) => {
  await app.showPanel(panelId);
});

Then('the diff shows the comment {string} from Claude under its line', async ({ app }, body: string) => {
  await openFile(app, REVIEWED);
  await expect(note(app, body)).toHaveAttribute('data-by', 'agent');
  await expect(underItsLine(app, body)).toHaveCount(1);
});

When('I dismiss the comment {string}', async ({ app }, body: string) => {
  await note(app, body).getByRole('button', { name: 'Dismiss' }).click();
  await expect(note(app, body)).toHaveAttribute('data-state', 'dismissed');
});

When('I comment {string} on line {int} of {string}', async ({ app }, body: string, line: number, path: string) => {
  await openFile(app, path);
  const file = diff(app).locator(`.diff-file[data-path="${path}"]`);
  const number = file
    .locator('td.d2h-code-linenumber')
    .filter({ has: app.page.locator('.line-num2', { hasText: new RegExp(`^\\s*${line}\\s*$`) }) });
  await number.click();
  const box = file.getByTestId('diff-comment-box');
  await box.getByRole('textbox').fill(body);
  await box.getByRole('button', { name: 'Comment' }).click();
  await expect(note(app, body)).toHaveAttribute('data-by', 'operator');
});

Then('my comment {string} on {string} is {string}', async ({ app }, body: string, path: string, state: string) => {
  await openFile(app, path);
  await expect(note(app, body)).toHaveAttribute('data-state', state, { timeout: TURN_MS });
  await expect(underItsLine(app, body)).toHaveCount(1);
});

Then('the comment {string} is {string}', async ({ app }, body: string, state: string) => {
  await expect(note(app, body)).toHaveAttribute('data-state', state);
});

Then('the review bar reads {string}', async ({ app }, text: string) => {
  await expect(diff(app).getByTestId('diff-review-bar').locator('.diff-review-counts')).toHaveText(text);
});

When('I send the review', async ({ app, world }) => {
  const send = diff(app).getByRole('button', { name: /^Send \d+ to session$/ });
  await expect(send).toBeEnabled();
  world.marks.set('sent', Date.now());
  await send.click();
});

Then('Send says {string}', async ({ app }, text: string) => {
  await expect(diff(app).getByTestId('diff-review-refused')).toHaveText(text);
});

/** One message is one turn: comments split over several prompts would start several. */
Then('{string} took the review/comments as one turn', async ({ app, world }, name: string) => {
  const sid = await app.sidOf(name);
  const since = world.mark<number>('sent');
  await app.waitTurnEnd(name, since);
  await app.observeQuiet(sid, Date.now(), LOOK_WINDOW_MS);
  const states = app.observer.statesSince(sid, since);
  const starts = states.filter((state, i) => state === 'working' && states[i - 1] !== 'working').length;
  expect(starts).toBe(1);
});

/* ------------------------------ expanded panel ------------------------------ */

function host(app: App): Locator {
  return app.panelHost().getByTestId('panel-host');
}

When('I expand the panel {string}', async ({ app }, panelId: string) => {
  await app.showPanel(panelId);
  await app.panelHost().getByRole('button', { name: 'Expand panel' }).click();
});

When('I expand the panel {string} with the leader key', async ({ app }, panelId: string) => {
  await app.showPanel(panelId);
  await app.leader('e');
});

When('I close the expanded panel with esc', async ({ app }) => {
  await app.press('Escape');
});

When('I close the expanded panel with Close', async ({ app }) => {
  await host(app).getByRole('button', { name: /^Close/ }).click();
});

When('I press esc inside the panel {string}', async ({ app }, panelId: string) => {
  await app.appFrame(panelId).getByRole('button').first().focus();
  await app.press('Escape');
});

Then('the panel {string} is expanded', async ({ app }, panelId: string) => {
  await expect(host(app)).toHaveAttribute('data-expanded', 'true');
  await expect(app.panelBody()).toHaveAttribute('data-panel-id', panelId);
  const viewport = app.page.viewportSize();
  const box = await host(app).boundingBox();
  expect(viewport).not.toBeNull();
  expect(box).toMatchObject({ x: 0, y: 0, width: viewport?.width, height: viewport?.height });
  const onTop = await app.page.evaluate(() => {
    const el = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    return el?.closest('[data-testid="panel-host"]') !== null && el !== null;
  });
  expect(onTop).toBe(true);
});

Then('the panel {string} is back in the dock', async ({ app }, panelId: string) => {
  await expect(host(app)).toHaveAttribute('data-expanded', 'false');
  await expect(app.panelTab(panelId)).toBeVisible();
  await expect(app.panelBody()).toHaveAttribute('data-panel-id', panelId);
  const viewport = app.page.viewportSize();
  const box = await host(app).boundingBox();
  expect(box?.width ?? 0).toBeLessThan(viewport?.width ?? 0);
  await expect(app.terminalSurface()).toBeVisible();
});

Then('the expanded panel {string} shows {string}', async ({ app }, panelId: string, text: string) => {
  const kind = await app.panelBody().getAttribute('data-kind');
  const body =
    kind === 'app'
      ? app.appFrame(panelId).locator('body')
      : kind === 'html'
        ? app.htmlFrame(panelId).locator('body')
        : app.panelBody();
  await expect(body).toContainText(text);
});
