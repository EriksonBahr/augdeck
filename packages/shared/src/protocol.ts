import { z } from 'zod';
import {
  CWD_RECENT_MAX,
  LIVE_SESSIONS_MAX,
  PROTOCOL_VERSION,
  PTY_FRAME_HEADER_BYTES,
  PTY_FRAME_OUT,
  WORKSPACE_LAYOUT_ID,
} from './constants.js';
import {
  appStateSchema,
  CANVAS_COMMENTS_MAX,
  CANVAS_DESIGNS_MAX,
  canvasCommentSchema,
  canvasDesignSchema,
  diffScopeSchema,
  feedbackIdSchema,
  feedbackItemSchema,
  gidSchema,
  groupSchema,
  GROUP_NAME_MAX,
  liveSessionSchema,
  panelSchema,
  reviewDismissedSchema,
  reviewDraftsSchema,
  sessionGlossarySchema,
  sessionSchema,
  sidSchema,
  slugSchema,
} from './types.js';

/** Trimmed before validation: " release " and "release" are the same group name (C4). */
const groupNameSchema = z.string().trim().min(1).max(GROUP_NAME_MAX);
const b64 = z.string().regex(/^[A-Za-z0-9+/\r\n]*={0,2}$/, 'must be base64');
const dim = z.number().int().min(1).max(2000);
const ts = z.number().int().nonnegative();

function envelope<T extends string, D extends z.ZodTypeAny>(t: T, data: D) {
  return z.object({
    v: z.literal(PROTOCOL_VERSION),
    seq: z.number().int().nonnegative(),
    ts,
    t: z.literal(t),
    data,
  });
}

export const envelopeSchema = z.object({
  v: z.literal(PROTOCOL_VERSION),
  seq: z.number().int().nonnegative(),
  ts,
  t: z.string().min(1),
  data: z.unknown(),
});
export type Envelope = z.infer<typeof envelopeSchema>;

/* ------------------------------- client -> server ------------------------------- */

/** One shape, both directions (C1 1.14.0): the widget asks, the daemon echoes what it heard. */
const panelActionSchema = z.object({
  panelId: slugSchema,
  sid: sidSchema,
  action: z.string().min(1).max(64),
  payload: z.unknown(),
});

