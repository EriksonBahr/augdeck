import { expect } from '@playwright/test';
import { LOOK_WINDOW_MS } from '../support/app.js';
import { After, Then, When } from '../support/fixtures.js';
import {
  LIMITS,
  capabilitiesOf,
  changedFrom,
  errorBox,
  evidence,
  findControl,
  frameProblems,
  frameText,
  heightSettles,
  listenToFrames,
  newRun,
  overflow,
  pointerAway,
  record,
  resizeLoops,
  settleLayer,
  snapshot,
  type GenerativeRun,
} from '../support/generative.js';
import { JudgeError, judge } from '../support/judge.js';
import { rubric } from '../support/rubrics.js';
import type { World } from '../support/world.js';

const GENERATION_MS = 10 * 60_000;
const EVIDENCE_MAX = 8;

function runOf(world: World): GenerativeRun {
  return world.mark<GenerativeRun>('generative');
}

function panelOf(run: GenerativeRun): string {
  if (run.panelId === null) throw new Error('no generated panel to look at');
  return run.panelId;
}

When(
  'I ask {string} in plain words for {string}, judged by the {string} rubric',
  async ({ app, world }, name: string, request: string, rubricName: string) => {
    rubric(rubricName);
    const run = newRun(request, rubricName, await app.sidOf(name));
    world.marks.set('generative', run);
    listenToFrames(app, run);
    world.turns.set(name, await app.ask(name, request));
  },
);

Then('{string} builds a live panel for it', async ({ app, world }, name: string) => {
  const run = runOf(world);
  await app.waitTurnEnd(name, world.turn(name), GENERATION_MS);
  const mine = [...app.observer.panels.values()].filter((p) => p.sid === run.sid && p.updatedAt >= run.startedAt);
  const live = mine.filter((p) => p.kind === 'app').sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const kinds = mine.map((p) => `${p.panelId} (${p.kind})`).join(', ') || 'none';
  record(run, 'health', 'the agent built an app panel with ui_app_upsert', live !== undefined, `panels from this turn: ${kinds}`);
  if (live === undefined) settleLayer(run, 'health');
  const content = live?.content as { view?: string; state?: unknown; onAction?: string };
  run.panelId = live?.panelId ?? null;
  run.view = content.view ?? null;
  run.state = content.state ?? null;
  run.onAction = content.onAction ?? 'off';
  const viewBytes = Buffer.byteLength(run.view ?? '', 'utf8');
  const stateBytes = Buffer.byteLength(JSON.stringify(run.state ?? {}), 'utf8');
  record(
    run,
    'health',
    'view and state within the C3 limits',
    viewBytes <= LIMITS.view && stateBytes <= LIMITS.state,
    `view ${viewBytes} B of ${LIMITS.view}, state ${stateBytes} B of ${LIMITS.state}`,
  );
});

