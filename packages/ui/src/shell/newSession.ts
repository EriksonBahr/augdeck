export type CwdCheck = { ok: true; cwd: string } | { ok: false; error: string };

/** Drive letter (`C:\`, `C:/`) or UNC share (`\\host\share`). */
const WINDOWS_ABSOLUTE = /^(?:[a-zA-Z]:[\\/]|\\\\[^\\/])/;

/** Client-side shape check only; existence is the daemon's answer (C1 `error`). */
export function validateCwd(raw: string): CwdCheck {
  const cwd = raw.trim();
  if (cwd.length === 0) return { ok: false, error: 'cwd is required' };
  if (!cwd.startsWith('/') && !cwd.startsWith('~') && !WINDOWS_ABSOLUTE.test(cwd)) {
    return { ok: false, error: 'cwd must be an absolute path' };
  }
  return { ok: true, cwd };
}
