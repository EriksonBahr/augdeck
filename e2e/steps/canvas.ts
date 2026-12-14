import { expect, type ElementHandle, type FrameLocator, type Locator } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TURN_MS, type App } from '../support/app.js';
import { Given, Then, When } from '../support/fixtures.js';
import { prompts } from '../support/prompts.js';
import type { World } from '../support/world.js';

/**
 * Two boards. The cart's script writes the counter only when "Add" is clicked: a restarted board
 * shows "No items yet" again, so a counter that outlives an edit proves the page was patched.
 */
const TWO_BOARDS = [
  '<!doctype html>',
  '<html>',
  '<title>Checkout</title>',
  '<style>body { margin: 0; padding: 16px; font: 15px system-ui, sans-serif; }</style>',
  '<template data-board="cart" data-title="Cart" data-w="390" data-h="600">',
  '  <h1>Your cart</h1>',
  '  <p id="count">No items yet</p>',
  '  <button id="add">Add</button>',
  '  <a href="#pay">Pay</a>',
  '  <script>',
  '    let items = 0;',
  "    document.getElementById('add').addEventListener('click', () => {",
  '      items += 1;',
  "      document.getElementById('count').textContent = 'Items: ' + items;",
  '    });',
  '  </script>',
  '</template>',
  '<template data-board="pay" data-title="Payment" data-w="390" data-h="600">',
  '  <h1>Payment</h1>',
  '  <button>Pay now</button>',
  '</template>',
  '</html>',
  '',
].join('\n');

function designPath(world: World, file: string): string {
  return world.mark<string>(`design:${file}`);
}

function canvas(app: App): Locator {
  return app.panelBody().getByTestId('panel-canvas');
}

function board(app: App, title: string): Locator {
  return canvas(app)
    .getByTestId('canvas-board')
    .filter({ has: app.page.locator('.canvas-board-title', { hasText: new RegExp(`^${title}$`) }) });
}

function boardFrameElement(app: App, title: string): Locator {
  return board(app, title).locator(`iframe[title="board ${title}"]`);
}

/** The board's own page: read for its text, the way the operator reads it. */
function boardFrame(app: App, title: string): FrameLocator {
  return board(app, title).frameLocator(`iframe[title="board ${title}"]`);
}

Given('a design file {string} of two boards in {string}', async ({ world }, file: string, folder: string) => {
  const path = join(world.folder(folder), file);
  writeFileSync(path, TWO_BOARDS);
  world.marks.set(`design:${file}`, path);
});

When(
  'I ask {string} to open the design file {string} as the canvas {string} titled {string}',
  async ({ app, world }, name: string, file: string, panelId: string, title: string) => {
    world.turns.set(name, await app.ask(name, prompts.canvas(panelId, title, designPath(world, file))));
    await app.waitTurnEnd(name, world.turn(name));
  },
);

When(
  'I ask {string} to replace {string} with {string} in the design file {string} with its Edit tool',
  async ({ app, world }, name: string, from: string, to: string, file: string) => {
    world.turns.set(name, await app.ask(name, prompts.edit(designPath(world, file), from, to)));
    await app.waitTurnEnd(name, world.turn(name));
  },
);

When('I tell {string} to answer my canvas comments with their capital words as its goal', async ({ app, world }, name: string) => {
  world.turns.set(name, await app.ask(name, prompts.answerReview('canvas comments')));
  await app.waitTurnEnd(name, world.turn(name));
});

Then('the canvas shows the boards {string} and {string}', async ({ app }, first: string, second: string) => {
  await expect(canvas(app).locator('.canvas-board-title')).toHaveText([first, second]);
  await expect(boardFrameElement(app, first)).toHaveCount(1);
  await expect(boardFrameElement(app, second)).toHaveCount(1);
});

When('I click {string} on the board {string} {int} times', async ({ app }, button: string, title: string, times: number) => {
  const control = boardFrame(app, title).getByRole('button', { name: button, exact: true });
  for (let i = 0; i < times; i += 1) await control.click();
});

Then('the board {string} shows {string}', async ({ app }, title: string, text: string) => {
  await expect(boardFrame(app, title).locator('body')).toContainText(text, { timeout: TURN_MS });
});

When('I remember the board {string}', async ({ app, world }, title: string) => {
  world.marks.set(`board:${title}`, await boardFrameElement(app, title).elementHandle());
});

