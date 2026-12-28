import { create } from 'zustand';
import {
  parsePanelContent,
  type CanvasDesign,
  type DiffScope,
  type FeedbackItem,
  type GlossaryTerm,
  type Group,
  type LiveSession,
  type Panel,
  type ServerData,
  type ServerMessage,
  type Session,
} from '@augdeck/shared';
import { ptyStreams } from './pty-stream';
import { WsClient, type ConnectionStatus } from './ws-client';

export type ServerError = ServerData['error'];

/** F37: the last `git.diff` a session was asked for, until it is answered (C1 3.1.0). */
export interface GitDiffAsk {
  reqId: string;
  scope: DiffScope;
  /** Generated paths the operator asked to see anyway; every later ask keeps them. */
  full: string[];
  status: 'pending' | 'ok' | 'refused';
  code?: string;
  msg?: string;
}

/** F39: the last `review.send` of a panel, until it is answered (C1 3.2.0). */
export interface ReviewSend {
  reqId: string;
  status: 'pending' | 'ok' | 'refused';
  code?: string;
  msg?: string;
}

/** F46: the last `canvas.send`, `.save`, `.list` or `.open` of a panel, until it is answered (C1 3.5.0). */
export interface CanvasAsk extends ReviewSend {
  /** `list`: the last answer, kept while the next one is pending. */
  designs?: CanvasDesign[];
  /** `open`: the panel that answered. */
  panelId?: string;
}

export type CanvasAskKind = 'send' | 'save' | 'list' | 'open';

export interface AugDeckState {
  connection: ConnectionStatus;
  serverVersion: string | null;
  lastSeq: number;
  /** Visible sessions only: an archived one never lands here (C1 2.5.0). */
  sessions: Map<string, Session>;
  /**
   * Archived sessions (F33), fetched on demand with `session.history` and kept current by the
   * upserts that follow. `null` = not asked for on this connection yet.
   */
  history: Map<string, Session> | null;
  /** Daemon truth (C4): a `Session.gid` missing from here is a loose session, never a new group. */
  groups: Map<string, Group>;
  panels: Map<string, Panel>;
  layouts: ServerData['hello']['layouts'];
  keybindings: ServerData['hello']['keybindings'];
  /** Pending reports to file (C1 2.7.0); a row leaves only on the daemon's `feedback.removed`. */
  feedback: Map<string, FeedbackItem>;
  /** F49, by sid. Archived sessions keep theirs: only `session.removed` drops a list (C1 3.7.0). */
  glossaries: Map<string, GlossaryTerm[]>;
  /** Conversation id -> its directory, or null when this machine has never seen it. */
  lookups: Map<string, string | null>;
  /** Directories this daemon has seen work in, ranked by use; asked for when a dialog needs them. */
  recentCwds: ServerData['cwd.recent.ok']['items'];
  /** F47: open outside this daemon, newest first; `null` until `session.live` is first answered. */
  liveSessions: LiveSession[] | null;
  focusedSid: string | null;
  lastError: ServerError | null;
  /** By sid. A refusal answering one of these is said in the dock, not as `lastError`. */
  gitDiffs: Map<string, GitDiffAsk>;
  /** By `panelKey`. A refusal answering one of these is said beside its Send, not as `lastError`. */
  reviewSends: Map<string, ReviewSend>;
  /** By `canvasAskKey`. A refusal answering one of these is said in the canvas, not as `lastError`. */
  canvasAsks: Map<string, CanvasAsk>;
  apply: (message: ServerMessage) => void;
  setConnection: (status: ConnectionStatus) => void;
  setFocused: (sid: string | null) => void;
  noteGitDiff: (sid: string, ask: GitDiffAsk | null) => void;
  noteReviewSend: (key: string, send: ReviewSend) => void;
  noteCanvasAsk: (key: string, ask: CanvasAsk) => void;
  reset: () => void;
}

export type AugDeckData = Omit<
  AugDeckState,
  'apply' | 'setConnection' | 'setFocused' | 'noteGitDiff' | 'noteReviewSend' | 'noteCanvasAsk' | 'reset'
>;

export const panelKey = (sid: string, panelId: string): string => `${sid}/${panelId}`;

export const canvasAskKey = (sid: string, panelId: string, what: CanvasAskKind): string =>
  `${panelKey(sid, panelId)}#${what}`;

function initialData(): AugDeckData {
  return {
    connection: 'connecting',
    serverVersion: null,
    lastSeq: 0,
    sessions: new Map(),
    history: null,
    groups: new Map(),
    panels: new Map(),
    layouts: [],
    keybindings: null,
    feedback: new Map(),
    glossaries: new Map(),
    lookups: new Map(),
    recentCwds: [],
    liveSessions: null,
    focusedSid: null,
    lastError: null,
    gitDiffs: new Map(),
    reviewSends: new Map(),
    canvasAsks: new Map(),
  };
}

