/** Every kind validates its own `content` with `parsePanelContent`, so the registry stays total. */
export interface PanelKindProps {
  content: unknown;
  panelId: string;
  /** The panel's owner, which for a pinned panel is not the focused session. */
  sid: string;
}
