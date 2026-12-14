import { expect, type Locator } from '@playwright/test';
import type { DataTable } from 'playwright-bdd';
import { LOOK_WINDOW_MS, TURN_MS, type App } from '../support/app.js';
import { Then, When } from '../support/fixtures.js';
import { COUNTER_VIEW, DETAILS_VIEW, HOOK_MISUSE_VIEW, SELF_SIZING_VIEW, prompts } from '../support/prompts.js';

type DataTableLike = Pick<DataTable, 'hashes'>;

interface Click {
  panelId: string;
  at: number;
}

/* ------------------------------ typed panels ----------------------------- */

When(
  'I ask {string} to show the task list {string} titled {string} with:',
  async ({ app, world }, name: string, panelId: string, title: string, table: DataTableLike) => {
    const tasks = table.hashes().map((row, index) => ({
      id: `t${index + 1}`,
      title: row['task'] ?? '',
      status: row['status'] ?? 'todo',
    }));
    world.tasklists.set(panelId, tasks);
    world.marks.set(`title:${panelId}`, title);
    world.turns.set(name, await app.ask(name, prompts.tasklist(panelId, title, tasks)));
    await app.waitTurnEnd(name, world.turn(name));
  },
);

When(
  'I ask {string} to mark {string} as {string} in the task list {string}',
  async ({ app, world }, name: string, task: string, status: string, panelId: string) => {
    const tasks = (world.tasklists.get(panelId) ?? []).map((t) => (t.title === task ? { ...t, status } : t));
    if (!tasks.some((t) => t.title === task)) throw new Error(`no task "${task}" in "${panelId}"`);
    world.tasklists.set(panelId, tasks);
    const title = world.mark<string>(`title:${panelId}`);
    world.turns.set(name, await app.ask(name, prompts.tasklist(panelId, title, tasks)));
    await app.waitTurnEnd(name, world.turn(name));
  },
);

Then('the panel {string} lists:', async ({ app }, panelId: string, table: DataTableLike) => {
  await app.showPanel(panelId);
  const rows = app.panelBody().getByTestId('panel-tasklist').locator('li');
  const wanted = table.hashes();
  await expect(rows.locator('.panel-task-title')).toHaveText(wanted.map((row) => row['task'] ?? ''), { timeout: TURN_MS });
  for (const [index, row] of wanted.entries()) {
    await expect(rows.nth(index)).toHaveAttribute('data-status', row['status'] ?? '');
  }
});

When(
  'I ask {string} to show the progress {string} titled {string} at {int} of {int}',
  async ({ app, world }, name: string, panelId: string, title: string, current: number, total: number) => {
    world.turns.set(name, await app.ask(name, prompts.progress(panelId, title, current, total, `file ${current}`)));
    await app.waitTurnEnd(name, world.turn(name));
  },
);

Then('the progress {string} reads {string}', async ({ app }, panelId: string, text: string) => {
  await app.showPanel(panelId);
  await expect(app.panelBody().getByTestId('progress-count')).toHaveText(text, { timeout: TURN_MS });
});

Then('the collapsed context rail reads {string}', async ({ app }, badge: string) => {
  await app.setDock('context', false);
  await expect(app.rail('context').locator('.dock-rail-badge')).toHaveText(badge);
});

When(
  'I ask {string} to show the generic panel {string} titled {string}',
  async ({ app, world }, name: string, panelId: string, title: string) => {
    const data = { gauge: { value: 0.72, max: 1 }, unit: 'ratio' };
    world.turns.set(name, await app.ask(name, prompts.other(panelId, title, 'circular gauge', data)));
    await app.waitTurnEnd(name, world.turn(name));
  },
);

When('I ask {string} to remove the panel {string}', async ({ app, world }, name: string, panelId: string) => {
  world.turns.set(name, await app.ask(name, prompts.removePanel(panelId)));
  await app.waitTurnEnd(name, world.turn(name));
});

Then('{string} shows the panel {string}', async ({ app }, name: string, title: string) => {
  if (!(await app.isActive(name))) await app.switchTo(name);
  await app.setDock('context', true);
  await expect(app.panelTabs().filter({ hasText: title })).toHaveCount(1, { timeout: TURN_MS });
});

Then('the panel {string} has exactly one tab', async ({ app }, panelId: string) => {
  await app.setDock('context', true);
  await expect(app.panelTab(panelId)).toHaveCount(1);
});

Then('the panel {string} is gone', async ({ app }, panelId: string) => {
  await app.setDock('context', true);
  await expect(app.panelTab(panelId)).toHaveCount(0, { timeout: TURN_MS });
});

