import { expect, type FrameLocator, type Locator } from '@playwright/test';
import { existsSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, join, relative } from 'node:path';
import {
  CANVAS_BOARDS_MAX,
  CANVAS_DESIGN_MAX_BYTES,
  CANVAS_MAX_BYTES,
  CANVAS_STYLES_MAX,
  type PanelContent,
} from '@augdeck/shared';
import type { App } from '../support/app.js';
import { canvas, dragBackground, viewOn } from '../support/canvas.js';
import { Then, When } from '../support/fixtures.js';
import {
  GENERATION_MS,
  capabilitiesOf,
  changedFrom,
  frameProblems,
  frameText,
  overflow,
  panelOf,
  panelsSince,
  patternOf,
  record,
  resizeLoops,
  runOf,
  settleLayer,
  snapshot,
  type GenerativeRun,
} from '../support/generative.js';

/** Links tried per board before the flow is called broken. */
const LINKS_MAX = 12;
/** Fitted screenshots after a knob switch, for the judge. */
const KNOB_SHOTS_MAX = 2;
/** The largest window the boards are drawn in at their own size. */
const WINDOW_MAX = { width: 4800, height: 3200 };
/** Room around the boards for the camera's fit padding. */
const FIT_ROOM = 160;

interface Shown {
  id: string;
  title: string;
  element: Locator;
  frame: FrameLocator;
}

interface Knob {
  name: string;
  /** `shared` for a knob in the toolbar, otherwise the title of the board it sits on. */
  scope: string;
  options: string[];
  choose: (option: string) => Promise<void>;
}

async function boardsOf(app: App): Promise<Shown[]> {
  const all = canvas(app).getByTestId('canvas-board');
  const out: Shown[] = [];
  const count = await all.count();
  for (let i = 0; i < count; i += 1) {
    const element = all.nth(i);
    out.push({
      id: (await element.getAttribute('data-board')) ?? '',
      title: (await element.locator('.canvas-board-title').innerText()).trim(),
      element,
      frame: element.frameLocator('iframe'),
    });
  }
  return out;
}

/** What every board shows, as one string: equal strings mean no board changed. */
function allBoards(boards: Shown[]): () => Promise<string> {
  return async () => (await Promise.all(boards.map((b) => snapshot(b.frame)))).join('\n----\n');
}

async function fit(app: App): Promise<void> {
  await canvas(app).getByTestId('canvas-fit').click();
}

/**
 * After the window changed size: the canvas reads its new size from a resize observer, so the
 * fit waits for the view to take the size and two frames to pass, then every board must be whole.
 */
async function refit(app: App, boards: Shown[], width: number): Promise<void> {
  const viewport = canvas(app).getByTestId('canvas-viewport');
  await expect.poll(async () => Math.round((await viewport.boundingBox())?.width ?? 0)).toBe(Math.round(width));
  await viewport.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await fit(app);
  await expect
    .poll(async () => {
      const view = await viewport.boundingBox();
      if (view === null) return 'no view';
      for (const shown of boards) {
        const box = await shown.element.boundingBox();
        if (box === null || box.x < view.x - 1 || box.y < view.y - 1 || box.x + box.width > view.x + view.width + 1 || box.y + box.height > view.y + view.height + 1) {
          return `"${shown.title}" is not whole in the view`;
        }
      }
      return 'whole';
    })
    .toBe('whole');
}

/** Knob controls by their accessible role: a segmented control is a radio group, four or more options a select. */
async function knobsIn(scope: string, where: Locator): Promise<Knob[]> {
  const out: Knob[] = [];
  const groups = where.getByRole('radiogroup');
  for (let i = 0; i < (await groups.count()); i += 1) {
    const group = groups.nth(i);
    const name = await group.evaluate((el) => document.getElementById(el.getAttribute('aria-labelledby') ?? '')?.textContent ?? '');
    const options = (await group.getByRole('radio').allInnerTexts()).map((text) => text.trim());
    out.push({ name, scope, options, choose: (option) => group.getByRole('radio', { name: option, exact: true }).click() });
  }
  const selects = where.getByRole('combobox');
  for (let i = 0; i < (await selects.count()); i += 1) {
    const select = selects.nth(i);
    const name = (await select.getAttribute('aria-label')) ?? '';
    const options = (await select.locator('option').allTextContents()).map((text) => text.trim());
    out.push({ name, scope, options, choose: async (option) => void (await select.selectOption({ label: option })) });
  }
  return out;
}

async function knobsOf(app: App, boards: Shown[]): Promise<Knob[]> {
  const shared = await knobsIn('shared', canvas(app).getByRole('group', { name: 'Variations' }));
  const own = await Promise.all(boards.map((b) => knobsIn(b.title, b.element)));
  return [...shared, ...own.flat()];
}

