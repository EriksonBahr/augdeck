import { act } from 'react';
import { vi, type MockInstance } from 'vitest';
import type { Session } from '@augdeck/shared';
import { makeSession } from '../../src/shell/__fixtures__/fakeServices';
import { actions, useAugDeckStore } from '../../src/state';

export { advance, leader, press, renderShell } from '../shell/harness';
export { makeSession };

/** The F03 store is the taskbar's only source; sessions double as the shell's tabs. */
export function seed(sessions: Session[]): void {
  useAugDeckStore.setState({
    sessions: new Map(sessions.map((session) => [session.sid, session])),
  });
}

export function upsert(session: Session): void {
  act(() => {
    const sessions = new Map(useAugDeckStore.getState().sessions);
    sessions.set(session.sid, session);
    useAugDeckStore.setState({ sessions });
  });
}

export interface TaskbarSpies {
  focusSession: MockInstance<typeof actions.focusSession>;
}

export function spyActions(): TaskbarSpies {
  return {
    focusSession: vi.spyOn(actions, 'focusSession').mockImplementation(() => undefined),
  };
}

export const focused = (): HTMLElement => document.activeElement as HTMLElement;
