import type { FeedbackItem } from '@augdeck/shared';

/** What one viewer knows and can do when a C1 `feedback.open` arrives. */
export interface FeedbackOpenEnv {
  /** This viewer's window has the focus. */
  focused: boolean;
  /** The report is in this viewer's pending list. */
  pending: boolean;
  /** `false`: `window.open` answered `null`. */
  open: (url: string) => boolean;
  resolve: (id: string) => void;
  showList: () => void;
}

/** C1 3.3.0, C6 5.3.0: only the focused viewer acts, and it resolves only a tab it got. */
export function actOnFeedbackOpen(item: FeedbackItem, env: FeedbackOpenEnv): void {
  if (!env.focused) return;
  if (!env.open(item.issueUrl)) {
    env.showList();
    return;
  }
  if (env.pending) env.resolve(item.id);
}
