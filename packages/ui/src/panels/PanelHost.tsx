import { useEffect, useRef, useState, type CSSProperties, type JSX } from 'react';
import { GIT_DIFF_PANEL_ID, type PanelPlacement } from '@augdeck/shared';
import { DOCK_LABELS } from '../shell/layout';
import { useShellStore } from '../shell/shellStore';
import { actions, canvasAskKey, panelKey, useAugDeckStore } from '../state';
import { useEscapeCloses, usePanelExpand } from './expand';
import { GitDiffNotice } from './GitDiffNotice';
import { PanelBody, titleBadge } from './kinds';
import { useDockPanels } from './selectors';
import { relativeTime, useNow } from './time';
import { useVisibleSid } from './visible';
import { stepZoom, usePanelZoom, ZOOM_DEFAULT } from './zoom';
import './panels.css';

export interface PanelHostProps {
  placement: PanelPlacement;
}

/** F41, C6 4.3.0: `−`, the percentage (back to 100%) and `+`. */
function PanelZoom({ zoomKey }: { zoomKey: string }): JSX.Element {
  const level = usePanelZoom((s) => s.levels.get(zoomKey) ?? ZOOM_DEFAULT);
  const { step, reset } = usePanelZoom.getState();
  return (
    <span className="panel-zoom" role="group" aria-label="Panel zoom">
      <button
        type="button"
        aria-label="Zoom out"
        disabled={stepZoom(level, -1) === level}
        onClick={() => step(zoomKey, -1)}
      >
        −
      </button>
      <button
        type="button"
        className="panel-zoom-level"
        aria-label={`Reset zoom (${level}%)`}
        title="Back to 100%"
        onClick={() => reset(zoomKey)}
      >
        {level}%
      </button>
      <button
        type="button"
        aria-label="Zoom in"
        disabled={stepZoom(level, 1) === level}
        onClick={() => step(zoomKey, 1)}
      >
        +
      </button>
    </span>
  );
}

/**
 * Only the selected panel of the focused session is mounted: everything else lives in the store,
 * so hidden sessions cost no DOM. Expanded (F38), the same host covers the window: its children
 * keep their slots, so the body below is never remounted and a frame in it never reloads.
 */
