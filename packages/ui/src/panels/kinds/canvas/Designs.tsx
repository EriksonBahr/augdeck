import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import type { CanvasDesign, PanelContent } from '@augdeck/shared';
import { ContextMenu } from '../../../shell/ContextMenu';
import { Icon } from '../../../shell/icons';
import { actions, canvasAskKey, useAugDeckStore } from '../../../state';

type CanvasContent = PanelContent['canvas'];

const NONE: readonly CanvasDesign[] = [];

/** `design/` is inside the cwd and a draft is outside it: a draft is never one of the list. */
function isShown(design: CanvasDesign, content: CanvasContent): boolean {
  const trim = (path: string): string => path.replace(/\\/g, '/').replace(/\/+$/, '');
  return !content.draft && trim(content.path).endsWith(`/${trim(design.path)}`);
}

/**
 * F46, C1 `canvas.list` and `canvas.open`: the designs of the session folder's `design/`, switched
 * without a turn. Asked on mount, after a save and when the menu opens; the daemon pushes nothing.
 */
export function Designs({ sid, panelId, content }: { sid: string; panelId: string; content: CanvasContent }): JSX.Element | null {
  const listed = useAugDeckStore((s) => s.canvasAsks.get(canvasAskKey(sid, panelId, 'list')));
  const opened = useAugDeckStore((s) => s.canvasAsks.get(canvasAskKey(sid, panelId, 'open')));
  const saved = useAugDeckStore((s) => {
    const ask = s.canvasAsks.get(canvasAskKey(sid, panelId, 'save'));
    return ask?.status === 'ok' ? ask.reqId : null;
  });
  const button = useRef<HTMLButtonElement>(null);
  const asked = useRef<string | null>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    actions.listCanvas(sid, panelId);
  }, [sid, panelId, saved]);

  const show = useCallback((): void => {
    const box = button.current?.getBoundingClientRect();
    if (box !== undefined) setAt({ x: box.left, y: box.bottom + 4 });
  }, []);

  const close = useCallback((): void => {
    setAt(null);
    setError(null);
  }, []);

  // A refusal of the design this menu asked for is said in the menu, opened again for it.
  useEffect(() => {
    if (opened === undefined || opened.reqId !== asked.current || opened.status === 'pending') return;
    asked.current = null;
    if (opened.status !== 'refused') return;
    setError(opened.msg ?? opened.code ?? 'refused');
    show();
  }, [opened, show]);

  // A press inside a board never reaches this document; the window losing the focus does.
  useEffect(() => {
    if (at === null) return undefined;
    window.addEventListener('blur', close);
    return () => window.removeEventListener('blur', close);
  }, [at, close]);

  const designs = listed?.designs ?? NONE;
  if (!designs.some((design) => !isShown(design, content))) return null;

  const items = designs.map((design) => {
    const shown = isShown(design, content);
    return {
      id: design.path,
      label: design.name,
      checked: shown,
      run: () => {
        if (!shown) asked.current = actions.openCanvas(sid, panelId, design.path);
      },
    };
  });
  const status = error ?? (listed?.status === 'refused' ? (listed.msg ?? listed.code ?? null) : null);

  return (
    <>
      <button
        ref={button}
        type="button"
        className="canvas-tool canvas-designs"
        data-testid="canvas-designs"
        aria-label="Designs"
        title="Open another design of design/"
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={() => {
          if (at !== null) {
            close();
            return;
          }
          actions.listCanvas(sid, panelId);
          show();
        }}
      >
        <Icon name="designs" />
      </button>
      {at === null ? null : (
        <ContextMenu x={at.x} y={at.y} label="Designs" items={items} onClose={close} status={status} anchor={button.current} />
      )}
    </>
  );
}
