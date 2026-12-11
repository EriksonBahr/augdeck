import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ANSWERING_EVENTS, hookResponse, REMINDER } from '../src/hooks/index.js';
import { SESSION_HEADER } from '@augdeck/shared';
import { startDaemon, type Daemon } from '../src/server.js';

describe('hook response mode (C2 1.1.0)', () => {
  let daemon: Daemon;
  let base: string;

  beforeEach(async () => {
    daemon = await startDaemon({ port: 0 });
    base = `http://127.0.0.1:${daemon.port}`;
  });
  afterEach(async () => {
    await daemon.close();
  });

  const post = (event: string, sid: string) =>
    fetch(`${base}/hooks/${event}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [SESSION_HEADER]: sid },
      body: JSON.stringify({ session_id: 'c1', hook_event_name: event }),
    });

  it('answers only the two events claude reads a reply from', async () => {
    const sid = daemon.context.registry.create({ cwd: '/tmp/r', name: 'r' }).sid;

    for (const event of ['SessionStart', 'UserPromptSubmit']) {
      const body = (await (await post(event, sid)).json()) as Record<string, any>;
      expect(body['hookSpecificOutput']?.hookEventName).toBe(event);
      expect(body['hookSpecificOutput']?.additionalContext).toBe(REMINDER);
    }

    // Everything else stays fire-and-forget: an empty object, as before.
    for (const event of ['Stop', 'PreToolUse', 'Notification']) {
      expect(await (await post(event, sid)).json()).toEqual({});
      expect(ANSWERING_EVENTS.has(event)).toBe(false);
    }
  });

  it('stops nagging once the session shows it knows', async () => {
    const sid = daemon.context.registry.create({ cwd: '/tmp/r2', name: 'r2' }).sid;
    const first = (await (await post('UserPromptSubmit', sid)).json()) as Record<string, any>;
    expect(first['hookSpecificOutput']).toBeDefined();

    daemon.context.registry.patch(sid, { goal: 'migrating the build' });

    const second = await (await post('UserPromptSubmit', sid)).json();
    expect(second).toEqual({});
  });

  it('says nothing for a session it does not know', async () => {
    expect(await (await post('UserPromptSubmit', 's_ghost')).json()).toEqual({});
  });
});

describe('hookResponse', () => {
  it('is an empty object when there is nothing to say', () => {
    expect(hookResponse('Stop', null)).toEqual({});
  });
});