export function PanelHost({ placement }: PanelHostProps): JSX.Element {
  const sid = useVisibleSid();
  const [selected, setSelected] = useState<string | null>(null);
  const now = useNow();
  const host = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const expandedRef = usePanelExpand((s) => s.expanded);
  const dockShown = useShellStore((s) => s.ui.context && !s.ui.zen);
  const askedDiff = useAugDeckStore((s) => (sid === null ? undefined : s.gitDiffs.get(sid)?.reqId));

  const visible = useDockPanels(placement);
  const active = visible.find((panel) => panelKey(panel.sid, panel.panelId) === selected) ?? visible[0];
  const activeKey = active === undefined ? null : panelKey(active.sid, active.panelId);
  // Both draw their own zoom; the panel's would scale it a second time.
  const zoomable = active !== undefined && active.kind !== 'mermaid' && active.kind !== 'canvas';
  const zoom = usePanelZoom((s) => (zoomable && activeKey !== null ? s.levels.get(activeKey) : undefined) ?? ZOOM_DEFAULT);
  const hostsExpand = placement === 'context';
  const expanded =
    hostsExpand &&
    dockShown &&
    expandedRef !== null &&
    expandedRef.key === activeKey &&
    expandedRef.sid === sid;

  // Asking for a diff is asking to see it: the panel is shown as soon as it arrives.
  useEffect(() => {
    if (askedDiff !== undefined && sid !== null) setSelected(panelKey(sid, GIT_DIFF_PANEL_ID));
  }, [askedDiff, sid]);

  // A design chosen in a canvas's menu is asked to be seen: the panel that answered comes to the
  // front. Only an answer this host saw asked for: a later visit to the asking panel moves nothing.
  const opened = useAugDeckStore((s) =>
    active === undefined ? undefined : s.canvasAsks.get(canvasAskKey(active.sid, active.panelId, 'open')),
  );
  const opening = useRef<string | null>(null);
  useEffect(() => {
    if (opened === undefined || active === undefined) return;
    if (opened.status === 'pending') {
      opening.current = opened.reqId;
      return;
    }
    if (opened.reqId !== opening.current) return;
    opening.current = null;
    if (opened.status === 'ok' && opened.panelId !== undefined) setSelected(panelKey(active.sid, opened.panelId));
  }, [opened]);

  // A panel that arrives behind a dock collapsed over others (the operator's choice, or zen) is
  // the one it opens on (C6 5.2.0).
  const seen = useRef<{ sid: string | null; keys: ReadonlySet<string> } | null>(null);
  useEffect(() => {
    const keys = new Set(visible.map((panel) => panelKey(panel.sid, panel.panelId)));
    const before = seen.current;
    seen.current = { sid, keys };
    if (before === null || before.sid !== sid || before.keys.size === 0 || dockShown) return;
    const arrived = [...keys].findLast((key) => !before.keys.has(key));
    if (arrived !== undefined) setSelected(arrived);
  }, [visible, sid, dockShown]);

  useEffect(() => {
    if (!hostsExpand) return;
    usePanelExpand.getState().setActive(activeKey === null || sid === null ? null : { key: activeKey, sid });
  }, [hostsExpand, activeKey, sid]);

  // Another session, a removed panel or a hidden dock ends the expansion for good.
  useEffect(() => {
    if (hostsExpand && expandedRef !== null && !expanded) usePanelExpand.getState().close();
  }, [hostsExpand, expandedRef, expanded]);

  useEffect(() => {
    if (!expanded) return undefined;
    const before = document.activeElement;
    closeButton.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, [expanded]);

  useEscapeCloses(host, expanded);

  const hasDiff = sid !== null && visible.some((p) => p.sid === sid && p.panelId === GIT_DIFF_PANEL_ID);
  const notice = hostsExpand ? <GitDiffNotice sid={sid} hasDiff={hasDiff} /> : null;

  if (active === undefined || activeKey === null) {
    return (
      <>
        <div className="panel-head">
          <span className="panel-head-title">{DOCK_LABELS[placement]}</span>
        </div>
        {notice}
        <p className="pane-empty panel-empty" data-testid="panel-host-empty">
          no panels
        </p>
      </>
    );
  }

  return (
    <div
      ref={host}
      className={expanded ? 'panel-host panel-host-expanded' : 'panel-host'}
      data-testid="panel-host"
      data-placement={placement}
      data-expanded={expanded}
      role={expanded ? 'dialog' : undefined}
      aria-label={expanded ? active.title : undefined}
    >
      {expanded ? (
        <div className="panel-expanded-bar">
          <span className="panel-expanded-title">{active.title}</span>
          {zoomable ? <PanelZoom zoomKey={activeKey} /> : null}
          <button
            ref={closeButton}
            type="button"
            className="panel-expanded-close"
            aria-keyshortcuts="Escape"
            onClick={() => usePanelExpand.getState().close()}
          >
            Close <kbd>esc</kbd>
          </button>
        </div>
      ) : (
        <div className="panel-head panel-tabs">
          <div
            className="panel-tablist"
            role="tablist"
            onWheel={(e) => {
              // Its scrollbar is hidden: a plain wheel scrolls the tabs sideways.
              const strip = e.currentTarget;
              if (e.deltaX === 0 && strip.scrollWidth > strip.clientWidth) strip.scrollLeft += e.deltaY;
            }}
          >
            {visible.map((panel) => {
              const key = panelKey(panel.sid, panel.panelId);
              const badge = titleBadge(panel);
              const current = key === activeKey;
              return (
                <span
                  className={current ? 'panel-tab panel-tab-active' : 'panel-tab'}
                  key={key}
                  data-panel-id={panel.panelId}
                  data-sid={panel.sid}
                  data-active={current}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={current}
                    className="panel-tab-main"
                    title={panel.title}
                    onClick={() => setSelected(key)}
                  >
                    {panel.pin ? (
                      <span className="panel-pin" aria-label="pinned">
                        ⚲
                      </span>
                    ) : null}
                    <span className="panel-tab-title">{panel.title}</span>
                    {badge === null ? null : <span className="panel-tab-badge">{badge}</span>}
                  </button>
                  <button
                    type="button"
                    className="panel-tab-close"
                    aria-label={`Close ${panel.title}`}
                    onClick={() => actions.closePanel(panel.sid, panel.panelId)}
                  >
                    ×
                  </button>
                </span>
              );
            })}
          </div>
          <span className="panel-meta" data-testid="panel-updated">
            {relativeTime(active.updatedAt, now)}
          </span>
          {zoomable ? <PanelZoom zoomKey={activeKey} /> : null}
          {hostsExpand ? (
            <button
              type="button"
              className="panel-expand"
              aria-label="Expand panel"
              title="Expand over the window"
              onClick={() => usePanelExpand.getState().open()}
            >
              ⤢
            </button>
          ) : null}
        </div>
      )}
      {expanded ? null : notice}
      <div
        className="panel-body"
        data-testid="panel-body"
        data-kind={active.kind}
        data-panel-id={active.panelId}
        style={zoom === ZOOM_DEFAULT ? undefined : ({ zoom: zoom / 100, '--panel-zoom': zoom / 100 } as CSSProperties)}
      >
        <PanelBody key={activeKey} panel={active} expanded={expanded} />
      </div>
    </div>
  );
}