/** The board the view is fitted to, if any. */
async function boardInView(app: App, boards: Shown[]): Promise<Shown | null> {
  for (const shown of boards) if ((await viewOn(app, shown.element)) === 'on it') return shown;
  return null;
}

function inside(folder: string, path: string): boolean {
  const real = (p: string): string => {
    try {
      return realpathSync(p);
    } catch {
      return p;
    }
  };
  const rel = relative(real(folder), real(path));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Each board drawn at its own size: the panel expanded over a window large enough for every board
 * at 100 %, then fitted. Past `WINDOW_MAX` the boards are drawn smaller, and the label says so.
 */
async function boardsAtOwnSize(app: App, run: GenerativeRun, boards: Shown[]): Promise<void> {
  const page = app.page;
  const before = page.viewportSize();
  if (before === null) throw new Error('the page has no viewport size');
  const rects = await Promise.all(
    boards.map((b) =>
      b.element.evaluate((el) => {
        const node = el as HTMLElement;
        return { x: node.offsetLeft, y: node.offsetTop, w: node.offsetWidth, h: node.offsetHeight };
      }),
    ),
  );
  const width = Math.max(...rects.map((r) => r.x + r.w)) - Math.min(...rects.map((r) => r.x));
  const height = Math.max(...rects.map((r) => r.y + r.h)) - Math.min(...rects.map((r) => r.y));
  const host = app.panelHost().getByTestId('panel-host');
  const viewport = canvas(app).getByTestId('canvas-viewport');
  const docked = (await viewport.boundingBox())?.width ?? 0;
  await app.panelHost().getByRole('button', { name: 'Expand panel' }).click();
  await expect(host).toHaveAttribute('data-expanded', 'true');
  try {
    await expect.poll(async () => (await viewport.boundingBox())?.width ?? 0).toBeGreaterThan(docked);
    const view = await viewport.boundingBox();
    if (view === null) throw new Error('the expanded canvas has no view');
    const chrome = { width: before.width - view.width, height: before.height - view.height };
    const large = {
      width: Math.min(WINDOW_MAX.width, Math.max(before.width, Math.ceil(width + FIT_ROOM + chrome.width))),
      height: Math.min(WINDOW_MAX.height, Math.max(before.height, Math.ceil(height + FIT_ROOM + chrome.height))),
    };
    await page.setViewportSize(large);
    await refit(app, boards, large.width - chrome.width);
    const zoom = (await canvas(app).getByTestId('canvas-zoom').innerText()).trim();
    for (const shown of boards) {
      await expect(shown.frame.locator('body')).toBeAttached();
      const png = await shown.element.locator('iframe').screenshot({ animations: 'disabled' });
      const size = zoom === '100%' ? 'at its own size' : `at ${zoom} of its own size`;
      run.evidence.push({ label: `the board "${shown.title}" ${size}`, png, text: await frameText(shown.frame) });
    }
  } finally {
    await page.setViewportSize(before);
    await host.getByRole('button', { name: /^Close/ }).click();
    await expect(host).toHaveAttribute('data-expanded', 'false');
    await refit(app, boards, docked);
  }
}

Then('{string} opens a canvas for it', async ({ app, world }, name: string) => {
  const run = runOf(world);
  await app.waitTurnEnd(name, world.turn(name), GENERATION_MS);
  const { panels, named } = panelsSince(app, run);
  const shown = panels.find((p) => p.kind === 'canvas');
  record(run, 'health', 'the agent opened a canvas with ui_canvas_open', shown !== undefined, named);
  if (shown === undefined) {
    settleLayer(run, 'health');
    return;
  }
  const design = shown.content as PanelContent['canvas'];
  run.panelId = shown.panelId;
  run.design = design;
  const pages = design.pages ?? [];
  const styles = design.styles ?? [];
  const own = Buffer.byteLength(design.html, 'utf8');
  const total = own + [...pages.map((p) => p.html), ...styles.map((s) => s.css)].reduce((sum, text) => sum + Buffer.byteLength(text, 'utf8'), 0);
  record(
    run,
    'health',
    'the design within the C3 limits',
    own <= CANVAS_MAX_BYTES && total <= CANVAS_DESIGN_MAX_BYTES && pages.length <= CANVAS_BOARDS_MAX && styles.length <= CANVAS_STYLES_MAX,
    `${design.pages === undefined ? 'one file' : `a folder of ${pages.length} page(s)`}: ${total} B of ${CANVAS_DESIGN_MAX_BYTES}` +
      `${design.pages === undefined ? ` (file ${own} B of ${CANVAS_MAX_BYTES})` : ''}, ${styles.length} stylesheet(s) of ${CANVAS_STYLES_MAX}`,
  );
});

/** Recorded with the health layer; the health step settles it. */
Then('the generated canvas is kept as {string} when the request asks for it', async ({ app, world }, kept: string) => {
  if (kept === '-') return;
  if (kept !== 'a folder in the project') throw new Error(`no such form "${kept}": "a folder in the project" or "-"`);
  const run = runOf(world);
  const design = run.design;
  if (design === null) throw new Error('no generated canvas to look at');
  const cwd = app.observer.sessions.get(run.sid)?.cwd ?? '';
  const folder = design.pages !== undefined;
  record(run, 'health', 'the design is a folder of pages', folder, folder ? `${design.pages?.length ?? 0} page(s)` : `one file, ${basename(design.path)}`);
  const inProject = cwd !== '' && inside(cwd, design.path) && !design.draft;
  record(
    run,
    'health',
    'the design is inside the session folder',
    inProject,
    inProject ? relative(realpathSync(cwd), realpathSync(design.path)) : `a draft outside it, ${basename(design.path)}`,
  );
  record(run, 'health', 'the design folder holds a README.md', folder && existsSync(join(design.path, 'README.md')));
  const styles = (design.styles ?? []).map((s) => s.file);
  run.layers.health.checks.push({
    name: 'the pages link a shared stylesheet',
    ok: styles.length > 0,
    detail: styles.join(', ') || 'none',
    advisory: true,
  });
});

Then('the generated canvas is healthy', async ({ app, world }) => {
  const run = runOf(world);
  const panelId = panelOf(run);
  const design = run.design;
  if (design === null) throw new Error('no generated canvas to look at');
  await app.showPanel(panelId);
  await expect(canvas(app).getByTestId('canvas-board').first()).toBeVisible();
  const boards = await boardsOf(app);
  record(run, 'health', 'the canvas shows at least two boards', boards.length >= 2, boards.map((b) => b.title).join(', '));
  record(run, 'health', 'the daemon found no problem with the design', design.problem === undefined, design.problem ?? '');
  record(run, 'health', 'the daemon left nothing out of the design', (design.notes ?? []).length === 0, (design.notes ?? []).join(' | '));
  const notice = canvas(app).getByTestId('canvas-notice');
  const noticed = (await notice.count()) === 0 ? '' : await notice.innerText();
  record(run, 'health', 'the canvas shows no notice', noticed === '', noticed.replace(/\s+/g, ' ').slice(0, 300));

  for (const shown of boards) await expect(shown.frame.locator('body')).toBeAttached({ timeout: 30_000 });
  // A board that never stops moving is measured as it is after the wait.
  const read = allBoards(boards);
  let last: string | null = null;
  await expect
    .poll(
      async () => {
        const now = await read();
        const same = now === last;
        last = now;
        return same;
      },
      { timeout: 15_000, intervals: [500] },
    )
    .toBe(true)
    .catch(() => undefined);

  for (const shown of boards) {
    const text = await frameText(shown.frame);
    const tall = await shown.frame.locator('body').evaluate((body) => {
      let top = Infinity;
      let bottom = -Infinity;
      for (const el of Array.from(body.querySelectorAll('*'))) {
        const box = el.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) continue;
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        top = Math.min(top, box.top);
        bottom = Math.max(bottom, box.bottom);
      }
      return bottom > top ? Math.round(bottom - top) : 0;
    });
    record(
      run,
      'health',
      `the board "${shown.title}" shows real content`,
      text.length >= 10 && tall > 20,
      `${text.length} characters of text, content ${tall}px tall`,
    );
    const fits = await overflow(shown.frame);
    record(run, 'health', `no horizontal overflow on the board "${shown.title}" at its own size`, fits.ok, fits.detail);
  }

  await fit(app);
  run.evidence.push({
    label: 'the whole canvas fitted in the dock, with its toolbar',
    png: await canvas(app).screenshot({ animations: 'disabled' }),
    text: boards.map((b) => b.title).join('\n'),
  });
  await boardsAtOwnSize(app, run, boards);

  const problems = frameProblems(run);
  record(
    run,
    'health',
    'the boards logged no error and no CSP violation',
    problems.length === 0,
    problems.map((p) => `${p.type}: ${p.text}`).join(' | '),
  );
  const loops = resizeLoops(run);
  if (loops > 0) run.layers.health.checks.push({ name: 'resize loop reports', ok: true, detail: `${loops}`, advisory: true });
  settleLayer(run, 'health');
});

