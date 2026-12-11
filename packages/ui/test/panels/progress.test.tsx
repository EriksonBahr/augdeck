import '../terminal/harness';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';
import type { Panel } from '@augdeck/shared';
import { ProgressPanel, percentOf, progressLabel, progressBadgeOf } from '../../src/panels';

afterEach(cleanup);

const panel = (content: unknown): Panel => ({
  panelId: 'p',
  sid: 's1',
  title: 'Backfill',
  kind: 'progress',
  content,
  placement: 'context',
  pin: false,
  updatedAt: 1,
});

describe('progress panel', () => {
  it('fills the bar from the numbers the model sent', () => {
    render(<ProgressPanel content={{ label: 'Fixing rows', current: 12, total: 20, unit: 'rows' }} panelId="p" sid="s1" />);
    expect(screen.getByTestId('progress-count').textContent).toBe('12/20 rows');
    expect(screen.getByTestId('progress-fill').getAttribute('style')).toContain('width: 60%');
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('60');
  });

  it('pulses instead of guessing when there is no total', () => {
    render(<ProgressPanel content={{ current: 7 }} panelId="p" sid="s1" />);
    expect(screen.getByRole('progressbar').dataset['indeterminate']).toBe('true');
    // Without a total there is no honest percentage to announce.
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBeNull();
    expect(screen.getByTestId('progress-count').textContent).toBe('7');
  });

  it('marks done and failed differently', () => {
    const { unmount } = render(<ProgressPanel content={{ current: 20, total: 20, state: 'done' }} panelId="p" sid="s1" />);
    expect(screen.getByTestId('panel-progress').dataset['state']).toBe('done');
    unmount();
    render(<ProgressPanel content={{ current: 3, total: 20, state: 'failed' }} panelId="p" sid="s1" />);
    expect(screen.getByTestId('panel-progress').dataset['state']).toBe('failed');
  });

  it('survives content that does not match the kind', () => {
    render(<ProgressPanel content={{ current: -1 }} panelId="p" sid="s1" />);
    expect(screen.queryByTestId('panel-progress')).toBeNull();
  });

  it('shows the latest sample when given one', () => {
    render(<ProgressPanel content={{ current: 16, latest: 'F(16) = 610' }} panelId="p" sid="s1" />);
    expect(screen.getByTestId('progress-latest').textContent).toBe('F(16) = 610');
  });
});

describe('rail badge', () => {
  it('derives a count a collapsed dock can show', () => {
    expect(progressBadgeOf([panel({ current: 12, total: 20 })])).toBe('12/20');
    expect(progressBadgeOf([panel({ current: 12 })])).toBe('12');
  });

  it('ignores finished work and anything that is not progress', () => {
    expect(progressBadgeOf([panel({ current: 20, total: 20, state: 'done' })])).toBeUndefined();
    expect(progressBadgeOf([{ ...panel('# hi'), kind: 'markdown' }])).toBeUndefined();
  });
});

describe('percent', () => {
  it('clamps and reports null without a total', () => {
    expect(percentOf({ current: 30, total: 20 })).toBe(100);
    expect(percentOf({ current: 5 })).toBeNull();
    expect(progressLabel({ current: 5, total: 8 })).toBe('5/8');
  });
});
