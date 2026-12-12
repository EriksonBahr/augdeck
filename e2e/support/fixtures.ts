import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { createBdd, test as base } from 'playwright-bdd';
import { App } from './app.js';
import { Deck } from './deck.js';
import { DesktopApp } from './desktop.js';
import { REPO_ROOT } from './env.js';
import { World } from './world.js';

/** What the report keeps of a daemon log: no checkout path, no home folder. */
function redact(text: string): string {
  return text.split(REPO_ROOT).join('<repo>').split(homedir()).join('~');
}

/** The desktop app is launched by a step, on this scenario's deck or on a home of its own. */
export class Desktops {
  readonly launched: DesktopApp[] = [];

  track(app: DesktopApp): DesktopApp {
    this.launched.push(app);
    return app;
  }

  get current(): DesktopApp {
    const app = this.launched.at(-1);
    if (app === undefined) throw new Error('the desktop app was never started in this scenario');
    return app;
  }
}

interface Fixtures {
  deck: Deck;
  app: App;
  world: World;
  desktops: Desktops;
}

function slugOf(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'scenario';
}

/**
 * One daemon per scenario, on its own temp home and port: no scenario sees another's sessions,
 * and a scenario that restarts AugDeck restarts only its own.
 */
export const test = base.extend<Fixtures>({
  deck: async ({ $tags }, use, testInfo) => {
    const deck = await Deck.create(slugOf(testInfo.title));
    if ($tags.includes('@no-agent')) deck.configure({ noAgent: true });
    await use(deck);
    const failed = testInfo.status !== testInfo.expectedStatus;
    const report = await deck.dispose();
    for (const [index, log] of deck.logs.entries()) {
      if (failed && existsSync(log)) {
        await testInfo.attach(`daemon log ${index + 1}`, { body: redact(readFileSync(log, 'utf8')), contentType: 'text/plain' });
      }
    }
    for (const stop of deck.stops) {
      if (stop.how !== 'graceful' && stop.how !== 'absent') {
        testInfo.annotations.push({ type: 'daemon stop', description: `${stop.when}: needed ${stop.how}` });
      }
    }
    if (report !== null && report.how !== 'graceful') {
      testInfo.annotations.push({ type: 'teardown', description: `daemon stop needed ${report.how}` });
    }
  },
  world: async ({}, use) => {
    await use(new World());
  },
  app: async ({ page, deck }, use) => {
    await use(new App(page, deck));
    // An open browser connection keeps the daemon's SIGTERM from finishing; the page goes first.
    await page.context().close();
  },
  desktops: async ({}, use) => {
    const desktops = new Desktops();
    await use(desktops);
    for (const app of desktops.launched) await app.dispose();
  },
});

export const { Given, When, Then, Step, Before, After } = createBdd(test);
