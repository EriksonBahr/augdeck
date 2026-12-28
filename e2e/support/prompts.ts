/**
 * What the operator types. Each prompt names the tool and its exact arguments and ends the turn
 * there: a model left to choose is a scenario that passes on Tuesday. Scenarios assert what the
 * tools changed, never what the model wrote.
 */

const ONLY = 'Do nothing else and do not reply with any text.';

function json(value: unknown): string {
  return JSON.stringify(value);
}

export const prompts = {
  goal: (goal: string): string =>
    `Call the augdeck MCP tool ui_status with goal ${json(goal)}. ${ONLY}`,

  remember: (word: string): string =>
    `Remember this secret word for later: ${word}. Do not call any tool. Reply with only the word OK.`,

  goalFromMemory: (): string =>
    `Call the augdeck MCP tool ui_status with goal set to the secret word I asked you to remember earlier in this conversation. ${ONLY}`,

  tasklist: (panelId: string, title: string, tasks: Array<{ id: string; title: string; status: string }>): string =>
    `Call the augdeck MCP tool ui_panel_upsert with panel_id ${json(panelId)}, title ${json(title)}, kind "tasklist" ` +
    `and content ${json({ tasks })}. ${ONLY}`,

  progress: (panelId: string, title: string, current: number, total: number, latest: string): string =>
    `Call the augdeck MCP tool ui_panel_upsert with panel_id ${json(panelId)}, title ${json(title)}, kind "progress" ` +
    `and content ${json({ label: title, current, total, unit: 'files', latest })}. ${ONLY}`,

  other: (panelId: string, title: string, label: string, data: Record<string, unknown>): string =>
    `Call the augdeck MCP tool ui_panel_upsert with panel_id ${json(panelId)}, title ${json(title)}, kind "other" ` +
    `and content ${json({ label, data })}. ${ONLY}`,

  html: (panelId: string, title: string, html: string): string =>
    `Call the augdeck MCP tool ui_panel_upsert with panel_id ${json(panelId)}, title ${json(title)}, kind "html" ` +
    `and content ${json({ html })} — the html string exactly as given, character for character. ${ONLY}`,

  diff: (panelId: string, title: string, files: Array<{ path: string; unified: string }>): string =>
    `Call the augdeck MCP tool ui_panel_upsert with panel_id ${json(panelId)}, title ${json(title)}, kind "diff" ` +
    `and content ${json({ files })} — every unified string exactly as given. ${ONLY}`,

  review: (
    panelId: string,
    title: string,
    files: Array<{ path: string; unified: string }>,
    comments: Array<Record<string, unknown>>,
  ): string =>
    `Call the augdeck MCP tool ui_panel_upsert with panel_id ${json(panelId)}, title ${json(title)}, kind "diff" ` +
    `and content ${json({ files, comments })} — every string exactly as given. ${ONLY}`,

  /** The comments arrive later as one pasted message; the goal is how a scenario reads what it held. */
  answerReview: (what = 'review comments'): string =>
    `My next message will list ${what}. When it arrives, call the augdeck MCP tool ui_status with goal set to ` +
    'the words written in capital letters in its numbered list, in the order they appear, separated by single spaces, ' +
    'and do nothing else. Do not call any tool now. Reply with only the word OK.',

  /** The heading's first line names the board or page a comment is on: the goal is how a scenario reads it. */
  answerCanvasHeading: (): string =>
    'My next message will list canvas comments. When it arrives, call the augdeck MCP tool ui_status with goal set to ' +
    'the first line of its first numbered item, without the leading number and period, with every double quote and ' +
    'comma removed, and do nothing else. Do not call any tool now. Reply with only the word OK.',

  mermaid: (panelId: string, title: string, code: string): string =>
    `Call the augdeck MCP tool ui_panel_upsert with panel_id ${json(panelId)}, title ${json(title)}, kind "mermaid" ` +
    `and content ${json(code)} — the string exactly as given. ${ONLY}`,

  canvas: (panelId: string, title: string, path: string): string =>
    `Call the augdeck MCP tool ui_canvas_open with panel_id ${json(panelId)}, title ${json(title)} and path ${json(path)}. ${ONLY}`,

  /** The Edit tool, not a shell command: only a file tool's hook refreshes the canvas. */
  edit: (path: string, from: string, to: string): string =>
    `Read the file ${json(path)}, then use the Edit tool once on it to replace the text ${json(from)} with ${json(to)}. ${ONLY}`,

  removePanel: (panelId: string): string =>
    `Call the augdeck MCP tool ui_panel_remove with panel_id ${json(panelId)}. ${ONLY}`,

  app: (
    panelId: string,
    title: string,
    view: string,
    state: Record<string, unknown>,
    onAction: 'off' | 'prefill' | 'ask' = 'off',
  ): string =>
    `Call the augdeck MCP tool ui_app_upsert with panel_id ${json(panelId)}, title ${json(title)}, ` +
    `on_action ${json(onAction)}, state ${json(state)} and view set to exactly this script, character for character, ` +
    `between the markers <<< and >>>: <<<${view}>>> ${ONLY}`,

  appState: (panelId: string, patch: Record<string, unknown>): string =>
    `Call the augdeck MCP tool ui_app_state with panel_id ${json(panelId)} and patch ${json(patch)}. ${ONLY}`,

  /** Primes the agent for a click it has not seen yet; the line AugDeck types names panel and action. */
  answerClicks: (panelId: string, action: string, key: string): string =>
    `From now on, whenever a line starting with "[panel ${panelId}] ${action}" arrives, call the augdeck MCP tool ` +
    `ui_app_state with panel_id ${json(panelId)} and a patch that adds 1 to the current value of ${json(key)}, ` +
    `and do nothing else. For now, reply with only the word OK.`,

  glossary: (terms: Array<{ term: string; meaning: string }>): string =>
    `Call the augdeck MCP tool ui_glossary with terms ${json(terms)}. ${ONLY}`,

  feedback: (summary: string): string =>
    `Call the augdeck MCP tool ui_feedback with kind "missing_component", summary ${json(summary)} and ` +
    `details_md "A circular gauge would show a single ratio at a glance." ${ONLY}`,

  feedbackOpen: (summary: string): string =>
    `Call the augdeck MCP tool ui_feedback with kind "missing_component", summary ${json(summary)}, ` +
    `details_md "A circular gauge would show a single ratio at a glance." and open true. ${ONLY}`,

  bash: (command: string): string =>
    `Use the Bash tool to run exactly this command and nothing else: ${command} ${ONLY}`,
};