Then('the generated panel is healthy', async ({ app, world }) => {
  const run = runOf(world);
  const panelId = panelOf(run);
  await app.showPanel(panelId);
  const frame = app.appFrame(panelId);
  const element = app.appFrameElement(panelId);
  await expect(frame.locator('#augdeck-root')).toBeAttached({ timeout: 30_000 });

  const settled = await heightSettles(element);
  record(run, 'health', 'the reported height settles', settled.ok, settled.detail);
  const broken = await errorBox(frame);
  record(run, 'health', 'the frame renders without the error box', broken === null, broken ?? '');
  const text = await frameText(frame);
  const box = await frame.locator('#augdeck-root').boundingBox();
  record(
    run,
    'health',
    'the frame shows real content',
    text.length >= 10 && (box?.height ?? 0) > 20,
    `${text.length} characters of text, root ${Math.round(box?.height ?? 0)}px tall`,
  );
  const fits = await overflow(frame);
  record(run, 'health', 'no horizontal overflow at the default dock width', fits.ok, fits.detail);
  run.evidence.push(await evidence(app, panelId, 'the panel as it first appears, default dock width'));

  await element.evaluate((el) => {
    (el as HTMLElement & { e2eMark?: string }).e2eMark = 'generated';
  });
  for (const change of ['narrower', 'wider'] as const) {
    await app.resizeContext(change);
    const after = await heightSettles(element);
    record(run, 'health', `the height settles after the dock got ${change}`, after.ok, after.detail);
    const error = await errorBox(frame);
    record(run, 'health', `the view survives the dock getting ${change}`, error === null, error ?? '');
    const same = await element.evaluate((el) => (el as HTMLElement & { e2eMark?: string }).e2eMark === 'generated');
    record(run, 'health', `the frame is not rebuilt when the dock gets ${change}`, same);
    const fitsNow = await overflow(frame);
    record(run, 'health', `no horizontal overflow with the dock ${change}`, fitsNow.ok, fitsNow.detail);
    if (change === 'narrower') run.evidence.push(await evidence(app, panelId, 'the same state with the dock made narrower'));
  }
  const problems = frameProblems(run);
  record(
    run,
    'health',
    'the frame logged no error and no CSP violation',
    problems.length === 0,
    problems.map((p) => `${p.type}: ${p.text}`).join(' | '),
  );
  const loops = resizeLoops(run);
  if (loops > 0) {
    run.layers.health.checks.push({ name: 'resize loop reports', ok: true, detail: `${loops}`, advisory: true });
  }
  settleLayer(run, 'health');
});

Then('the generated panel offers {string}, and each changes what it shows', async ({ app, world }, list: string) => {
  const run = runOf(world);
  const panelId = panelOf(run);
  await app.showPanel(panelId);
  const frame = app.appFrame(panelId);
  world.marks.set('looking since', Date.now());
  const pending = capabilitiesOf(list);
  const changed: string[] = [];
  const stuck: string[] = [];

  const operate = async (capability: string): Promise<'changed' | 'same' | 'missing'> => {
    const control = await findControl(frame, capability);
    if (control === null) return 'missing';
    await pointerAway(app);
    const before = await snapshot(frame);
    await control.act();
    await pointerAway(app);
    const moved = await changedFrom(frame, before);
    const error = await errorBox(frame);
    record(run, 'behaviour', `using "${capability}" (${control.how}) leaves no error box`, error === null, error ?? '');
    if (moved && run.evidence.length < EVIDENCE_MAX) {
      run.evidence.push(await evidence(app, panelId, `after using the "${capability}" control (${control.how})`));
    }
    return moved ? 'changed' : 'same';
  };

  // Controls can appear only after another was used, and the one already active changes nothing:
  // every round retries what is left, after the others had their turn.
  for (let round = 0; round < 3 && pending.length > 0; round += 1) {
    for (const capability of [...pending]) {
      const outcome = await operate(capability);
      if (outcome === 'changed') {
        changed.push(capability);
        pending.splice(pending.indexOf(capability), 1);
      } else if (outcome === 'same' && round === 2) {
        stuck.push(capability);
      }
    }
  }
  for (const capability of capabilitiesOf(list)) {
    const reached = changed.includes(capability) || stuck.includes(capability);
    record(run, 'behaviour', `"${capability}" is reachable as a control`, reached || (await findControl(frame, capability)) !== null);
    record(run, 'behaviour', `using "${capability}" changes what the panel shows`, changed.includes(capability));
  }
  settleLayer(run, 'behaviour');
});

Then('looking around the generated panel costs no turn', async ({ app, world }) => {
  const run = runOf(world);
  const since = world.mark<number>('looking since');
  const quiet = await app
    .observeQuiet(run.sid, since, LOOK_WINDOW_MS)
    .then(() => true)
    .catch(() => false);
  record(run, 'behaviour', 'the session stayed idle while I looked around', quiet, quiet ? '' : 'a turn started after a look-only click');
  settleLayer(run, 'behaviour');
});

