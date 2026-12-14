import { useState, type JSX } from 'react';
import type { PanelContent } from '@augdeck/shared';
import { actions, canvasAskKey, useAugDeckStore } from '../../../state';

/** F45, C1 `canvas.save`: a draft only. A target someone else changed is overwritten only when asked. */
export function Save({ sid, panelId, content }: { sid: string; panelId: string; content: PanelContent['canvas'] }): JSX.Element | null {
  const ask = useAugDeckStore((s) => s.canvasAsks.get(canvasAskKey(sid, panelId, 'save')));
  const cwd = useAugDeckStore((s) => s.sessions.get(sid)?.cwd);
  const [answered, setAnswered] = useState<string | null>(null);
  if (!content.draft) return null;

  const { savedTo } = content;
  if (content.saved === true && savedTo !== undefined) {
    const shown = cwd !== undefined && savedTo.startsWith(`${cwd}/`) ? savedTo.slice(cwd.length + 1) : savedTo;
    return (
      <span className="canvas-saved" data-testid="canvas-saved" title={savedTo}>
        Saved to {shown}
      </span>
    );
  }

  const refused = ask?.status === 'refused' && ask.reqId !== answered ? ask : null;
  return (
    <>
      <button
        type="button"
        data-testid="canvas-save"
        disabled={ask?.status === 'pending'}
        onClick={() => actions.saveCanvas(sid, panelId, false)}
      >
        Save to project
      </button>
      {refused === null ? null : (
        <span className="canvas-refused" role="alert" data-testid="canvas-save-refused">
          {refused.msg ?? refused.code}
          {refused.code === 'target_changed' ? (
            <>
              <button type="button" onClick={() => actions.saveCanvas(sid, panelId, true)}>
                Overwrite
              </button>
              <button type="button" onClick={() => setAnswered(refused.reqId)}>
                Keep it
              </button>
            </>
          ) : null}
        </span>
      )}
    </>
  );
}
