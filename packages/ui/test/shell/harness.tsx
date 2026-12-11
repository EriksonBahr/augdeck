// Must come first: the shell mounts the real xterm, which probes canvas/WebGL on import.
import '../terminal/harness';
import { render } from '@testing-library/react';
import { act } from 'react';
import { vi } from 'vitest';
import type { Group, Session } from '@augdeck/shared';
import { Shell } from '../../src/shell/Shell';
import { ShellServicesProvider } from '../../src/shell/services';
import { createFakeServices, makeSession } from '../../src/shell/__fixtures__/fakeServices';
import { useGroupCollapse } from '../../src/shell/groupCollapse';
import { DEFAULT_UI_FLAGS } from '../../src/shell/layout';
import { useShellStore } from '../../src/shell/shellStore';

class FakeResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = (): void => {};

export function resetShell(): void {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  useGroupCollapse.getState().reload();
  useShellStore.setState({
    activeSid: null,
    mru: [],
    ui: DEFAULT_UI_FLAGS,
    preZen: null,
    dialog: 'none',
    scopeGid: null,
    menu: null,
    renamingSid: null,
    renamingGid: null,
    confirmCloseSid: null,
    confirmRemoveGid: null,
    newSessionGroup: '',
    createError: null,
  });
}

export function sessions(count: number): Session[] {
  return Array.from({ length: count }, (_, i) =>
    makeSession({ sid: `s${i + 1}`, name: `sess-${i + 1}`, createdAt: i + 1 }),
  );
}

export function renderShell(initial: Session[] = sessions(3), groups: Group[] = []) {
  resetShell();
  const fake = createFakeServices(initial, groups);
  const view = render(
    <ShellServicesProvider value={fake.services}>
      <Shell />
    </ShellServicesProvider>,
  );
  return { ...view, ...fake };
}

export function press(init: KeyboardEventInit & { key: string }, target: EventTarget = document): void {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  });
}

export function leader(key: string, target?: EventTarget): void {
  press({ key: ' ', ctrlKey: true }, target);
  press({ key }, target);
}

export function advance(ms: number): void {
  act(() => vi.advanceTimersByTime(ms));
}
