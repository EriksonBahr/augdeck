import { expect } from '@playwright/test';
import { Then, When } from '../support/fixtures.js';

When('I archive {string} from its tab menu', async ({ app, world }, name: string) => {
  const sid = await app.sidOf(name);
  world.marks.set(`sid:${name}`, sid);
  await app.tab(name).click({ button: 'right' });
  await app.pick(`Archive ${name}`);
  await expect(app.page.getByTestId(`tab-${sid}`)).toHaveCount(0, { timeout: 30_000 });
});

When('I archive the active session from the palette', async ({ app, world }) => {
  const active = app.tabs().and(app.page.locator('[data-active="true"]'));
  const name = (await active.locator('.tab-name').innerText()).trim();
  const sid = await app.sidOf(name);
  world.marks.set(`sid:${name}`, sid);
  await app.runAction('Archive session');
  await expect(app.page.getByTestId(`tab-${sid}`)).toHaveCount(0, { timeout: 30_000 });
});

When('I open the history', async ({ app }) => {
  await app.runAction('History…');
  await expect(app.page.getByTestId('history')).toBeVisible();
});

Then('the history lists {string}', async ({ app, world }, name: string) => {
  const sid = world.mark<string>(`sid:${name}`);
  if (!(await app.page.getByTestId('history').isVisible())) {
    await app.runAction('History…');
  }
  const row = app.page.getByTestId(`history-row-${sid}`);
  await expect(row).toBeVisible();
  await expect(row).toContainText(name);
  await expect(app.page.getByTestId(`history-archived-${sid}`)).toContainText('archived');
});

When('I restore {string} from the history', async ({ app, world }, name: string) => {
  const sid = world.mark<string>(`sid:${name}`);
  if (!(await app.page.getByTestId('history').isVisible())) await app.runAction('History…');
  await app.page.getByTestId(`history-row-${sid}`).click();
  await expect(app.page.getByTestId('history')).toBeHidden();
});

When('I search the palette for {string}', async ({ app }, text: string) => {
  if (!(await app.palette().isVisible())) await app.leader('k');
  await app.palette().getByPlaceholder('sessions and actions…').fill(text);
});

Then('the palette offers {string} as archived', async ({ app, world }, name: string) => {
  const sid = world.mark<string>(`sid:${name}`);
  const item = app.page.getByTestId(`palette-archived-${sid}`);
  await expect(item).toBeVisible();
  await expect(item).toContainText('archived ·');
});

When('I pick {string} from the palette', async ({ app, world }, name: string) => {
  const sid = world.mark<string>(`sid:${name}`);
  await app.page.getByTestId(`palette-archived-${sid}`).click();
  await expect(app.palette()).toBeHidden();
});
