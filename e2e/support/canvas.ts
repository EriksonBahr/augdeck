import type { FrameLocator, Locator } from '@playwright/test';
import type { App } from './app.js';

/** The canvas of the panel in front. */
export function canvas(app: App): Locator {
  return app.panelBody().getByTestId('panel-canvas');
}

export function board(app: App, title: string): Locator {
  return canvas(app)
    .getByTestId('canvas-board')
    .filter({ has: app.page.locator('.canvas-board-title', { hasText: new RegExp(`^${title}$`) }) });
}

export function boardFrameElement(app: App, title: string): Locator {
  return board(app, title).locator(`iframe[title="board ${title}"]`);
}

/** The board's own page: read for its text, the way the operator reads it. */
export function boardFrame(app: App, title: string): FrameLocator {
  return board(app, title).frameLocator(`iframe[title="board ${title}"]`);
}

/** Fitted to it: centred in the view, and whole. */
export async function viewOn(app: App, shown: Locator): Promise<string> {
  const view = await canvas(app).getByTestId('canvas-viewport').boundingBox();
  const box = await shown.boundingBox();
  if (view === null || box === null) return 'not laid out';
  const off = Math.max(
    Math.abs(box.x + box.width / 2 - (view.x + view.width / 2)),
    Math.abs(box.y + box.height / 2 - (view.y + view.height / 2)),
  );
  const whole = box.x >= view.x && box.y >= view.y && box.x + box.width <= view.x + view.width && box.y + box.height <= view.y + view.height;
  return off < 2 && whole ? 'on it' : `off by ${Math.round(off)} px${whole ? '' : ', cut'}`;
}

/** From a corner of the view: the fitted boards keep clear of the edges. */
export async function dragBackground(app: App): Promise<void> {
  const box = await canvas(app).getByTestId('canvas-viewport').boundingBox();
  if (box === null) throw new Error('the canvas has no view');
  await app.page.mouse.move(box.x + 8, box.y + box.height - 8);
  await app.page.mouse.down();
  await app.page.mouse.move(box.x + 48, box.y + box.height - 28, { steps: 4 });
  await app.page.mouse.up();
}