Then('the context dock is open on the panel {string}', async ({ app }, panelId: string) => {
  await expect(app.rail('context')).toHaveAttribute('aria-expanded', 'true');
  await expect(app.panelBody()).toHaveAttribute('data-panel-id', panelId);
});

Then('the context dock shows no panels', async ({ app }) => {
  await app.setDock('context', true);
  await expect(app.panelHost().getByTestId('panel-host-empty')).toBeVisible();
});

Then('the panel {string} renders as a {string} panel', async ({ app }, panelId: string, kind: string) => {
  await app.showPanel(panelId);
  await expect(app.panelBody()).toHaveAttribute('data-kind', kind);
  await expect(app.panelBody().getByTestId(`panel-${kind}`)).toBeVisible();
  await expect(app.panelBody().getByTestId('panel-invalid')).toHaveCount(0);
});

/* --------------------------------- diagrams ------------------------------ */

/** Far wider than a dock: fitted, it is drawn well below its natural size. */
const WIDE_FLOW =
  'graph LR; ' + Array.from({ length: 10 }, (_, i) => `S${i}[Step ${i} of the order]`).join(' --> ');

function viewport(app: { panelBody(): Locator }): Locator {
  return app.panelBody().getByTestId('diagram-viewport');
}

async function scalePercent(app: { panelBody(): Locator }): Promise<number> {
  const text = (await app.panelBody().getByTestId('diagram-scale').textContent()) ?? '';
  return Number.parseInt(text, 10);
}

async function drawingWidth(app: { panelBody(): Locator }): Promise<number> {
  const box = await viewport(app).locator('svg').first().boundingBox();
  return box?.width ?? 0;
}

async function scrollOf(app: { panelBody(): Locator }): Promise<{ left: number; top: number }> {
  return viewport(app).evaluate((el) => ({ left: el.scrollLeft, top: el.scrollTop }));
}

When(
  'I ask {string} to draw the wide diagram {string} titled {string}',
  async ({ app, world }, name: string, panelId: string, title: string) => {
    world.turns.set(name, await app.ask(name, prompts.mermaid(panelId, title, WIDE_FLOW)));
    await app.waitTurnEnd(name, world.turn(name));
    await app.showPanel(panelId);
  },
);

Then('the diagram is fitted to the panel', async ({ app, world }) => {
  const fit = app.panelBody().getByRole('button', { name: 'Fit' });
  await expect(fit).toHaveAttribute('aria-pressed', 'true', { timeout: TURN_MS });
  const width = (await viewport(app).boundingBox())?.width ?? 0;
  await expect.poll(() => drawingWidth(app)).toBeLessThanOrEqual(width);
  const percent = await scalePercent(app);
  expect(percent).toBeLessThan(100);
  if (!world.marks.has('fit')) world.marks.set('fit', { percent, width: await drawingWidth(app) });
  else expect(percent).toBe(world.mark<{ percent: number }>('fit').percent);
});

When('I scroll over the diagram with the wheel', async ({ app }) => {
  const box = await viewport(app).boundingBox();
  if (box === null) throw new Error('no diagram on screen');
  await app.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await app.page.mouse.wheel(0, 200);
});

When('I zoom into the diagram with ctrl and the wheel', async ({ app }) => {
  const box = await viewport(app).boundingBox();
  if (box === null) throw new Error('no diagram on screen');
  await app.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await app.page.keyboard.down('Control');
  await app.page.mouse.wheel(0, -150);
  await app.page.keyboard.up('Control');
});

Then('the diagram is still fitted', async ({ app, world }) => {
  await expect(app.panelBody().getByRole('button', { name: 'Fit' })).toHaveAttribute('aria-pressed', 'true');
  expect(await scalePercent(app)).toBe(world.mark<{ percent: number }>('fit').percent);
});

/** The SVG itself is drawn larger: no transform, a wider box, the same element. */
Then('the diagram is drawn larger than fitted', async ({ app, world }) => {
  const fit = world.mark<{ percent: number; width: number }>('fit');
  await expect.poll(() => scalePercent(app)).toBeGreaterThan(fit.percent);
  const percent = await scalePercent(app);
  await expect
    .poll(() => drawingWidth(app))
    .toBeGreaterThan(fit.width * (percent / fit.percent) * 0.95);
  const transform = await viewport(app).locator('svg').first().evaluate((el) => getComputedStyle(el).transform);
  expect(transform).toBe('none');
  await expect(app.panelBody().getByRole('button', { name: 'Fit' })).toHaveAttribute('aria-pressed', 'false');
});

