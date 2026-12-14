// First: the shell mounts the real xterm, which probes canvas/WebGL on import.
import { leader, renderShell } from './harness';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  encodeServerMessage,
  parseServerMessage,
  type FeedbackItem,
  type ServerData,
  type ServerMessageType,
} from '@augdeck/shared';
import { makeFeedbackItem } from '../../src/shell/__fixtures__/fakeServices';
import { actOnFeedbackOpen, type FeedbackOpenEnv } from '../../src/shell/feedbackOpen';
import { useShellStore } from '../../src/shell/shellStore';
import { onFeedbackOpen, useAugDeckStore } from '../../src/state/store';

const NOW = 1_760_000_000_000;
const MIN = 60_000;

const GAUGE = makeFeedbackItem({
  id: 'aaaa000000000001',
  kind: 'missing_component',
  summary: 'no circular gauge component',
  createdAt: NOW - 3 * 60 * MIN,
});
const IDS = makeFeedbackItem({
  id: 'bbbb000000000002',
  kind: 'tool_friction',
  summary: 'panel ids are not listed',
  createdAt: NOW - 5 * MIN,
});

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function openFeedback(): void {
  act(() => useShellStore.getState().openDialog('feedback'));
}

function rows(): string[] {
  return within(screen.getByTestId('feedback'))
    .getAllByRole('listitem')
    .map((row) => row.getAttribute('data-testid') ?? '');
}

function button(id: string, name: string): HTMLElement {
  return within(screen.getByTestId(`feedback-row-${id}`)).getByRole('button', { name });
}

describe('F35 feedback dialog', () => {
  it('lists the pending reports newest first, with kind, summary and age, under the notice', () => {
    const fake = renderShell();
    fake.setFeedback([GAUGE, IDS]);
    openFeedback();

    const dialog = screen.getByTestId('feedback');
    expect(within(dialog).getByTestId('feedback-note').textContent).toBe(
      'The model wrote these reports in your sessions. Nothing is sent until you submit the form on GitHub.',
    );
    expect(rows()).toEqual([`feedback-row-${IDS.id}`, `feedback-row-${GAUGE.id}`]);
    const gauge = screen.getByTestId(`feedback-row-${GAUGE.id}`);
    expect(gauge.textContent).toContain('no circular gauge component');
    expect(gauge.textContent).toContain('missing_component');
    expect(screen.getByTestId(`feedback-age-${GAUGE.id}`).textContent).toBe('3h');
    expect(screen.getByTestId(`feedback-age-${IDS.id}`).textContent).toBe('5m');
  });

  it('Review on GitHub opens the issue form outside and resolves it opened, keeping the row until the daemon removes it', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const fake = renderShell();
    fake.setFeedback([GAUGE, IDS]);
    openFeedback();

    fireEvent.click(button(GAUGE.id, 'Review on GitHub'));

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(GAUGE.issueUrl, '_blank', 'noopener,noreferrer');
    expect(fake.sentOf('feedback.resolve')).toEqual([{ id: GAUGE.id, outcome: 'opened' }]);
    expect(rows()).toContain(`feedback-row-${GAUGE.id}`);
    // A second click before the daemon answers sends nothing more.
    fireEvent.click(button(GAUGE.id, 'Review on GitHub'));
    expect(fake.sentOf('feedback.resolve')).toHaveLength(1);

    act(() => fake.setFeedback([IDS]));
    expect(rows()).toEqual([`feedback-row-${IDS.id}`]);
  });

  it('Search existing opens the search and resolves nothing', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const fake = renderShell();
    fake.setFeedback([GAUGE]);
    openFeedback();

    fireEvent.click(button(GAUGE.id, 'Search existing'));

    expect(open).toHaveBeenCalledWith(GAUGE.searchUrl, '_blank', 'noopener,noreferrer');
    expect(fake.sentOf('feedback.resolve')).toEqual([]);
    expect(rows()).toEqual([`feedback-row-${GAUGE.id}`]);
  });

  it('Dismiss resolves it dismissed and the row stays until the daemon removes it', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const fake = renderShell();
    fake.setFeedback([GAUGE, IDS]);
    openFeedback();

    fireEvent.click(button(IDS.id, 'Dismiss'));

    expect(fake.sentOf('feedback.resolve')).toEqual([{ id: IDS.id, outcome: 'dismissed' }]);
    expect(open).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(2);
    act(() => fake.setFeedback([GAUGE]));
    expect(rows()).toEqual([`feedback-row-${GAUGE.id}`]);
  });

  it('says so when nothing is pending, and closes on escape', () => {
    renderShell();
    openFeedback();
    const dialog = screen.getByTestId('feedback');
    expect(within(dialog).getByText('no reports to file')).toBeTruthy();

    fireEvent.keyDown(within(dialog).getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByTestId('feedback')).toBeNull();
  });

  it('opens from the palette as Feedback reports…', async () => {
    const fake = renderShell();
    fake.setFeedback([GAUGE]);
    leader('k');
    fireEvent.change(screen.getByPlaceholderText('sessions and actions…'), { target: { value: 'feedback' } });
    fireEvent.click(await within(screen.getByTestId('palette')).findByText('Feedback reports…'));
    await waitFor(() => expect(screen.getByTestId('feedback')).toBeTruthy());
    expect(rows()).toEqual([`feedback-row-${GAUGE.id}`]);
  });
});

