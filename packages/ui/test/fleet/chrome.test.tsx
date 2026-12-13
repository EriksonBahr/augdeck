import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Group, Session } from '@augdeck/shared';
import { FleetSidebar } from '../../src/fleet';
import { ShellServicesProvider } from '../../src/shell/services';
import { createFakeServices, makeGroup, makeSession } from '../../src/shell/__fixtures__/fakeServices';
import { useShellStore } from '../../src/shell/shellStore';
import { useAugDeckStore } from '../../src/state/store';

afterEach(cleanup);

const FLEET_CSS = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../../src/fleet/fleet.css'),
  'utf8',
);

function renderFleet(sessions: Session[], groups: Group[] = [], scopeGid: string | null = null) {
  useShellStore.setState({ activeSid: null, mru: [], scopeGid });
  useAugDeckStore.setState({ focusedSid: null });
  const fake = createFakeServices(sessions, groups);
  const view = render(
    <ShellServicesProvider value={fake.services}>
      <FleetSidebar />
    </ShellServicesProvider>,
  );
  return { ...view, ...fake };
}

/** The declarations of the first rule whose selector list is exactly `selector`. */
function rule(selector: string): string {
  const at = FLEET_CSS.indexOf(`\n${selector} {`);
  if (at < 0) throw new Error(`no rule for ${selector} in fleet.css`);
  return FLEET_CSS.slice(at, FLEET_CSS.indexOf('}', at));
}

const LIVE = makeSession({ sid: 's1', name: 'api', createdAt: 1, state: 'working' });
const ASLEEP = makeSession({ sid: 's2', name: 'web', createdAt: 2, state: 'parked' });
const HOT = makeSession({
  sid: 's3',
  name: 'docs',
  createdAt: 3,
  flags: { unread: false, compacting: false, bgTasks: 0, keepHot: true },
});

describe('fleet header (F44)', () => {
  it('names the dock and carries the counters on the same line', () => {
    renderFleet([LIVE, makeSession({ sid: 's4', name: 'ops', createdAt: 4, state: 'needs_you' })]);
    const counts = screen.getByTestId('fleet-counts');
    const header = counts.parentElement as HTMLElement;
    expect(header.className).toBe('fleet-header');
    expect(within(header).getByText('Fleet')).toBeTruthy();
    expect(counts.textContent).toBe('1 working·1 needs you·0 unread');
  });

  it('marks the needs-you counter only while it counts someone', () => {
    const { setSessions } = renderFleet([LIVE]);
    expect(within(screen.getByTestId('fleet-counts')).getByText('0 needs you').className).toBe('');

    act(() => setSessions([LIVE, makeSession({ sid: 's4', name: 'ops', createdAt: 4, state: 'needs_you' })]));
    expect(within(screen.getByTestId('fleet-counts')).getByText('1 needs you').className).toBe(
      'fleet-count-attention',
    );
  });

  it('puts the scope line under the header, before the list', () => {
    const release = makeGroup({ gid: 'g1', name: 'release', createdAt: 1 });
    renderFleet([{ ...LIVE, gid: 'g1' }], [release], 'g1');
    const fleet = screen.getByTestId('fleet');
    const order = [...fleet.children].map((child) => child.getAttribute('data-testid') ?? child.className);
    expect(order).toEqual(['fleet-header', 'fleet-scope', 'fleet-list']);
    expect(screen.getByTestId('fleet-scope').textContent).toBe('releaseshow all');
  });
});

describe('fleet row actions (F44)', () => {
  it('sit beside the row button, never inside it, under their names and test ids', () => {
    renderFleet([LIVE, ASLEEP, HOT]);
    for (const sid of ['s1', 's2', 's3']) {
      const row = screen.getByTestId(`fleet-row-${sid}`);
      const actions = screen.getByTestId(`fleet-actions-${sid}`);
      expect(row.contains(actions)).toBe(false);
      expect(actions.parentElement).toBe(row.parentElement);
      expect(row.parentElement?.className).toBe('fleet-item');
    }
    expect(screen.getByTestId('fleet-park-s1').textContent).toBe('park');
    expect(screen.getByTestId('fleet-resume-s2').textContent).toBe('resume');
    expect(screen.queryByTestId('fleet-park-s2')).toBeNull();
    expect(screen.getByTestId('fleet-keephot-s1').getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('fleet-keephot-s3').getAttribute('aria-pressed')).toBe('true');
  });

  it('follow their row in the tab order and are never taken out of it', () => {
    renderFleet([LIVE]);
    const item = screen.getByTestId('fleet-row-s1').parentElement as HTMLElement;
    const buttons = [...item.querySelectorAll('button')];
    expect(buttons.map((b) => b.dataset['testid'])).toEqual(['fleet-row-s1', 'fleet-park-s1', 'fleet-keephot-s1']);
    for (const button of buttons) {
      expect(button.tabIndex).toBe(0);
      expect(button.disabled).toBe(false);
      expect(button.closest('[aria-hidden="true"], [hidden], [inert]')).toBeNull();
    }
    const park = screen.getByTestId('fleet-park-s1');
    park.focus();
    expect(document.activeElement).toBe(park);
  });

  it('send what they did before', () => {
    const { sentOf } = renderFleet([LIVE, ASLEEP, HOT]);
    fireEvent.click(screen.getByTestId('fleet-park-s1'));
    fireEvent.click(screen.getByTestId('fleet-resume-s2'));
    fireEvent.click(screen.getByTestId('fleet-keephot-s1'));
    fireEvent.click(screen.getByTestId('fleet-keephot-s3'));
    expect(sentOf('session.park')).toEqual([{ sid: 's1' }]);
    expect(sentOf('session.resume')).toEqual([{ sid: 's2' }]);
    expect(sentOf('session.keepHot')).toEqual([
      { sid: 's1', keepHot: true },
      { sid: 's3', keepHot: false },
    ]);
    expect(sentOf('session.focus')).toEqual([]);
  });

  // jsdom lays nothing out: this pins the rules the layout follows from. That the strip takes no
  // height is read on the screenshots (F44 report).
  it('are laid over the row and hidden by opacity alone', () => {
    expect(rule('.fleet-item')).toMatch(/position:\s*relative/);
    const actions = rule('.fleet-actions');
    expect(actions).toMatch(/position:\s*absolute/);
    expect(actions).toMatch(/opacity:\s*0/);
    expect(actions).not.toMatch(/display:\s*none|visibility:\s*hidden/);
    const shown = rule('.fleet-item:hover > .fleet-actions,\n.fleet-item:has(:focus-visible) > .fleet-actions');
    expect(shown).toMatch(/opacity:\s*1/);
  });
});