/** From a point on the drawing: the empty viewport around it is where its scrollbars are. */
When('I drag the diagram to the left', async ({ app, world }) => {
  world.marks.set('scroll', await scrollOf(app));
  const box = await viewport(app).boundingBox();
  const drawing = await viewport(app).locator('svg').first().boundingBox();
  if (box === null || drawing === null) throw new Error('no diagram on screen');
  const x = box.x + box.width / 2;
  const y = Math.max(box.y, drawing.y) + Math.min(drawing.height, box.height) / 2;
  await app.page.mouse.move(x, y);
  await app.page.mouse.down();
  await app.page.mouse.move(x - 120, y, { steps: 6 });
  await app.page.mouse.up();
});

Then('the view has moved along the diagram', async ({ app, world }) => {
  const before = world.mark<{ left: number }>('scroll');
  await expect.poll(async () => (await scrollOf(app)).left).toBeGreaterThan(before.left + 60);
});

When('I double-click the diagram', async ({ app }) => {
  const box = await viewport(app).boundingBox();
  if (box === null) throw new Error('no diagram on screen');
  await app.page.mouse.dblclick(box.x + box.width / 2, box.y + Math.min(box.height / 2, 20));
});

/* -------------------------------- panel zoom ----------------------------- */

interface Drawn {
  text: string;
  height: number;
  level: number;
  header: number;
}

type PanelApp = Pick<
  App,
  'showPanel' | 'panelHost' | 'panelBody' | 'appFrame' | 'appFrameElement' | 'htmlFrame' | 'htmlFrameElement'
>;

function zoomGroup(app: PanelApp): Locator {
  return app.panelHost().getByRole('group', { name: 'Panel zoom' });
}

async function zoomLevel(app: PanelApp): Promise<number> {
  const text = (await zoomGroup(app).getByRole('button', { name: /^Reset zoom/ }).textContent()) ?? '';
  return Number.parseInt(text, 10);
}

async function headerHeight(app: PanelApp): Promise<number> {
  return (await app.panelHost().getByRole('tablist').boundingBox())?.height ?? 0;
}

/**
 * Window pixels. A box read inside a frame is in the frame's own pixels, which the zoom scales:
 * the frame element's drawn width over its own width is that scale.
 */
async function drawnHeight(app: PanelApp, panelId: string, text: string): Promise<number> {
  const kind = await app.panelBody().getAttribute('data-kind');
  if (kind !== 'app' && kind !== 'html') {
    return (await app.panelBody().getByText(text, { exact: true }).boundingBox())?.height ?? 0;
  }
  const element = kind === 'app' ? app.appFrameElement(panelId) : app.htmlFrameElement(panelId);
  const frame = kind === 'app' ? app.appFrame(panelId) : app.htmlFrame(panelId);
  const own = await frame.getByText(text, { exact: true }).evaluate((el) => el.getBoundingClientRect().height);
  const drawnWidth = (await element.boundingBox())?.width ?? 0;
  const ownWidth = await element.evaluate((el) => (el as HTMLElement).offsetWidth);
  return ownWidth > 0 ? own * (drawnWidth / ownWidth) : 0;
}

When(
  'I remember how large {string} is drawn in the panel {string}',
  async ({ app, world }, text: string, panelId: string) => {
    await app.showPanel(panelId);
    await expect.poll(() => drawnHeight(app, panelId, text), { timeout: TURN_MS }).toBeGreaterThan(0);
    const drawn: Drawn = {
      text,
      height: await drawnHeight(app, panelId, text),
      level: await zoomLevel(app),
      header: await headerHeight(app),
    };
    world.marks.set(`drawn:${panelId}`, drawn);
  },
);

When('I zoom the panel {string} in to {int}%', async ({ app }, panelId: string, percent: number) => {
  await app.showPanel(panelId);
  const zoomIn = zoomGroup(app).getByRole('button', { name: 'Zoom in' });
  for (let level = await zoomLevel(app); level < percent; level = await zoomLevel(app)) {
    await zoomIn.click();
    await expect.poll(() => zoomLevel(app)).toBeGreaterThan(level);
  }
  expect(await zoomLevel(app)).toBe(percent);
});

When('I set the panel {string} back to 100% from its percentage', async ({ app }, panelId: string) => {
  await app.showPanel(panelId);
  await zoomGroup(app).getByRole('button', { name: /^Reset zoom/ }).click();
  await expect.poll(() => zoomLevel(app)).toBe(100);
});

