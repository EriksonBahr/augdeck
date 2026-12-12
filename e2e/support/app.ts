import { expect, type FrameLocator, type Locator, type Page } from '@playwright/test';
import { setTimeout as delay } from 'node:timers/promises';
import type { Group, Session } from '@augdeck/shared';
import type { Deck } from './deck.js';
import { TEMP_ROOT } from './env.js';
import type { Observer } from './observer.js';

export const TURN_MS = 5 * 60_000;
export const START_MS = 90_000;
/** How long "nothing happened" is watched for: longer than a submitted line takes to start a turn. */
export const LOOK_WINDOW_MS = 6_000;

export type Dock = 'sidebar' | 'context';

/** Whitespace and box drawing go: the same words wrap differently at another width. */
export function squash(text: string): string {
  return text.replace(/[\s│─╭╮╰╯▐▛▜▌▝▘]+/g, '');
}

/**
 * The operator's view of AugDeck: the page the daemon serves, driven the way a person drives it.
 * Selectors live here and nowhere else.
 */
export class App {
  constructor(
    readonly page: Page,
    readonly deck: Deck,
  ) {}

  get observer(): Observer {
    const observer = this.deck.observer;
    if (observer === null) throw new Error('AugDeck is not running');
    return observer;
  }

  /* ------------------------------- page ------------------------------- */

  async open(): Promise<void> {
    await this.redactRecentFolders();
    await this.page.goto(this.deck.url);
    await this.connected();
  }

  /**
   * The new-session dialog lists every folder Claude Code has a transcript for on this machine.
   * Only the scenario folders get through, so no trace or screenshot carries the developer's own
   * paths; every other message passes untouched.
   */
  private async redactRecentFolders(): Promise<void> {
    await this.page.routeWebSocket(/\/ws$/, (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((message) => server.send(message));
      server.onMessage((message) => {
        if (typeof message === 'string' && message.includes('"pty.snapshot"')) this.noteSnapshot(message);
        if (typeof message === 'string' && message.includes('"cwd.recent.ok"')) {
          const envelope = JSON.parse(message) as { t: string; data: { items: Array<{ cwd: string }> } };
          if (envelope.t === 'cwd.recent.ok') {
            envelope.data.items = envelope.data.items.filter((item) => item.cwd.startsWith(TEMP_ROOT));
            ws.send(JSON.stringify(envelope));
            return;
          }
        }
        ws.send(message);
      });
    });
  }

  /** Screens the page was sent whole on attach; a resume's frozen screen is gone from view within a second. */
  readonly snapshots: Array<{ sid: string; text: string; at: number }> = [];

