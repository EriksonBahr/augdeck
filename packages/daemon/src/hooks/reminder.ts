import type { DaemonContext } from '../seams.js';

/** C2 1.1.0: the only two events Claude Code reads a reply from. */
export const ANSWERING_EVENTS = new Set(['SessionStart', 'UserPromptSubmit']);

/**
 * One line, injected as `additionalContext`. It exists because the skill firing on its own is a
 * coin flip on work-shaped prompts (measured), and a coin flip is not a product. It points at
 * the skill instead of restating it, so the taste stays in one place.
 */
export const REMINDER =
  'This session is rendered by the augdeck: read the `augdeck` skill before your first ' +
  'substantive tool call, and load its tools with ToolSearch (mcp__plugin_augdeck_augdeck__*).';

/**
 * Nags only until the session shows it knows: once it sets a goal or renders a panel, the
 * reminder has done its job and every further copy would be tokens spent on noise.
 */
export class ReminderPolicy {
  private readonly satisfied = new Set<string>();

  constructor(private readonly ctx: DaemonContext) {
    ctx.bus.observe('panel.upsert', ({ panel }) => this.satisfied.add(panel.sid));
  }

  contextFor(event: string, sid: string): string | null {
    if (!ANSWERING_EVENTS.has(event)) return null;
    if (this.satisfied.has(sid)) return null;
    const session = this.ctx.registry.get(sid);
    // A session the daemon does not own is not ours to instruct, and we would never learn when
    // to stop (C2: unknown sid is logged and discarded).
    if (session === undefined) return null;
    if (session.goal !== undefined) {
      this.satisfied.add(sid);
      return null;
    }
    return REMINDER;
  }
}

export function hookResponse(event: string, context: string | null): Record<string, unknown> {
  if (context === null) return {};
  return { hookSpecificOutput: { hookEventName: event, additionalContext: context } };
}
