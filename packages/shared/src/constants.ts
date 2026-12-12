export const PROTOCOL_VERSION = 1;

export const DEFAULT_PORT = 7777;
export const BIND_HOST = '127.0.0.1';

export const ENV_KEYS = {
  port: 'AUGDECK_PORT',
  home: 'AUGDECK_HOME',
  session: 'AUGDECK_SESSION',
  cmd: 'AUGDECK_CMD',
  skipPermissions: 'AUGDECK_SKIP_PERMISSIONS',
  logLevel: 'LOG_LEVEL',
} as const;

export const SESSION_HEADER = 'x-augdeck-session';
/**
 * The pid Claude Code exports to its own hooks as `CLAUDE_PID`. `AUGDECK_SESSION` reaches every
 * descendant of a tab's claude; this is what tells the tab's process from the others (C2).
 */
export const CLAUDE_PID_HEADER = 'x-augdeck-claude-pid';

export const ROUTES = {
  healthz: '/healthz',
  ws: '/ws',
  hooks: '/hooks/:event',
  mcp: '/mcp',
} as const;

/** Binary frame kind: PTY output. Frame = u8 kind | u16BE streamId | bytes. */
export const PTY_FRAME_OUT = 0x01;
export const PTY_FRAME_HEADER_BYTES = 3;

export const PTY_COALESCE_MS = 16;
export const PTY_BACKPRESSURE_BYTES = 4 * 1024 * 1024;
export const EVENT_RING_SIZE = 5000;

export const PTY_DEFAULT_COLS = 120;
export const PTY_DEFAULT_ROWS = 32;
/**
 * Per-session headless mirror depth. xterm allocates every row eagerly (cols*3 u32), so this
 * is ~2.9MB per session at 120 cols — 10k rows blew the 10-session budget on its own. The
 * complete record is `output.log`; this only backs attach replay.
 */
export const HEADLESS_SCROLLBACK = 2_000;

export const LOG_ROTATE_BYTES = 50 * 1024 * 1024;
export const LOG_ROTATE_GENERATIONS = 2;

export const LEADER_KEY = 'ctrl+space';
export const LEADER_WINDOW_MS = 1500;

export const CWD_RECENT_LIMIT = 20;
export const CWD_RECENT_MAX = 50;

export const RECONNECT_BACKOFF_MIN_MS = 1000;
export const RECONNECT_BACKOFF_MAX_MS = 10_000;

/** The project's GitHub repository, `owner/name`: feedback reports go to it. */
export const PROJECT_REPO = 'EriksonBahr/augdeck';
/** C1 2.7.0: `hello.feedback` carries at most this many pending reports. */
export const FEEDBACK_HELLO_MAX = 50;
/** F35: the longest `issueUrl` the daemon offers, counted after encoding. */
export const FEEDBACK_ISSUE_URL_MAX = 4000;

type EnvLike = Record<string, string | undefined>;

function ambientEnv(): EnvLike {
  const proc = (globalThis as { process?: { env?: EnvLike } }).process;
  return proc?.env ?? {};
}

export function augdeckPort(env: EnvLike = ambientEnv()): number {
  const raw = env[ENV_KEYS.port];
  const parsed = raw === undefined ? Number.NaN : Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0 && parsed < 65536 ? parsed : DEFAULT_PORT;
}

export function augdeckCmd(env: EnvLike = ambientEnv()): string {
  const raw = env[ENV_KEYS.cmd];
  return raw && raw.length > 0 ? raw : 'claude';
}

/**
 * Sessions run with `--dangerously-skip-permissions` by default: the augdeck is a local
 * single-operator tool and the permission prompt blocks the multi-day runs it exists for.
 * Set `AUGDECK_SKIP_PERMISSIONS=0` to get the prompts back — the C4 `needs_you(permission)`
 * path only ever fires with them on.
 */
export function skipPermissions(env: EnvLike = ambientEnv()): boolean {
  const raw = env[ENV_KEYS.skipPermissions];
  if (raw === undefined) return true;
  return !['0', 'false', 'no', 'off'].includes(raw.trim().toLowerCase());
}

function userHome(env: EnvLike): string {
  return env['HOME'] ?? env['USERPROFILE'] ?? '.';
}

/**
 * `AUGDECK_HOME` as the environment states it, or the default. Reads no disk: a Node entry point
 * resolves the home once with `resolveAugdeckHome` and states it in `AUGDECK_HOME`.
 */
export function augdeckHome(env: EnvLike = ambientEnv()): string {
  const raw = env[ENV_KEYS.home];
  if (raw && raw.length > 0) return raw;
  return `${userHome(env)}/.augdeck`;
}

/** The home earlier builds used, beside the default one (C5). */
export const LEGACY_HOME_DIR = '.cockpit';

export function legacyHome(env: EnvLike = ambientEnv()): string {
  return `${userHome(env)}/${LEGACY_HOME_DIR}`;
}

/**
 * C5: an explicit `AUGDECK_HOME` always wins and the legacy home is never looked at. Otherwise
 * the default home, unless it holds no `state.db` and the legacy home does: then the legacy home
 * is the home, used where it is. `exists` is passed in so the browser can still import this module.
 */
export function resolveAugdeckHome(env: EnvLike, exists: (path: string) => boolean): string {
  const home = augdeckHome(env);
  const explicit = env[ENV_KEYS.home];
  if (explicit !== undefined && explicit.length > 0) return home;
  if (exists(homePaths(home).db)) return home;
  const legacy = legacyHome(env);
  return exists(homePaths(legacy).db) ? legacy : home;
}

/** C1 3.1.0: the session's working-tree diff panel; the daemon's alone (C3 4.1.0). */
export const GIT_DIFF_PANEL_ID = 'augdeck-diff';

/** C6: the one `layouts` row the daemon keeps, the window's own arrangement. */
export const WORKSPACE_LAYOUT_ID = 'workspace';

/** Layout of ${AUGDECK_HOME} (C5). Pure string joins so the browser can import this module. */
export const homePaths = (home: string) => ({
  root: home,
  db: `${home}/state.db`,
  config: `${home}/config.json`,
  keybindings: `${home}/keybindings.json`,
  sessions: `${home}/sessions`,
  archive: `${home}/archive`,
  sessionDir: (sid: string) => `${home}/sessions/${sid}`,
  outputLog: (sid: string) => `${home}/sessions/${sid}/output.log`,
  snapshotBin: (sid: string) => `${home}/sessions/${sid}/snapshot.bin`,
  archiveDir: (sid: string) => `${home}/archive/${sid}`,
});