/** A restart mounts a new frame for the board: the one remembered would have left the page. */
Then('the board {string} is the same one', async ({ app, world }, title: string) => {
  const kept = world.mark<ElementHandle<HTMLIFrameElement>>(`board:${title}`);
  expect(await kept.evaluate((frame) => frame.isConnected)).toBe(true);
  const current = await boardFrameElement(app, title).elementHandle();
  expect(await app.page.evaluate(([a, b]) => a === b, [kept, current] as const)).toBe(true);
});

/* --------------------------------- esc -------------------------------- */

When('I click inside the board {string}', async ({ app }, title: string) => {
  await boardFrame(app, title).locator('h1').click();
});

/** From a corner of the view: the fitted boards keep clear of the edges. */
When('I drag the canvas background', async ({ app }) => {
  const box = await canvas(app).getByTestId('canvas-viewport').boundingBox();
  if (box === null) throw new Error('the canvas has no view');
  await app.page.mouse.move(box.x + 8, box.y + box.height - 8);
  await app.page.mouse.down();
  await app.page.mouse.move(box.x + 48, box.y + box.height - 28, { steps: 4 });
  await app.page.mouse.up();
});

When('I turn comments on in the canvas', async ({ app }) => {
  await canvas(app).getByTestId('canvas-comment').click();
  await expect(canvas(app)).toHaveAttribute('data-picking', 'true');
});

When('I press esc in the canvas', async ({ app }) => {
  await app.press('Escape');
});

Then('comments are off in the canvas', async ({ app }) => {
  await expect(canvas(app)).toHaveAttribute('data-picking', 'false');
  await expect(canvas(app).getByTestId('canvas-comment')).toHaveAttribute('aria-pressed', 'false');
});

/* ------------------------------ comments ----------------------------- */

async function writeComment(app: App, body: string): Promise<void> {
  const box = canvas(app).getByTestId('canvas-comment-box');
  await box.getByRole('textbox', { name: 'Comment' }).fill(body);
  await box.getByRole('button', { name: 'Add comment' }).click();
  await expect(box).toHaveCount(0);
}

When(
  'I comment {string} on the button {string} of the board {string}',
  async ({ app }, body: string, button: string, title: string) => {
    await canvas(app).getByTestId('canvas-comment').click();
    await expect(canvas(app)).toHaveAttribute('data-picking', 'true');
    await boardFrame(app, title).getByRole('button', { name: button, exact: true }).click();
    await writeComment(app, body);
  },
);

When('I comment {string} on the whole board {string}', async ({ app }, body: string, title: string) => {
  await canvas(app).getByTestId('canvas-comment').click();
  await board(app, title).getByRole('button', { name: title, exact: true }).click();
  await writeComment(app, body);
});

Then('the canvas holds {int} comment(s)', async ({ app }, count: number) => {
  await expect(canvas(app).getByTestId('canvas-comment-item')).toHaveCount(count);
  await expect(canvas(app).getByTestId('canvas-pin')).toHaveCount(count);
});

Then('the canvas holds no comment', async ({ app }) => {
  await expect(canvas(app).getByTestId('canvas-comments')).toHaveCount(0);
  await expect(canvas(app).getByTestId('canvas-pin')).toHaveCount(0);
});

When('I send the canvas comments', async ({ app, world }) => {
  const send = canvas(app).getByTestId('canvas-comments').getByRole('button', { name: /^Send \d+ comments?$/ });
  await expect(send).toBeEnabled();
  world.marks.set('sent', Date.now());
  await send.click();
});

/* -------------------------------- save ------------------------------- */

When('I save the canvas to the project', async ({ app }) => {
  await canvas(app).getByRole('button', { name: 'Save to project' }).click();
});

/** At dock width the path is the mark's tooltip; wide, it follows "Saved ·" as well. */
Then('the canvas says it was saved to {string}', async ({ app }, path: string) => {
  const saved = canvas(app).getByTestId('canvas-saved');
  await expect(saved).toHaveText(/^Saved( · .+)?$/);
  await expect(saved).toHaveAttribute('title', path);
});

Then(
  'the file {string} in {string} holds the design file {string}',
  async ({ world }, path: string, folder: string, file: string) => {
    const draft = readFileSync(designPath(world, file), 'utf8');
    expect(readFileSync(join(world.folder(folder), path), 'utf8')).toBe(draft);
  },
);
