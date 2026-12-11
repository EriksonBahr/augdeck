export interface MermaidRenderer {
  initialize: (config: Record<string, unknown>) => void;
  parse: (text: string) => Promise<unknown>;
  render: (id: string, text: string) => Promise<{ svg: string }>;
}

/**
 * Dark palette matching the shell; `strict` keeps mermaid from emitting raw HTML labels.
 * Layout, look and flowchart node sizing are pinned: mermaid's own defaults re-lay and widen diagrams.
 */
export const MERMAID_CONFIG: Record<string, unknown> = {
  startOnLoad: false,
  theme: 'dark',
  layout: 'dagre',
  look: 'classic',
  flowchart: { minNodeWidth: 0, wrappingWidth: 200 },
  darkMode: true,
  securityLevel: 'strict',
  fontFamily: 'ui-sans-serif, system-ui, -apple-system, sans-serif',
  themeVariables: { background: '#0d1117', primaryTextColor: '#e6edf3', lineColor: '#8b949e' },
};

const importMermaid = async (): Promise<MermaidRenderer> => (await import('mermaid')).default;

let loader: () => Promise<MermaidRenderer> = importMermaid;
let counter = 0;

export function loadMermaid(): Promise<MermaidRenderer> {
  return loader();
}

/** Test seam: the real module needs a layout engine jsdom does not have. */
export function setMermaidLoader(next: (() => Promise<MermaidRenderer>) | null): void {
  loader = next ?? importMermaid;
}

/** mermaid injects a scratch node under this id; reusing one would collide across renders. */
export function nextRenderId(panelId: string): string {
  counter += 1;
  return `mermaid-${panelId.replace(/[^A-Za-z0-9_-]/g, '')}-${counter}`;
}