/** The asks keyed by what they were for, with the one carrying `reqId` answered; null if none. */
function answer<A extends { reqId: string; status: string; code?: string; msg?: string }>(
  asks: Map<string, A>,
  reqId: string,
  reply: Pick<A, 'status'> & Partial<A>,
): Map<string, A> | null {
  for (const [key, ask] of asks) {
    if (ask.reqId !== reqId) continue;
    const { code: _code, msg: _msg, ...rest } = ask;
    return new Map(asks).set(key, { ...rest, ...reply } as A);
  }
  return null;
}

function without<V>(map: Map<string, V>, key: string): Map<string, V> {
  const next = new Map(map);
  next.delete(key);
  return next;
}

/** `attach.ok`, `pty.gap` and `pty.snapshot` drive terminals, not view state. */
function routeTerminal(message: ServerMessage): void {
  switch (message.t) {
    case 'attach.ok':
      ptyStreams.bindStream(message.data.streamId, message.data.sid);
      ptyStreams.emit({ kind: 'attached', ...message.data });
      return;
    case 'pty.gap':
      ptyStreams.emit({ kind: 'gap', ...message.data });
      return;
    case 'pty.snapshot':
      ptyStreams.emit({ kind: 'snapshot', ...message.data });
      return;
    default:
  }
}

/** `pending`: the report is in this viewer's list as the command arrives. */
export type FeedbackOpenListener = (item: FeedbackItem, pending: boolean) => void;

const feedbackOpenListeners = new Set<FeedbackOpenListener>();

/** C1 3.3.0 `feedback.open`: a command, delivered once as it arrives; nothing of it is kept. */
export function onFeedbackOpen(fn: FeedbackOpenListener): () => void {
  feedbackOpenListeners.add(fn);
  return () => {
    feedbackOpenListeners.delete(fn);
  };
}

