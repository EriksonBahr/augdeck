import { useState, type JSX } from 'react';
import type { PanelContent } from '@augdeck/shared';
import { Icon } from '../../../shell/icons';
import { actions, canvasAskKey, useAugDeckStore } from '../../../state';

type CanvasContent = PanelContent['canvas'];

interface SaveProps {
  sid: string;
  panelId: string;
  content: CanvasContent;
}

const unsaved = (content: CanvasContent): boolean => content.draft && !(content.saved === true && content.savedTo !== undefined);

function useSaveAsk(sid: string, panelId: string) {
  return useAugDeckStore((s) => s.canvasAsks.get(canvasAskKey(sid, panelId, 'save')));
}

/** F46, C1 `canvas.save`, for a draft: the one primary button, then where it went. */
export function Save({ sid, panelId, content, wide }: SaveProps & { wide: boolean }): JSX.Element | null {
  const ask = useSaveAsk(sid, panelId);
  if (!content.draft) return null;

  if (!unsaved(content)) {
    // The target is always `<cwd>/design/<file or folder name>`; the cwd as the session spells it may be a link.
    const path = `design/${content.savedTo?.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''}`;
    return (
      <span className="canvas-saved" data-testid="canvas-saved" title={path}>
        <Icon name="check" />
        {wide ? `Saved · ${path}` : 'Saved'}
      </span>
    );
  }

  return (
    <button
      type="button"
      className="canvas-primary"
      data-testid="canvas-save"
      aria-label={wide ? undefined : 'Save to project'}
      title={`Copy the ${content.pages === undefined ? 'file' : 'folder'} to design/ in the session's folder`}
      disabled={ask?.status === 'pending'}
      onClick={() => actions.saveCanvas(sid, panelId, false)}
    >
      {wide ? 'Save to project' : 'Save'}
    </button>
  );
}

/** Why a save was refused; a target someone else changed is overwritten only when asked. */
export function SaveRefusal({ sid, panelId, content }: SaveProps): JSX.Element | null {
  const ask = useSaveAsk(sid, panelId);
  const [answered, setAnswered] = useState<string | null>(null);
  if (!unsaved(content) || ask?.status !== 'refused' || ask.reqId === answered) return null;
  return (
    <div className="canvas-refused" role="alert" data-testid="canvas-save-refused">
      <span>{ask.msg ?? ask.code}</span>
      {ask.code === 'target_changed' ? (
        <>
          <button type="button" onClick={() => actions.saveCanvas(sid, panelId, true)}>
            Overwrite
          </button>
          <button type="button" onClick={() => setAnswered(ask.reqId)}>
            Keep it
          </button>
        </>
      ) : null}
    </div>
  );
}
