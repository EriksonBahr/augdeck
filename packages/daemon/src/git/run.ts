import { StringDecoder } from 'node:string_decoder';
import { runPiped } from '../platform/index.js';

/** C1 3.1.0: one budget for every git call a request makes. */
export const GIT_TIMEOUT_MS = 10_000;

/** Variables that would point git at another repository, index, config or diff program. */
const STRIPPED_ENV = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_NAMESPACE',
  'GIT_PREFIX',
  'GIT_EXTERNAL_DIFF',
  'GIT_DIFF_OPTS',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
];

export type GitFailure = {
  ok: false;
  reason: 'missing' | 'timeout' | 'exit';
  code: number | null;
  stderr: string;
};
export type GitRun = { ok: true; stdout: string } | GitFailure;

export interface GitCall {
  cwd: string;
  /** Epoch ms: a call is killed when it runs past it, and not started after it. */
  deadline: number;
  input?: string;
}

function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of STRIPPED_ENV) delete env[key];
  // No optional lock, and an untranslated stderr: git's first line reaches the operator as is.
  return { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' };
}

/** Streams stdout as UTF-8 text; a chunk may end inside a line, never inside a character. */
export async function streamGit(
  args: readonly string[],
  call: GitCall,
  onText: (text: string) => void,
): Promise<{ ok: true } | GitFailure> {
  const timeoutMs = call.deadline - Date.now();
  if (timeoutMs <= 0) return { ok: false, reason: 'timeout', code: null, stderr: '' };
  const decoder = new StringDecoder('utf8');
  const run = await runPiped('git', ['-c', 'core.quotePath=false', ...args], {
    cwd: call.cwd,
    env: gitEnv(),
    timeoutMs,
    ...(call.input === undefined ? {} : { input: call.input }),
    onStdout: (chunk) => onText(decoder.write(chunk)),
  });
  if (run.missing) return { ok: false, reason: 'missing', code: null, stderr: run.stderr };
  if (run.timedOut) return { ok: false, reason: 'timeout', code: null, stderr: run.stderr };
  if (run.code !== 0) return { ok: false, reason: 'exit', code: run.code, stderr: run.stderr };
  const tail = decoder.end();
  if (tail.length > 0) onText(tail);
  return { ok: true };
}

export async function runGit(args: readonly string[], call: GitCall): Promise<GitRun> {
  let stdout = '';
  const run = await streamGit(args, call, (text) => {
    stdout += text;
  });
  return run.ok ? { ok: true, stdout } : run;
}

/** C1: `git_failed` carries git's first line. */
export function firstLine(run: GitFailure, what: string): string {
  if (run.reason === 'timeout') return `git ${what} timed out after ${GIT_TIMEOUT_MS / 1000} s`;
  const line = run.stderr
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  return (line ?? `git ${what} exited with ${run.code ?? 'an error'}`).slice(0, 300);
}
