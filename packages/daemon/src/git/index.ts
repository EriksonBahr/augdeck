/**
 * F37, C1 3.1.0: the working tree's diff, read with git on demand. The one way in; running git,
 * parsing its output, generated files and the limits are this module's own business.
 */
export { readGitDiff } from './diff.js';
export type { GitDiffError, GitDiffRequest, GitDiffResult } from './diff.js';
