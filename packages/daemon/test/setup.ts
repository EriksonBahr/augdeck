import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';

/**
 * Every daemon test gets a throwaway AUGDECK_HOME. Without it `startDaemon` rehydrates the
 * developer's real `~/.augdeck`, so the suite would depend on whatever sessions happen to be
 * on the machine — and would write to them.
 */
const home = mkdtempSync(join(tmpdir(), 'augdeck-test-'));
process.env['AUGDECK_HOME'] = home;

afterAll(() => {
  rmSync(home, { recursive: true, force: true });
});
