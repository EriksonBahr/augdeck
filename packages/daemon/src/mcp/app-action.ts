import type { AppOnAction } from '@augdeck/shared';

/** Enough of the payload to act on. The whole of it is the panel's business, not the terminal's. */
const PAYLOAD_MAX = 120;

/**
 * Anything typed into a session composer must stay on one line: a bare `\n` would submit the
 * turn, which is the operator's decision and never ours.
 */
function composerText(text: string): string {
  return text.replace(/[\r\n]+/g, ' ');
}

/**
 * C3 3.2.0: the line a click leaves in the session that owns the panel. It names the panel, the
 * action and a digest of the payload -- the payload itself stays out of the model's context until
 * the operator puts it there.
 */
export function actionLine(panelId: string, action: string, payload: unknown): string {
  const digest = payloadDigest(payload);
  return composerText(`[panel ${panelId}] ${action}${digest === '' ? '' : ` ${digest}`}`);
}

/**
 * What to type, or nothing at all. `prefill` leaves the line for the operator to send; `ask`
 * submits, because the click already was the intent. `off` is the default and writes nothing.
 */
export function panelActionInput(
  mode: AppOnAction,
  panelId: string,
  action: string,
  payload: unknown,
): string | null {
  if (mode === 'off') return null;
  const line = actionLine(panelId, action, payload);
  return mode === 'ask' ? `${line}\r` : line;
}

function payloadDigest(payload: unknown): string {
  if (payload === undefined) return '';
  const json = JSON.stringify(payload);
  if (json === undefined) return '';
  const flat = json.replace(/\s+/g, ' ');
  return flat.length <= PAYLOAD_MAX ? flat : `${flat.slice(0, PAYLOAD_MAX - 1)}…`;
}