Then('the generated canvas has a board for each of {string}', async ({ app, world }, list: string) => {
  const run = runOf(world);
  await app.showPanel(panelOf(run));
  world.marks.set('looking since', Date.now());
  const titles = (await boardsOf(app)).map((b) => b.title);
  for (const screen of capabilitiesOf(list)) {
    const pattern = patternOf(screen);
    record(run, 'behaviour', `"${screen}" is a board`, titles.some((title) => pattern.test(title)), `boards: ${titles.join(', ')}`);
  }
  settleLayer(run, 'behaviour');
});

Then('a link on the generated canvas leads {string} when the request implies a flow', async ({ app, world }, flow: string) => {
  if (flow === '-') return;
  const [from, to] = flow.split('>').map((part) => part.trim());
  if (from === undefined || to === undefined) throw new Error(`a flow is "<from> > <to>", not "${flow}"`);
  const run = runOf(world);
  await app.showPanel(panelOf(run));
  const boards = await boardsOf(app);
  const sources = boards.filter((b) => patternOf(from).test(b.title));
  const targets = new Set(boards.filter((b) => patternOf(to).test(b.title)));
  const tried: string[] = [];
  let reached = false;
  for (const source of sources) {
    const links = source.frame.getByRole('link');
    const count = Math.min(await links.count(), LINKS_MAX);
    for (let i = 0; i < count && !reached; i += 1) {
      const link = links.nth(i);
      if (!(await link.isVisible())) continue;
      await fit(app);
      const label = (await link.innerText()).trim().slice(0, 40) || ((await link.getAttribute('href')) ?? '');
      await link.click();
      let landed: Shown | null = null;
      await expect
        .poll(async () => (landed = await boardInView(app, boards)) !== null, { timeout: 3_000, intervals: [150, 250, 500] })
        .toBe(true)
        .catch(() => undefined);
      const on = landed as Shown | null;
      tried.push(`"${label}" on "${source.title}" -> ${on === null ? 'no board' : `"${on.title}"`}`);
      reached = on !== null && targets.has(on);
    }
    if (reached) break;
  }
  record(
    run,
    'behaviour',
    `a link on the "${from}" board fits the view to the "${to}" board`,
    reached,
    tried.join(' | ') || `no link on ${sources.map((b) => `"${b.title}"`).join(', ') || `a "${from}" board`}`,
  );
  await fit(app);
  settleLayer(run, 'behaviour');
});

