import { cleanup, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Panel, ServerData } from '@augdeck/shared';
import { setPanelActionSender } from '../../src/panels/kinds/html';
import { makePanel, renderHost, resetPanels, setPanels } from './harness';

const VIEW = 'augdeck.view(function (s) { return html`<b>${s.done}</b>`; });';

/** `s1` has the focus; the only panel on screen is pinned and belongs to `s2`. */
function showPinnedOfOtherSession(panel: Partial<Panel>): void {
  setPanels([makePanel({ panelId: 'widget', sid: 's2', pin: true, ...panel })], 's1');
  renderHost();
}

function postFromFrame(testId: string, data: unknown): void {
  const frame = screen.getByTestId(testId) as HTMLIFrameElement;
  act(() => {
    const event = new MessageEvent('message', { data, origin: 'null' });
    Object.defineProperty(event, 'source', { value: frame.contentWindow });
    window.dispatchEvent(event);
  });
}

let sent: ServerData['panel.action'][];

beforeEach(() => {
  resetPanels();
  sent = [];
  setPanelActionSender((data) => sent.push(data));
});

afterEach(() => {
  cleanup();
  resetPanels();
  setPanelActionSender(null);
  vi.restoreAllMocks();
});

describe('a pinned panel of another session', () => {
  it('sends an html bridge action for the session that owns the panel', () => {
    showPinnedOfOtherSession({ kind: 'html', content: { html: '<p>w</p>' } });

    postFromFrame('panel-html', { type: 'augdeck:action', action: 'run', payload: 1 });

    expect(sent).toEqual([{ panelId: 'widget', sid: 's2', action: 'run', payload: 1 }]);
  });

  it('sends an app action for the session that owns the panel', () => {
    showPinnedOfOtherSession({ kind: 'app', content: { view: VIEW, state: { done: 1 } } });

    postFromFrame('panel-app', { type: 'augdeck:action', action: 'bump', payload: null });

    expect(sent).toEqual([{ panelId: 'widget', sid: 's2', action: 'bump', payload: null }]);
  });
});
