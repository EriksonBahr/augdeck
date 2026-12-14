import { expect, type ConsoleMessage, type FrameLocator, type Locator } from '@playwright/test';
import { setTimeout as delay } from 'node:timers/promises';
import { APP_STATE_MAX_BYTES, APP_VIEW_MAX_BYTES, type Panel, type PanelContent } from '@augdeck/shared';
import type { App } from './app.js';
import type { Evidence, Verdict } from './judge.js';
import type { World } from './world.js';

/** How long the agent may take over the request. */
export const GENERATION_MS = 10 * 60_000;

export type LayerName = 'health' | 'behaviour' | 'rubric';
export type LayerStatus = 'pass' | 'fail' | 'not run' | 'judge error';

export interface Check {
  name: string;
  ok: boolean;
  detail: string;
  /** Reported, never failing the layer. */
  advisory?: boolean;
}

export interface Layer {
  status: LayerStatus;
  checks: Check[];
}

/** Everything a generated-panel scenario learns, attached to the report whatever the outcome. */
export interface GenerativeRun {
  request: string;
  rubric: string;
  sid: string;
  startedAt: number;
  panelId: string | null;
  view: string | null;
  state: unknown;
  onAction: string | null;
  /** A canvas: what the daemon read from the design, as the panel carries it. */
  design: PanelContent['canvas'] | null;
  console: Array<{ type: string; text: string; url: string }>;
  evidence: Evidence[];
  layers: Record<LayerName, Layer>;
  verdict: Verdict | null;
  judgeError: string | null;
}

export function newRun(request: string, rubric: string, sid: string): GenerativeRun {
  const layer = (): Layer => ({ status: 'not run', checks: [] });
  return {
    request,
    rubric,
    sid,
    startedAt: Date.now(),
    panelId: null,
    view: null,
    state: null,
    onAction: null,
    design: null,
    console: [],
    evidence: [],
    layers: { health: layer(), behaviour: layer(), rubric: layer() },
    verdict: null,
    judgeError: null,
  };
}

export function runOf(world: World): GenerativeRun {
  return world.mark<GenerativeRun>('generative');
}

export function panelOf(run: GenerativeRun): string {
  if (run.panelId === null) throw new Error('no generated panel to look at');
  return run.panelId;
}

/** The session's panels written since the request, newest first, and how a check names them. */
export function panelsSince(app: App, run: GenerativeRun): { panels: Panel[]; named: string } {
  const panels = [...app.observer.panels.values()]
    .filter((p) => p.sid === run.sid && p.updatedAt >= run.startedAt)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return { panels, named: `panels from this turn: ${panels.map((p) => `${p.panelId} (${p.kind})`).join(', ') || 'none'}` };
}

export function record(run: GenerativeRun, layer: LayerName, name: string, ok: boolean, detail = ''): boolean {
  run.layers[layer].checks.push({ name, ok, detail });
  if (!ok) run.layers[layer].status = 'fail';
  else if (run.layers[layer].status === 'not run') run.layers[layer].status = 'pass';
  return ok;
}

/** Fails the step with every check that failed in the layer, after all of them ran. */
export function settleLayer(run: GenerativeRun, layer: LayerName): void {
  const failed = run.layers[layer].checks.filter((check) => !check.ok && check.advisory !== true);
  if (failed.length > 0) {
    throw new Error(`${layer} layer failed:\n${failed.map((c) => `- ${c.name}: ${c.detail}`).join('\n')}`);
  }
}

const RESIZE_LOOP = /ResizeObserver loop/;

export function listenToFrames(app: App, run: GenerativeRun): void {
  app.page.on('console', (message: ConsoleMessage) => {
    const type = message.type();
    if (type !== 'error' && type !== 'warning') return;
    const url = message.location().url;
    const text = message.text();
    if (url.startsWith('about:srcdoc') || /Content Security Policy|Refused to/.test(text)) {
      run.console.push({ type, text: text.slice(0, 500), url });
    }
  });
}

export function frameProblems(run: GenerativeRun): Array<{ type: string; text: string }> {
  return run.console.filter((entry) => !RESIZE_LOOP.test(entry.text));
}

export function resizeLoops(run: GenerativeRun): number {
  return run.console.filter((entry) => RESIZE_LOOP.test(entry.text)).length;
}

/* -------------------------------- reading -------------------------------- */

