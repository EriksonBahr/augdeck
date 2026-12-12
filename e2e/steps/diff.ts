import { expect, type Locator } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { TURN_MS, type App } from '../support/app.js';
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
  await expect(diff(app).locator('.d2h-file-side-diff').first()).toBeVisible();
});

Then('the dock says there is no diff because {string}', async ({ app }, reason: string) => {
  await expect(app.panelHost().getByRole('alert')).toContainText(`No diff: ${reason}.`);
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
