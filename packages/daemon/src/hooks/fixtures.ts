/**
 * Golden C2 payloads. They belong in `packages/shared/fixtures/` per 02-CONVENTIONS, but that
 * package is outside F06 ownership — the orchestrator relocates them.
 */

const base = {
  session_id: 'e1f0a3c2-0000-4000-8000-000000000001',
  transcript_path: '/Users/dev/.claude/projects/demo/transcript.jsonl',
  cwd: '/Users/dev/demo',
};

export const C2_VALID_EVENTS: ReadonlyArray<{ event: string; body: Record<string, unknown> }> = [
  { event: 'SessionStart', body: { ...base, hook_event_name: 'SessionStart', source: 'startup' } },
  { event: 'SessionStart', body: { ...base, hook_event_name: 'SessionStart', source: 'resume' } },
  { event: 'SessionStart', body: { ...base, hook_event_name: 'SessionStart', source: 'clear' } },
  { event: 'UserPromptSubmit', body: { ...base, hook_event_name: 'UserPromptSubmit', prompt: 'ship it' } },
  {
    event: 'PreToolUse',
    body: {
      ...base,
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_input: { command: 'pnpm -w test' },
    },
  },
  {
    event: 'PostToolUse',
    body: {
      ...base,
      hook_event_name: 'PostToolUse',
      tool_name: 'Edit',
      tool_input: { file_path: '/Users/dev/demo/src/a.ts' },
      tool_response: { success: true },
    },
  },
  {
    event: 'PostToolUseFailure',
    body: {
      ...base,
      hook_event_name: 'PostToolUseFailure',
      tool_name: 'Bash',
      error: 'exit status 1',
    },
  },
  {
    event: 'Notification',
    body: {
      ...base,
      hook_event_name: 'Notification',
      message: 'Claude needs your permission to use Bash',
    },
  },
  {
    event: 'PermissionRequest',
    body: { ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash', permission_suggestions: [] },
  },
  { event: 'PermissionDenied', body: { ...base, hook_event_name: 'PermissionDenied', tool_name: 'Bash' } },
  { event: 'Elicitation', body: { ...base, hook_event_name: 'Elicitation', message: 'Which branch?' } },
  { event: 'ElicitationResult', body: { ...base, hook_event_name: 'ElicitationResult', action: 'accept' } },
  { event: 'SubagentStart', body: { ...base, hook_event_name: 'SubagentStart', agent_type: 'Explore' } },
  { event: 'SubagentStop', body: { ...base, hook_event_name: 'SubagentStop', agent_type: 'Explore' } },
  { event: 'TaskCreated', body: { ...base, hook_event_name: 'TaskCreated', description: 'run the suite' } },
  { event: 'TaskCompleted', body: { ...base, hook_event_name: 'TaskCompleted', description: 'run the suite' } },
  { event: 'Stop', body: { ...base, hook_event_name: 'Stop', stop_hook_active: false } },
  { event: 'StopFailure', body: { ...base, hook_event_name: 'StopFailure', error: 'api error' } },
  { event: 'PreCompact', body: { ...base, hook_event_name: 'PreCompact', trigger: 'auto' } },
  { event: 'PostCompact', body: { ...base, hook_event_name: 'PostCompact', trigger: 'manual' } },
  { event: 'MessageDisplay', body: { ...base, hook_event_name: 'MessageDisplay', message: 'Done.' } },
  { event: 'SessionEnd', body: { ...base, hook_event_name: 'SessionEnd', reason: 'exit' } },
  {
    event: 'FutureEventFromANewerClaude',
    body: { ...base, hook_event_name: 'FutureEventFromANewerClaude', whatever: { nested: true } },
  },
];

/** Raw bodies the ingest must discard with a warn instead of crashing. */
export const C2_INVALID_BODIES: readonly string[] = [
  '',
  'not json',
  'null',
  '[]',
  '"a string"',
  '42',
  '{"session_id":123}',
  '{"tool_name":{"name":"Bash"}}',
  '{"cwd":["/tmp"]}',
];
