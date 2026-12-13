import { tokenValue } from '../theme';
import { BASE_TITLE, pageTitle, type BadgeState } from './model';

const LINK_ID = 'augdeck-favicon';
const SIZE = 32;
const COUNTER_PREFIX = /^\(\d*●\)\s*/u;

export interface Badge {
  apply: (state: BadgeState) => void;
  clear: () => void;
}

/** Favicon + page title counter. Runs regardless of notification permission. */
export function createBadge(doc: Document): Badge {
  const base = doc.title.replace(COUNTER_PREFIX, '').trim() || BASE_TITLE;
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let unavailable = false;

  /** Headless DOMs answer `null`/`undefined` here; the title counter must survive that. */
  function context(): CanvasRenderingContext2D | null {
    if (ctx !== null || unavailable) return ctx;
    try {
      canvas = doc.createElement('canvas');
      canvas.width = SIZE;
      canvas.height = SIZE;
      ctx = canvas.getContext('2d') ?? null;
    } catch {
      ctx = null;
    }
    unavailable = ctx === null;
    return ctx;
  }

  function link(): HTMLLinkElement {
    const existing = doc.getElementById(LINK_ID);
    if (existing !== null) return existing as HTMLLinkElement;
    const created = doc.createElement('link');
    created.id = LINK_ID;
    created.rel = 'icon';
    created.type = 'image/png';
    doc.head.append(created);
    return created;
  }

  function paint(state: BadgeState): string | null {
    const c = context();
    if (c === null || canvas === null) return null;
    const alert = state.needsYou > 0;
    const label = state.needsYou > 9 ? '9+' : String(state.needsYou);
    c.clearRect(0, 0, SIZE, SIZE);
    c.fillStyle = tokenValue(alert ? '--attention' : '--text-subtle');
    c.beginPath();
    c.arc(SIZE / 2, SIZE / 2, alert ? SIZE / 2 : SIZE / 4, 0, Math.PI * 2);
    c.fill();
    if (alert) {
      c.fillStyle = tokenValue('--on-accent');
      c.font = `bold ${label.length > 1 ? 16 : 21}px ${tokenValue('--font-ui')}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(label, SIZE / 2, SIZE / 2 + 1);
    }
    try {
      const url: unknown = canvas.toDataURL('image/png');
      if (typeof url === 'string' && url.length > 0) return url;
    } catch {
      // Falls through to the title-only badge.
    }
    unavailable = true;
    return null;
  }

  function remove(): void {
    doc.getElementById(LINK_ID)?.remove();
  }

  return {
    apply: (state) => {
      doc.title = pageTitle(state, base);
      if (state.needsYou === 0 && state.unread === 0) {
        remove();
        return;
      }
      const href = paint(state);
      if (href !== null) link().href = href;
    },

    clear: () => {
      doc.title = base;
      remove();
    },
  };
}
