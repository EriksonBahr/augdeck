import { expect } from '@playwright/test';
import { request } from 'node:http';
import { Given, Then, When } from '../support/fixtures.js';

/* ------------------------------ lifecycle ------------------------------ */

Given('AugDeck is running', async ({ deck, app }) => {
  await deck.ensureRunning();
  await app.open();
});

/**
 * AugDeck runs as it ships, without the skip flag. Claude Code runs without the operator's user settings and
 * the project folders ask before tools: their hooks or auto mode would answer first.
 */
Given('AugDeck asks before the agent uses a tool', async ({ deck, world }) => {
  deck.configure({ skipPermissions: false });
  world.askBeforeTools = true;
});

Given('AugDeck parks sessions left idle for {int} minute(s)', async ({ deck }, minutes: number) => {
  deck.configure({ config: { parking: { enabled: true, idleMinutes: minutes } } });
});

Given('AugDeck files reports against {string}', async ({ deck }, repo: string) => {
  deck.configure({ config: { feedback: { issues: repo } } });
});

When('AugDeck restarts', async ({ deck, app }) => {
  await deck.restart();
  await app.connected();
});

When('AugDeck stops', async ({ deck }) => {
  await deck.stop();
});

When('AugDeck starts again', async ({ deck, app }) => {
  await deck.start();
  await app.connected();
});

When('AugDeck crashes and is started again', async ({ deck, app, $testInfo }) => {
  await deck.crash();
  const orphans = await deck.endOrphans();
  if (orphans.length > 0) {
    $testInfo.annotations.push({ type: 'crash', description: `${orphans.length} session process(es) outlived the daemon` });
  }
  await deck.start();
  await app.connected();
});

When('I reload the page', async ({ app }) => {
  await app.reload();
});

Then('the page shows AugDeck connected with {int} session(s)', async ({ app }, count: number) => {
  await expect(app.status()).toContainText(`connected · ${count} ${count === 1 ? 'session' : 'sessions'}`);
});

Then('the page shows it lost AugDeck', async ({ app }) => {
  await expect(app.status()).not.toHaveClass(/status-open/, { timeout: 30_000 });
});

/* ------------------------------- the guard ------------------------------- */

interface Answer {
  status: number;
  body: string;
}

function ask(port: number, path: string, headers: Record<string, string>): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET', headers, setHost: !('Host' in headers) }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('upgrade', (res, socket) => {
      socket.destroy();
      resolve({ status: res.statusCode ?? 0, body: '' });
    });
    req.on('error', reject);
    req.end();
  });
}

const UPGRADE = {
  Connection: 'Upgrade',
  Upgrade: 'websocket',
  'Sec-WebSocket-Version': '13',
  'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
};

Then('the daemon answers its health check', async ({ deck }) => {
  const answer = await ask(deck.port, '/healthz', {});
  expect(answer.status).toBe(200);
  const body = JSON.parse(answer.body) as { ok: boolean; version: string };
  expect(body.ok).toBe(true);
  expect(body.version).toMatch(/^\d+\.\d+\.\d+/);
});

Then('a page from {string} is refused', async ({ deck }, origin: string) => {
  for (const path of ['/', '/healthz', '/mcp']) {
    const answer = await ask(deck.port, path, { Origin: origin });
    expect(answer.status, `${path} from ${origin}`).toBe(403);
  }
});

Then('a request naming the host {string} is refused', async ({ deck }, host: string) => {
  for (const path of ['/', '/healthz']) {
    const answer = await ask(deck.port, path, { Host: host });
    expect(answer.status, `${path} for ${host}`).toBe(403);
  }
});

Then('a bus connection from {string} is refused', async ({ deck }, origin: string) => {
  const answer = await ask(deck.port, '/ws', { ...UPGRADE, Origin: origin });
  expect(answer.status).toBe(403);
});

Then('a bus connection naming the host {string} is refused', async ({ deck }, host: string) => {
  const answer = await ask(deck.port, '/ws', { ...UPGRADE, Host: host });
  expect(answer.status).toBe(403);
});

Then("a bus connection from AugDeck's own page is accepted", async ({ deck }) => {
  const answer = await ask(deck.port, '/ws', { ...UPGRADE, Origin: `http://127.0.0.1:${deck.port}` });
  expect(answer.status).toBe(101);
});