/** Within 15%: a fractional scale rounds line boxes, most of all inside a frame. */
Then('{string} is drawn at {int}% in the panel {string}', async ({ app, world }, text: string, percent: number, panelId: string) => {
  const before = world.mark<Drawn>(`drawn:${panelId}`);
  expect(before.text).toBe(text);
  await app.showPanel(panelId);
  expect(await zoomLevel(app)).toBe(percent);
  const want = before.height * (percent / before.level);
  await expect
    .poll(async () => Math.abs((await drawnHeight(app, panelId, text)) / want - 1))
    .toBeLessThan(0.15);
});

Then('the header of the panel {string} is drawn as before', async ({ app, world }, panelId: string) => {
  const before = world.mark<Drawn>(`drawn:${panelId}`);
  await app.showPanel(panelId);
  expect(Math.abs((await headerHeight(app)) - before.header)).toBeLessThanOrEqual(1);
});

/* ------------------------------- html panels ----------------------------- */

/** The page reports on its own cage: CDP's `evaluate` ignores the CSP, so it cannot (CONVENTIONS). */
const CAGE_PROBE =
  '<p id="top">top:?</p><p id="eval">eval:?</p><p id="cookie">cookie:?</p><p id="net">net:?</p>' +
  '<button onclick="augdeck.action(\'ping\', {n: 1})">Ping</button>' +
  '<script>var s = function (i, t) { document.getElementById(i).textContent = t; };' +
  "try { window.top.document.title; s('top', 'top:open'); } catch (e) { s('top', 'top:blocked'); }" +
  "try { eval('1'); s('eval', 'eval:open'); } catch (e) { s('eval', 'eval:blocked'); }" +
  "try { document.cookie; s('cookie', 'cookie:open'); } catch (e) { s('cookie', 'cookie:blocked'); }" +
  "fetch('https://example.com/').then(function () { s('net', 'net:open'); }, function () { s('net', 'net:blocked'); });" +
  '</script>';

When('I ask {string} to show the cage probe {string}', async ({ app, world }, name: string, panelId: string) => {
  world.turns.set(name, await app.ask(name, prompts.html(panelId, 'Cage probe', CAGE_PROBE)));
  await app.waitTurnEnd(name, world.turn(name));
});

Then('the html panel {string} runs in the sandbox', async ({ app }, panelId: string) => {
  await app.showPanel(panelId);
  const frame = app.htmlFrameElement(panelId);
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
  await expect(frame).not.toHaveAttribute('src', /.*/);
  await expect(frame).toHaveAttribute('srcdoc', /Content-Security-Policy/);
});

Then('the html panel {string} reports {string}', async ({ app }, panelId: string, text: string) => {
  await app.showPanel(panelId);
  await expect(app.htmlFrame(panelId).locator('body')).toContainText(text);
});

/* -------------------------------- app panels ----------------------------- */

const VIEWS: Record<string, string> = {
  counter: COUNTER_VIEW,
  details: DETAILS_VIEW,
  'hook misuse': HOOK_MISUSE_VIEW,
  'self-sizing banner': SELF_SIZING_VIEW,
};

function viewNamed(view: string): string {
  const source = VIEWS[view];
  if (source === undefined) throw new Error(`no view "${view}"; known: ${Object.keys(VIEWS).join(', ')}`);
  return source;
}

When(
  'I ask {string} to show the live {string} panel {string} with state {string}',
  async ({ app, world }, name: string, view: string, panelId: string, state: string) => {
    const parsed = JSON.parse(state) as Record<string, unknown>;
    world.turns.set(name, await app.ask(name, prompts.app(panelId, panelId, viewNamed(view), parsed, 'off')));
    await app.waitTurnEnd(name, world.turn(name));
  },
);

When(
  'I ask {string} to show the live {string} panel {string} with state {string}, reporting clicks back',
  async ({ app, world }, name: string, view: string, panelId: string, state: string) => {
    const parsed = JSON.parse(state) as Record<string, unknown>;
    world.turns.set(name, await app.ask(name, prompts.app(panelId, panelId, viewNamed(view), parsed, 'ask')));
    await app.waitTurnEnd(name, world.turn(name));
  },
);

When(
  'I ask {string} to set {string} to {int} in the panel {string}',
  async ({ app, world }, name: string, key: string, value: number, panelId: string) => {
    world.turns.set(name, await app.ask(name, prompts.appState(panelId, { [key]: value })));
    await app.waitTurnEnd(name, world.turn(name));
  },
);

