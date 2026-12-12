import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { JUDGE_MODEL, claudeBinary, ensureDir, runRoot } from './env.js';

export interface Question {
  id: string;
  text: string;
  critical: boolean;
}

export interface Evidence {
  label: string;
  png: Buffer;
  text: string;
}

export interface Answer {
  id: string;
  answer: 'yes' | 'no';
  reason: string;
}

export interface Verdict {
  answers: Answer[];
  attempts: number;
  model: string;
  ms: number;
  costUsd: number | null;
}

/** The judge did not answer in the shape asked for: a failure of the judging, not of the panel. */
export class JudgeError extends Error {
  constructor(
    message: string,
    readonly raw: string,
  ) {
    super(message);
  }
}

const SCHEMA = {
  type: 'object',
  properties: {
    answers: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          answer: { type: 'string', enum: ['yes', 'no'] },
          reason: { type: 'string' },
        },
        required: ['id', 'answer', 'reason'],
      },
    },
  },
  required: ['answers'],
};

const TEXT_MAX = 4_000;

/** What marks a process as running inside another Claude Code session; the daemon drops the same. */
const NESTED = new Set([
  'CLAUDECODE',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_SSE_PORT',
  'CLAUDE_PID',
]);

function message(request: string, evidence: Evidence[], questions: Question[]): unknown {
  const content: unknown[] = [
    {
      type: 'text',
      text:
        'You review a user-interface panel that an AI coding agent generated inside a developer tool, ' +
        'in answer to the operator request quoted below. Judge only from the evidence that follows: ' +
        'the screenshots and the visible text of each state. Do not guess what is not shown.\n\n' +
        `Operator request: """${request}"""`,
    },
  ];
  evidence.forEach((item, index) => {
    content.push({ type: 'text', text: `Screenshot ${index + 1}: ${item.label}` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: item.png.toString('base64') } });
    content.push({ type: 'text', text: `Visible text in screenshot ${index + 1}:\n${item.text.slice(0, TEXT_MAX)}` });
  });
  content.push({
    type: 'text',
    text:
      'Answer every question below with "yes" or "no" and a reason of one line, using the question id.\n' +
      questions.map((q) => `${q.id}: ${q.text}`).join('\n'),
  });
  return { type: 'user', message: { role: 'user', content } };
}

function validate(raw: unknown, questions: Question[]): Answer[] | string {
  if (typeof raw !== 'object' || raw === null) return 'no structured output';
  const answers = (raw as { answers?: unknown }).answers;
  if (!Array.isArray(answers)) return 'no answers array';
  const out: Answer[] = [];
  for (const question of questions) {
    const found = answers.find((a) => typeof a === 'object' && a !== null && (a as Answer).id === question.id) as
      | Answer
      | undefined;
    if (found === undefined) return `no answer for ${question.id}`;
    if (found.answer !== 'yes' && found.answer !== 'no') return `answer for ${question.id} is not yes or no`;
    out.push({ id: question.id, answer: found.answer, reason: String(found.reason ?? '').split('\n')[0] ?? '' });
  }
  return out;
}

async function ask(input: unknown, cwd: string): Promise<{ structured: unknown; raw: string; costUsd: number | null }> {
  const args = [
    '-p',
    '--safe-mode',
    '--model',
    JUDGE_MODEL,
    '--tools',
    '',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--no-session-persistence',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
    '--json-schema',
    JSON.stringify(SCHEMA),
  ];
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith('AUGDECK_') && !NESTED.has(key)) env[key] = value;
  }
  const child = spawn(claudeBinary().path, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
  child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
  child.stdin.end(`${JSON.stringify(input)}\n`);
  const code = await new Promise<number>((resolve) => {
    const timer = setTimeout(() => child.kill('SIGTERM'), 180_000);
    child.on('exit', (status) => {
      clearTimeout(timer);
      resolve(status ?? 1);
    });
  });
  const lines = out.trim().split('\n').filter((line) => line.trim().length > 0);
  const last = lines.at(-1);
  if (code !== 0 || last === undefined) throw new JudgeError(`the judge exited ${code}: ${err.trim().slice(0, 300)}`, out);
  let result: { type?: string; structured_output?: unknown; total_cost_usd?: number; result?: string };
  try {
    result = JSON.parse(last) as typeof result;
  } catch {
    throw new JudgeError('the judge did not end with a JSON result line', out);
  }
  return { structured: result.structured_output, raw: String(result.result ?? ''), costUsd: result.total_cost_usd ?? null };
}

/**
 * Asks Claude Code in print mode, outside AugDeck, in a throwaway folder, with no tools, no MCP,
 * no plugins and nothing persisted. One retry for an answer in the wrong shape, and no more.
 */
export async function judge(request: string, evidence: Evidence[], questions: Question[]): Promise<Verdict> {
  const cwd = mkdtempSync(join(ensureDir(join(runRoot(), 'judge')), 'cwd-'));
  const started = Date.now();
  let lastProblem = '';
  let lastRaw = '';
  try {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const { structured, raw, costUsd } = await ask(message(request, evidence, questions), cwd);
      const answers = validate(structured, questions);
      if (typeof answers !== 'string') {
        return { answers, attempts: attempt, model: JUDGE_MODEL, ms: Date.now() - started, costUsd };
      }
      lastProblem = answers;
      lastRaw = raw;
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
  throw new JudgeError(`the judge answered twice in the wrong shape: ${lastProblem}`, lastRaw);
}
