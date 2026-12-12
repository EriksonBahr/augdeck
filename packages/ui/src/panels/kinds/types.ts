/** Every kind validates its own `content` with `parsePanelContent`, so the registry stays total. */
export interface PanelKindProps {
  content: unknown;
  panelId: string;
  /** The panel's owner, which for a pinned panel is not the focused session. */
  sid: string;
  /** Opened over the whole window (C6 4.1.0): a kind may lay itself out differently. */
  expanded?: boolean;
  /** When the panel last changed. */
  updatedAt?: number;
}