When(
  'I tell {string} to add 1 to {string} whenever {string} reports {string}',
  async ({ app, world }, name: string, key: string, panelId: string, action: string) => {
    world.turns.set(name, await app.ask(name, prompts.answerClicks(panelId, action, key)));
    await app.waitTurnEnd(name, world.turn(name));
  },
);

Then('the panel {string} shows {string}', async ({ app }, panelId: string, text: string) => {
  await app.showPanel(panelId);
  const kind = await app.panelBody().getAttribute('data-kind');
  const body =
    kind === 'app'
      ? app.appFrame(panelId).locator('body')
      : kind === 'html'
        ? app.htmlFrame(panelId).locator('body')
        : app.panelBody();
  await expect(body).toContainText(text, { timeout: TURN_MS });
});

Then('the panel {string} has no view error', async ({ app }, panelId: string) => {
  await app.showPanel(panelId);
  await expect(app.appFrame(panelId).locator('#augdeck-root')).toBeVisible();
  await expect(app.appFrame(panelId).locator('.augdeck-error')).toHaveCount(0);
});

Then('the panel {string} shows a view error with a way to reload', async ({ app }, panelId: string) => {
  await app.showPanel(panelId);
  const error = app.appFrame(panelId).locator('.augdeck-error');
  await expect(error).toBeVisible({ timeout: TURN_MS });
  await expect(error).toContainText('view error');
  await expect(error.getByRole('button', { name: 'Reload view' })).toBeVisible();
});

When('I remember the frame of {string}', async ({ app, world }, panelId: string) => {
  await app.showPanel(panelId);
  const token = `frame-${Date.now()}`;
  await app.appFrameElement(panelId).evaluate((el, value) => {
    (el as HTMLElement & { e2eMark?: string }).e2eMark = value;
  }, token);
  world.marks.set(`frame:${panelId}`, token);
});

async function frameMark(app: { appFrameElement(id: string): Locator }, panelId: string): Promise<string | null> {
  return app.appFrameElement(panelId).evaluate((el) => (el as HTMLElement & { e2eMark?: string }).e2eMark ?? null);
}

Then('the frame of {string} is the same one', async ({ app, world }, panelId: string) => {
  expect(await frameMark(app, panelId)).toBe(world.mark<string>(`frame:${panelId}`));
});

When('I reload the view of {string}', async ({ app }, panelId: string) => {
  await app.appFrame(panelId).getByRole('button', { name: 'Reload view' }).click();
});

Then('the frame of {string} was rebuilt', async ({ app }, panelId: string) => {
  await expect.poll(() => frameMark(app, panelId), { timeout: 15_000 }).toBeNull();
});

When('I click {string} in the panel {string}', async ({ app, world }, button: string, panelId: string) => {
  await app.showPanel(panelId);
  world.marks.set('click', { panelId, at: Date.now() } satisfies Click);
  await app.appFrame(panelId).getByRole('button', { name: button }).click();
});

When('I click {string} in the html panel {string}', async ({ app, world }, button: string, panelId: string) => {
  await app.showPanel(panelId);
  world.marks.set('click', { panelId, at: Date.now() } satisfies Click);
  await app.htmlFrame(panelId).getByRole('button', { name: button }).click();
});

Then('AugDeck hears the action {string} from {string}', async ({ app, world }, action: string, name: string) => {
  const sid = await app.sidOf(name);
  const click = world.mark<Click>('click');
  await expect
    .poll(() =>
      app.observer
        .actionsSince(click.at)
        .some((a) => a.action === action && a.panelId === click.panelId && a.sid === sid),
    )
    .toBe(true);
});

Then('the click reached {string} and it took a turn', async ({ app, world }, name: string) => {
  const sid = await app.sidOf(name);
  const click = world.mark<Click>('click');
  await expect
    .poll(() => app.observer.statesSince(sid, click.at).includes('working'), { timeout: 60_000 })
    .toBe(true);
  world.turns.set(name, click.at);
  await app.waitTurnEnd(name, click.at);
});

Then('{string} took no turn since the click', async ({ app, world }, name: string) => {
  const sid = await app.sidOf(name);
  const click = world.mark<Click>('click');
  await app.observeQuiet(sid, click.at, LOOK_WINDOW_MS);
});

/* --------------------------------- docks --------------------------------- */

When('I make the context dock narrower', async ({ app }) => {
  await app.resizeContext('narrower');
});

When('I make the context dock wider', async ({ app }) => {
  await app.resizeContext('wider');
});