/** A counter: one number and one button that reports back. */
export const COUNTER_VIEW =
  'augdeck.view(s => html`<div><p id="count">Count: ${s.count}</p>' +
  '<button onclick=${() => augdeck.action("bump", { by: 1 })}>Bump</button></div>`)';

/** View-local state only: a section the operator opens, which a rebuilt frame would close again. */
export const DETAILS_VIEW =
  'function Details() { const [open, setOpen] = useState(false); return html`<div>' +
  '<button onclick=${() => setOpen(!open)}>Details</button>${open ? html`<p>Details open</p>` : null}</div>`; }; ' +
  'augdeck.view(s => html`<${Details} />`)';

/** A hook called where the runtime forbids it: the view fails on every render. */
export const HOOK_MISUSE_VIEW = 'augdeck.view(s => { const [n] = useState(0); return html`<p>Clicks: ${n}</p>`; })';

/**
 * A banner that sets its own height from its width inside a ResizeObserver: the layout the skill
 * warns against, and the one that makes the browser report an undelivered observation on every
 * resize.
 */
export const SELF_SIZING_VIEW =
  'function Banner() { const r = useRef(null); useEffect(() => { const o = new ResizeObserver(() => { ' +
  'r.current.style.height = Math.round(r.current.clientWidth / 4) + "px"; }); o.observe(r.current); ' +
  'return () => o.disconnect(); }, []); return html`<div ref=${r} id="banner">Banner ${augdeck.state.label}</div>`; }; ' +
  'augdeck.view(s => html`<${Banner} />`)';