  private noteSnapshot(message: string): void {
    const envelope = JSON.parse(message) as { t: string; data: { sid: string; snapshotB64: string } };
    if (envelope.t !== 'pty.snapshot') return;
    const raw = Buffer.from(envelope.data.snapshotB64, 'base64').toString('utf8');
    const text = raw.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, ' ');
    this.snapshots.push({ sid: envelope.data.sid, text, at: Date.now() });
  }

  status(): Locator {
    return this.page.getByTestId('status');
  }

  async connected(): Promise<void> {
    await expect(this.status()).toContainText('connected', { timeout: 30_000 });
    await expect(this.status()).toHaveClass(/status-open/);
  }

  async reload(): Promise<void> {
    await this.page.reload();
    await this.connected();
  }

  async press(chord: string): Promise<void> {
    await this.page.keyboard.press(chord);
  }

  async leader(key: string): Promise<void> {
    await this.page.keyboard.press('Control+Space');
    await this.page.keyboard.press(key);
  }

  /* ------------------------------ sessions ----------------------------- */

  newSessionButton(): Locator {
    return this.page.getByRole('button', { name: 'new session', exact: true });
  }

  newSessionDialog(): Locator {
    return this.page.getByTestId('new-session-modal');
  }

  async fillNewSession(fields: { cwd?: string; name?: string; group?: string }): Promise<void> {
    const dialog = this.newSessionDialog();
    if (!(await dialog.isVisible())) await this.newSessionButton().click();
    await expect(dialog).toBeVisible();
    if (fields.cwd !== undefined) await dialog.getByLabel('cwd', { exact: true }).fill(fields.cwd);
    if (fields.name !== undefined) await dialog.getByLabel('name', { exact: true }).fill(fields.name);
    if (fields.group !== undefined) {
      const group = dialog.getByLabel('group', { exact: true });
      await group.fill(fields.group);
      // Escape would close the dialog itself when no existing group matches.
      await group.press('Tab');
    }
  }

  async submitNewSession(): Promise<void> {
    await this.newSessionDialog().getByRole('button', { name: 'create', exact: true }).click();
  }

  /**
   * The tab appears when the daemon says the session exists, never before (shell rule). A session
   * born in a group gets no tab: its group tab names it, since a new session is selected.
   */
  async createSession(name: string, cwd: string, group?: string): Promise<string> {
    await this.fillNewSession({ cwd, name, ...(group === undefined ? {} : { group }) });
    await this.submitNewSession();
    await expect(this.newSessionDialog()).toBeHidden({ timeout: 30_000 });
    const sid = await this.sidOf(name);
    if (group === undefined) await expect(this.tab(name)).toBeVisible();
    else await expect(this.groupTabSession(group)).toHaveText(name);
    return sid;
  }

  async sidOf(name: string, timeout = 30_000): Promise<string> {
    let sid: string | undefined;
    await expect
      .poll(() => (sid = this.observer.session(name)?.sid), { timeout, message: `session "${name}" on the daemon` })
      .toBeTruthy();
    return sid as string;
  }

  session(name: string): Session | undefined {
    return this.observer.session(name);
  }

  tabs(): Locator {
    return this.page.getByTestId('tabstrip').locator('[data-testid^="tab-"]');
  }

  /** A loose session's tab; a grouped session has none (C6 4.0.0). */
  tab(name: string): Locator {
    return this.tabs().filter({ has: this.page.locator('.tab-name').getByText(name, { exact: true }) });
  }

  /** The group the daemon has the session in; a gid naming no group is loose (C4 rule 2). */
  groupOf(name: string): Group | undefined {
    const gid = this.session(name)?.gid;
    return gid === undefined ? undefined : this.observer.groups.get(gid);
  }

  /** Whether the terminal shows the session right now. */
  async isActive(name: string): Promise<boolean> {
    return (await this.terminal().getAttribute('data-sid')) === (await this.sidOf(name));
  }

  /** The strip names the session as the active one: its own tab, or its group tab. */
  async expectActive(name: string): Promise<void> {
    const group = this.groupOf(name);
    if (group === undefined) {
      await expect(this.tab(name)).toHaveAttribute('data-active', 'true');
      return;
    }
    await expect(this.groupTab(group.name)).toHaveAttribute('data-active', 'true');
    await expect(this.groupTabSession(group.name)).toHaveText(name);
  }

  /**
   * A loose session by its tab. A grouped one by its group tab, which brings the group's last used
   * session and opens the fleet scoped to the group, then by its fleet row if another one came.
   */
  async switchTo(name: string): Promise<void> {
    const group = this.groupOf(name);
    if (group === undefined) {
      await this.tab(name).getByRole('tab').click();
    } else if (!(await this.isActive(name))) {
      await this.groupTab(group.name).getByRole('tab', { name: `group ${group.name}`, exact: true }).click();
      await expect(this.groupTab(group.name)).toHaveAttribute('data-active', 'true');
      if (!(await this.isActive(name))) await this.selectFromFleet(name);
    }
    await this.expectActive(name);
  }

  async selectFromFleet(name: string): Promise<void> {
    await this.setDock('sidebar', true);
    await (await this.fleetRow(name)).click();
    await expect(this.terminal()).toHaveAttribute('data-sid', await this.sidOf(name));
  }

  /**
   * Where the session's C4 state is drawn: its tab, or for a grouped session the fleet row, the
   * only place it has (C6 4.0.0).
   */
  async stateMark(name: string): Promise<Locator> {
    if (this.groupOf(name) === undefined) return this.tab(name);
    await this.setDock('sidebar', true);
    return this.fleetRow(name);
  }

  /* ------------------------------ terminal ----------------------------- */

  terminal(): Locator {
    return this.page.getByTestId('terminal');
  }

  terminalSurface(): Locator {
    return this.page.getByTestId('terminal-surface');
  }

  async terminalText(): Promise<string> {
    const rows = this.terminalSurface().locator('.xterm-rows');
    if ((await rows.count()) === 0) return '';
    return rows.innerText();
  }

  async focusTerminal(): Promise<void> {
    await this.terminalSurface().click({ position: { x: 40, y: 40 } });
  }

  /**
   * Claude Code asks before it works in a folder it has not seen, and its first answer is
   * "No, exit". It remembers the answer per path, so this happens once per workspace name on a
   * machine. The keys are the ones an operator presses.
   */
  async settleFirstRunPrompts(name: string, timeout = START_MS): Promise<void> {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const state = this.session(name)?.state;
      if (state !== undefined && state !== 'starting') return;
      const text = await this.terminalText();
      const choice = /Yes, I trust this folder/.test(text)
        ? /❯\s*(\d\.\s*)?Yes, I trust this folder/
        : /Yes, I accept/.test(text)
          ? /❯\s*(\d\.\s*)?Yes, I accept/
          : null;
      if (choice !== null) {
        await this.focusTerminal();
        await this.press(choice.test(text) ? 'Enter' : 'ArrowDown');
      }
      await delay(400);
    }
  }

  /** Ready = Claude Code started and reported it through its SessionStart hook. */
  async waitReady(name: string): Promise<void> {
    await this.sidOf(name);
    await this.settleFirstRunPrompts(name);
    await expect
      .poll(() => this.session(name)?.state, { timeout: START_MS, message: `"${name}" ready` })
      .toBe('idle');
    await expect(await this.stateMark(name)).toHaveAttribute('data-state', 'idle');
  }

  /**
   * Types into the session's terminal as an operator would and submits only once the composer
   * shows the text, so the submit key never lands inside what was typed.
   */
  async ask(name: string, prompt: string): Promise<number> {
    if (/[/@!#]/.test(prompt.charAt(0))) throw new Error('a prompt must not open a Claude Code command menu');
    if (/[\r\n]/.test(prompt)) throw new Error('a prompt is one line: Enter submits it');
    const sid = await this.sidOf(name);
    if (!(await this.isActive(name))) await this.switchTo(name);
    await expect(this.terminal()).toHaveAttribute('data-sid', sid);
    await this.focusTerminal();
    await this.page.keyboard.type(prompt, { delay: 4 });
    const tail = squash(prompt).slice(-24);
    await expect
      .poll(async () => squash(await this.terminalText()).includes(tail), {
        timeout: 30_000,
        message: 'the composer shows the prompt',
      })
      .toBe(true);
    const since = Date.now();
    await this.press('Enter');
    await expect
      .poll(() => this.observer.statesSince(sid, since).some((s) => s === 'working' || s === 'needs_you'), {
        timeout: 60_000,
        message: `"${name}" started the turn`,
      })
      .toBe(true);
    return since;
  }

  /** The turn that started at `since` is over: the session went back to idle. */
  async waitTurnEnd(name: string, since: number, timeout = TURN_MS): Promise<void> {
    const sid = await this.sidOf(name);
    await expect
      .poll(
        () => {
          const states = this.observer.statesSince(sid, since);
          return states.includes('working') && this.observer.sessions.get(sid)?.state === 'idle';
        },
        { timeout, message: `"${name}" finished its turn` },
      )
      .toBe(true);
  }

  /* -------------------------------- docks ------------------------------ */

  rail(dock: Dock): Locator {
    return this.page.getByTestId(`rail-${dock}`);
  }

  /**
   * The layout restore can collapse a dock a moment after it opened (F30 note), so this keeps
   * pointing until the dock stays the way it was asked to be.
   */
  async setDock(dock: Dock, expanded: boolean): Promise<void> {
    const want = String(expanded);
    await expect(async () => {
      const rail = this.rail(dock);
      if ((await rail.getAttribute('aria-expanded')) !== want) await rail.click();
      await expect(rail).toHaveAttribute('aria-expanded', want, { timeout: 1_500 });
    }).toPass({ timeout: 20_000 });
  }

  async contextWidth(): Promise<number> {
    const box = await this.page.getByTestId('pane-context').boundingBox();
    return box?.width ?? 0;
  }

  /** Drags the sash on the context dock's edge, the way an operator resizes it. */
  async resizeContext(change: 'narrower' | 'wider'): Promise<void> {
    await this.setDock('context', true);
    const pane = await this.page.getByTestId('pane-context').boundingBox();
    if (pane === null) throw new Error('the context dock is not laid out');
    let sash: { x: number; y: number } | null = null;
    for (const candidate of await this.page.locator('.dv-sash.dv-enabled').all()) {
      const box = await candidate.boundingBox();
      if (box === null) continue;
      const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      if (sash === null || Math.abs(centre.x - pane.x) < Math.abs(sash.x - pane.x)) sash = centre;
    }
    if (sash === null || Math.abs(sash.x - pane.x) > 12) throw new Error('no sash on the context dock edge');
    const before = pane.width;
    const dx = change === 'narrower' ? Math.round(before * 0.4) : -Math.round(before * 0.8);
    await this.page.mouse.move(sash.x, sash.y);
    await this.page.mouse.down();
    await this.page.mouse.move(sash.x + dx, sash.y, { steps: 16 });
    await this.page.mouse.up();
    await expect
      .poll(async () => {
        const width = await this.contextWidth();
        return change === 'narrower' ? width < before - 20 : width > before + 20;
      }, { message: `the context dock got ${change}` })
      .toBe(true);
  }

  /** Watches a session for a window and fails if it started a turn: absence has no event to wait on. */
  async observeQuiet(sid: string, since: number, ms: number): Promise<void> {
    const until = Math.max(since + ms, Date.now());
    await expect
      .poll(
        () => {
          if (this.observer.statesSince(sid, since).includes('working')) return 'turn started';
          return Date.now() >= until ? 'quiet' : 'watching';
        },
        { timeout: ms + 10_000, intervals: [250] },
      )
      .toBe('quiet');
  }

  /* -------------------------------- fleet ------------------------------ */

  fleet(): Locator {
    return this.page.getByTestId('fleet');
  }

  async fleetRow(name: string): Promise<Locator> {
    return this.page.getByTestId(`fleet-row-${await this.sidOf(name)}`);
  }

  fleetCounts(): Locator {
    return this.page.getByTestId('fleet-counts');
  }

  async chip(name: string): Promise<Locator> {
    return this.page.getByTestId(`chip-mirror:${await this.sidOf(name)}`);
  }

  taskbarChips(): Locator {
    return this.page.getByTestId('taskbar').locator('[data-testid^="chip-"]');
  }

  /* -------------------------------- panels ----------------------------- */

  panelHost(): Locator {
    return this.page.getByTestId('pane-context');
  }

  panelTab(panelId: string): Locator {
    return this.panelHost().locator(`.panel-tab[data-panel-id="${panelId}"]`);
  }

  panelTabs(): Locator {
    return this.panelHost().locator('.panel-tab');
  }

  panelBody(): Locator {
    return this.panelHost().getByTestId('panel-body');
  }

  async showPanel(panelId: string): Promise<void> {
    await this.setDock('context', true);
    const tab = this.panelTab(panelId);
    await expect(tab).toBeVisible({ timeout: TURN_MS });
    if ((await tab.getAttribute('data-active')) !== 'true') await tab.locator('.panel-tab-main').click();
    await expect(this.panelBody()).toHaveAttribute('data-panel-id', panelId);
  }

  appFrameElement(panelId: string): Locator {
    return this.panelHost().locator(`iframe[title="app panel ${panelId}"]`);
  }

  appFrame(panelId: string): FrameLocator {
    return this.panelHost().frameLocator(`iframe[title="app panel ${panelId}"]`);
  }

  htmlFrameElement(panelId: string): Locator {
    return this.panelHost().locator(`iframe[title="html panel ${panelId}"]`);
  }

  htmlFrame(panelId: string): FrameLocator {
    return this.panelHost().frameLocator(`iframe[title="html panel ${panelId}"]`);
  }

  /* ------------------------------- palette ----------------------------- */

  palette(): Locator {
    return this.page.getByTestId('palette');
  }

  async runAction(title: string): Promise<void> {
    if (!(await this.palette().isVisible())) await this.leader('k');
    await expect(this.palette()).toBeVisible();
    await this.palette().getByPlaceholder('sessions and actions…').fill(title);
    await this.palette().getByRole('option').filter({ has: this.page.getByText(title, { exact: true }) }).first().click();
    await expect(this.palette()).toBeHidden();
  }

  /* ---------------------------- context menu --------------------------- */

  menu(): Locator {
    return this.page.getByTestId('context-menu');
  }

  async pick(item: string): Promise<void> {
    await expect(this.menu()).toBeVisible();
    await this.menu().getByRole('menuitem', { name: item, exact: true }).click();
    await expect(this.menu()).toBeHidden();
  }

  groupTab(name: string): Locator {
    return this.page.getByTestId('tabstrip').locator('[data-testid^="group-tab-"]').filter({
      has: this.page.getByRole('tab', { name: `group ${name}`, exact: true }),
    });
  }

  /** The session part of `group › session`, present while one of the group's sessions is active. */
  groupTabSession(name: string): Locator {
    return this.groupTab(name).locator('.group-session');
  }
}
