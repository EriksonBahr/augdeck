export interface Release {
  version: string;
  url: string;
}

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** Semver precedence as a sign; null when either side is not a version. */
export function compareVersions(a: string, b: string): number | null {
  const x = SEMVER.exec(a);
  const y = SEMVER.exec(b);
  if (x === null || y === null) return null;
  for (const i of [1, 2, 3]) {
    const d = Number(x[i]) - Number(y[i]);
    if (d !== 0) return Math.sign(d);
  }
  return comparePrerelease(x[4], y[4]);
}

function comparePrerelease(a: string | undefined, b: string | undefined): number {
  if (a === b) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  const p = a.split('.');
  const q = b.split('.');
  for (let i = 0; i < Math.min(p.length, q.length); i++) {
    const m = p[i] as string;
    const n = q[i] as string;
    if (m === n) continue;
    const mNumeric = /^\d+$/.test(m);
    const nNumeric = /^\d+$/.test(n);
    if (mNumeric && nNumeric) return Math.sign(Number(m) - Number(n));
    if (mNumeric !== nNumeric) return mNumeric ? -1 : 1;
    return m < n ? -1 : 1;
  }
  return Math.sign(p.length - q.length);
}

/**
 * The newest release in GitHub's release list that is strictly newer than `current`, pre-releases
 * included. The page URL is built from `repo` and the tag, never taken from the response.
 */
export function newerRelease(body: unknown, current: string, repo: string): Release | null {
  if (!Array.isArray(body)) return null;
  let newest: string | null = null;
  for (const entry of body as unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { tag_name: tag, draft } = entry as { tag_name?: unknown; draft?: unknown };
    if (typeof tag !== 'string' || draft === true) continue;
    if ((compareVersions(tag, current) ?? 0) <= 0) continue;
    if (newest === null || (compareVersions(tag, newest) ?? 0) > 0) newest = tag;
  }
  if (newest === null) return null;
  return {
    version: newest.replace(/^v/, ''),
    url: `https://github.com/${repo}/releases/tag/${encodeURIComponent(newest)}`,
  };
}
