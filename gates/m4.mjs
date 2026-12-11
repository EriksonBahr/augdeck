// Gate M4 -- fleet: parking, resources, dock changes, the `other` kind.
// Needs a real `claude` on PATH. Run with `pnpm gate:m4`.
import { writeFileSync } from 'node:fs';
import { freshHome, kill, openApp, ROOT, sleep, startDaemon, startUi } from './harness.mjs';

const SHOTS = process.env.GATE_SHOTS ?? '/tmp';
const home = freshHome('m4');
// idleMinutes 1 so the parking policy is observable inside one gate run
writeFileSync(`${home}/config.json`, JSON.stringify({ parking: { idleMinutes: 1 } }));

const daemon = await startDaemon({ home });
const ui = await startUi();
const { browser, page, screen, until, newSession, ask, expandContext, openTab } = await openApp({
  shots: SHOTS,
});

const out = {};
await newSession(ROOT, 'm4');

/* ---- the `other` kind, asked of a real claude ---- */
await ask(
  'Call ui_panel_upsert with panel_id "oth", title "Oth", kind other, ' +
    'content {"label":"Cov","data":{"pct":91,"files":["a.ts"]}}. Then say DONE.',
);

await expandContext();
await until(
  'panels',
  async () => {
    await expandContext();
    return (await page.$('[data-panel-id="oth"]')) !== null;
  },
  300_000,
);

out.otherKind = (await openTab('oth')) && (await page.$('[data-testid="panel-other"]')) !== null;
out.otherText = await page.evaluate(
  () => document.querySelector('[data-testid="panel-other"]')?.innerText?.replace(/\s+/g, ' ').slice(0, 90) ?? '',
);

/* ---- F17: the html cage, asked of the same real claude ---- */
await ask(
  'Call ui_panel_upsert with panel_id "cage", title "Cage", kind html, content ' +
    '{"html":"<p id=p>caged</p><button onclick=\'augdeck.action(\"ping\",{n:1})\'>ping</button>"}. Then say CAGED.',
);
out.htmlPanel = await until(
  'html',
  async () => {
    await expandContext();
    return (await openTab('cage')) ? await page.$('[data-panel-id="cage"]') : null;
  },
  240_000,
).then(() => true).catch(() => false);
out.iframeSandbox = await page.evaluate(
  () => document.querySelector('.panel-body iframe')?.getAttribute('sandbox') ?? null,
);
out.iframeHasSrc = await page.evaluate(
  () => document.querySelector('.panel-body iframe')?.hasAttribute('src') ?? null,
);

/* ---- dock changes must not remount the terminal (C6) ---- */
const termMark = () =>
  page.evaluate(() => {
    const el = document.querySelector('[data-testid="terminal-surface"]');
    if (el === null) return null;
    if (!el.dataset.gateMark) el.dataset.gateMark = String(Math.random());
    return el.dataset.gateMark;
  });
const beforeMark = await termMark();
for (const key of ['z', 'z', 'f']) {
  await page.keyboard.press('Control+Space');
  await sleep(250);
  await page.keyboard.press(key);
  await sleep(800);
}
// Identity of the node is the requirement. The TUI text reflows on resize, so comparing it
// would compare reflow, not survival.
out.terminalSurvivedLayout = beforeMark !== null && beforeMark === (await termMark());
out.terminalStillAlive = (await screen()).length > 40;

/* ---- resources ---- */
out.resourcesRows = await page.evaluate(
  () => document.querySelectorAll('[data-testid^="resources-row"]').length,
);
out.resourcesText = await page.evaluate(
  () =>
    document.querySelector('[data-testid="resources-panel"]')?.innerText?.replace(/\s+/g, ' ').slice(0, 220) ?? '',
);

await page.screenshot({ path: `${SHOTS}/m4-final.png` });
console.log(JSON.stringify(out, null, 2));

await browser.close();
kill(daemon, ui);
process.exit(0);
