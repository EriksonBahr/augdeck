import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  APP_STATE_MAX_BYTES,
  APP_VIEW_MAX_BYTES,
  DIFF_COMMENTS_MAX,
  GIT_DIFF_PANEL_ID,
  GLOSSARY_CALL_MAX,
  GLOSSARY_MEANING_MAX,
  GLOSSARY_TERM_MAX,
  GLOSSARY_TERM_MIN,
  appOnActionSchema,
  appStateSchema,
  appViewSchema,
  diffCommentSchema,
  diffFileSchema,
  panelContentSchemas,
  panelPlacementSchema,
  parsePanelContent,
  sessionSchema,
  slugSchema,
  toolPanelKindSchema,
  type Panel,
  type PanelContent,
} from '@augdeck/shared';
import { openCanvas } from '../canvas/index.js';
import type { DaemonContext } from '../seams.js';
import { currentFeedback } from '../feedback/index.js';
import { currentGlossary } from '../glossary/index.js';
import { stateBytes } from './app-state.js';
import { HTML_MAX_BYTES, isHtmlEnabled } from './html-gate.js';
import { resolveSession } from './identity.js';
import type { PanelStore } from './panels.js';
import { issueLine, toolError, toolOk } from './result.js';

export interface ToolDeps {
  ctx: DaemonContext;
  panels: PanelStore;
}

const NOT_YET_ENABLED = 'not yet enabled';

/** C3 4.1.0: the operator's own working-tree diff; only C1 `git.diff` writes it. */
const DIFF_ID_RESERVED =
  `panel_id "${GIT_DIFF_PANEL_ID}" is the operator's working-tree diff, which AugDeck writes ` +
  'itself: pick another panel_id, one per change under review';

const DIFF_SOURCE_REFUSED =
  'content.source is written by AugDeck alone: send the diff as {"files":[...]} without it';

const DIFF_REVIEW_REFUSED =
  'content.review is written by AugDeck alone: send your findings as "comments" without it';

/**
 * Both arms keep unknown keys, so a `source` or `review` the model sends reaches the handler and
 * is refused with a reason instead of being dropped without a word.
 */
const diffCommentsInput = z.array(diffCommentSchema).max(DIFF_COMMENTS_MAX).optional();
const diffContentInput = z.union([
  z.looseObject({ unified: z.string(), comments: diffCommentsInput }),
  z.looseObject({ files: z.array(diffFileSchema).min(1), comments: diffCommentsInput }),
]);

const APP_MOVED =
  'ui_panel_upsert no longer takes kind "app": create the live panel with ' +
  'ui_app_upsert(panel_id, title, view, state)';

const CANVAS_ELSEWHERE =
  'ui_panel_upsert does not take kind "canvas": write the boards to an .html file and show it ' +
  'with ui_canvas_open(panel_id, title, path)';

/**
 * A union arm the model must not read: it publishes the false schema, which adds nothing to the
 * union the SDK publishes, so an `app` payload still parses and the handler — never the SDK
 * validator — is what answers it, with the one line that names the tool it moved to.
 */
function unlisted<T>(matches: (value: unknown) => boolean): z.ZodType<T> {
  const schema = z.custom<T>(matches);
  schema._zod.toJSONSchema = () => ({ not: {} });
  return schema;
}

/**
 * `content` is a union of the real per-kind shapes so the JSON Schema the model reads
 * enumerates every component with an example, instead of one opaque record behind a prose hint.
 * A discriminated union over `{kind, content}` would be strictly better, but this SDK emits an
 * empty object schema for a top-level union — the pairing is enforced in the handler instead.
 */