/* ---------------------- a report the operator asked for ---------------------- */

function env(overrides: Partial<FeedbackOpenEnv> = {}): FeedbackOpenEnv & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    focused: true,
    pending: true,
    open: (url) => {
      calls.push(`open ${url}`);
      return true;
    },
    resolve: (id) => calls.push(`resolve ${id}`),
    showList: () => calls.push('list'),
    ...overrides,
  };
}

describe('F35 acceptance 5: what a viewer does with feedback.open', () => {
  it('focused: opens the issue once and resolves the pending report', () => {
    const e = env();
    actOnFeedbackOpen(GAUGE, e);
    expect(e.calls).toEqual([`open ${GAUGE.issueUrl}`, `resolve ${GAUGE.id}`]);
  });

  it('unfocused: neither opens nor resolves', () => {
    const e = env({ focused: false });
    actOnFeedbackOpen(GAUGE, e);
    expect(e.calls).toEqual([]);
  });

  it('refused tab: shows the list and resolves nothing', () => {
    const e = env({ open: () => false });
    actOnFeedbackOpen(GAUGE, e);
    expect(e.calls).toEqual(['list']);
  });

  it('a report not in this list: opens it and resolves nothing', () => {
    const e = env({ pending: false });
    actOnFeedbackOpen(GAUGE, e);
    expect(e.calls).toEqual([`open ${GAUGE.issueUrl}`]);
  });
});

describe('F35 acceptance 5: the shell on feedback.open', () => {
  const TAB = {} as Window;

  it('focused: one window.open of issueUrl outside, one feedback.resolve opened, no list', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const open = vi.spyOn(window, 'open').mockImplementation(() => TAB);
    const fake = renderShell();
    fake.setFeedback([GAUGE]);

    act(() => fake.deliverFeedbackOpen(GAUGE));

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(GAUGE.issueUrl, '_blank', 'noopener,noreferrer');
    expect(fake.sentOf('feedback.resolve')).toEqual([{ id: GAUGE.id, outcome: 'opened' }]);
    expect(screen.queryByTestId('feedback')).toBeNull();
  });

  it('unfocused: no window.open and no feedback.resolve', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const open = vi.spyOn(window, 'open').mockImplementation(() => TAB);
    const fake = renderShell();
    fake.setFeedback([GAUGE]);

    act(() => fake.deliverFeedbackOpen(GAUGE));

    expect(open).not.toHaveBeenCalled();
    expect(fake.sentOf('feedback.resolve')).toEqual([]);
    expect(screen.queryByTestId('feedback')).toBeNull();
  });

  it('window.open answering null: the reports list opens and nothing is resolved', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const fake = renderShell();
    fake.setFeedback([GAUGE]);

    act(() => fake.deliverFeedbackOpen(GAUGE));

    expect(open).toHaveBeenCalledTimes(1);
    expect(fake.sentOf('feedback.resolve')).toEqual([]);
    expect(rows()).toEqual([`feedback-row-${GAUGE.id}`]);
  });

  it('window.open answering null while another dialog is open: that dialog stays', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    vi.spyOn(window, 'open').mockImplementation(() => null);
    const fake = renderShell();
    fake.setFeedback([GAUGE]);
    act(() => useShellStore.getState().openDialog('history'));

    act(() => fake.deliverFeedbackOpen(GAUGE));

    expect(useShellStore.getState().dialog).toBe('history');
    expect(fake.sentOf('feedback.resolve')).toEqual([]);
  });
});

