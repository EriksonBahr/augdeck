import { expect } from '@playwright/test';
import type { App } from '../support/app.js';
import { Then, When } from '../support/fixtures.js';

async function nameNewGroup(app: App, name: string): Promise<void> {
  const dialog = app.page.getByTestId('new-group-modal');
  await expect(dialog).toBeVisible();
  const field = dialog.getByRole('combobox', { name: 'group' });
  await field.fill(name);
  await field.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(app.groupTab(name)).toBeVisible();
}

When('I create the group {string} from the tab strip menu', async ({ app }, name: string) => {
  const strip = app.page.getByTestId('tabstrip');
  const box = await strip.boundingBox();
  if (box === null) throw new Error('no tab strip');
  await strip.click({ button: 'right', position: { x: box.width - 40, y: box.height / 2 } });
  await app.pick('New group');
  await nameNewGroup(app, name);
});

When('I create the group {string} from the palette', async ({ app }, name: string) => {
  await app.runAction('New group');
  await nameNewGroup(app, name);
});

Then('the group {string} shows {int} session(s)', async ({ app }, name: string, count: number) => {
  const tab = app.groupTab(name);
  await expect(tab).toBeVisible();
  await expect(tab.getByLabel(`${count} sessions`, { exact: true })).toBeVisible();
});

Then('the group {string} shows {int} needing me', async ({ app }, name: string, count: number) => {
  await expect(app.groupTab(name).getByLabel(`${count} need you`, { exact: true })).toBeVisible({ timeout: 5 * 60_000 });
});

Then('the group {string} is gone', async ({ app }, name: string) => {
  await expect(app.groupTab(name)).toHaveCount(0);
});

When('I open the group {string}', async ({ app }, name: string) => {
  const button = app.groupTab(name).getByRole('button', { name: `group ${name}`, exact: true });
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
});

When('I select the group {string}', async ({ app }, name: string) => {
  await app.groupTab(name).getByRole('button', { name: `group ${name}`, exact: true }).click();
});

When('I rename the group {string} to {string} from its menu', async ({ app }, name: string, next: string) => {
  await app.groupTab(name).click({ button: 'right' });
  await app.pick(`Rename group ${name}`);
  const input = app.page.getByLabel(`rename ${name}`, { exact: true });
  await expect(input).toBeVisible();
  await input.fill(next);
  await input.press('Enter');
  await expect(app.groupTab(next)).toBeVisible();
});

When('I remove the group {string} from its menu', async ({ app }, name: string) => {
  await app.groupTab(name).click({ button: 'right' });
  await app.pick(`Remove group ${name}`);
});

When('I remove the group {string} from the palette', async ({ app }, name: string) => {
  await app.runAction(`Remove group ${name}`);
});

Then('AugDeck asks before {int} session(s) go(es) loose', async ({ app }, count: number) => {
  const dialog = app.page.getByTestId('confirm-remove-group');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(`${count} ${count === 1 ? 'session goes' : 'sessions go'} loose`);
});

When('I confirm the removal', async ({ app }) => {
  const dialog = app.page.getByTestId('confirm-remove-group');
  await dialog.getByRole('button', { name: 'remove', exact: true }).click();
  await expect(dialog).toBeHidden();
});

Then('{string} is a loose session', async ({ app }, name: string) => {
  await expect(app.tab(name)).toHaveAttribute('data-in-group', 'false');
});

Then('{string} sits inside the group', async ({ app }, name: string) => {
  await expect(app.tab(name)).toHaveAttribute('data-in-group', 'true');
});

Then('the fleet is scoped to {string}', async ({ app }, group: string) => {
  await app.setDock('sidebar', true);
  const scope = app.page.getByTestId('fleet-scope');
  await expect(scope).toBeVisible();
  await expect(scope).toContainText(group);
  await expect(scope.getByRole('button', { name: 'show the whole fleet' })).toBeVisible();
});

Then('the fleet is not scoped', async ({ app }) => {
  await app.setDock('sidebar', true);
  await expect(app.page.getByTestId('fleet-scope')).toHaveCount(0);
});

When('I show the whole fleet', async ({ app }) => {
  await app.setDock('sidebar', true);
  await app.page.getByTestId('fleet-scope').getByRole('button', { name: 'show the whole fleet' }).click();
});