const panelContentInput = z
  .union([
    z
      .string()
      .describe('kind markdown or mermaid: the source itself. Example: "graph TD\\n  UI --> daemon"'),
    diffContentInput.describe(
      'kind diff. Example: {"unified":"--- a/x.ts\\n+++ b/x.ts\\n@@ -1 +1 @@\\n-a\\n+b"}, or ' +
        '{"files":[{"path":"x.ts","unified":"..."}]}; per file, status, additions, deletions, ' +
        'oldPath, generated, binary and omitted are optional. Findings on lines go beside them: ' +
        '"comments":[{"id":"c1","path":"x.ts","line":1,"body":"...","severity":"bug"}], ' +
        'side "old" for a removed line; resend the whole list, same id = same comment.',
    ),
    panelContentSchemas.table.describe(
      'kind table. Example: {"columns":["file","lines"],"rows":[["x.ts",12]]}',
    ),
    panelContentSchemas.tasklist.describe(
      'kind tasklist. Example: {"tasks":[{"id":"t1","title":"Convert lockfile","status":"done"}]}',
    ),
    panelContentSchemas.progress.describe(
      'kind progress. Example: {"label":"Fixing rows","current":12,"total":20,"unit":"rows",' +
        '"latest":"row 12 ok","state":"running"}. Send numbers, never a drawn bar.',
    ),
    panelContentSchemas.stack.describe(
      'kind stack: {"items":[{"type":"text","md":"..."},' +
        '{"type":"progress","current":3,"total":8}]}. Compose typed blocks; do not redraw them.',
    ),
    panelContentSchemas.other.describe(
      'kind other: {"label":"Coverage","data":{...}} -- last resort only, when no typed kind ' +
        'fits. Rendered generically, and its SHAPE (keys and types, never values) is reported ' +
        'so the missing kind can be built.',
    ),
    panelContentSchemas.html.describe(
      'kind html: {"html":"<p>hi</p>"} -- inline HTML+CSS+JS in a scripts-only sandboxed ' +
        'iframe: no network, no host access, 512KB max. Call augdeck.action(name, payload) ' +
        'from the markup to talk back.',
    ),
    unlisted<PanelContent['app']>((value) => panelContentSchemas.app.safeParse(value).success),
    unlisted<{ path: string }>((value) => typeof value === 'object' && value !== null && 'path' in value),
  ])
  .describe('Shape is decided by `kind`; a mismatch comes back as an error you can correct.');

const panelUpsertInput = {
  panel_id: slugSchema,
  title: z.string().min(1).max(60),
  kind: z.union([
    toolPanelKindSchema,
    unlisted<'app' | 'canvas'>((value) => value === 'app' || value === 'canvas'),
  ]),
  content: panelContentInput,
  // C3 2.1.0: an unknown hint (an older model still asking for `bottom`) falls back to `context`.
  placement_hint: panelPlacementSchema.catch('context').optional(),
  pin: z.boolean().optional(),
};

/** Limits published, not enforced: they hold for the normalized string, which the glossary checks. */
const glossaryTermInput = z.object({
  term: z.string().meta({ minLength: GLOSSARY_TERM_MIN, maxLength: GLOSSARY_TERM_MAX }),
  meaning: z.string().meta({ minLength: 1, maxLength: GLOSSARY_MEANING_MAX }),
});

/**
 * Every `other` panel is a kind the augdeck does not have yet. The shape is the whole signal —
 * values would carry the session's data off the machine, and dedup by shape means N identical
 * panels cost one report.
 */
function reportMissingKind(sid: string, content: PanelContent['other']): void {
  const label = content.label ?? 'unlabelled';
  currentFeedback()?.fileAuto(sid, `panel kind "other" used for: ${label}`, content.data);
}