export const clientDataSchemas = {
  'hello.client': z.object({ lastSeq: z.number().int().nonnegative().optional() }),
  attach: z.object({ sid: sidSchema, cols: dim, rows: dim }),
  detach: z.object({ sid: sidSchema }),
  'pty.input': z.object({ sid: sidSchema, dataB64: b64 }),
  'pty.resize': z.object({ sid: sidSchema, cols: dim, rows: dim }),
  /** `cwd` may be omitted when `resume` is given: the conversation already knows its directory. */
  'session.create': z
    .object({
      cwd: z.string().min(1).optional(),
      name: z.string().min(1).optional(),
      /** Claude Code session id to continue: the tab spawns with `--resume <id>`. */
      resume: z.string().min(1).max(64).optional(),
      /** C1 3.6.0: born `parked`; the process starts at the first `attach`. */
      asleep: z.boolean().optional(),
      /** F29: picked from the list. Wins over `groupName` when both arrive. */
      gid: gidSchema.optional(),
      /** F29: typed by the operator; resolved through the same idempotent create as `group.create`. */
      groupName: groupNameSchema.optional(),
    })
    .refine((v) => v.cwd !== undefined || v.resume !== undefined, {
      message: 'cwd is required unless resume is given',
    })
    .refine((v) => v.asleep !== true || v.resume !== undefined, {
      message: 'asleep needs a conversation to resume',
    }),
  'session.lookup': z.object({ resume: z.string().min(1).max(64), reqId: z.string().min(1) }),
  'group.create': z.object({ name: groupNameSchema }),
  'group.rename': z.object({ gid: gidSchema, name: groupNameSchema }),
  'group.remove': z.object({ gid: gidSchema }),
  'session.group': z.object({ sid: sidSchema, gid: gidSchema.nullable() }),
  'cwd.recent': z.object({
    reqId: z.string().min(1),
    limit: z.number().int().min(1).max(CWD_RECENT_MAX).optional(),
  }),
  /** C1 3.6.0: the list ages, so a viewer asks when it shows it. */
  'session.live': z.object({ reqId: z.string().min(1) }),
  'session.close': z.object({ sid: sidSchema }),
  'session.rename': z.object({ sid: sidSchema, name: z.string().min(1) }),
  'session.focus': z.object({ sid: sidSchema.nullable() }),
  'session.park': z.object({ sid: sidSchema }),
  'session.resume': z.object({ sid: sidSchema }),
  'session.kill': z.object({ sid: sidSchema }),
  'session.keepHot': z.object({ sid: sidSchema, keepHot: z.boolean() }),
  /** C1 2.5.0: into the history. A live process is parked first. */
  'session.archive': z.object({ sid: sidSchema }),
  /** C1 2.5.0: back from the history as a sleeping tab; resume stays lazy. */
  'session.restore': z.object({ sid: sidSchema }),
  /** C1 2.5.0: archived sessions never ride `hello`; a viewer asks when it needs them. */
  'session.history': z.object({}),
  'panel.close': z.object({ panelId: slugSchema, sid: sidSchema }),
  /** C1 3.1.0: `full` names paths of this diff whose text is sent although generated. */
  'git.diff': z.object({
    sid: sidSchema,
    scope: diffScopeSchema,
    reqId: z.string().min(1),
    full: z.array(z.string().min(1).max(4096)).max(1000).optional(),
  }),
  /** C1 3.2.0: replaces the panel's drafts and dismissed ids whole; the daemon keeps `sent`. */
  'review.save': z.object({
    sid: sidSchema,
    panelId: slugSchema,
    drafts: reviewDraftsSchema,
    dismissed: reviewDismissedSchema,
  }),
  'review.send': z.object({ sid: sidSchema, panelId: slugSchema, reqId: z.string().min(1) }),
  /** C1 3.4.0: the draft design file copied to `<cwd>/design/`; `force` overwrites a changed target. */
  'canvas.save': z.object({
    sid: sidSchema,
    panelId: slugSchema,
    reqId: z.string().min(1),
    force: z.boolean().optional(),
  }),
  'canvas.send': z.object({
    sid: sidSchema,
    panelId: slugSchema,
    reqId: z.string().min(1),
    comments: z.array(canvasCommentSchema).min(1).max(CANVAS_COMMENTS_MAX),
  }),
  /** C1 3.5.0: what the session folder's `design/` holds. */
  'canvas.list': z.object({ sid: sidSchema, reqId: z.string().min(1) }),
  /** C1 3.5.0: `path` is one `canvas.list` returned, relative to the session's `cwd`. */
  'canvas.open': z.object({ sid: sidSchema, reqId: z.string().min(1), path: z.string().min(1).max(4096) }),
  /** C1 2.7.0: `opened` means this viewer opened the `issueUrl`, not that the issue exists. */
  'feedback.resolve': z.object({ id: feedbackIdSchema, outcome: z.enum(['opened', 'dismissed']) }),
  'layout.save': z.object({
    id: z.literal(WORKSPACE_LAYOUT_ID),
    json: z.record(z.string(), z.unknown()),
  }),
  'panel.action': panelActionSchema,
  ping: z.object({}),
} as const;

export type ClientMessageType = keyof typeof clientDataSchemas;
export type ClientData = { [K in ClientMessageType]: z.infer<(typeof clientDataSchemas)[K]> };

