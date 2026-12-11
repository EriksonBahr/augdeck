import { beforeEach, describe, expect, it } from 'vitest';
import { resetReloadTracking, shouldReload } from '../src/state/reload';

describe('shouldReload', () => {
  beforeEach(resetReloadTracking);

  it('remembers the first version it saw and does not reload on it', () => {
    expect(shouldReload('0.1.0')).toBe(false);
    expect(shouldReload('0.1.0')).toBe(false);
  });

  it('reloads once the daemon comes back on another version', () => {
    shouldReload('0.1.0');
    expect(shouldReload('0.2.0')).toBe(true);
  });

  it('ignores a reconnect that has not said its version yet', () => {
    expect(shouldReload(null)).toBe(false);
    shouldReload('0.1.0');
    expect(shouldReload(null)).toBe(false);
  });
});