Then('a click on {string} reaches {string} when the request asks for it', async ({ app, world }, capability: string, name: string) => {
  const run = runOf(world);
  if (capability === '-') return;
  const panelId = panelOf(run);
  await app.showPanel(panelId);
  const frame = app.appFrame(panelId);
  const control = await findControl(frame, capability);
  record(run, 'behaviour', `"${capability}" is reachable as a control`, control !== null);
  record(run, 'behaviour', 'the panel was built to report clicks back', run.onAction === 'ask', `on_action ${run.onAction ?? 'off'}`);
  if (control === null) settleLayer(run, 'behaviour');
  const since = Date.now();
  await control?.act();
  const heard = await expect
    .poll(() => app.observer.actionsSince(since).some((a) => a.panelId === panelId && a.sid === run.sid), { timeout: 15_000 })
    .toBe(true)
    .then(() => true)
    .catch(() => false);
  record(run, 'behaviour', `the "${capability}" click reached AugDeck as a panel action`, heard);
  const reacted = await expect
    .poll(() => app.observer.statesSince(run.sid, since).includes('working'), { timeout: 60_000 })
    .toBe(true)
    .then(() => true)
    .catch(() => false);
  record(run, 'behaviour', `"${name}" took a turn on the click`, reacted);
  if (reacted) {
    await app.waitTurnEnd(name, since);
    run.evidence.push(await evidence(app, panelId, `after clicking "${capability}" and the agent answering`));
  }
  settleLayer(run, 'behaviour');
});

Then('the judge finds the generated panel meets its rubric', async ({ world, $testInfo }) => {
  const run = runOf(world);
  const questions = rubric(run.rubric);
  try {
    run.verdict = await judge(run.request, run.evidence.slice(0, EVIDENCE_MAX), questions);
  } catch (err) {
    run.layers.rubric.status = 'judge error';
    run.judgeError = err instanceof Error ? err.message : String(err);
    $testInfo.annotations.push({ type: 'judge error', description: run.judgeError });
    throw new Error(`judge step failed (not a verdict on the panel): ${run.judgeError}`);
  }
  for (const question of questions) {
    const answer = run.verdict.answers.find((a) => a.id === question.id);
    const yes = answer?.answer === 'yes';
    if (question.critical) {
      record(run, 'rubric', `${question.id} ${question.text}`, yes, answer?.reason ?? '');
    } else {
      run.layers.rubric.checks.push({
        name: `${question.id} (advisory) ${question.text}`,
        ok: yes,
        detail: answer?.reason ?? '',
        advisory: true,
      });
      if (!yes) $testInfo.annotations.push({ type: 'advisory no', description: `${question.id}: ${answer?.reason ?? ''}` });
    }
  }
  if (run.layers.rubric.status === 'not run') run.layers.rubric.status = 'pass';
  settleLayer(run, 'rubric');
});

After(async ({ world, $testInfo }) => {
  if (!world.marks.has('generative')) return;
  const run = runOf(world);
  const summary = {
    request: run.request,
    rubric: run.rubric,
    panelId: run.panelId,
    onAction: run.onAction,
    layers: run.layers,
    judge: run.verdict === null ? null : { ...run.verdict },
    judgeError: run.judgeError,
    console: run.console,
  };
  await $testInfo.attach('generative.json', { body: JSON.stringify(summary, null, 2), contentType: 'application/json' });
  await $testInfo.attach('request.txt', { body: run.request, contentType: 'text/plain' });
  if (run.view !== null) await $testInfo.attach('view.js', { body: run.view, contentType: 'text/plain' });
  if (run.state !== null) {
    await $testInfo.attach('state.json', { body: JSON.stringify(run.state, null, 2), contentType: 'application/json' });
  }
  for (const [index, item] of run.evidence.entries()) {
    await $testInfo.attach(`state ${index + 1}: ${item.label}.png`, { body: item.png, contentType: 'image/png' });
    await $testInfo.attach(`state ${index + 1}: ${item.label}.txt`, { body: item.text, contentType: 'text/plain' });
  }
});
