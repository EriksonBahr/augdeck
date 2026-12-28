import { z } from 'zod';
import { FEEDBACK_ISSUE_URL_MAX } from './constants.js';

export const slugSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, 'must be a slug: alnum, dash, underscore');

export const sidSchema = z.string().min(1).max(64);

/** Session lifecycle (C4). */
export const sessionStateSchema = z.enum([
  'starting',
  'working',
  'needs_you',
  'idle',
  'parked',
  'dead',
]);
export type SessionState = z.infer<typeof sessionStateSchema>;

export const needsYouSourceSchema = z.enum(['permission', 'elicitation', 'idle_prompt']);
export type NeedsYouSource = z.infer<typeof needsYouSourceSchema>;

export const sessionFlagsSchema = z.object({
  unread: z.boolean(),
  compacting: z.boolean(),
  bgTasks: z.number().int().nonnegative(),
  keepHot: z.boolean(),
});
export type SessionFlags = z.infer<typeof sessionFlagsSchema>;

export const sessionActivitySchema = z.object({
  lastTool: z.string().optional(),
  lastMsgPreview: z.string().max(140).optional(),
  /** Set on `PreToolUse`, cleared when the tool returns: present means still in flight. */
  toolStartedAt: z.number().int().nonnegative().optional(),
  since: z.number().int().nonnegative(),
});
export type SessionActivity = z.infer<typeof sessionActivitySchema>;

export const gidSchema = z.string().min(1).max(64);
export const GROUP_NAME_MAX = 40;

/** C4 2.2.0: a folder the operator names. No state machine -- every indicator derives from members. */
export const groupSchema = z.object({
  gid: gidSchema,
  name: z.string().trim().min(1).max(GROUP_NAME_MAX),
  createdAt: z.number().int().nonnegative(),
});
export type Group = z.infer<typeof groupSchema>;

export const sessionSchema = z.object({
  sid: sidSchema,
  name: z.string().min(1),
  cwd: z.string().min(1),
  claudeSessionId: z.string().optional(),
  state: sessionStateSchema,
  /** C4 2.2.0: absent, or pointing at a group the daemon never sent, both mean loose. */
  gid: gidSchema.optional(),
  needsYou: z.array(needsYouSourceSchema),
  flags: sessionFlagsSchema,
  goal: z.string().max(120).optional(),
  activity: sessionActivitySchema.optional(),
  createdAt: z.number().int().nonnegative(),
  lastEventAt: z.number().int().nonnegative(),
  /**
   * C4 2.3.0: last real work on the conversation. Opening, resuming, parking or a restart never
   * moves it. Optional on the wire only so an older daemon still parses; absent reads as `lastEventAt`.
   */
  lastActiveAt: z.number().int().nonnegative().optional(),
  parkedAt: z.number().int().nonnegative().optional(),
  /** C4 2.3.0: present = in the history, out of every visible list. */
  archivedAt: z.number().int().nonnegative().optional(),
  /** C4 2.3.0: last return from the history; restarts the archive clock without faking activity. */
  restoredAt: z.number().int().nonnegative().optional(),
});
export type Session = z.infer<typeof sessionSchema>;

/** C4 2.3.0: what "last activity" means wherever a session is listed. */
export function lastActiveAt(session: Session): number {
  return session.lastActiveAt ?? session.lastEventAt;
}

export const panelKindSchema = z.enum([
  'markdown',
  'mermaid',
  'diff',
  'table',
  'tasklist',
  'progress',
  'stack',
  'other',
  'html',
  'app',
  'canvas',
]);
export type PanelKind = z.infer<typeof panelKindSchema>;

/**
 * Kinds `ui_panel_upsert` accepts (C3 3.0.0, 4.4.0). `app` and `canvas` have their own tools, so
 * they are not values the model may send here — they stay on the wire and in the db.
 */
export const toolPanelKindSchema = panelKindSchema.exclude(['app', 'canvas']);
export type ToolPanelKind = z.infer<typeof toolPanelKindSchema>;

export const panelPlacementSchema = z.enum(['context', 'sidebar']);
export type PanelPlacement = z.infer<typeof panelPlacementSchema>;

