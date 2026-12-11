import { z } from 'zod';

/** Events the plugin subscribes to (C2). Anything else is accepted and logged, without effect. */
export const HOOK_EVENTS = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'Notification',
  'PermissionRequest',
  'PermissionDenied',
  'Elicitation',
  'ElicitationResult',
  'SubagentStart',
  'SubagentStop',
  'TaskCreated',
  'TaskCompleted',
  'Stop',
  'StopFailure',
  'PreCompact',
  'PostCompact',
  'MessageDisplay',
  'SessionEnd',
] as const;

export type HookEventName = (typeof HOOK_EVENTS)[number];

const KNOWN = new Set<string>(HOOK_EVENTS);

export function isKnownHookEvent(event: string): event is HookEventName {
  return KNOWN.has(event);
}

/** `SessionStart.source`; `clear` keeps the tab and starts a new conversation. */
export const sessionStartSourceSchema = z.enum(['startup', 'resume', 'clear', 'compact', 'fork']);
export type SessionStartSource = z.infer<typeof sessionStartSourceSchema>;

/**
 * Only the fields the daemon reads are typed (C2 rule 2); everything else passes through
 * untouched so new Claude Code fields never invalidate a payload.
 */
export const hookBodySchema = z
  .object({
    session_id: z.string().optional(),
    transcript_path: z.string().optional(),
    cwd: z.string().optional(),
    hook_event_name: z.string().optional(),
    source: z.string().optional(),
    tool_name: z.string().optional(),
  })
  .passthrough();

export type HookBody = z.infer<typeof hookBodySchema>;

/** `x-augdeck-claude-pid`; absent or malformed reads as unknown, never as an error. */
export const claudePidSchema = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .transform(Number);

export interface HookEvent {
  sid: string;
  event: string;
  known: boolean;
  body: HookBody;
  /** Epoch ms the daemon accepted the POST, not the time the consumer ran. */
  receivedAt: number;
  /** The claude process that fired the hook, when the shim could say (C2 1.4.0). */
  claudePid?: number;
}