export const useAugDeckStore = create<AugDeckState>((set, get) => ({
  ...initialData(),

  setConnection: (status) => set({ connection: status }),

  setFocused: (sid) => set({ focusedSid: sid }),

  noteGitDiff: (sid, ask) =>
    set((state) => {
      const gitDiffs = new Map(state.gitDiffs);
      if (ask === null) gitDiffs.delete(sid);
      else gitDiffs.set(sid, ask);
      return { gitDiffs };
    }),

  noteReviewSend: (key, send) => set((state) => ({ reviewSends: new Map(state.reviewSends).set(key, send) })),

  noteCanvasAsk: (key, ask) =>
    set((state) => {
      const designs = state.canvasAsks.get(key)?.designs;
      return { canvasAsks: new Map(state.canvasAsks).set(key, designs === undefined ? ask : { designs, ...ask }) };
    }),

  reset: () => {
    ptyStreams.clearStreams();
    set(initialData());
  },

  apply: (message) => {
    routeTerminal(message);
    if (message.t === 'feedback.open') {
      const pending = get().feedback.has(message.data.item.id);
      for (const fn of [...feedbackOpenListeners]) fn(message.data.item, pending);
    }
    set((state) => {
      const base = { lastSeq: Math.max(state.lastSeq, message.seq) };
      switch (message.t) {
        case 'hello':
          return {
            ...base,
            serverVersion: message.data.serverVersion,
            lastSeq: message.data.seq,
            sessions: new Map(
              message.data.sessions.filter((s) => s.archivedAt === undefined).map((s) => [s.sid, s]),
            ),
            history: null,
            groups: new Map(message.data.groups.map((g) => [g.gid, g])),
            panels: new Map(message.data.panels.map((p) => [panelKey(p.sid, p.panelId), p])),
            layouts: message.data.layouts,
            keybindings: message.data.keybindings,
            feedback: new Map(message.data.feedback.map((item) => [item.id, item])),
            glossaries: new Map(message.data.glossaries.map(({ sid, terms }) => [sid, terms])),
            // A new connection answers nothing asked on the old one.
            gitDiffs: new Map(
              [...state.gitDiffs].filter(([, ask]) => ask.status !== 'pending'),
            ),
            reviewSends: new Map(
              [...state.reviewSends].filter(([, send]) => send.status !== 'pending'),
            ),
          };
        // Archiving moves a session between the two maps; its panels stay for the restore.
        case 'session.upsert': {
          const { session } = message.data;
          const sessions = new Map(state.sessions);
          let { history, focusedSid } = state;
          if (session.archivedAt === undefined) {
            sessions.set(session.sid, session);
            if (history?.has(session.sid) === true) history = without(history, session.sid);
          } else {
            sessions.delete(session.sid);
            if (history !== null) history = new Map(history).set(session.sid, session);
            if (focusedSid === session.sid) focusedSid = null;
          }
          return { ...base, sessions, history, focusedSid };
        }
        case 'session.history.ok':
          return {
            ...base,
            history: new Map(message.data.sessions.map((s) => [s.sid, s])),
          };
        case 'session.removed': {
          const { sid } = message.data;
          const sessions = new Map(state.sessions);
          sessions.delete(sid);
          const history = state.history?.has(sid) === true ? without(state.history, sid) : state.history;
          const panels = new Map(state.panels);
          for (const [key, panel] of panels) if (panel.sid === sid) panels.delete(key);
          return {
            ...base,
            sessions,
            history,
            panels,
            glossaries: without(state.glossaries, sid),
            focusedSid: state.focusedSid === sid ? null : state.focusedSid,
          };
        }
        case 'group.upsert': {
          const groups = new Map(state.groups);
          groups.set(message.data.group.gid, message.data.group);
          return { ...base, groups };
        }
        // The members arrive loose in their own `session.upsert`; nothing is repaired here.
        case 'group.removed': {
          const groups = new Map(state.groups);
          groups.delete(message.data.gid);
          return { ...base, groups };
        }
        case 'panel.upsert': {
          const panels = new Map(state.panels);
          const { panel } = message.data;
          panels.set(panelKey(panel.sid, panel.panelId), panel);
          return { ...base, panels };
        }
        // C1 2.3.0: the merged state replaces the old one and the view is left untouched, which
        // is what keeps the panel's iframe alive across an update.
        case 'panel.state': {
          const key = panelKey(message.data.sid, message.data.panelId);
          const panel = state.panels.get(key);
          if (panel === undefined || panel.kind !== 'app') return base;
          const content = parsePanelContent('app', panel.content);
          if (!content.success) return base;
          const panels = new Map(state.panels);
          panels.set(key, {
            ...panel,
            content: { view: content.data.view, state: message.data.state },
          });
          return { ...base, panels };
        }
        case 'panel.removed': {
          const panels = new Map(state.panels);
          panels.delete(panelKey(message.data.sid, message.data.panelId));
          return { ...base, panels };
        }
        case 'feedback.upsert':
          return {
            ...base,
            feedback: new Map(state.feedback).set(message.data.item.id, message.data.item),
          };
        case 'feedback.removed':
          return { ...base, feedback: without(state.feedback, message.data.id) };
        case 'glossary.set':
          return {
            ...base,
            glossaries: new Map(state.glossaries).set(message.data.sid, message.data.terms),
          };
        case 'session.lookup.ok': {
          const lookups = new Map(state.lookups);
          lookups.set(message.data.reqId, message.data.cwd);
          return { ...base, lookups };
        }
        case 'cwd.recent.ok':
          return { ...base, recentCwds: message.data.items };
        case 'session.live.ok':
          return { ...base, liveSessions: message.data.items };
        case 'git.diff.ok': {
          const gitDiffs = answer(state.gitDiffs, message.data.reqId, { status: 'ok' });
          return gitDiffs === null ? base : { ...base, gitDiffs };
        }
        case 'review.send.ok': {
          const reviewSends = answer(state.reviewSends, message.data.reqId, { status: 'ok' });
          return reviewSends === null ? base : { ...base, reviewSends };
        }
        case 'canvas.send.ok':
        case 'canvas.save.ok':
        case 'canvas.list.ok':
        case 'canvas.open.ok': {
          const { reqId, ...rest } = message.data;
          const reply: Partial<CanvasAsk> =
            'designs' in rest ? { designs: rest.designs } : 'panelId' in rest ? { panelId: rest.panelId } : {};
          const canvasAsks = answer(state.canvasAsks, reqId, { status: 'ok', ...reply });
          return canvasAsks === null ? base : { ...base, canvasAsks };
        }
        case 'error': {
          const { reqId, code, msg } = message.data;
          if (reqId === undefined) return { ...base, lastError: message.data };
          const gitDiffs = answer(state.gitDiffs, reqId, { status: 'refused', code, msg });
          if (gitDiffs !== null) return { ...base, gitDiffs };
          const reviewSends = answer(state.reviewSends, reqId, { status: 'refused', code, msg });
          if (reviewSends !== null) return { ...base, reviewSends };
          const canvasAsks = answer(state.canvasAsks, reqId, { status: 'refused', code, msg });
          return canvasAsks === null ? { ...base, lastError: message.data } : { ...base, canvasAsks };
        }
        default:
          return base;
      }
    });
  },
}));

let client: WsClient | null = null;

export function startClient(url?: string): WsClient {
  if (client) return client;
  client = new WsClient({
    ...(url === undefined ? {} : { url }),
    onMessage: (message) => useAugDeckStore.getState().apply(message),
    onStatus: (status) => {
      // streamIds are only meaningful within one connection: a restarted daemon reuses them
      // from 1, so a stale binding would route frames into the wrong terminal.
      if (status !== 'open') ptyStreams.clearStreams();
      useAugDeckStore.getState().setConnection(status);
    },
    getLastSeq: () => useAugDeckStore.getState().lastSeq,
    onPtyFrame: (streamId, payload) => ptyStreams.emitFrame(streamId, payload),
  });
  client.connect();
  return client;
}

export function getClient(): WsClient | null {
  return client;
}

export function stopClient(): void {
  client?.close();
  client = null;
}
