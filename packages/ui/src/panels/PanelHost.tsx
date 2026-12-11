import { useEffect, useMemo, useState, type JSX } from 'react';
import type { PanelPlacement } from '@augdeck/shared';
import { useShellStore } from '../shell/shellStore';
import { actions, panelKey, useAugDeckStore } from '../state';
import { PanelBody, titleBadge } from './kinds';
import { visiblePanels } from './selectors';
import { relativeTime } from './time';
import './panels.css';

const CLOCK_MS = 15_000;

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** The shell tab sends `session.focus` straight over the wire; `focusedSid` is the store's copy. */
function useVisibleSid(): string | null {
  const focused = useAugDeckStore((s) => s.focusedSid);
  const active = useShellStore((s) => s.activeSid);
  return focused ?? active;
}

export interface PanelHostProps {
  placement: PanelPlacement;
}

/**
 * Only the selected panel of the focused session is mounted: everything else lives in the store,
 * so hidden sessions cost no DOM.
 */
export function PanelHost({ placement }: PanelHostProps): JSX.Element {
  const panels = useAugDeckStore((s) => s.panels);
  const sessions = useAugDeckStore((s) => s.sessions);
  const sid = useVisibleSid();
  const [selected, setSelected] = useState<string | null>(null);
  const now = useNow();

  const visible = useMemo(
    () => visiblePanels(panels, sid, placement, sessions),
    [panels, sid, placement, sessions],
  );
  const active = visible.find((panel) => panelKey(panel.sid, panel.panelId) === selected) ?? visible[0];

  if (active === undefined) {
    return (
      <p className="pane-empty" data-testid="panel-host-empty">
        no panels
      </p>
    );
  }

  const activeKey = panelKey(active.sid, active.panelId);

  return (
    <div className="panel-host" data-testid="panel-host" data-placement={placement}>
      <div className="panel-tabs" role="tablist">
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
        <span className="panel-meta" data-testid="panel-updated">
          {relativeTime(active.updatedAt, now)}
        </span>
      </div>
      <div
        className="panel-body"
        data-testid="panel-body"
        data-kind={active.kind}
        data-panel-id={active.panelId}
      >
        <PanelBody key={activeKey} panel={active} />
      </div>
    </div>
  );
}