export const clientMessageSchema = z.discriminatedUnion('t', [
  envelope('hello.client', clientDataSchemas['hello.client']),
  envelope('attach', clientDataSchemas.attach),
  envelope('detach', clientDataSchemas.detach),
  envelope('pty.input', clientDataSchemas['pty.input']),
  envelope('pty.resize', clientDataSchemas['pty.resize']),
  envelope('session.create', clientDataSchemas['session.create']),
  envelope('session.lookup', clientDataSchemas['session.lookup']),
  envelope('cwd.recent', clientDataSchemas['cwd.recent']),
  envelope('session.live', clientDataSchemas['session.live']),
  envelope('group.create', clientDataSchemas['group.create']),
  envelope('group.rename', clientDataSchemas['group.rename']),
  envelope('group.remove', clientDataSchemas['group.remove']),
  envelope('session.group', clientDataSchemas['session.group']),
  envelope('session.close', clientDataSchemas['session.close']),
  envelope('session.rename', clientDataSchemas['session.rename']),
  envelope('session.focus', clientDataSchemas['session.focus']),
  envelope('session.park', clientDataSchemas['session.park']),
  envelope('session.resume', clientDataSchemas['session.resume']),
  envelope('session.kill', clientDataSchemas['session.kill']),
  envelope('session.keepHot', clientDataSchemas['session.keepHot']),
  envelope('session.archive', clientDataSchemas['session.archive']),
  envelope('session.restore', clientDataSchemas['session.restore']),
  envelope('session.history', clientDataSchemas['session.history']),
  envelope('panel.close', clientDataSchemas['panel.close']),
  envelope('git.diff', clientDataSchemas['git.diff']),
  envelope('review.save', clientDataSchemas['review.save']),
  envelope('review.send', clientDataSchemas['review.send']),
  envelope('canvas.save', clientDataSchemas['canvas.save']),
  envelope('canvas.send', clientDataSchemas['canvas.send']),
  envelope('canvas.list', clientDataSchemas['canvas.list']),
  envelope('canvas.open', clientDataSchemas['canvas.open']),
  envelope('feedback.resolve', clientDataSchemas['feedback.resolve']),
  envelope('layout.save', clientDataSchemas['layout.save']),
  envelope('panel.action', clientDataSchemas['panel.action']),
  envelope('ping', clientDataSchemas.ping),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;

/* ------------------------------- server -> client ------------------------------- */

export const serverDataSchemas = {
  hello: z.object({
    serverVersion: z.string().min(1),
    /** Stable across restarts (C5 `kv`); the key every federated store keys by (C1 1.13.0). */
    daemonId: z.string().min(1).max(64),
    /** Label only -- two machines may share a hostname, never key by it. */
    hostName: z.string().min(1).max(120),
    seq: z.number().int().nonnegative(),
    /** C1 2.5.0: archived sessions are left out; `session.history` fetches them. */
    sessions: z.array(sessionSchema),
    /** Defaulted, not required: a daemon older than C1 2.4.0 sends no groups, and a viewer that
     * refused to parse its hello would lose the whole fleet over a folder list. */
    groups: z.array(groupSchema).default([]),
    panels: z.array(panelSchema),
    /** C1 3.0.0: the `workspace` row. Any id parses, because a daemon older than 3.0.0 sends more. */
    layouts: z.array(
      z.object({ id: z.string().min(1), json: z.record(z.string(), z.unknown()) }),
    ),
    keybindings: z.record(z.string(), z.unknown()).nullable(),
    /**
     * C1 2.7.0: pending reports, newest first. The daemon keeps it to `FEEDBACK_HELLO_MAX`;
     * defaulted and uncapped here for the same reason as `groups`.
     */
    feedback: z.array(feedbackItemSchema).default([]),
    /** C1 3.7.0: only sessions that hold a term. Defaulted for the same reason as `groups`. */
    glossaries: z.array(sessionGlossarySchema).default([]),
  }),
  /** An upsert carrying `archivedAt` takes the session out of every visible list (C1 2.5.0). */
  'session.upsert': z.object({ session: sessionSchema }),
  /** C1 2.5.0: every archived session of this daemon, most recent activity first. */
  'session.history.ok': z.object({ sessions: z.array(sessionSchema) }),
  'group.upsert': z.object({ group: groupSchema }),
  'group.removed': z.object({ gid: gidSchema }),
  'session.removed': z.object({ sid: sidSchema }),
  'attach.ok': z.object({
    sid: sidSchema,
    streamId: z.number().int().min(0).max(65535),
    snapshotB64: b64,
    cols: dim,
    rows: dim,
  }),
  'pty.gap': z.object({ sid: sidSchema }),
  'pty.snapshot': z.object({ sid: sidSchema, snapshotB64: b64 }),
  'panel.upsert': z.object({ panel: panelSchema }),
  /**
   * C1 2.3.0: an `app` panel changed. Carries the state **already merged**, not the patch, so a
   * client that connects now ends up with what an open one has, with no replay.
   */
  'panel.state': z.object({ sid: sidSchema, panelId: slugSchema, state: appStateSchema }),
  'panel.removed': z.object({ panelId: slugSchema, sid: sidSchema }),
  /** C1 3.7.0: the session's whole list after the merge, not what was declared. */
  'glossary.set': sessionGlossarySchema,
  /** C1 3.1.0: the asking client's answer; the panel itself rode `panel.upsert` just before. */
  'git.diff.ok': z.object({ reqId: z.string().min(1), panelId: slugSchema }),
  /** C1 3.2.0: the asking client's answer; the sent marks rode `panel.upsert` just before. */
  'review.send.ok': z.object({ reqId: z.string().min(1), count: z.number().int().positive() }),
  /** C1 3.4.0: `path` is the project copy, relative to the session's `cwd`. */
  'canvas.save.ok': z.object({ reqId: z.string().min(1), path: z.string().min(1) }),
  'canvas.send.ok': z.object({
    reqId: z.string().min(1),
    count: z.number().int().positive().max(CANVAS_COMMENTS_MAX),
  }),
  'canvas.list.ok': z.object({
    reqId: z.string().min(1),
    designs: z.array(canvasDesignSchema).max(CANVAS_DESIGNS_MAX),
  }),
  /** C1 3.5.0: the panel showing the design rode `panel.upsert` just before, or was already open. */
  'canvas.open.ok': z.object({ reqId: z.string().min(1), panelId: slugSchema }),
  'feedback.upsert': z.object({ item: feedbackItemSchema }),
  /** The report left `pending`, whichever viewer resolved it. */
  'feedback.removed': z.object({ id: feedbackIdSchema }),
  /** C1 3.3.0: the focused viewer opens `item.issueUrl`. A command: see `SERVER_COMMANDS`. */
  'feedback.open': z.object({ item: feedbackItemSchema }),
  'session.lookup.ok': z.object({
    reqId: z.string().min(1),
    /** null when the conversation is unknown to this machine. */
    cwd: z.string().nullable(),
  }),
  'cwd.recent.ok': z.object({
    reqId: z.string().min(1),
    /** Ranked by use; every entry still exists on this machine. */
    items: z
      .array(
        z.object({
          cwd: z.string().min(1),
          uses: z.number().int().positive(),
          lastUsedAt: ts,
        }),
      )
      .max(CWD_RECENT_MAX),
  }),
  /** C1 3.6.0: open on this machine, outside this daemon; newest first. */
  'session.live.ok': z.object({
    reqId: z.string().min(1),
    items: z.array(liveSessionSchema).max(LIVE_SESSIONS_MAX),
  }),
  'panel.action': panelActionSchema,
  error: z.object({
    code: z.string().min(1),
    msg: z.string().min(1),
    reqId: z.string().min(1).optional(),
  }),
  pong: z.object({}),
} as const;

export type ServerMessageType = keyof typeof serverDataSchemas;
export type ServerData = { [K in ServerMessageType]: z.infer<(typeof serverDataSchemas)[K]> };

export const serverMessageSchema = z.discriminatedUnion('t', [
  envelope('hello', serverDataSchemas.hello),
  envelope('session.upsert', serverDataSchemas['session.upsert']),
  envelope('session.removed', serverDataSchemas['session.removed']),
  envelope('session.history.ok', serverDataSchemas['session.history.ok']),
  envelope('group.upsert', serverDataSchemas['group.upsert']),
  envelope('group.removed', serverDataSchemas['group.removed']),
  envelope('attach.ok', serverDataSchemas['attach.ok']),
  envelope('pty.gap', serverDataSchemas['pty.gap']),
  envelope('pty.snapshot', serverDataSchemas['pty.snapshot']),
  envelope('panel.upsert', serverDataSchemas['panel.upsert']),
  envelope('panel.state', serverDataSchemas['panel.state']),
  envelope('panel.removed', serverDataSchemas['panel.removed']),
  envelope('glossary.set', serverDataSchemas['glossary.set']),
  envelope('git.diff.ok', serverDataSchemas['git.diff.ok']),
  envelope('review.send.ok', serverDataSchemas['review.send.ok']),
  envelope('canvas.save.ok', serverDataSchemas['canvas.save.ok']),
  envelope('canvas.send.ok', serverDataSchemas['canvas.send.ok']),
  envelope('canvas.list.ok', serverDataSchemas['canvas.list.ok']),
  envelope('canvas.open.ok', serverDataSchemas['canvas.open.ok']),
  envelope('feedback.upsert', serverDataSchemas['feedback.upsert']),
  envelope('feedback.removed', serverDataSchemas['feedback.removed']),
  envelope('feedback.open', serverDataSchemas['feedback.open']),
  envelope('session.lookup.ok', serverDataSchemas['session.lookup.ok']),
  envelope('cwd.recent.ok', serverDataSchemas['cwd.recent.ok']),
  envelope('session.live.ok', serverDataSchemas['session.live.ok']),
  envelope('panel.action', serverDataSchemas['panel.action']),
  envelope('error', serverDataSchemas.error),
  envelope('pong', serverDataSchemas.pong),
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;

/** C1: commands, not state. Sent to the viewers connected now; never replayed after a reconnect. */
export const SERVER_COMMANDS: ReadonlySet<ServerMessageType> = new Set<ServerMessageType>(['feedback.open']);

/* ---------------------------------- codec ---------------------------------- */

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

function parseWith<S extends z.ZodTypeAny>(schema: S, raw: string): ParseResult<z.output<S>> {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'invalid json' };
  }
  const result = schema.safeParse(json);
  return result.success
    ? { ok: true, value: result.data }
    : { ok: false, error: result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
}

export function parseClientMessage(raw: string): ParseResult<ClientMessage> {
  return parseWith(clientMessageSchema, raw);
}

export function parseServerMessage(raw: string): ParseResult<ServerMessage> {
  return parseWith(serverMessageSchema, raw);
}

export function encodeServerMessage<T extends ServerMessageType>(
  t: T,
  data: ServerData[T],
  seq: number,
  now: number,
): string {
  return JSON.stringify({ v: PROTOCOL_VERSION, seq, ts: now, t, data });
}

/** Client frames always carry `seq: 0` (C1). */
export function encodeClientMessage<T extends ClientMessageType>(
  t: T,
  data: ClientData[T],
  now: number,
): string {
  return JSON.stringify({ v: PROTOCOL_VERSION, seq: 0, ts: now, t, data });
}

/* ------------------------------- binary frames ------------------------------- */

export function encodePtyFrame(streamId: number, payload: Uint8Array): Uint8Array {
  const frame = new Uint8Array(PTY_FRAME_HEADER_BYTES + payload.byteLength);
  frame[0] = PTY_FRAME_OUT;
  frame[1] = (streamId >>> 8) & 0xff;
  frame[2] = streamId & 0xff;
  frame.set(payload, PTY_FRAME_HEADER_BYTES);
  return frame;
}

export function decodePtyFrame(
  frame: Uint8Array,
): { kind: number; streamId: number; payload: Uint8Array } | null {
  if (frame.byteLength < PTY_FRAME_HEADER_BYTES) return null;
  const kind = frame[0] as number;
  if (kind !== PTY_FRAME_OUT) return null;
  const streamId = ((frame[1] as number) << 8) | (frame[2] as number);
  return { kind, streamId, payload: frame.subarray(PTY_FRAME_HEADER_BYTES) };
}
