import { expect, type Page } from '@playwright/test';
import { TURN_MS } from '../support/app.js';
import { Given, Then, When } from '../support/fixtures.js';
import { prompts } from '../support/prompts.js';

export const GAUGE_REPORT = 'No circular gauge to show a single ratio at a glance';

Given('AugDeck keeps reports to itself', async ({ deck }) => {
  deck.configure({ config: { feedback: { issues: false } } });
});

When('I ask {string} to report a missing circular gauge', async ({ app, world }, name: string) => {
  world.turns.set(name, await app.ask(name, prompts.feedback(GAUGE_REPORT)));
  await app.waitTurnEnd(name, world.turn(name));
});

Then('AugDeck has {int} report(s) to file', async ({ app }, count: number) => {
  await expect(app.page.getByTestId('feedback-count')).toHaveText(`${count} ${count === 1 ? 'report' : 'reports'} to file`, {
    timeout: 60_000,
  });
});

Then('AugDeck has no report to file', async ({ app }) => {
  await expect(app.page.getByTestId('feedback-count')).toHaveCount(0);
  await expect.poll(() => app.observer.feedback.size).toBe(0);
});

When('I open the reports', async ({ app }) => {
  await app.page.getByTestId('feedback-count').click();
  await expect(app.page.getByTestId('feedback')).toBeVisible();
});

Then('the reports list the missing circular gauge', async ({ app }) => {
  const row = app.page.getByTestId('feedback').locator('[data-testid^="feedback-row-"]');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(GAUGE_REPORT);
  await expect(row).toContainText('missing_component');
});

Then('the reports list one report of a missing {string} component', async ({ app }, label: string) => {
  const row = app.page.getByTestId('feedback').locator('[data-testid^="feedback-row-"]');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('missing_component');
  await expect(row).toContainText(label);
});

/**
 * GitHub is never contacted: every github.com request this page or its popups make is answered
 * here, and the URL the operator would land on is what the scenario reads.
 */
async function stubGitHub(page: Page): Promise<void> {
  await page.context().route('https://github.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<title>stub</title>' }),
  );
}

When('I review the report on GitHub', async ({ app, world }) => {
  await stubGitHub(app.page);
  const popup = app.page.waitForEvent('popup');
  await app.page.getByTestId('feedback').getByRole('button', { name: 'Review on GitHub' }).click();
  const page = await popup;
  world.marks.set('issue url', page.url());
  await page.close();
});

When('I ask {string} to open an issue about a missing circular gauge', async ({ app, world }, name: string) => {
  await stubGitHub(app.page);
  const popup = app.page.waitForEvent('popup', { timeout: TURN_MS });
  world.turns.set(name, await app.ask(name, prompts.feedbackOpen(GAUGE_REPORT)));
  await app.waitTurnEnd(name, world.turn(name));
  const page = await popup;
  world.marks.set('issue url', page.url());
  await page.close();
});

When('I dismiss the report', async ({ app }) => {
  await app.page.getByTestId('feedback').getByRole('button', { name: 'Dismiss' }).click();
});

When('I close the reports', async ({ app }) => {
  await app.page.getByTestId('feedback').getByRole('dialog').press('Escape');
  await expect(app.page.getByTestId('feedback')).toHaveCount(0);
});

Then(
  'a prefilled issue {string} would open in {string}, naming no session or folder',
  async ({ app, world }, title: string, repo: string) => {
    const url = new URL(world.mark<string>('issue url'));
    expect(url.origin).toBe('https://github.com');
    expect(url.pathname).toBe(`/${repo}/issues/new`);
    expect(url.searchParams.get('title')).toBe(title);
    expect(url.searchParams.get('body')).toContain('Report id:');
    const text = decodeURIComponent(url.toString());
    for (const session of app.observer.sessions.values()) {
      expect(text).not.toContain(session.sid);
      expect(text).not.toContain(session.cwd);
    }
    expect(text).not.toContain(app.deck.home);
  },
);