/* ------------------------------ store ------------------------------ */

let seq = 0;
function apply<T extends ServerMessageType>(t: T, data: ServerData[T]): void {
  seq += 1;
  const parsed = parseServerMessage(encodeServerMessage(t, data, seq, NOW));
  if (!parsed.ok) throw new Error(parsed.error);
  useAugDeckStore.getState().apply(parsed.value);
}

function hello(feedback: FeedbackItem[]): ServerData['hello'] {
  return {
    serverVersion: 't',
    daemonId: 'd1',
    hostName: 'h',
    seq: 0,
    sessions: [],
    groups: [],
    panels: [],
    layouts: [],
    keybindings: null,
    feedback,
  };
}

describe('F35 store', () => {
  beforeEach(() => {
    seq = 0;
    useAugDeckStore.getState().reset();
  });

  it('takes hello.feedback, adds on upsert, drops on removed, and a new hello replaces it all', () => {
    apply('hello', hello([GAUGE]));
    expect([...useAugDeckStore.getState().feedback.keys()]).toEqual([GAUGE.id]);

    apply('feedback.upsert', { item: IDS });
    expect([...useAugDeckStore.getState().feedback.keys()].sort()).toEqual([GAUGE.id, IDS.id].sort());

    apply('feedback.removed', { id: GAUGE.id });
    expect([...useAugDeckStore.getState().feedback.keys()]).toEqual([IDS.id]);

    apply('hello', hello([]));
    expect(useAugDeckStore.getState().feedback.size).toBe(0);
  });

  it('hands feedback.open to its listeners once, with whether the report is pending, and keeps none of it', () => {
    apply('hello', hello([GAUGE]));
    const heard: Array<[string, boolean]> = [];
    const stop = onFeedbackOpen((item, pending) => heard.push([item.id, pending]));
    const before = useAugDeckStore.getState().feedback;

    apply('feedback.open', { item: GAUGE });
    apply('feedback.open', { item: IDS });
    expect(heard).toEqual([
      [GAUGE.id, true],
      [IDS.id, false],
    ]);
    expect(useAugDeckStore.getState().feedback).toBe(before);
    expect(useAugDeckStore.getState().lastSeq).toBe(seq);

    stop();
    apply('feedback.open', { item: GAUGE });
    expect(heard).toHaveLength(2);
  });

  it('reads a hello from an older daemon as no reports', () => {
    apply('feedback.upsert', { item: IDS });
    const parsed = parseServerMessage(
      JSON.stringify({
        v: 1,
        seq: 9,
        ts: NOW,
        t: 'hello',
        data: { serverVersion: 't', daemonId: 'd1', hostName: 'h', seq: 9, sessions: [], panels: [], layouts: [], keybindings: null },
      }),
    );
    if (!parsed.ok) throw new Error(parsed.error);
    useAugDeckStore.getState().apply(parsed.value);
    expect(useAugDeckStore.getState().feedback.size).toBe(0);
  });
});
