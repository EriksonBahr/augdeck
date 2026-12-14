import { useEffect, useRef, useState, type JSX } from 'react';
import type { FeedbackItem } from '@augdeck/shared';
import { actOnFeedbackOpen } from './feedbackOpen';
import { formatAgo, useMinuteNow } from './lastActive';
import { useShellServices } from './services';
import { useShellStore } from './shellStore';

/**
 * Outside the desktop app's window: its open handler hands any external URL to the system browser.
 * `false` when `window.open` answers `null`, which Chromium also does for a `noopener` tab it opened.
 */
function openOutside(url: string): boolean {
  return window.open(url, '_blank', 'noopener,noreferrer') !== null;
}

/** C1 3.3.0: a report the operator asked a session for opens with no click (C6 5.3.0). */
export function useFeedbackOpen(): void {
  const { onFeedbackOpen, send } = useShellServices();
  useEffect(
    () =>
      onFeedbackOpen((item, pending) =>
        actOnFeedbackOpen(item, {
          focused: document.hasFocus(),
          pending,
          open: openOutside,
          resolve: (id) => send('feedback.resolve', { id, outcome: 'opened' }),
          showList: () => {
            const shell = useShellStore.getState();
            // Single-slot: another dialog keeps what the operator typed in it.
            if (shell.dialog === 'none') shell.openDialog('feedback');
          },
        }),
      ),
    [onFeedbackOpen, send],
  );
}

/**
 * F35: the reports the model filed, each opened as a prefilled GitHub issue or dismissed. A row
 * leaves on the daemon's `feedback.removed`, never on the click.
 */
export function FeedbackDialog(): JSX.Element {
  const { useFeedback, send } = useShellServices();
  const items = useFeedback();
  const close = useShellStore((s) => s.closeDialog);
  const now = useMinuteNow();
  const [asked, setAsked] = useState<ReadonlySet<string>>(() => new Set());
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const first = panelRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)');
    (first ?? panelRef.current)?.focus();
  }, []);

  const resolve = (item: FeedbackItem, outcome: 'opened' | 'dismissed'): void => {
    setAsked((prev) => new Set(prev).add(item.id));
    send('feedback.resolve', { id: item.id, outcome });
  };

  return (
    <div className="overlay" data-testid="feedback" onMouseDown={close}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="feedback-title"
        tabIndex={-1}
        className="palette feedback"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') close();
        }}
      >
        <h2 id="feedback-title" className="history-title">
          feedback reports
        </h2>
        <p className="feedback-note" data-testid="feedback-note">
          The model wrote these reports in your sessions. Nothing is sent until you submit the form
          on GitHub.
        </p>
        {items.length === 0 ? (
          <p className="palette-meta">no reports to file</p>
        ) : (
          <ul className="feedback-list">
            {items.map((item) => {
              const waiting = asked.has(item.id);
              return (
                <li key={item.id} className="feedback-row" data-testid={`feedback-row-${item.id}`}>
                  <span className="feedback-main">
                    <span className="palette-name" title={item.summary}>
                      {item.summary}
                    </span>
                    <span className="palette-meta">{item.kind}</span>
                  </span>
                  <span className="palette-age" data-testid={`feedback-age-${item.id}`}>
                    {formatAgo(item.createdAt, now)}
                  </span>
                  <span className="feedback-actions">
                    <button
                      type="button"
                      disabled={waiting}
                      onClick={() => {
                        openOutside(item.issueUrl);
                        resolve(item, 'opened');
                      }}
                    >
                      Review on GitHub
                    </button>
                    <button type="button" onClick={() => openOutside(item.searchUrl)}>
                      Search existing
                    </button>
                    <button type="button" disabled={waiting} onClick={() => resolve(item, 'dismissed')}>
                      Dismiss
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Status-line entry: there while a report waits, absent otherwise (C6 2.4.0). */
export function FeedbackCount(): JSX.Element | null {
  const count = useShellServices().useFeedback().length;
  const open = useShellStore((s) => s.openDialog);
  if (count === 0) return null;
  return (
    <>
      {' · '}
      <button
        type="button"
        className="status-feedback"
        data-testid="feedback-count"
        onClick={() => open('feedback')}
      >
        {`${count} ${count === 1 ? 'report' : 'reports'} to file`}
      </button>
    </>
  );
}