export const taskStatusSchema = z.enum(['todo', 'doing', 'done', 'blocked']);

const tableContentSchema = z.object({
  columns: z.array(z.string()),
  rows: z.array(z.array(z.union([z.string(), z.number()]))),
});

const tasklistContentSchema = z.object({
  tasks: z.array(
    z.object({
      id: z.string().min(1),
      title: z.string().min(1),
      status: taskStatusSchema,
      note: z.string().optional(),
    }),
  ),
});

/**
 * Quantitative progress as data, not as a drawing. The model sends numbers; the UI owns the
 * bar and its animation, and a collapsed dock can derive "12/20" from it.
 */
const progressContentSchema = z.object({
  label: z.string().max(80).optional(),
  current: z.number().nonnegative(),
  /** Absent = indeterminate: the UI pulses instead of filling. */
  total: z.number().positive().optional(),
  unit: z.string().max(20).optional(),
  /** Last sample worth showing, e.g. "F(16) = 610". */
  latest: z.string().max(120).optional(),
  state: z.enum(['running', 'done', 'failed']).optional(),
});

/**
 * Ladder of freedom, step 2 (C3 1.3.0). Extending a component means composing it inside a
 * `stack` with narrative around it, NOT redrawing it: the embedded blocks stay typed, so the
 * rail badge, the animation and any future auto-collect keep working.
 *
 * `diff` is out (too heavy to nest and not virtualised), `html` is out (it is step 3 and its own
 * trust boundary — embedding it here would smuggle iframe freedom into step 2), and `stack` is
 * out of itself (no recursion: nesting must stay bounded to stay predictable).
 */
export const componentSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), md: z.string() }),
  z.object({ type: z.literal('hint'), text: z.string().max(200) }),
  z.object({ type: z.literal('divider') }),
  z.object({ type: z.literal('progress') }).merge(progressContentSchema),
  z.object({ type: z.literal('table') }).merge(tableContentSchema),
  z.object({ type: z.literal('tasklist') }).merge(tasklistContentSchema),
  z.object({ type: z.literal('mermaid'), src: z.string().min(1) }),
]);
export type Component = z.infer<typeof componentSchema>;

/** Kinds a `stack` may embed; the rest keep their own panel. */
export const EMBEDDABLE_KINDS = ['progress', 'table', 'tasklist', 'mermaid'] as const;

export const feedbackIdSchema = z.string().min(1).max(64);

/**
 * C1 2.7.0: a C3 `ui_feedback` report still pending. `kind` stays a plain string so a kind added
 * to C3 later cannot make an older viewer refuse the whole `hello`.
 */