export function registerTools(server: McpServer, deps: ToolDeps): void {
  const { ctx, panels } = deps;

  server.registerTool(
    'ui_panel_upsert',
    {
      description:
        'Create or update one augdeck panel (tasklist, mermaid, markdown, diff, table, progress, stack, html) for this session; a panel that has to change while it is on screen is ui_app_upsert instead.',
      inputSchema: panelUpsertInput,
      outputSchema: { ok: z.literal(true), panel_id: slugSchema },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args, extra) => {
      const session = resolveSession(extra, ctx.registry);
      if (!session.ok) return toolError(session.message);
      // Answered before the gate: this tool knows the door moved, not whether the room is open.
      if (args.kind === 'app') return toolError(APP_MOVED);
      if (args.kind === 'canvas') return toolError(CANVAS_ELSEWHERE);
      if (args.panel_id === GIT_DIFF_PANEL_ID) return toolError(DIFF_ID_RESERVED);
      if (args.kind === 'diff' && typeof args.content === 'object' && 'source' in args.content) {
        return toolError(DIFF_SOURCE_REFUSED);
      }
      if (args.kind === 'diff' && typeof args.content === 'object' && 'review' in args.content) {
        return toolError(DIFF_REVIEW_REFUSED);
      }
      if (args.kind === 'html' && !isHtmlEnabled()) {
        return toolError(`panel kind "${args.kind}" is ${NOT_YET_ENABLED}`);
      }
      if (args.kind === 'html') {
        const html = panelContentSchemas.html.safeParse(args.content);
        if (html.success && html.data.html.length > HTML_MAX_BYTES) {
          return toolError(`html panel is larger than ${HTML_MAX_BYTES} bytes`);
        }
      }

      const content = parsePanelContent(args.kind, args.content);
      if (!content.success) {
        return toolError(`invalid content for kind "${args.kind}": ${issueLine(content.error)}`);
      }

      const panel: Panel = {
        panelId: args.panel_id,
        sid: session.sid,
        title: args.title,
        kind: args.kind,
        content: content.data,
        placement: args.placement_hint ?? 'context',
        pin: args.pin ?? false,
        updatedAt: Date.now(),
      };
      panels.upsert(panel);
      if (args.kind === 'other') {
        reportMissingKind(session.sid, content.data as PanelContent['other']);
      }
      return toolOk({ ok: true as const, panel_id: panel.panelId });
    },
  );

  server.registerTool(
    'ui_app_upsert',
    {
      description:
        'Create or update a live panel: a view that renders itself from state you patch afterwards with ui_app_state, for work the operator watches change or drives with a button. Prefer a typed ui_panel_upsert kind when the panel is written once.',
      inputSchema: {
        panel_id: slugSchema,
        title: z.string().min(1).max(60),
        view: appViewSchema.describe(
          'Script, run once in a sandboxed iframe with no network and no eval, at most ' +
            `${APP_VIEW_MAX_BYTES} bytes. The host injects htm as \`html\` plus augdeck.view(fn), ` +
            'augdeck.state, augdeck.action(name, payload) and useState/useEffect/useMemo/useRef, ' +
            'which work only inside a component. Example: augdeck.view(s => ' +
            'html`<p>${s.done}/${s.total}</p>`). Tolerate state fields it does not know yet.',
        ),
        state: appStateSchema.describe(
          `What the view renders from; at most ${APP_STATE_MAX_BYTES} bytes serialised. ` +
            'Send the shape first and fill it in with ui_app_state as the work happens; ' +
            'reserved key `pending: string[]` marks the paths still in flight.',
        ),
        // C3 2.1.0: an unknown hint (an older model still asking for `bottom`) falls back to `context`.
        placement_hint: panelPlacementSchema.catch('context').optional(),
        pin: z.boolean().optional(),
        on_action: appOnActionSchema
          .optional()
          .describe(
            'What a augdeck.action click does to this terminal. "off" (default) only logs it; ' +
              '"prefill" leaves one line in the composer for the operator to send; "ask" submits ' +
              'it. Declare it only when the click is meant to reach you.',
          ),
      },
      outputSchema: { ok: z.literal(true), panel_id: slugSchema },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args, extra) => {
      const session = resolveSession(extra, ctx.registry);
      if (!session.ok) return toolError(session.message);
      if (args.panel_id === GIT_DIFF_PANEL_ID) return toolError(DIFF_ID_RESERVED);
      // The live panel runs in the very same cage as `html`, so revoking one revokes the other.
      if (!isHtmlEnabled()) return toolError(`panel kind "app" is ${NOT_YET_ENABLED}`);
      if (args.view.length > APP_VIEW_MAX_BYTES) {
        return toolError(`app view is larger than ${APP_VIEW_MAX_BYTES} bytes`);
      }
      if (stateBytes(args.state) > APP_STATE_MAX_BYTES) {
        return toolError(`app state is larger than ${APP_STATE_MAX_BYTES} bytes`);
      }

      // `off` is not stored: absent already means it, and an upsert replaces the content whole,
      // so re-sending a panel without the field is how it goes back to silent.
      const onAction =
        args.on_action === undefined || args.on_action === 'off'
          ? {}
          : { onAction: args.on_action };
      const panel: Panel = {
        panelId: args.panel_id,
        sid: session.sid,
        title: args.title,
        kind: 'app',
        content: { view: args.view, state: args.state, ...onAction },
        placement: args.placement_hint ?? 'context',
        pin: args.pin ?? false,
        updatedAt: Date.now(),
      };
      panels.upsert(panel);
      return toolOk({ ok: true as const, panel_id: panel.panelId });
    },
  );

  server.registerTool(
    'ui_app_state',
    {
      description:
        'Update a live panel by sending only what changed, instead of resending its view.',
      inputSchema: {
        panel_id: slugSchema,
        patch: appStateSchema.describe(
          'Shallow merge: a top-level key replaces, null removes it, an absent key is left alone. ' +
            'Nested objects and arrays are replaced whole -- to change one item, send the list.',
        ),
      },
      outputSchema: { ok: z.literal(true), panel_id: slugSchema },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args, extra) => {
      const session = resolveSession(extra, ctx.registry);
      if (!session.ok) return toolError(session.message);
      const patched = panels.patchState(session.sid, args.panel_id, args.patch, Date.now());
      if (!patched.ok) return toolError(patched.error);
      return toolOk({ ok: true as const, panel_id: args.panel_id });
    },
  );

  server.registerTool(
    'ui_canvas_open',
    {
      description:
        'Show a design as a canvas of boards the operator pans, uses and comments on: one HTML file with one <template data-board> per screen, or a folder of pages, one .html file per screen (the augdeck-canvas skill has both formats). Open it once, then edit the files; the canvas follows every edit.',
      inputSchema: {
        panel_id: slugSchema,
        title: z.string().min(1).max(60),
        path: z
          .string()
          .min(1)
          .max(4096)
          .describe(
            'The design you wrote, absolute or relative to the session folder: an .html or .htm file of at ' +
              'most 512 KB, or a folder of pages within 1 MB with its stylesheets. A draft goes outside the ' +
              'project; the operator can save it into design/.',
          ),
        // C3 2.1.0: an unknown hint (an older model still asking for `bottom`) falls back to `context`.
        placement_hint: panelPlacementSchema.catch('context').optional(),
        pin: z.boolean().optional(),
      },
      outputSchema: {
        ok: z.literal(true),
        panel_id: slugSchema,
        boards: z.number().int().positive(),
        draft: z.boolean(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args, extra) => {
      const session = resolveSession(extra, ctx.registry);
      if (!session.ok) return toolError(session.message);
      if (args.panel_id === GIT_DIFF_PANEL_ID) return toolError(DIFF_ID_RESERVED);
      // Boards run in the cage `html` and `app` run in, so revoking one revokes all three.
      if (!isHtmlEnabled()) return toolError(`panel kind "canvas" is ${NOT_YET_ENABLED}`);
      const opened = openCanvas(deps, session.sid, args);
      return opened.ok ? toolOk(opened) : toolError(opened.error);
    },
  );

  server.registerTool(
    'ui_panel_remove',
    {
      description: 'Remove a panel this session created.',
      inputSchema: { panel_id: slugSchema },
      outputSchema: { ok: z.literal(true) },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args, extra) => {
      const session = resolveSession(extra, ctx.registry);
      if (!session.ok) return toolError(session.message);
      panels.remove(session.sid, args.panel_id);
      return toolOk({ ok: true as const });
    },
  );

  server.registerTool(
    'ui_status',
    {
      description: 'Set the one-line goal shown for this session in the fleet sidebar.',
      inputSchema: { goal: sessionSchema.shape.goal.unwrap() },
      outputSchema: { ok: z.literal(true) },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args, extra) => {
      const session = resolveSession(extra, ctx.registry);
      if (!session.ok) return toolError(session.message);
      ctx.registry.patch(session.sid, { goal: args.goal });
      return toolOk({ ok: true as const });
    },
  );

  server.registerTool(
    'ui_glossary',
    {
      description:
        'Declare what the labels this conversation coined stand for: the terminal underlines each ' +
        'one, and the operator, coming back cold, reads its meaning on hover. ' +
        'Declare a label when the answer coins it, and one a later answer uses that is not ' +
        'declared yet: the items of a numbered list the text cites by number, an option or ' +
        'phase, a shorthand, the id of a task, ticket or pull request. ' +
        'The list being in the same answer is no reason to skip: the next answer cites the ' +
        'label with the list out of sight. ' +
        'Not a word a dictionary or the code explains (a file, a function, a library), nor a ' +
        'label the same sentence already explains. ' +
        'term: exactly as the answer writes it, one entry per label ("P2 to P4" is three entries). ' +
        'The terminal matches the text literally, so cite a label the way it was declared ' +
        '("item 3 and item 4", not "items 3 and 4"). ' +
        'meaning: in the language of the conversation, readable by someone who forgot it. ' +
        'Call it as the last tool call before the answer that first uses the labels, once per ' +
        'label: again only when its meaning changed.',
      inputSchema: { terms: z.array(glossaryTermInput).min(1).max(GLOSSARY_CALL_MAX) },
      outputSchema: { ok: z.literal(true), known: z.number().int() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args, extra) => {
      const session = resolveSession(extra, ctx.registry);
      if (!session.ok) return toolError(session.message);
      const glossary = currentGlossary();
      if (glossary === null) return toolError('the glossary is not available');
      const declared = glossary.declare(session.sid, args.terms);
      return declared.ok ? toolOk(declared) : toolError(declared.error);
    },
  );

  server.registerTool(
    'ui_feedback',
    {
      description:
        'Report a missing component, a limitation, tool friction, a suggestion or a bug in the ' +
        'augdeck itself. Describe, do not paste: no code and no secrets in details_md. ' +
        'The operator reviews the report and may publish it as a public GitHub issue, so it ' +
        'names no project, path, person or customer. ' +
        'Set open: true only when the operator asked in this turn for the report or an issue: ' +
        'the prefilled issue then opens in their browser, and you tell them they submit it there. ' +
        'Never file it another way (gh, a file in the working folder).',
      inputSchema: {
        kind: z.enum([
          'missing_component',
          'component_limitation',
          'tool_friction',
          'suggestion',
          'bug',
        ]),
        summary: z.string().min(1).max(200),
        details_md: z.string().max(2000).optional(),
        wanted_shape: z.record(z.string(), z.unknown()).optional(),
        open: z.boolean().optional(),
      },
      outputSchema: { ok: z.literal(true), id: z.string(), opening: z.literal(true).optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args, extra) => {
      const session = resolveSession(extra, ctx.registry);
      if (!session.ok) return toolError(session.message);
      const sink = currentFeedback();
      if (sink === null) return toolError('feedback reporter is not available');
      const filed = await sink.file(session.sid, {
        kind: args.kind,
        summary: args.summary,
        ...(args.details_md === undefined ? {} : { detailsMd: args.details_md }),
        ...(args.wanted_shape === undefined ? {} : { wantedShape: args.wanted_shape }),
        ...(args.open === undefined ? {} : { open: args.open }),
      });
      if (!filed.ok) return toolError(filed.error);
      return toolOk({ ok: true as const, id: filed.id, ...(filed.opening ? { opening: true as const } : {}) });
    },
  );
}
