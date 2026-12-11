import { APP_STATE_MAX_BYTES, type AppState } from '@augdeck/shared';

/**
 * C3 2.2.0 shallow merge: a top-level key replaces, `null` removes, an absent key stays. Nested
 * objects and arrays are replaced whole -- deep merge has no obvious answer for an array, and
 * predictability is worth more than the saved bytes.
 */
export function mergeAppState(current: AppState, patch: AppState): AppState {
  const merged: AppState = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete merged[key];
    else merged[key] = value;
  }
  return merged;
}

export function stateBytes(state: AppState): number {
  return JSON.stringify(state).length;
}

export function isStateTooBig(state: AppState): boolean {
  return stateBytes(state) > APP_STATE_MAX_BYTES;
}