export const feedbackItemSchema = z.object({
  id: feedbackIdSchema,
  kind: z.string().min(1).max(64),
  summary: z.string().min(1).max(1000),
  createdAt: z.number().int().nonnegative(),
  issueUrl: z
    .string()
    .max(FEEDBACK_ISSUE_URL_MAX)
    .regex(/^https:\/\/github\.com\/[^/?#]+\/[^/?#]+\/issues\/new\?/, 'must be a GitHub new-issue link'),
  searchUrl: z
    .string()
    .max(2000)
    .regex(/^https:\/\/github\.com\/[^/?#]+\/[^/?#]+\/issues\?/, 'must be a GitHub issue search'),
});
export type FeedbackItem = z.infer<typeof feedbackItemSchema>;

/** C3 4.6.0 limits. `GLOSSARY_TERMS_MAX` is per session, `GLOSSARY_CALL_MAX` per `ui_glossary` call. */
export const GLOSSARY_TERM_MIN = 2;
export const GLOSSARY_TERM_MAX = 60;
export const GLOSSARY_MEANING_MAX = 240;
export const GLOSSARY_CALL_MAX = 12;
export const GLOSSARY_TERMS_MAX = 100;

/** C1 3.7.0: a label the conversation coined and what it stands for, both plain text on one line. */
export const glossaryTermSchema = z.object({
  term: z.string().min(GLOSSARY_TERM_MIN).max(GLOSSARY_TERM_MAX),
  meaning: z.string().min(1).max(GLOSSARY_MEANING_MAX),
});
export type GlossaryTerm = z.infer<typeof glossaryTermSchema>;

/** C1 3.7.0: the session's whole list, in the order first declared. */
export const sessionGlossarySchema = z.object({
  sid: sidSchema,
  terms: z.array(glossaryTermSchema).max(GLOSSARY_TERMS_MAX),
});
export type SessionGlossary = z.infer<typeof sessionGlossarySchema>;

/** Per-kind content shapes (C3). */
/** A tree the generic renderer can still make readable; past this it is a file, not a panel. */
export const OTHER_MAX_BYTES = 32 * 1024;

/** C3 2.2.0 kind `app`: the view travels once, every update after it is a state patch. */
export const APP_VIEW_MAX_BYTES = 64 * 1024;
export const APP_STATE_MAX_BYTES = 32 * 1024;

export const appStateSchema = z.record(z.string(), z.unknown());
export type AppState = z.infer<typeof appStateSchema>;

export const appViewSchema = z.string().min(1);

/**
 * C3 3.2.0: what a `augdeck.action` click does to the session that owns the panel. Default `off`
 * -- the terminal belongs to the operator, and a panel written before this existed must not start
 * typing into it.
 */
export const appOnActionSchema = z.enum(['off', 'prefill', 'ask']);
export type AppOnAction = z.infer<typeof appOnActionSchema>;

/** Rides inside `content_json` (C5 2.1.0 argument), so declaring it costs no migration. */
const appContentSchema = z.object({
  view: appViewSchema,
  state: appStateSchema,
  onAction: appOnActionSchema.optional(),
});

/** C3 4.1.0: every field past `unified` is optional; the viewer derives status and counts. */
export const diffFileSchema = z.object({
  path: z.string(),
  unified: z.string(),
  oldPath: z.string().optional(),
  status: z.enum(['added', 'modified', 'deleted', 'renamed']).optional(),
  additions: z.number().int().nonnegative().optional(),
  deletions: z.number().int().nonnegative().optional(),
  generated: z.boolean().optional(),
  binary: z.boolean().optional(),
  /** Counts only: `unified` is "". */
  omitted: z.boolean().optional(),
});
export type DiffFile = z.infer<typeof diffFileSchema>;

export const diffScopeSchema = z.enum(['uncommitted', 'branch']);
export type DiffScope = z.infer<typeof diffScopeSchema>;

/** C3 4.1.0: written by the daemon alone (C1 `git.diff`); `ui_panel_upsert` refuses it. */
export const diffSourceSchema = z.object({
  kind: z.literal('git'),
  scope: diffScopeSchema,
  base: z.string().min(1).optional(),
});
export type DiffSource = z.infer<typeof diffSourceSchema>;

/** C3 4.2.0 limits. */
export const DIFF_COMMENTS_MAX = 200;
export const REVIEW_DRAFTS_MAX = 200;
export const REVIEW_BODY_MAX = 2000;

const reviewBodySchema = z.string().min(1).max(REVIEW_BODY_MAX);
const reviewSideSchema = z.enum(['new', 'old']);
const reviewIdSchema = z.string().min(1).max(64);

/** C3 4.2.0: one of the agent's findings, under a line of the diff. */
export const diffCommentSchema = z.object({
  id: slugSchema,
  path: z.string().min(1).max(4096),
  line: z.number().int().min(1),
  side: reviewSideSchema.optional(),
  body: reviewBodySchema,
  severity: z.enum(['bug', 'question', 'suggestion']).optional(),
});
export type DiffComment = z.infer<typeof diffCommentSchema>;

/** C3 4.2.0: one of the operator's comments, kept by the daemon until it is sent or deleted. */
export const reviewDraftSchema = z.object({
  id: reviewIdSchema,
  path: z.string().min(1).max(4096),
  line: z.number().int().min(1),
  side: reviewSideSchema,
  body: reviewBodySchema,
  createdAt: z.number().int().nonnegative(),
});
export type ReviewDraft = z.infer<typeof reviewDraftSchema>;

export const reviewDraftsSchema = z.array(reviewDraftSchema).max(REVIEW_DRAFTS_MAX);
/** Ids of agent comments; at most one per comment. */
export const reviewDismissedSchema = z.array(reviewIdSchema).max(DIFF_COMMENTS_MAX);

/** C3 4.2.0, C1 "Review": the daemon's alone; `sent` names drafts and comments alike. */
export const diffReviewSchema = z.object({
  drafts: reviewDraftsSchema,
  dismissed: reviewDismissedSchema,
  sent: z.array(reviewIdSchema).max(REVIEW_DRAFTS_MAX + DIFF_COMMENTS_MAX),
});
export type DiffReview = z.infer<typeof diffReviewSchema>;

const diffCommentsSchema = z
  .array(diffCommentSchema)
  .max(DIFF_COMMENTS_MAX)
  // `dismissed` and `sent` name a comment by its id.
  .refine((comments) => new Set(comments.map((c) => c.id)).size === comments.length, 'comment ids must be unique');

/** C3 4.4.0, C1 3.4.0 limits (F46). */
export const CANVAS_MAX_BYTES = 512 * 1024;
export const CANVAS_BOARDS_MAX = 24;
export const CANVAS_COMMENTS_MAX = 50;
export const CANVAS_BODY_MAX = 2000;
export const CANVAS_TRAIL_MAX = 10;
/** C3 4.5.0, C1 3.5.0 limits (F46). */
export const CANVAS_DESIGN_MAX_BYTES = 1024 * 1024;
export const CANVAS_STYLE_MAX_BYTES = 256 * 1024;
export const CANVAS_STYLES_MAX = 8;
export const CANVAS_NOTES_MAX = 8;
export const CANVAS_DESIGNS_MAX = 100;

export const canvasProblemSchema = z.enum(['missing', 'too_large', 'no_boards']);
export type CanvasProblem = z.infer<typeof canvasProblemSchema>;

/** C3 `CanvasPage`: `file` is relative to the design folder, `/`-separated, and is the board id. */
export const canvasPageSchema = z.object({
  file: z.string().min(1).max(200),
  html: z.string().max(CANVAS_DESIGN_MAX_BYTES),
});
export type CanvasPage = z.infer<typeof canvasPageSchema>;

/** C3 `CanvasStyle`: `file` is relative to the design's folder (a file's own folder), may start with `../`. */
export const canvasStyleSchema = z.object({
  file: z.string().min(1).max(300),
  css: z.string().max(CANVAS_STYLE_MAX_BYTES),
});
export type CanvasStyle = z.infer<typeof canvasStyleSchema>;

/** C3 `Content["canvas"]`: written by the daemon alone, from the design it last read. */
export const canvasContentSchema = z.object({
  path: z.string().min(1).max(4096),
  draft: z.boolean(),
  /** A folder holds `""` here and its pages in `pages`. */
  html: z.string().max(CANVAS_MAX_BYTES),
  pages: z.array(canvasPageSchema).max(CANVAS_BOARDS_MAX).optional(),
  styles: z.array(canvasStyleSchema).max(CANVAS_STYLES_MAX).optional(),
  notes: z.array(z.string().max(200)).max(CANVAS_NOTES_MAX).optional(),
  problem: canvasProblemSchema.optional(),
  savedTo: z.string().min(1).max(4096).optional(),
  savedHash: z.string().regex(/^[0-9a-f]{64}$/, 'must be a sha256 hex digest').optional(),
  saved: z.boolean().optional(),
});
export type CanvasContent = z.infer<typeof canvasContentSchema>;

/** C1 `CanvasComment`: the viewer's until `canvas.send`; the daemon keeps none. */
export const canvasCommentSchema = z.object({
  /** A file's board id, or a folder's page `file`. */
  board: z.string().min(1).max(200),
  target: z
    .object({ tag: z.string().min(1).max(300), text: z.string().max(120).optional() })
    .optional(),
  body: z.string().min(1).max(CANVAS_BODY_MAX),
  knobs: z
    .record(slugSchema, z.string().max(24))
    .refine((knobs) => Object.keys(knobs).length <= 12, 'at most 12 knobs')
    .optional(),
  trail: z.array(z.string().min(1).max(120)).max(CANVAS_TRAIL_MAX).optional(),
});
export type CanvasComment = z.infer<typeof canvasCommentSchema>;

/** C1 `CanvasDesign` (3.5.0): a design in the session folder's `design/`. */
export const canvasDesignSchema = z.object({
  name: z.string().min(1).max(120),
  /** Relative to the session's `cwd`: `design/checkout`. */
  path: z.string().min(1).max(4096),
  folder: z.boolean(),
});
export type CanvasDesign = z.infer<typeof canvasDesignSchema>;

/** C1 3.6.0: a Claude Code session open on this machine outside this daemon. */
export const liveSessionSchema = z.object({
  /** What `session.create.resume` takes. */
  id: z.string().min(1).max(64),
  name: z.string().min(1).optional(),
  cwd: z.string().min(1),
  startedAt: z.number().int().nonnegative(),
  status: z.enum(['idle', 'busy', 'waiting']),
});
export type LiveSession = z.infer<typeof liveSessionSchema>;

export const panelContentSchemas = {
  markdown: z.string(),
  mermaid: z.string(),
  diff: z.union([
    z.object({
      unified: z.string(),
      comments: diffCommentsSchema.optional(),
      review: diffReviewSchema.optional(),
    }),
    z
      .object({
        files: z.array(diffFileSchema),
        source: diffSourceSchema.optional(),
        comments: diffCommentsSchema.optional(),
        review: diffReviewSchema.optional(),
      })
      // A clean working tree is still an answer; a diff the agent sends with nothing in it is not.
      .refine((value) => value.files.length > 0 || value.source !== undefined, {
        message: 'files must not be empty',
        path: ['files'],
      }),
  ]),
  table: tableContentSchema,
  tasklist: tasklistContentSchema,
  progress: progressContentSchema,
  stack: z.object({ items: z.array(componentSchema).min(1).max(20) }),
  /**
   * Escape hatch of last resort: free JSON the UI renders generically. Every use is a typed
   * kind the augdeck does not have yet, so it auto-reports its shape (C3 1.5.0).
   */
  other: z
    .object({ label: z.string().max(80).optional(), data: z.unknown() })
    // Required, and not only for meaning: an optional `data` would make this arm match every
    // object in the union, silently weakening validation for every other kind.
    .refine((value) => value.data !== undefined, 'data is required')
    .refine(
      (value) => JSON.stringify(value.data ?? null).length <= OTHER_MAX_BYTES,
      `data must serialise to at most ${OTHER_MAX_BYTES} bytes`,
    ),
  html: z.object({ html: z.string() }),
  app: appContentSchema,
  canvas: canvasContentSchema,
} as const satisfies Record<PanelKind, z.ZodTypeAny>;

export type PanelContent = {
  [K in PanelKind]: z.infer<(typeof panelContentSchemas)[K]>;
};

export function parsePanelContent<K extends PanelKind>(
  kind: K,
  content: unknown,
): z.ZodSafeParseResult<PanelContent[K]> {
  return panelContentSchemas[kind].safeParse(content) as z.ZodSafeParseResult<PanelContent[K]>;
}

const panelBaseSchema = z.object({
  panelId: slugSchema,
  sid: sidSchema,
  title: z.string().min(1).max(60),
  kind: panelKindSchema,
  content: z.unknown(),
  placement: panelPlacementSchema,
  pin: z.boolean(),
  updatedAt: z.number().int().nonnegative(),
});

export type Panel = Omit<z.infer<typeof panelBaseSchema>, 'content'> & { content: unknown };

/** `content` is validated against the schema its `kind` selects, then re-emitted as required. */
export const panelSchema = panelBaseSchema
  .superRefine((panel, ctx) => {
    const result = parsePanelContent(panel.kind, panel.content);
    if (!result.success) {
      for (const issue of result.error.issues) {
        ctx.addIssue({ ...issue, path: ['content', ...issue.path] });
      }
    }
  })
  .transform(
    (panel): Panel => ({
      panelId: panel.panelId,
      sid: panel.sid,
      title: panel.title,
      kind: panel.kind,
      content: panel.content,
      placement: panel.placement,
      pin: panel.pin,
      updatedAt: panel.updatedAt,
    }),
  );