export async function frameText(frame: FrameLocator): Promise<string> {
  return (await frame.locator('body').innerText()).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * What the panel shows, normalised: visible text, every visible element's box on a 4px grid,
 * its classes, colours and control state. Two equal strings mean nothing visible changed.
 */
export async function snapshot(frame: FrameLocator): Promise<string> {
  return frame.locator('body').evaluate((body) => {
    const parts: string[] = [(body as HTMLElement).innerText.replace(/\s+/g, ' ').trim()];
    for (const el of Array.from(body.querySelectorAll('*'))) {
      const node = el as HTMLElement & { checked?: boolean; value?: string };
      const box = node.getBoundingClientRect();
      if (box.width === 0 && box.height === 0) continue;
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      parts.push(
        [
          node.tagName,
          String(node.className),
          Math.round(box.x / 4),
          Math.round(box.y / 4),
          Math.round(box.width / 4),
          Math.round(box.height / 4),
          node.checked === undefined ? '' : String(node.checked),
          typeof node.value === 'string' ? node.value : '',
          node.getAttribute('aria-pressed') ?? '',
          node.getAttribute('aria-selected') ?? '',
          node.getAttribute('aria-checked') ?? '',
          style.backgroundColor,
          style.color,
          style.opacity,
        ].join('|'),
      );
    }
    return parts.join('\n');
  });
}

/** Height the host gave the frame; it follows the frame's own `augdeck:resize` reports. */
async function frameHeight(element: Locator): Promise<string> {
  return element.evaluate((el) => (el as HTMLElement).style.height);
}

/** The reported height has to stop moving: a layout that answers its own height never does. */
export async function heightSettles(element: Locator, quietMs = 2_000, withinMs = 20_000): Promise<{ ok: boolean; detail: string }> {
  const deadline = Date.now() + withinMs;
  let last = await frameHeight(element);
  let since = Date.now();
  const seen = new Set([last]);
  while (Date.now() < deadline) {
    await delay(200);
    const now = await frameHeight(element);
    if (now !== last) {
      last = now;
      since = Date.now();
      seen.add(now);
    } else if (Date.now() - since >= quietMs) {
      return { ok: true, detail: `settled at ${last} after ${seen.size} height(s)` };
    }
  }
  return { ok: false, detail: `still moving after ${withinMs}ms; heights seen: ${[...seen].slice(-6).join(', ')}` };
}

export async function overflow(frame: FrameLocator): Promise<{ ok: boolean; detail: string }> {
  const { scroll, client } = await frame
    .locator('html')
    .evaluate((html) => ({ scroll: html.scrollWidth, client: html.clientWidth }));
  return { ok: scroll <= client + 1, detail: `content ${scroll}px wide in a ${client}px frame` };
}

/* -------------------------------- controls -------------------------------- */

const ROLES = [
  'button',
  'tab',
  'radio',
  'checkbox',
  'switch',
  'link',
  'menuitem',
  'menuitemradio',
  'menuitemcheckbox',
  'option',
] as const;

export interface Control {
  capability: string;
  how: string;
  act: () => Promise<void>;
}

/** Whole words, any case, any run of spaces: "open" must not find "reopened". */
export function patternOf(capability: string): RegExp {
  const words = capability
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`\\b${words.join('\\s+')}\\b`, 'i');
}

export function capabilitiesOf(list: string): string[] {
  return list === '-' ? [] : list.split(',').map((item) => item.trim()).filter(Boolean);
}

/**
 * A capability is reachable when something the operator can operate carries its name: a control
 * by role and accessible name first, an option of a native select, then any clickable element
 * whose visible text says it. Matched loosely, never by markup.
 */
export async function findControl(frame: FrameLocator, capability: string): Promise<Control | null> {
  const pattern = patternOf(capability);
  for (const role of ROLES) {
    const candidates = frame.getByRole(role, { name: pattern });
    const count = await candidates.count();
    for (let i = 0; i < count; i += 1) {
      const candidate = candidates.nth(i);
      const tag = await candidate.evaluate((el) => el.tagName);
      if (tag === 'OPTION') {
        const label = (await candidate.textContent())?.trim() ?? '';
        const select = candidate.locator('xpath=ancestor::select[1]');
        if (await select.isVisible()) {
          return { capability, how: `select option "${label}"`, act: async () => void (await select.selectOption({ label })) };
        }
        continue;
      }
      if (await candidate.isVisible()) {
        const name = ((await candidate.getAttribute('aria-label')) ?? (await candidate.innerText())).trim().slice(0, 40);
        return { capability, how: `${role} "${name}"`, act: () => candidate.click() };
      }
    }
  }
  const texts = frame.getByText(pattern);
  const count = await texts.count();
  for (let i = 0; i < count; i += 1) {
    const candidate = texts.nth(i);
    if (!(await candidate.isVisible())) continue;
    const clickable = await candidate.evaluate((el) => {
      const target = el.closest('button, a, label, summary, [role], [onclick], [tabindex]') ?? el;
      return getComputedStyle(target).cursor === 'pointer' || target !== el;
    });
    if (clickable) {
      const text = (await candidate.innerText()).trim().slice(0, 40);
      return { capability, how: `clickable text "${text}"`, act: () => candidate.click() };
    }
  }
  return null;
}

/** Moves the pointer off the panel, so a hover style is never mistaken for a change. */
export async function pointerAway(app: App): Promise<void> {
  await app.page.mouse.move(2, 2);
}

/** Waits for `read` to return something other than `before`, up to `ms`. */
export async function changedFrom(read: () => Promise<string>, before: string, ms = 3_000): Promise<boolean> {
  try {
    await expect.poll(read, { timeout: ms, intervals: [150, 250, 500] }).not.toBe(before);
    return true;
  } catch {
    return false;
  }
}

export async function errorBox(frame: FrameLocator): Promise<string | null> {
  const box = frame.locator('.augdeck-error');
  if ((await box.count()) === 0) return null;
  return ((await box.first().innerText()) || 'view error').slice(0, 300);
}

export async function evidence(app: App, panelId: string, label: string): Promise<Evidence> {
  await pointerAway(app);
  const png = await app.appFrameElement(panelId).screenshot();
  return { label, png, text: await frameText(app.appFrame(panelId)) };
}

export const LIMITS = { view: APP_VIEW_MAX_BYTES, state: APP_STATE_MAX_BYTES };
