import { expect, type Locator } from '@playwright/test';
import type { GlossaryTerm } from '@augdeck/shared';
import type { App } from '../support/app.js';
import { Then, When } from '../support/fixtures.js';
import { prompts } from '../support/prompts.js';

/** One per occurrence in the visible rows, two when a line break splits it. */
function marks(app: App, term: string): Locator {
  return app.terminalSurface().locator(`[data-testid="glossary-mark"][data-term="${term}"]`);
}

function tooltip(app: App): Locator {
  return app.page.getByTestId('glossary-tooltip');
}

/** The lists the daemon sent for `sid` after `since`, oldest first. */
function declaredSince(app: App, sid: string, since: number): GlossaryTerm[][] {
  const lists: GlossaryTerm[][] = [];
  for (const { at, message } of app.observer.heard) {
    if (at >= since && message.t === 'glossary.set' && message.data.sid === sid) lists.push(message.data.terms);
  }
  return lists;
}

When(
  'I ask {string} to declare that {string} means {string}',
  async ({ app, world }, name: string, term: string, meaning: string) => {
    world.turns.set(name, await app.ask(name, prompts.glossary([{ term, meaning }])));
    await app.waitTurnEnd(name, world.turn(name));
  },
);

Then(
  '{string} has declared that {string} means {string}',
  async ({ app, world }, name: string, term: string, meaning: string) => {
    const lists = declaredSince(app, await app.sidOf(name), world.turn(name));
    expect(lists.length, `"${name}" called ui_glossary in its turn`).toBeGreaterThan(0);
    expect(lists.at(-1)).toEqual([{ term, meaning }]);
  },
);

/** The observer starts over with the daemon, so what it heard is all there was. */
Then('{string} has declared nothing since the restart', async ({ app }, name: string) => {
  expect(declaredSince(app, await app.sidOf(name), 0)).toEqual([]);
});

Then('the terminal of {string} marks {string}', async ({ app }, name: string, term: string) => {
  await expect(app.terminal()).toHaveAttribute('data-sid', await app.sidOf(name));
  await expect(marks(app, term).first(), `"${term}" is marked in the terminal of "${name}"`).toBeVisible();
});

/** Not `hover()`: a mark takes no pointer event, so the terminal under it is what gets hit. */
When('I rest the pointer on the mark of {string}', async ({ app }, term: string) => {
  const box = await marks(app, term).first().boundingBox();
  if (box === null) throw new Error(`no mark of "${term}" on screen`);
  await app.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
});

Then('the terminal explains {string} as {string}', async ({ app }, term: string, meaning: string) => {
  await expect(tooltip(app)).toHaveCount(1);
  await expect(tooltip(app)).toContainText(term);
  await expect(tooltip(app)).toContainText(meaning);
});

When('I move the pointer off the terminal', async ({ app }) => {
  await app.status().hover();
});

Then('the terminal explains nothing', async ({ app }) => {
  await expect(tooltip(app)).toHaveCount(0);
});