/**
 * "a, b": each is a knob option or names a board. "name: a, b": a knob of that name in the
 * toolbar, shared by the boards, offering each.
 */
Then('the generated canvas varies {string}, and each knob changes what a board shows', async ({ app, world }, list: string) => {
  const run = runOf(world);
  await app.showPanel(panelOf(run));
  await fit(app);
  const boards = await boardsOf(app);
  const knobs = await knobsOf(app, boards);
  const read = allBoards(boards);
  let shots = 0;
  for (const knob of knobs) {
    const still: string[] = [];
    for (const option of [...knob.options.slice(1), knob.options[0] ?? '']) {
      const before = await read();
      await knob.choose(option);
      if (await changedFrom(read, before)) {
        if (option !== knob.options[0] && shots < KNOB_SHOTS_MAX) {
          shots += 1;
          run.evidence.push({
            label: `the whole canvas fitted in the dock, with ${knob.name} set to ${option}`,
            png: await canvas(app).screenshot({ animations: 'disabled' }),
            text: `${knob.name}: ${option}`,
          });
        }
      } else {
        still.push(option);
      }
    }
    record(
      run,
      'behaviour',
      `switching the knob "${knob.name}" (${knob.scope}) changes what a board shows`,
      still.length === 0,
      still.length === 0 ? knob.options.join(' | ') : `no board changed for ${still.join(', ')}`,
    );
  }

  const found = knobs.map((k) => `${k.name} (${k.scope}): ${k.options.join('|')}`).join('; ') || 'no knob';
  const named = /^([^:]+):(.*)$/.exec(list);
  if (named !== null) {
    const name = (named[1] ?? '').trim();
    const wanted = capabilitiesOf((named[2] ?? '').trim());
    const knob = knobs.find((k) => k.scope === 'shared' && patternOf(name).test(k.name));
    const offers = knob !== undefined && wanted.every((w) => knob.options.some((option) => patternOf(w).test(option)));
    record(run, 'behaviour', `a shared knob "${name}" offers ${wanted.join(' and ')}`, offers, found);
  } else {
    for (const variation of capabilitiesOf(list)) {
      const pattern = patternOf(variation);
      const asKnob = knobs.some((k) => k.options.some((option) => pattern.test(option)));
      const asBoard = boards.some((b) => pattern.test(b.title) || pattern.test(b.id));
      record(run, 'behaviour', `"${variation}" is a knob option or a board`, asKnob || asBoard, `${found}; boards: ${boards.map((b) => `${b.title} (${b.id})`).join(', ')}`);
    }
  }
  settleLayer(run, 'behaviour');
});

When('I pan and zoom the generated canvas', async ({ app, world }) => {
  await app.showPanel(panelOf(runOf(world)));
  await fit(app);
  await dragBackground(app);
  await canvas(app).getByRole('button', { name: 'Zoom in' }).click();
  await fit(app);
});
